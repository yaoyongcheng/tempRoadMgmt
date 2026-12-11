<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import type { RoadTone } from '@/types'
import { DEVICE_COLORS, ROAD_HEX } from '@/types'
import { useAuthStore } from '@/stores/auth'
import { useMapStore } from '@/stores/map'
import { useOccupyStore } from '@/stores/occupy'
import { useOverviewViewStore } from '@/stores/overviewView'
import { useUiStore } from '@/stores/ui'
import { ApiError } from '@/api/http'
import { fetchOverview } from '@/api/service'
import type { OverviewVO } from '@/api/vo'
import {
  addDays,
  earliestShiftDate,
  isCurrentShift,
  nextDateISO,
  parseISODate,
  shiftRangeText,
  shiftWindowText,
  todayISO,
  toISODate,
} from '@/utils/time'
import { bubbleHeadline, stopTitle } from '@/utils/occupyView'
import { exportOverviewPdf, type OverviewNote, type OverviewMarker } from '@/utils/shareMap'
import { roadBandWidth } from '@/utils/roadBand'
import AppShell from '@/components/shell/AppShell.vue'
import SiteMapView from '@/components/map/SiteMapView.vue'
import type { MapViewState } from '@/components/map/types'
import BottomSheet from '@/components/ui/BottomSheet.vue'

type Focus = 'all' | 'conflict' | 'roads'

/** 设计稿右上角「筛选」菜单的三档 */
const FOCUSES: { id: Focus; label: string }[] = [
  { id: 'all', label: '全部占道信息' },
  { id: 'conflict', label: '冲突占道信息' },
  { id: 'roads', label: '仅显示道路' },
]

/**
 * 申请时段恒为「某日 18:00 → 次日 18:00」的周期。
 * 查询直接把起止钟点都给 18:00，后端按跨日窗口解释（core.PeriodWindow）。
 */
const SHIFT_START = '18:00'
const SHIFT_END = '18:00'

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
/** 地图筛选项与浮层 */
const focusOpen = ref(false)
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
/** 地图缩放与中心位置：交给 SiteMapView 挂载时还原 */
const initialView = ref<MapViewState | null>(snapshot?.view ?? null)
/** SiteMapView 上报的最新视图，卸载时写回现场 */
let currentView: MapViewState | null = initialView.value

function pickFocus(value?: string): Focus {
  return FOCUSES.some((item) => item.id === value) ? (value as Focus) : 'all'
}

const mapRef = ref<{ getView?: () => MapViewState } | null>(null)

function onViewChange(view: MapViewState): void {
  currentView = view
}

/**
 * 记现场：时段、筛选档、地图视图。在组件卸载前落盘（点气泡进详情、切底栏都走这里），
 * 地图视图再向 SiteMapView 取一次精确值 —— 节流上报可能落后于最后一次手势。
 */
function saveSnapshot(): void {
  overviewView.save({
    cycle: cycle.value,
    focus: focus.value,
    view: mapRef.value?.getView?.() ?? currentView,
  })
}

onBeforeUnmount(saveSnapshot)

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
 * 本时段待审批张数 = 片区经理环节（pending）+ 场保环节（sitePending）。
 * 总图只画预审批 / 已审批的点位，这两个数只用来判断「一键审批」有没有活可干。
 */
const pendingCount = computed(() => (summary.value.pending ?? 0) + (summary.value.sitePending ?? 0))

/**
 * 筛选只影响「怎么画」，不影响查询：接口仍按申请时段取全量，
 * 冲突档只留冲突路段，仅道路档不画点位与气泡。
 */
const visibleRoads = computed(() =>
  focus.value === 'conflict' ? roads.value.filter((item) => item.tone === 'conflict') : roads.value,
)

const colors = computed<Record<string, RoadTone>>(() =>
  Object.fromEntries(visibleRoads.value.map((road) => [road.featureId, road.tone])),
)

/** 仅显示道路：点位与气泡一起收掉，只看底色 */
const showMarks = computed(() => focus.value !== 'roads')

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
  title: string
  subtitle: string
}

const mapPoints = computed<MapPointItem[]>(() => {
  if (!showMarks.value) return []
  const out: MapPointItem[] = []
  for (const state of visibleRoads.value) {
    for (const item of state.applications) {
      const lo = Math.min(item.startM ?? 0, item.endM ?? 0)
      const hi = Math.max(item.startM ?? 0, item.endM ?? 0)
      const mid = Math.round((lo + hi) / 2)
      const stops = item.stops ?? []
      if (!stops.length) {
        // 这条路段没绑车辆：与详情页「路段占道」兜底一致，中点摆一个灰点
        const [start = '18:00', end = '18:00'] = item.time.split('-')
        out.push({
          id: `${item.id}-${state.featureId}-road`,
          appId: String(item.id),
          featureId: state.featureId,
          atM: mid,
          color: '#6B7785',
          title: bubbleHeadline(item.applicantUnit, '路段占道'),
          subtitle: shiftRangeText(start, end, cycle.value),
        })
        continue
      }
      stops.forEach((stop, index) => {
        const atM = Math.round(Math.min(hi, Math.max(lo, stop.atM ?? mid)))
        out.push({
          id: `${item.id}-${state.featureId}-${index}`,
          appId: String(item.id),
          featureId: state.featureId,
          atM,
          color: DEVICE_COLORS[stop.type] || '#6B7785',
          title: bubbleHeadline(
            item.applicantUnit,
            stopTitle({ type: stop.type, count: stop.count, occupyType: stop.occupyType }),
          ),
          subtitle: shiftRangeText(stop.startTime, stop.endTime, cycle.value),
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
  })),
)

/**
 * 气泡显示口径：
 *   全部占道信息 —— 所有点位的气泡一起铺出来（设计稿要求一眼看全）
 *   冲突占道信息 —— 只画冲突路段上的气泡
 *   仅显示道路 —— 不画点位也不画气泡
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

function openDetail(id: string): void {
  router.push(`/manager/app/${id}`)
}

/**
 * 气泡框（与审批详情同一套「车辆 · 幅别 · 时间」气泡）：场保点了直接进「改单」页，
 * 且只放开占道位置 / 申请原因 / 安全措施三项（编辑页按 scope=map 收口）；
 * 片区经理只能看详情，不给任何编辑入口。
 *
 * 总图不再响应「点道路」：没有路段选中、着色说明与详情抽屉，信息全在气泡里。
 */
function onBubbleClick(bubbleId: string): void {
  const appId = bubbleApp.value.get(bubbleId)
  if (!appId) return
  if (canEdit.value) {
    router.push({ path: `/manager/edit/${appId}`, query: { scope: 'map' } })
    return
  }
  openDetail(appId)
}

function pickCycle(value: string): void {
  cycle.value = value
  periodOpen.value = false
}

/** 一键审批：把当前周期的待审批单据一次批完（片区经理环节由场保部一并落记录） */
function openApprove(): void {
  if (!canEdit.value) return
  if (!pendingCount.value) {
    ui.toast('本时段没有待审批申请')
    return
  }
  approveOpen.value = true
}

async function confirmApprove(): Promise<void> {
  if (approving.value) return
  approving.value = true
  try {
    const approved = await occupy.approveBatch(cycle.value, SHIFT_START, SHIFT_END)
    approveOpen.value = false
    ui.toast(approved ? `已审批 ${approved} 张申请` : '没有可审批的申请')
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
    const markersInPdf: OverviewMarker[] = []
    const notes: OverviewNote[] = []
    for (const state of visibleRoads.value) {
      for (const item of state.applications) {
        const id = `${item.id}-${state.featureId}`
        const startM = item.startM ?? 0
        const endM = item.endM ?? 0
        markersInPdf.push({
          id,
          featureId: state.featureId,
          atM: Math.round((startM + endM) / 2),
          color: ROAD_HEX[state.tone] || '#0F3D91',
        })
        notes.push({
          id,
          title: `${item.applicantUnit} ${item.occupyText}`,
          detail: `${item.vehicles.join('、') || '无车辆'} · ${item.time}`,
        })
      }
    }
    const roadPaths = map.features.flatMap((feature) => {
      if (feature.type !== 'ROAD' || feature.geometry.kind !== 'polyline') return []
      const tone = colors.value[feature.id]
      const color =
        tone === 'full'
          ? ROAD_HEX.full
          : tone === 'half'
            ? ROAD_HEX.half
            : tone === 'conflict'
              ? ROAD_HEX.conflict
              : ROAD_HEX.free
      return [
        {
          id: feature.id,
          points: feature.geometry.points,
          lengthM: feature.geometry.lengthM ?? 0,
          color,
          band: roadBandWidth(feature.props?.width),
        },
      ]
    })
    const profile = auth.profile
    const endDay = nextDateISO(cycle.value)
    const result = await exportOverviewPdf({
      period: shiftWindowText(cycle.value),
      unit: profile.unit || '',
      contact: `${profile.name} ${profile.phone}`,
      baseSvg: map.baseContent,
      viewBox: map.viewBox,
      roads: roadPaths,
      roadLabels: map.roadLabels,
      markers: showMarks.value ? markersInPdf : [],
      notes: showMarks.value ? notes : [],
      // 文件名里不能出现冒号（Windows 不允许），用「18时」代替 18:00
      filename: `每日临时占道申请总图 ${monthDayText(cycle.value)}18时-${monthDayText(endDay)}18时.pdf`,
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
          :initial-view="initialView"
          reset-align="left-top"
          @bubble-click="onBubbleClick"
          @view-change="onViewChange"
        />

        <!-- 右上角筛选：与实时地图的「占道信息」按钮同一位置、同一外观 -->
        <div class="map-filter">
          <button
            type="button"
            class="live-pin"
            :class="{ on: focus !== 'all' || focusOpen }"
            :aria-expanded="focusOpen"
            @click="focusOpen = !focusOpen"
          >
            筛选
          </button>
          <div v-if="focusOpen" class="map-filter-menu" role="menu">
            <button
              v-for="item in FOCUSES"
              :key="item.id"
              type="button"
              role="menuitemradio"
              :aria-checked="focus === item.id"
              :class="{ on: focus === item.id }"
              @click="
                focus = item.id;
                focusOpen = false
              "
            >
              {{ item.label }}
            </button>
          </div>
        </div>

        <div class="vehicle-legend map-legend live-legend">
          <span><i :style="{ background: ROAD_HEX.full }" />全幅</span>
          <span><i :style="{ background: ROAD_HEX.half }" />半幅</span>
          <span><i :style="{ background: ROAD_HEX.free }" />不占道</span>
          <span><i :style="{ background: ROAD_HEX.conflict }" />占道冲突</span>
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

    <BottomSheet :open="approveOpen" title="确认一键审批" @close="approveOpen = false">
      <p>
        本时段有 {{ pendingCount }} 张待审批申请<span v-if="summary.pending"
          >（其中 {{ summary.pending }} 张还在片区经理环节）</span
        >。确认后，片区经理和场保部两个节点都会记为通过。
      </p>
      <p class="hint">只影响 {{ periodTitle }} 这个时段的单据。</p>
      <button type="button" class="btn primary block" :disabled="approving" @click="confirmApprove">
        {{ approving ? '审批中…' : '确认审批' }}
      </button>
    </BottomSheet>

    <template #right>
      <button type="button" class="topbar-btn" :disabled="exporting" @click="exportPdf">
        {{ exporting ? '导出中' : '导出' }}
      </button>
    </template>
  </AppShell>
</template>
