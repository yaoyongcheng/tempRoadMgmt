<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { AppStatus, OccupyType, RoadTone } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { onMapUpdated } from '@/utils/mapSync'
import { useMetaStore } from '@/stores/meta'
import { useOccupyStore } from '@/stores/occupy'
import { useOverviewViewStore, type ShiftId } from '@/stores/overviewView'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { fetchOverviewBundle } from '@/api/service'
import type { OverviewApplicationVO, OverviewRoadVO, OverviewVO } from '@/api/vo'
import {
  addDays,
  compactBubbleRange,
  earliestShiftDate,
  nextDateISO,
  offsetOf,
  parseISODate,
  shiftCycleStarts,
  shiftCycleWindow,
  shiftWindowText,
  todayISO,
  toISODate,
} from '@/utils/time'
import { bubbleHeadline, stopTitle } from '@/utils/occupyView'
import { liveDeviceOf, type LiveShape } from '@/utils/liveRoads'
import { roadLegends, resolveRoadColor, vehicleLegends } from '@/utils/mapLegends'
import { occupyWidthText, unitAlias } from '@/utils/format'
import { buildOverviewPdf, type OverviewNote, type OverviewMarker } from '@/utils/shareMap'
import { openPdfPreview } from '@/composables/usePdfPreview'
import { clearPrintIntent, hasPrintIntent, markPrintHandoffLanding, setPrintHandoffQuery } from '@/utils/printHandoff'
import { roadBandWidth } from '@/utils/roadBand'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import DeviceShapeGlyph from '@/components/map/DeviceShapeGlyph.vue'
import type { MapViewState } from '@/components/map/types'
import BottomSheet from '@/components/ui/BottomSheet.vue'
import AppIcon from '@/components/ui/AppIcon.vue'

type Focus = 'all' | 'conflict' | 'roads'

/** 地图显示范围三档：与班次筛选同款 tab 形式，替代原右上角「筛选」浮层 */
const FOCUSES: { id: Focus; label: string }[] = [
  { id: 'all', label: '全部占道' },
  { id: 'conflict', label: '冲突占道' },
  { id: 'roads', label: '仅显示道路' },
]
/** 分段控件滑块位置（0 起）：选中态由唯一的滑块绘制，按钮本身不再切换底色 */
const FOCUS_INDEX: Record<Focus, number> = { all: 0, conflict: 1, roads: 2 }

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
const SHIFT_INDEX: Record<ShiftId, number> = { all: 0, morning: 1, noon: 2, night: 3 }

const auth = useAuthStore()
/**
 * 片区经理与场保部同权「看」总图，但写操作仍属场保部：
 * 一键审批后端是 requireRole(MANAGER)，改单页也按 scope=map 收口。
 * 劳务分包（含通用分包）只读查看总图，不允许任何写操作。
 */
const canEdit = computed(() => auth.isManager)
/** 劳务视角（非审批角色）：总图显示待审批 / 预审批 / 已审批全部单据 */
const isLaborView = computed(() => auth.role === 'LABOR')
/** 气泡框状态色：仅劳务视角启用，审批角色的总图保持原有统一蓝色描边不变 */
const STATUS_BUBBLE_COLORS: Record<AppStatus, string> = {
  DRAFT: '#3B7CFF',
  PENDING: '#F59E0B',
  SITE_PENDING: '#3B7CFF',
  APPROVED: '#16A34A',
  REJECTED: '#6B7785',
}
const STATUS_BUBBLE_LEGEND: { status: AppStatus; label: string; color: string }[] = [
  { status: 'PENDING', label: '待审批', color: STATUS_BUBBLE_COLORS.PENDING },
  { status: 'SITE_PENDING', label: '预审批', color: STATUS_BUBBLE_COLORS.SITE_PENDING },
  { status: 'APPROVED', label: '已审批', color: STATUS_BUBBLE_COLORS.APPROVED },
]
function bubbleBorderColor(status: AppStatus | undefined): string | undefined {
  if (!isLaborView.value || !status) return undefined
  return STATUS_BUBBLE_COLORS[status]
}
const map = useMapStore()
const meta = useMetaStore()
/** 图例栏：与 /api/meta 启用配置同步（车辆图例 / 道路图例） */
const deviceLegends = computed(() => vehicleLegends())
const roadLegendItems = computed(() => roadLegends(false))
const occupy = useOccupyStore()
const ui = useUiStore()
const router = useRouter()
const route = useRoute()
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

/**
 * 头部申请时段：与新建申请页同款的两个可选周期 tab（最早周期 + 下一个周期）。
 * 第三个「历史」tab 点开底部抽屉，抽屉里可选任意过去的历史周期。
 */
const periodDates = computed(() => shiftCycleStarts(now.value))
const periodTabs = computed(() =>
  periodDates.value.map((date) => ({
    date,
    start: `${monthDayText(date)} 18:00`,
    end: `至 ${monthDayText(nextDateISO(date))} 18:00`,
  })),
)

/** 历史周期最晚可选日：最早可选周期（当前周期）的前一天 */
const historyMaxDate = computed(() =>
  toISODate(addDays(parseISODate(earliestShiftDate(now.value)), -1)),
)
function isISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  return toISODate(parseISODate(value)) === value
}

/* ------------------------------ 现场还原 ------------------------------ */

/** 上次离开总图时的现场；没有、过期、或不是本账号的都按 null 处理 */
const snapshot = overviewView.get()

/** 快照里的周期：两个可选周期之一，或任意早于 current 的历史周期 */
function isAllowedCycle(value: string): boolean {
  if (periodDates.value.includes(value)) return true
  return isISODate(value) && value <= historyMaxDate.value
}

/**
 * 当前选中的申请时段（周期起点日）。
 * 优先用 URL 交接参数（桌面图标 → Safari 自动导出时带上原周期），
 * 其次还原现场快照；无效 / 未来周期按默认（当前周期）走。
 */
const queryCycle =
  typeof route.query.cycle === 'string' && isAllowedCycle(route.query.cycle) ? route.query.cycle : null
const cycle = ref(
  queryCycle || (snapshot?.cycle && isAllowedCycle(snapshot.cycle) ? snapshot.cycle : earliestShiftDate(now.value)),
)

/** 当前是否选中历史周期（头部第三个 tab 高亮） */
const isHistoryCycle = computed(() => !periodDates.value.includes(cycle.value))

/** 地图筛选档：只认三档里的合法值 */
const focus = ref<Focus>(pickFocus(snapshot?.focus))
/** 班次筛选档：默认「全天」，即不过滤（老快照没有该字段时也落到这里） */
const shift = ref<ShiftId>(
  (typeof route.query.shift === 'string' ? pickShift(route.query.shift) : null) ?? pickShift(snapshot?.shift),
)
/** 地图缩放与中心位置：交给 SiteMapView 挂载时还原 */
const initialView = ref<MapViewState | null>(snapshot?.view ?? null)
/** SiteMapView 上报的最新视图，卸载时写回现场 */
let currentView: MapViewState | null = initialView.value

function pickFocus(value?: string): Focus {
  return FOCUSES.some((item) => item.id === value) ? (value as Focus) : 'all'
}

const focusTabIndex = computed(() => FOCUS_INDEX[focus.value] ?? 0)
const shiftTabIndex = computed(() => SHIFT_INDEX[shift.value] ?? 0)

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

/** 桌面图标 → Safari 交接时带上当前周期与班次，避免 Safari 里导出成默认周期的总图 */
watch(
  [cycle, shift],
  () => {
    setPrintHandoffQuery({ cycle: cycle.value, shift: shift.value })
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  setPrintHandoffQuery(null)
  stopMapUpdated?.()
  clearTimeout(saveTimer)
  if (detailTimer) {
    clearTimeout(detailTimer)
    detailTimer = undefined
  }
  saveSnapshot()
})

/** 申请时段卡标题：12月12日 18:00 至 12月13日 18:00 */
const periodTitle = computed(() => shiftWindowText(cycle.value))

const roads = computed(() => overview.value?.roads ?? [])
const summary = computed(
  () => overview.value?.summary ?? { total: 0, full: 0, half: 0, conflict: 0, pending: 0, sitePending: 0 },
)
/**
 * 一键审批的对象只有「预审批」这一档：片区经理已通过、等场保部终审。
 * 待审批（片区经理环节）不算、也不会被批量流程顺手批掉，仍由片区经理逐张处理。
 */
const sitePendingCount = computed(() => summary.value.sitePending ?? 0)

/** 单据在这条路段上是否按全幅占道：优先看路段车辆行，老单据没有车辆行再看单据幅别 */
function appIsFullWidth(item: OverviewApplicationVO): boolean {
  const stops = item.stops ?? []
  if (stops.length) return stops.some((stop) => stop.occupyType === 'FULL')
  return item.occupyType === 'FULL'
}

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
 * 这段占道时段是否落在当前班次内。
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

/** 一张单在当前班次内的有效占道片段（时段已裁剪到班次区间，用于判定幅别与冲突） */
interface ShiftSlice {
  spans: [number, number][]
  full: boolean
}

function shiftSliceOf(item: OverviewApplicationVO): ShiftSlice | null {
  const range = shiftRange.value
  const slice: ShiftSlice = { spans: [], full: false }
  const add = (start: string, end: string, type: string | undefined): void => {
    const [rawFrom, rawTo] = spanOffsets(start, end)
    const from = Math.max(rawFrom, range.from)
    const to = Math.min(rawTo, range.to)
    if (to <= from) return
    slice.spans.push([from, to])
    if (type === 'FULL') slice.full = true
  }
  const stops = item.stops ?? []
  if (stops.length) {
    for (const stop of stops) add(stop.startTime, stop.endTime, stop.occupyType)
  } else {
    const [start = '18:00', end = '18:00'] = item.time.split('-')
    add(start, end, item.occupyType)
  }
  return slice.spans.length ? slice : null
}

/** 两张单在当前班次内是否有占道时段重叠（与后端同口径：同路段 + 时间有交集） */
function slicesConflict(a: ShiftSlice, b: ShiftSlice): boolean {
  for (const [a0, a1] of a.spans) {
    for (const [b0, b1] of b.spans) {
      if (Math.min(a1, b1) - Math.max(a0, b0) > 0) return true
    }
  }
  return false
}

interface ScopedRoad {
  road: OverviewRoadVO
  /** 当前班次的路段底色（全天沿用后端周期级聚合结果；班次筛选下不出现 free） */
  tone: RoadTone
  /** 当前班次内是否存在全幅占道：冲突路段在非冲突档据此退化为红 / 黄 */
  full: boolean
  /** 当前班次内仍有效的单据（点位循环只从这些单据里取） */
  applications: OverviewApplicationVO[]
}

/**
 * 班次筛选后的路段：
 *   - 全天：沿用后端按周期聚合的 tone；
 *   - 早 / 中 / 晚班：只保留该班次内有占道的路段，并按班次内的有效片段重算
 *     全幅 / 半幅与冲突（班次外的占道、班次外才成立的冲突不参与着色）。
 */
const scopedRoads = computed<ScopedRoad[]>(() => {
  if (shiftRange.value.id === 'all') {
    return roads.value.map((road) => ({
      road,
      tone: road.tone,
      full: (road.applications ?? []).some(appIsFullWidth),
      applications: road.applications ?? [],
    }))
  }
  const out: ScopedRoad[] = []
  for (const road of roads.value) {
    const applications: OverviewApplicationVO[] = []
    const slices: ShiftSlice[] = []
    for (const item of road.applications ?? []) {
      const slice = shiftSliceOf(item)
      if (!slice) continue
      applications.push(item)
      slices.push(slice)
    }
    if (!slices.length) continue
    let conflict = false
    for (let i = 0; i < slices.length && !conflict; i += 1) {
      for (let j = i + 1; j < slices.length; j += 1) {
        if (slicesConflict(slices[i], slices[j])) {
          conflict = true
          break
        }
      }
    }
    const full = slices.some((slice) => slice.full)
    out.push({
      road,
      tone: conflict ? 'conflict' : full ? 'full' : 'half',
      full,
      applications,
    })
  }
  return out
})

/**
 * 显示范围只影响「怎么画」，不影响查询：接口仍按申请时段取全量。
 *   - 全部占道：当前班次有占道的路段 + 点位 + 气泡
 *   - 冲突占道：只留当前班次内冲突的路段，并正常显示这些路段上的点位与气泡
 *   - 仅显示道路：不画点位与气泡，只看道路着色（冲突路段也要画出来）
 *
 * 班次筛选同时作用于道路与点位：选中早 / 中 / 晚班后，当前班次没有占道的路段
 * 不再着色（隐藏）；「全天」保持后端周期级聚合口径不变。
 */
const visibleRoads = computed(() =>
  focus.value === 'conflict'
    ? scopedRoads.value.filter((item) => item.tone === 'conflict')
    : scopedRoads.value,
)

/**
 * 路段在地图上的实际着色：
 * 冲突只表示多张单在同一时段/路段撞车，不改变占道幅别本身。
 * 「全部占道 / 仅显示道路」里冲突路段不再涂紫，而是按班次内仍有效的单据的
 * 全幅 / 半幅着色（有全幅即红，否则半幅黄）；只有「冲突占道」档保留紫色。
 */
const colors = computed<Record<string, RoadTone>>(() =>
  Object.fromEntries(
    visibleRoads.value.map(({ road, tone, full }) => {
      const display: RoadTone =
        tone === 'conflict' && focus.value !== 'conflict' ? (full ? 'full' : 'half') : tone
      return [road.featureId, display]
    }),
  ),
)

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
  /** 气泡框描边色：劳务视角按单据状态区分；审批角色不传，保持统一蓝色 */
  borderColor?: string
}

/**
 * 把一组（已按当前班次筛过的）路段条目展开成地图点位与气泡。
 * 页面显示用 visibleRoads（还会受显示范围过滤），导出用 scopedRoads（只按班次），
 * 两者共用同一套点位算法、车型形状与文案，保证导出的占道信息与所选班次一致。
 */
function collectMapPoints(entries: ScopedRoad[]): MapPointItem[] {
  const out: MapPointItem[] = []
  for (const entry of entries) {
    const state = entry.road
    for (const item of entry.applications) {
      // 班次筛选：这张单在所选班次里没有任何占道时段，就连点带气泡一起不画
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
          borderColor: bubbleBorderColor(item.status),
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
          borderColor: bubbleBorderColor(item.status),
        })
      })
    }
  }
  return out
}

const mapPoints = computed<MapPointItem[]>(() =>
  showMarks.value ? collectMapPoints(visibleRoads.value) : [],
)

/**
 * 导出专用点位与气泡：只跟随「全天 / 早班 / 中班 / 晚班」的班次筛选，
 * 不受「全部占道 / 冲突占道 / 仅显示道路」显示范围影响 ——
 * 点击导出时始终导出该班次的全部占道信息。
 */
const exportPoints = computed<MapPointItem[]>(() => collectMapPoints(scopedRoads.value))

/** 导出专用道路着色：同样只按班次（冲突路段按班次内全 / 半幅着色，与「全部占道」一致） */
const exportColors = computed<Record<string, RoadTone>>(() =>
  Object.fromEntries(
    scopedRoads.value.map(({ road, tone, full }) => {
      const display: RoadTone = tone === 'conflict' ? (full ? 'full' : 'half') : tone
      return [road.featureId, display]
    }),
  ),
)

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
    borderColor: point.borderColor,
  })),
)

/** 气泡 → 单据：点气泡时按 id 找回是哪一张单 */
const bubbleApp = computed(() => new Map(mapPoints.value.map((point) => [point.id, point.appId])))

/** 冲突详情（增强信息）延后拉取：等首屏总图先渲染完，避免和总图 bundle 抢带宽与主线程 */
let detailTimer: ReturnType<typeof setTimeout> | undefined

function scheduleDayDetails(): void {
  if (detailTimer) clearTimeout(detailTimer)
  detailTimer = setTimeout(() => {
    detailTimer = undefined
    void occupy.ensureDayDetailsMany([cycle.value, nextDateISO(cycle.value)])
  }, 600)
}

/** iOS 桌面图标 → Safari 交接（?print=1）：总图加载完成后自动打开 PDF 预览，用户再点「打印」 */
let printIntentDone = false

async function loadOverview(): Promise<void> {
  const seq = ++requestSeq
  loading.value = true
  loadError.value = ''
  try {
    // 首屏一次取回总图 + 地图底图 + 字典（等价于原来的三个接口，减少两次往返）
    const bundle = await fetchOverviewBundle({
      date: cycle.value,
      startTime: SHIFT_START,
      endTime: SHIFT_END,
      // 冲突着色对所有角色开启：劳务分包查看总图时「冲突占道」档也能正常筛出冲突路段
      showConflict: true,
    })
    if (seq !== requestSeq) return
    map.applySite(bundle.site)
    meta.applyMeta(bundle.meta)
    overview.value = bundle.overview
    scheduleDayDetails()
    if (!printIntentDone && hasPrintIntent(route)) {
      printIntentDone = true
      markPrintHandoffLanding()
      clearPrintIntent(route, router.replace)
      await exportPdf()
    }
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

// 管理台更新地图后（移动端版本探测到快照变化）自动重载总图首屏数据，保持与新底图一致
let stopMapUpdated: (() => void) | null = null
onMounted(() => {
  stopMapUpdated = onMapUpdated(() => void loadOverview())
})

/**
 * 气泡框 → 审批详情：场保与片区经理都进同一个详情页（气泡、汇总、审批记录与列表入口一致），
 * 不再直接跳改单页。场保的详情页里多一个「编辑本单」入口（详情页按 actions.canEdit 显示），
 * 片区经理只读。带 `from=map` 让详情页的返回固定回总图，且现场由 overviewView 快照还原。
 */
function onBubbleClick(bubbleId: string): void {
  const appId = bubbleApp.value.get(bubbleId)
  if (!appId) return
  // 审批角色进审批详情（场保有编辑入口、片区经理只读）；劳务分包进劳务详情只读（禁止编辑）
  const path = auth.isApprover ? `/manager/app/${appId}` : `/labor/app/${appId}`
  router.push({ path, query: { from: 'map' } })
}

function pickCycle(value: string): void {
  cycle.value = value
  periodOpen.value = false
}

/**
 * 历史抽屉里正在挑选的周期起点日（草稿）。
 * 打开抽屉时：当前已在历史周期就回显它，否则默认落在最近可选的历史周期；
 * 用户可在日历里选任意过去日期，或用左右按钮逐日微调，点「确定」才真正切换。
 */
const historyDraft = ref(historyMaxDate.value)
const historyDisplayDate = computed(() => {
  const d = parseISODate(historyDraft.value)
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`
})

/** 日历当前展示的月份（该月 1 日，ISO） */
const calendarMonth = ref(`${historyDraft.value.slice(0, 7)}-01`)
const historyMaxMonth = computed(() => `${historyMaxDate.value.slice(0, 7)}-01`)
const MIN_CALENDAR_YEAR = 1970
const CALENDAR_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

const calendarYear = computed(() => Number(calendarMonth.value.slice(0, 4)))
const calendarMonthNum = computed(() => Number(calendarMonth.value.slice(5, 7)))
const yearOptions = computed(() => {
  const maxYear = Number(historyMaxDate.value.slice(0, 4))
  const out: number[] = []
  for (let year = maxYear; year >= MIN_CALENDAR_YEAR; year -= 1) out.push(year)
  return out
})
const canPrevMonth = computed(() => calendarMonth.value > `${MIN_CALENDAR_YEAR}-01-01`)
const canNextMonth = computed(() => calendarMonth.value < historyMaxMonth.value)

interface CalendarCell {
  key: string
  date: string
  day: number
  blank: boolean
  disabled: boolean
  selected: boolean
  isToday: boolean
}

/** 日历格：当前月每天一格；晚于最晚可选历史周期的日期（当前及未来时段）置灰禁用 */
const calendarCells = computed<CalendarCell[]>(() => {
  const first = parseISODate(calendarMonth.value)
  const year = first.getFullYear()
  const month = first.getMonth()
  const leading = new Date(year, month, 1).getDay()
  const total = new Date(year, month + 1, 0).getDate()
  const today = todayISO(now.value)
  const cells: CalendarCell[] = []
  const blank = (index: number): CalendarCell => ({
    key: `blank-${index}`,
    date: '',
    day: 0,
    blank: true,
    disabled: true,
    selected: false,
    isToday: false,
  })
  for (let i = 0; i < leading; i += 1) cells.push(blank(i))
  for (let day = 1; day <= total; day += 1) {
    const date = toISODate(new Date(year, month, day))
    cells.push({
      key: date,
      date,
      day,
      blank: false,
      disabled: date > historyMaxDate.value,
      selected: date === historyDraft.value,
      isToday: date === today,
    })
  }
  while (cells.length < 42) cells.push(blank(cells.length))
  return cells
})

function monthStartOf(date: string): string {
  return `${date.slice(0, 7)}-01`
}

/** 点击「历史」tab：在下方抽屉里选历史时段 */
function openHistory(): void {
  historyDraft.value = isHistoryCycle.value ? cycle.value : historyMaxDate.value
  calendarMonth.value = monthStartOf(historyDraft.value)
  periodOpen.value = true
}

function closeHistory(): void {
  periodOpen.value = false
}

/** 前一天 / 后一天微调；后一天不能越过最近可选的历史周期 */
function stepHistory(delta: number): void {
  const next = toISODate(addDays(parseISODate(historyDraft.value), delta))
  if (delta > 0 && next > historyMaxDate.value) return
  historyDraft.value = next
  calendarMonth.value = monthStartOf(next)
}

function shiftCalendarMonth(delta: number): void {
  const current = parseISODate(calendarMonth.value)
  const next = toISODate(new Date(current.getFullYear(), current.getMonth() + delta, 1))
  if (next < `${MIN_CALENDAR_YEAR}-01-01` || next > historyMaxMonth.value) return
  calendarMonth.value = next
}

function isCalendarMonthDisabled(month: number): boolean {
  return `${calendarYear.value}-${String(month).padStart(2, '0')}-01` > historyMaxMonth.value
}

function onCalendarYear(event: Event): void {
  const year = Number((event.target as HTMLSelectElement).value)
  const candidate = `${year}-${String(calendarMonthNum.value).padStart(2, '0')}-01`
  calendarMonth.value = candidate > historyMaxMonth.value ? historyMaxMonth.value : candidate
}

function onCalendarMonth(event: Event): void {
  const month = Number((event.target as HTMLSelectElement).value)
  const candidate = `${calendarYear.value}-${String(month).padStart(2, '0')}-01`
  if (candidate > historyMaxMonth.value) return
  calendarMonth.value = candidate
}

/** 日历里点某一天：仅允许历史日期（非历史日期按钮本身已禁用） */
function pickCalendarDate(cell: CalendarCell): void {
  if (cell.blank || cell.disabled) return
  historyDraft.value = cell.date
}

/** 确认所选历史周期：切换总图时段并关闭抽屉 */
function confirmHistory(): void {
  if (!isISODate(historyDraft.value) || historyDraft.value > historyMaxDate.value) {
    ui.toast(`请选择 ${monthDayText(historyMaxDate.value)} 及以前的历史日期`)
    return
  }
  cycle.value = historyDraft.value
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
 * 导出总图 PDF：版式照设计稿（标题 + 单位/联系人/申请时间 + 总图 + 图例）。
 * 导出内容只由「全天 / 早班 / 中班 / 晚班」班次决定（同「全部占道」口径）：
 * 该班次有占道的全部路段与点位气泡都会画出来，不受显示范围（冲突占道 / 仅显示道路）影响，
 * 标题与文件名也带上所选班次，便于区分每份导出件。
 */
async function exportPdf(): Promise<void> {
  if (exporting.value) return
  exporting.value = true
  try {
    // 点位与气泡复用同一套点位算法，但只按班次取全量（exportPoints），
    // 不跟随「冲突占道 / 仅显示道路」显示范围收窄，导出该班次的全部占道信息。
    const markersInPdf: OverviewMarker[] = exportPoints.value.map((point) => ({
      id: point.id,
      featureId: point.featureId,
      atM: point.atM,
      color: point.color,
      shape: point.shape,
    }))
    const notes: OverviewNote[] = exportPoints.value.map((point) => ({
      id: point.id,
      title: point.title,
      subtitle: point.subtitle,
      // 劳务视角导出件同样用气泡框颜色标识待审批 / 预审批 / 已审批，与页面一致
      borderColor: point.borderColor,
    }))
    // 只给该班次有占道的路段上色（full / half；冲突路段同「全部占道」按全 / 半幅着色），
    // tone 为 free 的路段不叠加颜色，保留底图原本的绿色。与历史详情一致：整条占道路段着色。
    const roadPaths = map.features.flatMap((feature) => {
      if (feature.type !== 'ROAD' || feature.geometry.kind !== 'polyline') return []
      const tone = exportColors.value[feature.id]
      if (!tone || tone === 'free') return []
      return [
        {
          id: feature.id,
          points: feature.geometry.points,
          lengthM: feature.geometry.lengthM ?? 0,
          color: resolveRoadColor(tone),
          band: roadBandWidth(feature.props?.width),
        },
      ]
    })
    const profile = auth.profile
    const endDay = nextDateISO(cycle.value)
    // 班次筛选也写进纸面件的标题与文件名：导出的图只含该班次的点位，不标出来会看不懂
    const shiftText = shift.value === 'all' ? '' : `（${shiftRange.value.label}）`
    const built = await buildOverviewPdf({
      period: `${shiftWindowText(cycle.value)}${shiftText}`,
      unit: profile.unit || '',
      contact: `${profile.name} ${profile.phone}`,
      baseSvg: map.baseContent,
      viewBox: map.viewBox,
      roads: roadPaths,
      roadLabels: map.roadLabels,
      markers: markersInPdf,
      notes,
      // 导出的是「全部占道」口径的图，图例固定用六类车型，与图上点位符号对应
      legend: 'device',
      // 文件名里不能出现冒号（Windows 不允许），用「18时」代替 18:00
      filename: `每日临时占道申请总图 ${monthDayText(cycle.value)}18时-${monthDayText(endDay)}18时${shiftText}.pdf`,
    })
    // 生成后进入全屏 PDF 预览：右上角「打印」、底部「保存 / 分享 PDF」
    openPdfPreview(built)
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
      <!-- 时段头：两个可选周期 tab（与新建申请页同款）+ 历史 tab（点开抽屉选历史时段） -->
      <div class="overview-head">
        <div class="overview-period-tabs apply-shift-tabs" role="tablist" aria-label="申请时段">
          <button
            v-for="item in periodTabs"
            :key="item.date"
            type="button"
            role="tab"
            :aria-selected="cycle === item.date"
            :class="{ on: cycle === item.date }"
            @click="pickCycle(item.date)"
          >
            <b>{{ item.start }}</b>
            <em>{{ item.end }}</em>
          </button>
          <button
            type="button"
            role="tab"
            class="overview-history-tab"
            :aria-selected="isHistoryCycle"
            :class="{ on: isHistoryCycle }"
            @click="openHistory"
          >
            <template v-if="isHistoryCycle">
              <b>{{ monthDayText(cycle) }} 18:00</b>
              <em>至 {{ monthDayText(nextDateISO(cycle)) }} 18:00</em>
            </template>
            <template v-else>
              <b>历史</b>
              <em>选择时段</em>
            </template>
          </button>
        </div>
        <!-- 班次筛选：申请时段下方一条分段控件，同时收窄地图上的道路着色与点位 / 气泡 -->
        <div
          class="overview-shifts shift-tabs"
          role="tablist"
          aria-label="班次筛选"
          :style="{ '--tab-count': SHIFTS.length, '--tab-index': shiftTabIndex }"
        >
          <span class="shift-indicator" aria-hidden="true"></span>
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
        <div
          class="overview-shifts overview-focus"
          role="tablist"
          aria-label="地图显示范围"
          :style="{ '--tab-count': FOCUSES.length, '--tab-index': focusTabIndex }"
        >
          <span class="shift-indicator" aria-hidden="true"></span>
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
        <!-- 劳务视角：气泡框颜色对应单据状态（审批角色不显示本栏，保持原有总图不变） -->
        <div
          v-if="isLaborView"
          class="overview-status-legend"
          role="group"
          aria-label="气泡状态颜色"
        >
          <span class="overview-status-label">气泡状态</span>
          <span
            v-for="item in STATUS_BUBBLE_LEGEND"
            :key="item.status"
            class="overview-status-item"
          >
            <i aria-hidden="true" :style="{ borderColor: item.color }"></i>{{ item.label }}
          </span>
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

        <!-- 仅显示道路：全幅 / 半幅 / 不占道（冲突路段也按全/半幅着色，因此不单列冲突色）；其余档位显示车辆图例，均读取管理台启用配置 -->
        <div
          v-if="focus === 'roads' && roadLegendItems.length"
          ref="legendEl"
          class="vehicle-legend map-legend live-legend"
        >
          <span v-for="item in roadLegendItems" :key="item.id ?? item.roadTone">
            <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
            {{ item.name }}
          </span>
        </div>
        <div
          v-else-if="focus !== 'roads' && deviceLegends.length"
          ref="legendEl"
          class="vehicle-legend map-legend live-legend device-legend"
        >
          <span v-for="item in deviceLegends" :key="item.id ?? item.vehicleType">
            <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
            {{ item.name }}
          </span>
        </div>

        <p v-if="loading" class="map-hint map-loading" role="status">正在加载总图…</p>
      </div>
    </div>

    <!-- 历史时段：点击「历史」tab 后弹出的抽屉，时段预览 + 日历（非历史日期置灰禁用） + 确定 -->
    <BottomSheet :open="periodOpen" title="选择历史时段" @close="closeHistory">
      <div class="history-pick">
        <div class="history-preview">
          <span>已选历史时段</span>
          <b>
            {{ monthDayText(historyDraft) }} 18:00
            <i>至</i>
            {{ monthDayText(nextDateISO(historyDraft)) }} 18:00
          </b>
        </div>

        <div class="history-day-nav">
          <button type="button" class="history-step" aria-label="前一天" @click="stepHistory(-1)">
            <AppIcon name="back" :size="20" />
          </button>
          <div class="history-date-field" aria-live="polite">
            <AppIcon name="calendar" :size="18" />
            <span>{{ historyDisplayDate }}</span>
          </div>
          <button
            type="button"
            class="history-step"
            aria-label="后一天"
            :disabled="historyDraft >= historyMaxDate"
            @click="stepHistory(1)"
          >
            <AppIcon name="chevron" :size="20" />
          </button>
        </div>

        <div class="history-calendar" role="group" aria-label="选择历史日期">
          <div class="history-cal-head">
            <button
              type="button"
              class="history-cal-nav"
              aria-label="上个月"
              :disabled="!canPrevMonth"
              @click="shiftCalendarMonth(-1)"
            >
              <AppIcon name="back" :size="18" />
            </button>
            <div class="history-cal-title">
              <select :value="calendarYear" aria-label="年份" @change="onCalendarYear">
                <option v-for="year in yearOptions" :key="year" :value="year">{{ year }}年</option>
              </select>
              <select :value="calendarMonthNum" aria-label="月份" @change="onCalendarMonth">
                <option
                  v-for="month in 12"
                  :key="month"
                  :value="month"
                  :disabled="isCalendarMonthDisabled(month)"
                >
                  {{ month }}月
                </option>
              </select>
            </div>
            <button
              type="button"
              class="history-cal-nav"
              aria-label="下个月"
              :disabled="!canNextMonth"
              @click="shiftCalendarMonth(1)"
            >
              <AppIcon name="chevron" :size="18" />
            </button>
          </div>

          <div class="history-cal-week" aria-hidden="true">
            <span v-for="weekday in CALENDAR_WEEKDAYS" :key="weekday">{{ weekday }}</span>
          </div>

          <div class="history-cal-grid">
            <template v-for="cell in calendarCells" :key="cell.key">
              <span v-if="cell.blank" class="history-cal-cell is-blank" aria-hidden="true"></span>
              <button
                v-else
                type="button"
                class="history-cal-cell"
                :class="{ selected: cell.selected, today: cell.isToday }"
                :disabled="cell.disabled"
                :aria-pressed="cell.selected"
                :aria-label="`${monthDayText(cell.date)}${cell.disabled ? '（非历史时段）' : ''}`"
                @click="pickCalendarDate(cell)"
              >
                {{ cell.day }}
              </button>
            </template>
          </div>
        </div>

        <p class="history-date-hint">
          灰色日期为当前及未来时段，不可选；最晚可选 {{ monthDayText(historyMaxDate) }}
        </p>

        <div class="action-row history-actions">
          <button type="button" class="btn ghost" @click="closeHistory">取消</button>
          <button type="button" class="btn primary" @click="confirmHistory">确定</button>
        </div>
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
