<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { OccupyType, RoadTone } from '@/types'
import { ROAD_HEX } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useOverviewViewStore, type ShiftId } from '@/stores/overviewView'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { fetchOverview } from '@/api/service'
import type { OverviewApplicationVO, OverviewRoadVO, OverviewVO } from '@/api/vo'
import {
  addDays,
  compactBubbleRange,
  earliestShiftDate,
  isCurrentShift,
  nextDateISO,
  offsetOf,
  parseISODate,
  shiftCycleWindow,
  shiftWindowText,
  todayISO,
  toISODate,
} from '@/utils/time'
import { bubbleHeadline, stopTitle } from '@/utils/occupyView'
import { LIVE_DEVICE_LEGEND, liveDeviceOf, type LiveShape } from '@/utils/liveRoads'
import { occupyWidthText, unitAlias } from '@/utils/format'
import { exportOverviewPdf, type OverviewNote, type OverviewMarker } from '@/utils/shareMap'
import { roadBandWidth } from '@/utils/roadBand'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import DeviceShapeGlyph from '@/components/map/DeviceShapeGlyph.vue'
import type { MapViewState } from '@/components/map/types'
import BottomSheet from '@/components/ui/BottomSheet.vue'

type Focus = 'all' | 'conflict' | 'roads'

/** 地图显示范围三档：与班次筛选同款 tab 形式，替代原右上角「筛选」浮层 */
const FOCUSES: { id: Focus; label: string }[] = [
  { id: 'all', label: '全部占道' },
  { id: 'conflict', label: '冲突占道' },
  { id: 'roads', label: '仅显示道路' },
]

/**
 * 申请时段恒为「某日 18:00 → 次日 18:00」的周期。
 * 查询直接把起止钟点都给 18:00，后端按跨日窗口解释（core.PeriodWindow）。
 */
const SHIFT_START = '18:00'
const SHIFT_END = '18:00'

/**
 * 班次筛选：把周期（18:00 → 次日 18:00，共 24 小时）切成三段 + 全天。
 *
 * 区间用的是「周期分钟轴」——0 = 当日 18:00，1440 = 次日 18:00，
 * 与 utils/time 的 offsetOf 同一套刻度，跨零点的时段（如 20:00–02:00）不会算错。
 * 三班正好铺满 24 小时且互不重叠：晚班 0–720、早班 720–1080、中班 1080–1440。
 */
const SHIFTS: { id: ShiftId; label: string; from: number; to: number }[] = [
  { id: 'all', label: '全天', from: 0, to: 1440 },
  { id: 'morning', label: '早班 6-12', from: 720, to: 1080 },
  { id: 'noon', label: '中班 12-18', from: 1080, to: 1440 },
  { id: 'night', label: '晚班 18-6', from: 0, to: 720 },
]

const auth = useAuthStore()
/**
 * 片区经理与场保部同权「看」总图，但写操作仍属场保部：
 * 一键审批后端是 requireRole(MANAGER)，改单页也按 scope=map 收口。
 */
const canEdit = computed(() => auth.isManager)
const map = useMapStore()
const occupy = useOccupyStore()
const ui = useUiStore()
const router = useRouter()
/**
 * 本页现场：从总图点气泡进详情 / 改单后返回，路由会把整页卸载再重建，
 * 不记住现场就会「时段回到当前周期、筛选回到全部、地图回到全景」。
 */
const overviewView = useOverviewViewStore()

const now = ref(new Date())
const timer = window.setInterval(() => {
  now.value = new Date()
}, 30_000)
onBeforeUnmount(() => window.clearInterval(timer))

/** 申请时段弹层 */
const periodOpen = ref(false)
/** 导出 PDF 中：按钮锁住，避免连点导出两份 */
const exporting = ref(false)

const overview = ref<OverviewVO | null>(null)
const loading = ref(false)
const loadError = ref('')
let requestSeq = 0

/** 一键审批确认弹层（仅场保部）；approving 期间按钮与弹层都锁住 */
const approveOpen = ref(false)
const approving = ref(false)

const today = computed(() => todayISO(now.value))
/**
 * 设计稿的时段列表：今天前 3 天 → 今天后 3 天，连今天正好 7 个周期。
 * 周期中心固定在「今天」，不跟着所选时段漂：翻到某个周期后列表不会整体挪走。
 */
const cycles = computed(() =>
  Array.from({ length: 7 }, (_, index) => toISODate(addDays(parseISODate(today.value), index - 3))),
)

/* ------------------------------ 现场还原 ------------------------------ */

/** 上次离开总图时的现场；没有、过期、或不是本账号的都按 null 处理 */
const snapshot = overviewView.get()

/**
 * 当前选中的申请时段（周期起点日）。
 * 还原时只接受仍在七天窗口里的周期：隔天再进来，上次选的周期已经滚出列表，
 * 按默认（当前周期）走，避免卡在一个点不开的日期上。
 */
const cycle = ref(
  snapshot?.cycle && cycles.value.includes(snapshot.cycle) ? snapshot.cycle : earliestShiftDate(),
)

/** 地图筛选档：只认三档里的合法值 */
const focus = ref<Focus>(pickFocus(snapshot?.focus))
/** 班次筛选档：默认「全天」，即不过滤（老快照没有该字段时也落到这里） */
const shift = ref<ShiftId>(pickShift(snapshot?.shift))
/** 地图缩放与中心位置：交给 SiteMapView 挂载时还原 */
const initialView = ref<MapViewState | null>(snapshot?.view ?? null)
/** SiteMapView 上报的最新视图，卸载时写回现场 */
let currentView: MapViewState | null = initialView.value

function pickFocus(value?: string): Focus {
  return FOCUSES.some((item) => item.id === value) ? (value as Focus) : 'all'
}

function pickShift(value?: string): ShiftId {
  return SHIFTS.some((item) => item.id === value) ? (value as ShiftId) : 'all'
}

const mapRef = ref<{ getView?: () => MapViewState } | null>(null)

/**
 * 底部图例的实际高度（含离底边的 8px 间距）。
 * 地图气泡排版按它把底部让出来：图例不再压住气泡文字，气泡也不会压住图例。
 * 用 ResizeObserver 量真实高度，窄屏下图例折成两行时避让高度自动跟着变。
 */
const legendEl = ref<HTMLElement | null>(null)
const legendReserve = ref(0)
let legendObserver: ResizeObserver | null = null
watch(
  legendEl,
  (el) => {
    legendObserver?.disconnect()
    legendObserver = null
    legendReserve.value = el ? Math.ceil(el.getBoundingClientRect().height) + 10 : 0
    if (!el) return
    legendObserver = new ResizeObserver(() => {
      legendReserve.value = Math.ceil(el.getBoundingClientRect().height) + 10
    })
    legendObserver.observe(el)
  },
  { flush: 'post' },
)
onBeforeUnmount(() => legendObserver?.disconnect())

function onViewChange(view: MapViewState): void {
  currentView = view
  scheduleSave()
}

/**
 * 记现场：时段、筛选档、地图视图。
 *   - 切换时段 / 筛选、拖拽缩放地图都要**立刻**落盘：浏览器刷新不触发组件卸载，
 *     只在 onBeforeUnmount 存会让「刷新后回到默认周期」（用户选的时间丢了）。
 *   - 地图视图再向 SiteMapView 取一次精确值 —— 节流上报可能落后于最后一次手势。
 */
let saveTimer: ReturnType<typeof setTimeout> | undefined

function saveSnapshot(): void {
  overviewView.save({
    cycle: cycle.value,
    focus: focus.value,
    shift: shift.value,
    view: mapRef.value?.getView?.() ?? currentView,
  })
}

function scheduleSave(): void {
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveSnapshot, 300)
}

watch([cycle, focus, shift], scheduleSave)

onBeforeUnmount(() => {
  clearTimeout(saveTimer)
  saveSnapshot()
})

/** 申请时段卡标题：12月12日 18:00 至 12月13日 18:00 */
const periodTitle = computed(() => shiftWindowText(cycle.value))

/** 「当前 / 已结束 / 选择」：与设计稿时段卡的三种状态一致 */
const periodState = computed<'now' | 'past' | 'select'>(() => {
  if (isCurrentShift(cycle.value, now.value)) return 'now'
  if (cycle.value < earliestShiftDate(now.value)) return 'past'
  return 'select'
})

const roads = computed(() => overview.value?.roads ?? [])
const summary = computed(
  () => overview.value?.summary ?? { total: 0, full: 0, half: 0, conflict: 0, pending: 0, sitePending: 0 },
)
/**
 * 一键审批的对象只有「预审批」这一档：片区经理已通过、等场保部终审。
 * 待审批（片区经理环节）不算、也不会被批量流程顺手批掉，仍由片区经理逐张处理。
 */
const sitePendingCount = computed(() => summary.value.sitePending ?? 0)

/**
 * 显示范围只影响「怎么画」，不影响查询：接口仍按申请时段取全量。
 *   - 全部占道：所有路段 + 点位 + 气泡
 *   - 冲突占道：只留冲突路段，并正常显示这些路段上的点位与气泡
 *   - 仅显示道路：不画点位与气泡，只看道路着色（冲突路段也要画出来）
 */
const visibleRoads = computed(() =>
  focus.value === 'conflict'
    ? roads.value.filter((item) => item.tone === 'conflict')
    : roads.value,
)

/** 单据在这条路段上是否按全幅占道：优先看路段车辆行，老单据没有车辆行再看单据幅别 */
function appIsFullWidth(item: OverviewApplicationVO): boolean {
  const stops = item.stops ?? []
  if (stops.length) return stops.some((stop) => stop.occupyType === 'FULL')
  return item.occupyType === 'FULL'
}

/**
 * 路段在地图上的实际着色：
 * 冲突只表示多张单在同一时段/路段撞车，不改变占道幅别本身。
 * 「全部占道 / 仅显示道路」里冲突路段不再涂紫，而是按单子中车辆的全幅 / 半幅着色
 * （有全幅即红，否则半幅黄）；只有「冲突占道」档保留紫色，方便一眼定位冲突。
 */
function displayTone(road: OverviewRoadVO): RoadTone {
  if (road.tone !== 'conflict') return road.tone
  if (focus.value === 'conflict') return 'conflict'
  return (road.applications ?? []).some(appIsFullWidth) ? 'full' : 'half'
}

const colors = computed<Record<string, RoadTone>>(() =>
  Object.fromEntries(visibleRoads.value.map((road) => [road.featureId, displayTone(road)])),
)

/** 仅显示道路：点位与气泡一起收掉，只看底色 */
const showMarks = computed(() => focus.value !== 'roads')

/* ------------------------------ 班次筛选 ------------------------------ */

/** 当前周期的分钟轴窗口（0 = 当日 18:00，1440 = 次日 18:00） */
const cycleWindow = computed(() => shiftCycleWindow(cycle.value))

/** 当前选中的班次区间；「全天」等于不过滤 */
const shiftRange = computed(() => SHIFTS.find((item) => item.id === shift.value) ?? SHIFTS[0])

/** 车辆时段在周期分钟轴上的起止（起止钟点相同、或后端给了反向值时按零长处理） */
function spanOffsets(start: string, end: string): [number, number] {
  const win = cycleWindow.value
  const from = offsetOf(start, 'start', win)
  const to = offsetOf(end, 'end', win)
  return [from, Math.max(from, to)]
}

/**
 * 这段占道时间是否落在当前班次内。
 *
 * 判的是「有交集」而不是「被完全包含」：一段 14:00–20:00 的占道横跨中班与晚班，
 * 两个班次里都该看到它，否则用户切到某班就漏掉正在干活的点位。
 * 边界取左闭右开：12:00–18:00 只算中班，不会同时出现在早班里。
 */
function inShift(start: string, end: string): boolean {
  const range = shiftRange.value
  if (range.id === 'all') return true
  const [from, to] = spanOffsets(start, end)
  return from < range.to && to > range.from
}

/**
 * 一张单据在这条路段上有没有当前班次的点位。
 * 与下面画点位用的是同一套判断（有车辆行按车辆行算，老单据没有车辆行就按路段时段算），
 * 保证「画出来的点」与「导出的点」永远一致。
 */
function appInShift(item: OverviewApplicationVO): boolean {
  const stops = item.stops ?? []
  if (stops.length) return stops.some((stop) => inShift(stop.startTime, stop.endTime))
  const [start = '18:00', end = '18:00'] = item.time.split('-')
  return inShift(start, end)
}

/**
 * 地图点位与气泡与「审批详情」同一套：沿路段里程摆车辆圆点，
 * 气泡是「汽车吊 · 1 辆 · 半幅 + 起止时间」。
 * 一个路段可能有几台车，所以点位按「单据 + 路段 + 车位序号」生成 id。
 */
interface MapPointItem {
  id: string
  appId: string
  featureId: string
  atM: number
  color: string
  shape: LiveShape
  title: string
  subtitle: string
}

const mapPoints = computed<MapPointItem[]>(() => {
  if (!showMarks.value) return []
  const out: MapPointItem[] = []
  for (const state of visibleRoads.value) {
    for (const item of state.applications) {
      // 班次筛选：这张单在所选班次里没有任何占道时间，就连点带气泡一起不画
      if (!appInShift(item)) continue
      const hi = Math.max(item.startM ?? 0, item.endM ?? 0)
      // 与详情 / 选段页同一路段口径：点位可落在整条占道路段上，不按 CUSTOM 子区间夹回。
      const feature = map.feature(state.featureId)
      const featureLen =
        feature && feature.geometry.kind === 'polyline' ? feature.geometry.lengthM : 0
      const limit = Math.max(state.roadLengthM > 0 ? state.roadLengthM : featureLen, hi, 0)
      const mid = Math.round(limit / 2)
      const stops = item.stops ?? []
      if (!stops.length) {
        // 这条路段没拿到车辆行（老单据车辆未绑路段）：气泡不能只剩「路段占道」，
        // 有车型就按详情同一套文案写成「随车吊 · 半幅」；真没有车辆才退回「路段占道」。
        const vehicles = (item.vehicles ?? []).filter(Boolean)
        const [start = '18:00', end = '18:00'] = item.time.split('-')
        const device = liveDeviceOf(vehicles[0])
        out.push({
          id: `${item.id}-${state.featureId}-road`,
          appId: String(item.id),
          featureId: state.featureId,
          atM: mid,
          color: device.color,
          shape: device.shape,
          title: bubbleHeadline(
            unitAlias(item),
            vehicles.length
              ? `${vehicles.join('、')}·${vehicles.length}辆·${occupyWidthText(item.occupyType as OccupyType)}`
              : '路段占道',
          ),
          subtitle: compactBubbleRange(start, end, cycle.value),
        })
        continue
      }
      stops.forEach((stop, index) => {
        // 一台车一个气泡：这台的时段不在所选班次内就单独跳过，同单其它车照常显示
        if (!inShift(stop.startTime, stop.endTime)) return
        const atM = Math.round(Math.min(limit, Math.max(0, stop.atM ?? mid)))
        const device = liveDeviceOf(stop.type)
        out.push({
          id: `${item.id}-${state.featureId}-${index}`,
          appId: String(item.id),
          featureId: state.featureId,
          atM,
          color: device.color,
          shape: device.shape,
          // 两行紧凑文案：第一行 单位别名·车型·N辆·幅别，第二行 占道时段（统一 M/D HH:mm–HH:mm）
          title: bubbleHeadline(unitAlias(item), stopTitle(stop)),
          subtitle: compactBubbleRange(stop.startTime, stop.endTime, cycle.value),
        })
      })
    }
  }
  return out
})

const markers = computed(() =>
  mapPoints.value.map((point) => ({
    id: point.id,
    featureId: point.featureId,
    atM: point.atM,
    color: point.color,
    shape: point.shape,
  })),
)

/**
 * 气泡显示口径：
 *   全部占道 —— 所有点位的气泡一起铺出来（设计稿要求一眼看全）
 *   冲突占道 —— 只画冲突路段及其点位、气泡
 *   仅显示道路 —— 不画点位也不画气泡，只看道路着色
 */
const bubbleList = computed(() =>
  mapPoints.value.map((point) => ({
    id: point.id,
    color: point.color,
    title: point.title,
    subtitle: point.subtitle,
  })),
)

/** 气泡 → 单据：点气泡时按 id 找回是哪一张单 */
const bubbleApp = computed(() => new Map(mapPoints.value.map((point) => [point.id, point.appId])))

async function loadOverview(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    const data = await fetchOverview({
      date: cycle.value,
      startTime: SHIFT_START,
      endTime: SHIFT_END,
      showConflict: true,
    })
    if (seq !== requestSeq) return
    overview.value = data
    // 冲突提示需要这个周期内其它单据的详情（摘要里没有路段与里程）
    void occupy.ensureDayDetails(cycle.value)
    void occupy.ensureDayDetails(nextDateISO(cycle.value))
  } catch (error) {
    if (seq !== requestSeq) return
    overview.value = null
    loadError.value = error instanceof ApiError ? error.message : '总图加载失败'
  } finally {
    if (seq === requestSeq) loading.value = false
  }
}

watch(cycle, () => {
  void loadOverview()
}, { immediate: true })

/**
 * 气泡框 → 审批详情：场保与片区经理都进同一个详情页（气泡、汇总、审批记录与列表入口一致），
 * 不再直接跳改单页。场保的详情页里多一个「编辑本单」入口（详情页按 actions.canEdit 显示），
 * 片区经理只读。带 `from=map` 让详情页的返回固定回总图，且现场由 overviewView 快照还原。
 */
function onBubbleClick(bubbleId: string): void {
  const appId = bubbleApp.value.get(bubbleId)
  if (!appId) return
  router.push({ path: `/manager/app/${appId}`, query: { from: 'map' } })
}

function pickCycle(value: string): void {
  cycle.value = value
  periodOpen.value = false
}

/**
 * 一键审批：先按总图当前时段统计「预审批」张数，再弹二次确认。
 * 没有预审批就不弹层，只给一句轻提示；待审批不在此列。
 */
function openApprove(): void {
  if (!canEdit.value) return
  if (!sitePendingCount.value) {
    ui.toast('当前时段没有预审批申请')
    return
  }
  approveOpen.value = true
}

/** 取消 / 点遮罩 / Esc：只关弹层，不动任何数据 */
function closeApprove(): void {
  if (approving.value) return
  approveOpen.value = false
}

async function confirmApprove(): Promise<void> {
  if (approving.value) return
  approving.value = true
  try {
    // 后端只认预审批（SITE_PENDING）：待审批与其它状态保持原样
    const approved = await occupy.approveBatch(cycle.value, SHIFT_START, SHIFT_END)
    approveOpen.value = false
    ui.toast(approved ? `已完成 ${approved} 张预审批申请的终审` : '没有可终审的预审批申请')
    await loadOverview()
  } catch (error) {
    ui.toast(error instanceof ApiError ? error.message : '一键审批失败')
  } finally {
    approving.value = false
  }
}

/**
 * 导出总图 PDF：版式照设计稿（标题 + 单位/联系人/申请时间 + 总图 + 图例），
 * 图上只画当前筛选留下的路段与点位，导出的纸面件与屏幕看到的一致。
 */
async function exportPdf(): Promise<void> {
  if (exporting.value) return
  exporting.value = true
  try {
    // 点位与气泡直接复用页面同一份 mapPoints（同一套筛选、班次、文案与车型形状 / 颜色），
    // 保证导出纸面件与当前屏幕上的总图完全一致。
    const markersInPdf: OverviewMarker[] = mapPoints.value.map((point) => ({
      id: point.id,
      featureId: point.featureId,
      atM: point.atM,
      color: point.color,
      shape: point.shape,
    }))
    const notes: OverviewNote[] = mapPoints.value.map((point) => ({
      id: point.id,
      title: point.title,
      subtitle: point.subtitle,
    }))
    // 与页面 SiteMapView 的 toneStroke 一致：只给 full / half / conflict 路段上色，
    // tone 为 free 的路段不叠加颜色，保留底图原本的绿色。与历史详情一致：整条占道路段着色。
    const roadPaths = map.features.flatMap((feature) => {
      if (feature.type !== 'ROAD' || feature.geometry.kind !== 'polyline') return []
      const tone = colors.value[feature.id]
      if (!tone || tone === 'free') return []
      return [
        {
          id: feature.id,
          points: feature.geometry.points,
          lengthM: feature.geometry.lengthM ?? 0,
          color: ROAD_HEX[tone],
          band: roadBandWidth(feature.props?.width),
        },
      ]
    })
    const profile = auth.profile
    const endDay = nextDateISO(cycle.value)
    // 班次筛选也写进纸面件的标题与文件名：导出的图只含该班次的点位，不标出来会看不懂
    const shiftText = shift.value === 'all' ? '' : `（${shiftRange.value.label}）`
    const result = await exportOverviewPdf({
      period: `${shiftWindowText(cycle.value)}${shiftText}`,
      unit: profile.unit || '',
      contact: `${profile.name} ${profile.phone}`,
      baseSvg: map.baseContent,
      viewBox: map.viewBox,
      roads: roadPaths,
      // 全量路网（含不占道 free 路段）：PDF 里判断高亮端点是否在路口，
      // 交叉处与页面一致地拼合，不露底图绿色块
      networkRoads: map.features.flatMap((feature) =>
        feature.type === 'ROAD' && feature.geometry.kind === 'polyline'
          ? [
              {
                id: feature.id,
                points: feature.geometry.points,
                band: roadBandWidth(feature.props?.width),
              },
            ]
          : [],
      ),
      roadLabels: map.roadLabels,
      markers: markersInPdf,
      notes,
      // 图例与页面当前筛选档一致：仅显示道路 → 幅别图例；全部占道 / 冲突占道 → 六类车型图例
      legend: focus.value === 'roads' ? 'roads' : 'device',
      // 文件名里不能出现冒号（Windows 不允许），用「18时」代替 18:00
      filename: `每日临时占道申请总图 ${monthDayText(cycle.value)}18时-${monthDayText(endDay)}18时${shiftText}.pdf`,
    })
    if (result === 'cancelled') return
    ui.toast(result === 'saved' ? '已导出总图 PDF' : '已分享总图 PDF')
  } catch {
    ui.toast('导出失败，请重试')
  } finally {
    exporting.value = false
  }
}

/** 12月12日（文件名用，不带星期与时分的冒号） */
function monthDayText(iso: string): string {
  const date = parseISODate(iso)
  return `${date.getMonth() + 1}月${date.getDate()}日`
}
</script>

<template>
  <AppShell title="占道总图" tab="map" flush bare>
    <!-- 设计稿：顶栏左侧「一键审批」只给场保部，片区经理页面上不出现 -->
    <template v-if="canEdit" #left>
      <button type="button" class="topbar-btn" @click="openApprove">一键审批</button>
    </template>
    <div class="overview-page">
      <!-- 时段头：设计稿是一张整块可点的「申请时段」卡 -->
      <div class="overview-head">
        <button
          type="button"
          class="overview-cycle"
          :class="{ 'is-now': periodState === 'now', 'is-past': periodState === 'past' }"
          @click="periodOpen = true"
        >
          <span>申请时段</span>
          <b>{{ periodTitle }}</b>
          <em>{{ periodState === 'past' ? '已结束' : periodState === 'now' ? '当前' : '选择' }}</em>
        </button>
        <!-- 班次筛选：申请时段下方一条分段控件，只影响地图上画哪些点位 -->
        <div class="overview-shifts shift-tabs" role="tablist" aria-label="班次筛选">
          <button
            v-for="item in SHIFTS"
            :key="item.id"
            type="button"
            role="tab"
            :aria-selected="shift === item.id"
            :class="{ on: shift === item.id }"
            @click="shift = item.id"
          >
            {{ item.label }}
          </button>
        </div>
        <!-- 地图显示范围：与班次筛选同款等宽 tab，替代原右上角「筛选」浮层菜单 -->
        <div class="overview-shifts overview-focus" role="tablist" aria-label="地图显示范围">
          <button
            v-for="item in FOCUSES"
            :key="item.id"
            type="button"
            role="tab"
            :aria-selected="focus === item.id"
            :class="{ on: focus === item.id }"
            @click="focus = item.id"
          >
            {{ item.label }}
          </button>
        </div>
        <p v-if="loadError" class="hint warn">
          {{ loadError }}
          <button type="button" class="text-btn linkish" @click="loadOverview">重新加载</button>
        </p>
      </div>

      <div class="overview-map overview-stage">
        <SiteMapView
          ref="mapRef"
          :color-map="colors"
          :markers="markers"
          :point-bubbles="bubbleList"
          :marker-draggable="false"
          :show-legend="false"
          :bottom-inset="legendReserve"
          :initial-view="initialView"
          reset-align="left-top"
          @bubble-click="onBubbleClick"
          @view-change="onViewChange"
        />

        <!-- 仅显示道路：全幅 / 半幅 / 不占道（冲突路段也按全/半幅着色，因此不单列冲突色）；其余档位显示六类车型图例，与实时地图「全部占道」一致 -->
        <div v-if="focus === 'roads'" ref="legendEl" class="vehicle-legend map-legend live-legend">
          <span><i :style="{ background: ROAD_HEX.full }" />全幅</span>
          <span><i :style="{ background: ROAD_HEX.half }" />半幅</span>
          <span><i :style="{ background: ROAD_HEX.free }" />不占道</span>
        </div>
        <div v-else ref="legendEl" class="vehicle-legend map-legend live-legend device-legend">
          <span v-for="item in LIVE_DEVICE_LEGEND" :key="item.name">
            <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
            {{ item.name }}
          </span>
        </div>

        <p v-if="loading" class="map-hint map-loading" role="status">正在加载总图…</p>
      </div>
    </div>

    <!-- 申请时段：设计稿「选择申请时段」——七天的 18:00 → 次日 18:00 周期 -->
    <BottomSheet :open="periodOpen" title="选择申请时段" @close="periodOpen = false">
      <div class="cycle-list overview-cycles">
        <button
          v-for="item in cycles"
          :key="item"
          type="button"
          :class="[
            cycle === item ? 'on' : '',
            item < earliestShiftDate(now) ? 'is-past' : '',
            isCurrentShift(item, now) ? 'is-now' : '',
          ]"
          @click="pickCycle(item)"
        >
          <b>{{ shiftWindowText(item) }}</b>
          <em v-if="isCurrentShift(item, now)">当前</em>
        </button>
      </div>
    </BottomSheet>

    <BottomSheet :open="approveOpen" title="确认一键审批" @close="closeApprove">
      <p>当前时段（{{ periodTitle }}）共有 <b>{{ sitePendingCount }}</b> 张预审批申请待最终终审。</p>
      <div class="action-row">
        <button type="button" class="btn ghost" :disabled="approving" @click="closeApprove">
          取消
        </button>
        <button type="button" class="btn primary" :disabled="approving" @click="confirmApprove">
          {{ approving ? '审批中…' : '确认终审' }}
        </button>
      </div>
    </BottomSheet>

    <template #right>
      <button type="button" class="topbar-btn" :disabled="exporting" @click="exportPdf">
        {{ exporting ? '导出中' : '导出' }}
      </button>
    </template>
  </AppShell>
</template>
