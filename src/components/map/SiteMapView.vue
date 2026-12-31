<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowRef, watch } from 'vue'
import type { LegendShape, MapFeature, RoadTone } from '@/types'
import { useMapStore } from '@/stores/map'
import { distanceToPolyline, pointAlong, polylineLength, polylineMid, ratioAtPoint, sliceByMeters, trimEnds } from '@/utils/geometry'
import { layoutBubbles, leaderOf, type BubbleRect, type BubbleSpec } from '@/utils/bubbleLayout'
import { bubbleTailGeo, type BubbleTailGeo } from '@/utils/bubbleTail'
import { DEVICE_MARKER_OUTLINE_RATIO, deviceMarkerWidth, roadBandWidth } from '@/utils/roadBand'
import { bubbleParts, type BubbleTextPart } from '@/utils/bubbleText'
import { roadLegends, resolveRoadColor, vehicleLegends } from '@/utils/mapLegends'
import { customLegendShapePoints, isCustomLegendShape } from '@/utils/legendShapes'
import DeviceShapeGlyph from './DeviceShapeGlyph.vue'
import type { MapBubble, MapSlice, MapViewState } from './types'

const props = withDefaults(
  defineProps<{
    colorMap?: Record<string, RoadTone>
    /**
     * 指定路段的高亮色（featureId → 十六进制色）。
     *
     * 详情页用它给每条路段上「和导出 PDF 一样的颜色」：PDF 里路段颜色按
     * segments 顺序取自 ROAD_PALETTE（见 roadColorsFor），页面上若统一涂蓝，
     * 同一张单在两个地方就是两套配色。传了颜色的路段优先按这里的颜色画。
     */
    roadColors?: Record<string, string>
    selectedIds?: string[]
    conflictIds?: string[]
    primaryIds?: string[]
    dashedIds?: string[]
    showDashed?: boolean
    slices?: MapSlice[]
    badges?: { featureId: string; text: string; color?: string }[]
    bubbles?: MapBubble[]
    /** 气泡右下角的操作提示（总图用来提示「点气泡看详情」） */
    bubbleHint?: string
    /**
     * 点位气泡文字统一黑色：去掉按车型着色，标题与副标题全部黑色。
     * 外框在所有地图上都统一为蓝色（见 app.css），这里不再随车型变色。
     * 实时地图使用。
     */
    bubbleMono?: boolean
    /**
     * 车辆点位：沿路段里程定位，可拖动调整。
     * minM / maxM 限定可拖动的里程区间（默认整条路；调用方按整条高亮路段传入）。
     */
    markers?: {
      id: string
      featureId: string
      atM: number
      color: string
      /** 点位形状：不传按圆点画；内置形状按车型画 □ / ○ / ◇ / △ / ☆ / ◎，另支持自定义形状 poly:N / star:N */
      shape?: LegendShape
      /** 点位角标（如序号 1、2），只做展示，不参与命中 */
      label?: string
      minM?: number
      maxM?: number
    }[]
    /** 点位能否拖动：详情页只看不改，关掉后按在点位上依然是平移地图 */
    markerDraggable?: boolean
    /**
     * 当前选中的点位：画一圈高亮环表示「卡片正在显示这个点」。
     * 由页面持有（点位 → 卡片联动），组件只负责画，不自己记住选中态。
     */
    activeMarkerId?: string
    /**
     * 锁定点选：屏蔽「点路段」「点气泡」，只保留拖动点位、平移地图、缩放。
     * 选段页全屏时用，避免看着气泡时误点又加进一条路段。
     */
    tapLocked?: boolean
    /**
     * 跟着车辆点位走的气泡（选段页全屏时用）：位置由点位屏幕坐标现算，
     * 点位拖动时气泡实时跟随，并按避让规则自动选边。
     */
    pointBubbles?: {
      id: string
      color: string
      title: string
      subtitle: string
      /** 气泡框描边色（按单据状态区分）：不传时沿用默认统一蓝色 */
      borderColor?: string
    }[]
    interactive?: boolean
    showLegend?: boolean
    showConflictLegend?: boolean
    showZoom?: boolean
    /** 缩放后左下角的「全图」按钮：页面自己提供了复位入口时可关掉，避免两个复位按钮并存 */
    showReset?: boolean
    /**
     * 复位按钮位置：设计稿详情页放在左上角并常显（`left-top`），
     * 选段页等沿用左下角、只在缩放过之后出现（`left-bottom`）。
     */
    resetAlign?: 'left-bottom' | 'left-top'
    /**
     * 初始视图（缩放 + 平移）：占道总图从详情页返回时用它把地图还原到离开前的样子。
     * 不传就是默认全景（x=0,y=0,s=1）。底图异步到位后（viewBox 变化）会再按它还原一次，
     * 避免「先到位的空底图把视图重置掉」。
     */
    initialView?: MapViewState | null
    /**
     * 置灰（当前不可选）的道路：如选段页已选占道区域后，区域外的道路盖一层浅灰。
     * 只影响绘制，点击命中仍会回传 featureId，由页面按区域规则提示不可选。
     */
    mutedIds?: string[]
    /**
     * 片区边界叠加层（管理台「划片区管理」用）：按地图坐标绘制多边形边界与区域字母标记。
     * 只作可视化，不参与路段的点击命中。
     */
    regions?: {
      id: string
      label: string
      color: string
      points: [number, number][]
      /** 区域字母标记位置（地图坐标）；不传取多边形质心 */
      labelX?: number
      labelY?: number
    }[]
    /**
     * 划片区管理「分段截取」模式：高亮待分段道路并显示可拖动的断点。
     * ratio 为断点沿道路的长度比例（0~1），拖动断点 / 按住该道路拖动时沿道路实时更新并回传 splitMove。
     */
    splitRoad?: {
      featureId: string
      ratio: number
      /** 断点前半段颜色 */
      beforeColor: string
      /** 断点后半段颜色 */
      afterColor: string
    } | null
    /**
     * 地图底部被页面浮层（如总图图例）占掉的高度（屏幕像素）。
     * 气泡排版会把这块让出来，避免气泡落在图例下面被压住文字；
     * 气泡始终限制在地图区域内排版，边缘处允许被地图边框裁切，绝不压到地图外的页面按钮。
     */
    bottomInset?: number
    /**
     * 地图内容排版用的固定视口高度（px），0 = 跟随容器高度。
     *
     * 选道页抽屉收起时地图窗口会向下长开占满抽屉上方区域，但地图内容
     * （底图、标注、点位、气泡）必须按首屏高度排版：位置、比例都不随抽屉移动。
     * 这里只冻住排版高度，DOM 高度仍随地图窗口变化，交互区域随之变大。
     */
    layoutHeight?: number
    /**
     * 地图窗口长开后允许拖动覆盖的最大高度（px），0 = 用当前排版高度。
     * 抽屉收起后地图窗口占满抽屉上方区域：1 倍时地图可在这段多出来的高度里拖动，
     * 放大后平移也按整个窗口范围限位，不会拖出空白。
     */
    panHeight?: number
  }>(),
  {
    selectedIds: () => [],
    conflictIds: () => [],
    primaryIds: () => [],
    dashedIds: () => [],
    showDashed: true,
    slices: () => [],
    badges: () => [],
    bubbles: () => [],
    markers: () => [],
    mutedIds: () => [],
    regions: () => [],
    splitRoad: null,
    pointBubbles: () => [],
    markerDraggable: true,
    tapLocked: false,
    activeMarkerId: '',
    bubbleHint: '',
    bubbleMono: false,
    interactive: true,
    showLegend: false,
    showConflictLegend: true,
    showZoom: false,
    showReset: true,
    resetAlign: 'left-bottom',
    initialView: null,
    bottomInset: 0,
    layoutHeight: 0,
    panHeight: 0,
  },
)

const emit = defineEmits<{
  /** 点中道路：id 为道路 / 路段 featureId，point 为点击位置（与 roads 几何同一坐标系） */
  roadClick: [id: string, point: { x: number; y: number }]
  /** 分段截取模式：拖动断点后回传新的断点位置（沿道路的长度比例 0~1） */
  splitMove: [ratio: number]
  bubbleClick: [id: string]
  markerMove: [id: string, atM: number]
  /**
   * 按/点在某个点位上：页面据此把下方卡片切到该点所属的路段与车辆。
   * 按下即触发（不等抬手），手指一落卡片就跟着换，联动没有延迟。
   */
  markerPick: [id: string, featureId: string]
  /**
   * 用户主动操作了地图：点空白（tap）/ 缩放（zoom）/ 平移（pan）。
   * 页面据此把下方信息面板收下去，把高度让给地图（对齐高德地图的习惯）。
   */
  userAct: [kind: 'tap' | 'zoom' | 'pan']
  /**
   * 视图（缩放级别 + 中心位置）变了。
   * 占道总图据此记住现场：从详情页返回时按这个值把地图还原。
   * 拖动 / 惯性每帧都在改 tf，所以这里节流上报（见 scheduleViewEmit）。
   */
  viewChange: [view: MapViewState]
}>()

/**
 * 操作通知的节流：缩放与平移每帧都在动，父页面只需要知道「用户在操作」，
 * 150ms 内只发一次，避免收起动画被反复重置。
 */
let actAt = 0
function emitUserAct(kind: 'tap' | 'zoom' | 'pan'): void {
  if (kind === 'tap') {
    emit('userAct', kind)
    return
  }
  const now = performance.now()
  if (now - actAt < 150) return
  actAt = now
  emit('userAct', kind)
}

const map = useMapStore()
const viewport = ref<HTMLDivElement | null>(null)
let resizeObserver: ResizeObserver | null = null
/** 容器尺寸同步（含 iOS 地址栏收起后的重排），卸载时置空 */
let syncViewport: (() => void) | null = null
let viewportListener: (() => void) | null = null
const svgRef = ref<SVGSVGElement | null>(null)

const tf = reactive({ x: 0, y: 0, s: 1 })
/**
 * 气泡排版用的「冻结视图」：只在地图数据 / 视口尺寸 / 气泡规格变化时按当前视图重排一次。
 *
 * 平移与缩放过程中不重跑全局排布：每个气泡保持相对自己锚点的固定偏移，
 * 位置 = 冻结偏移 + 最新锚点屏幕坐标，因此随地图整体平滑移动 / 缩放，不会在离散候选位之间抖动；
 * 屏幕外的点位也提前生成气泡并随地图平移进入视野，不会出现「看到点位却没有气泡」。
 */
const layoutTf = shallowRef({ x: tf.x, y: tf.y, s: tf.s })
/**
 * 缩放停手后的平滑重排过渡：
 * 手势过程中气泡只按「固定偏移 + 实时锚点」跟随点位（纯平移不重排），缩放停手后再以当前视图
 * 重排一次，并用缓动把每个气泡从旧偏移滑到新偏移（时长按最大位移自适应），避免直接跳变造成抖动。
 */
interface SettleState {
  bubbleFrom: Map<string, [number, number]>
  pinFrom: Map<string, [number, number]>
}
const settle = shallowRef<SettleState | null>(null)
/** 本次重排的偏好：上次每个气泡相对锚点的偏移（让新排版尽量留在原位） */
const layoutPrior = shallowRef<{ bubble: Map<string, [number, number]>; pin: Map<string, [number, number]> } | null>(null)
/** 过渡进度 0~1（线性时间，取值时做 easeInOutCubic） */
const settleT = ref(1)
let settleRaf = 0
let settleStart = 0
let zoomSettleTimer = 0
const SETTLE_MIN_MS = 220
const SETTLE_MAX_MS = 440
const ZOOM_SETTLE_DELAY = 140

function settleEase(): number {
  if (!settle.value) return 1
  const p = Math.min(1, Math.max(0, settleT.value))
  // easeInOutCubic：起止都平缓，位移大时也不会出现开头猛冲的观感
  return p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2
}

function stopSettle(): void {
  if (settleRaf) cancelAnimationFrame(settleRaf)
  settleRaf = 0
  settle.value = null
  settleT.value = 1
}

function startSettle(
  bubbleFrom: Map<string, [number, number]>,
  pinFrom: Map<string, [number, number]>,
  duration = SETTLE_MIN_MS,
): void {
  if (settleRaf) cancelAnimationFrame(settleRaf)
  settle.value = { bubbleFrom, pinFrom }
  settleT.value = 0
  settleStart = performance.now()
  const step = (now: number): void => {
    const p = Math.min(1, Math.max(0, (now - settleStart) / duration))
    settleT.value = p
    if (p < 1) {
      settleRaf = requestAnimationFrame(step)
      return
    }
    settleRaf = 0
    // 过渡结束清掉快照：此后直接使用新排版偏移（此时两者已重合，不会跳）
    settle.value = null
    settleT.value = 1
  }
  settleRaf = requestAnimationFrame(step)
}

/** 气泡当前显示偏移（相对锚点）：过渡中取插值，静止时就是冻结排版偏移 */
function bubbleOffsetNow(entry: BubbleLayoutEntry): [number, number] {
  const dx = entry.x - entry.anchorX
  const dy = entry.y - entry.anchorY
  const from = settle.value?.bubbleFrom.get(entry.view.key)
  if (!from) return [dx, dy]
  const p = settleEase()
  return [from[0] + (dx - from[0]) * p, from[1] + (dy - from[1]) * p]
}

function pinOffsetNow(entry: PinLayoutEntry): [number, number] {
  const dx = entry.x - entry.anchorX
  const dy = entry.y - entry.anchorY
  const from = settle.value?.pinFrom.get(entry.id)
  if (!from) return [dx, dy]
  const p = settleEase()
  return [from[0] + (dx - from[0]) * p, from[1] + (dy - from[1]) * p]
}

/** 立即按当前视图重排（初始挂载、数据 / 视口尺寸变化时用；手势过程中不调用） */
function relayoutNow(): void {
  if (zoomSettleTimer) {
    clearTimeout(zoomSettleTimer)
    zoomSettleTimer = 0
  }
  stopSettle()
  layoutPrior.value = null
  layoutTf.value = { x: tf.x, y: tf.y, s: tf.s }
}

/** 缩放停手：以当前视图重排（尽量留在原位），并从当前显示的偏移平滑过渡到新偏移 */
function relayoutSmooth(): void {
  if (Math.abs(tf.s - layoutTf.value.s) < 1e-4) return
  const bubbleFrom = new Map<string, [number, number]>()
  for (const entry of bubbleLayout.value.entries) {
    bubbleFrom.set(entry.view.key, bubbleOffsetNow(entry))
  }
  const pinFrom = new Map<string, [number, number]>()
  for (const entry of pinBubbleLayout.value.entries) {
    pinFrom.set(entry.id, pinOffsetNow(entry))
  }
  layoutPrior.value = { bubble: bubbleFrom, pin: pinFrom }
  layoutTf.value = { x: tf.x, y: tf.y, s: tf.s }
  // 按最大位移定过渡时长：挪得越多走得越缓，避免长距离瞬移感
  let maxMove = 0
  const track = (
    id: string,
    from: Map<string, [number, number]>,
    entry: { x: number; y: number; anchorX: number; anchorY: number },
  ): void => {
    const old = from.get(id)
    if (!old) return
    maxMove = Math.max(
      maxMove,
      Math.hypot(entry.x - entry.anchorX - old[0], entry.y - entry.anchorY - old[1]),
    )
  }
  for (const entry of bubbleLayout.value.entries) track(entry.view.key, bubbleFrom, entry)
  for (const entry of pinBubbleLayout.value.entries) track(entry.id, pinFrom, entry)
  const duration = Math.min(SETTLE_MAX_MS, Math.max(SETTLE_MIN_MS, SETTLE_MIN_MS + maxMove))
  startSettle(bubbleFrom, pinFrom, duration)
}
/** 底图与要素两层共用同一个变换，保证图形与命中判定同源 */
const mapTransform = computed(() => `translate(${tf.x}px, ${tf.y}px) scale(${tf.s})`)
/** 视口内满铺：容器可向下长开，底图 / 要素两层按锁定高度排版（--map-layout-h） */
const viewportStyle = computed<Record<string, string>>(() => {
  const style: Record<string, string> = { aspectRatio: `${viewBoxSize.value.w} / ${viewBoxSize.value.h}` }
  if (props.layoutHeight > 0) style['--map-layout-h'] = `${Math.round(props.layoutHeight)}px`
  return style
})
const dragging = ref(false)
/** 视口像素尺寸，ResizeObserver 维护；缩放锚点与拖拽边界都以它为基准 */
const viewportBox = reactive({ w: 320, h: 320 })
const pointers = new Map<number, { x: number; y: number }>()
const gesture = {
  lastDist: 0,
  lastMid: null as { x: number; y: number } | null,
  /** 手势开始时的视口矩形，捏合缩放要换算成视口内坐标 */
  rect: null as DOMRect | null,
  moved: false,
  startX: 0,
  startY: 0,
  pointerType: 'mouse',
  lastTapAt: 0,
  lastTapX: 0,
  lastTapY: 0,
  /** 上一次抬起是否命中了路段/气泡：命中后不把第二次点击当成双击缩放 */
  lastTapHit: false,
  /** 正在拖动的车辆点位（拖动期间不平移地图） */
  marker: null as { id: string; featureId: string } | null,
  /** 正在拖动分段截取断点（拖动期间不平移地图） */
  split: false,
  /** 本次手势对应的外层滚动容器：地图顶到边界后，剩余位移交给它 */
  scroller: null as HTMLElement | null,
}

/**
 * 双指捏合状态（走触摸事件，不走 Pointer Events）。
 *
 * iOS 18 Safari 上「偶发捏合不缩放」是三层原因叠出来的：
 *
 * 1. Safari 判断一次手势时看的是**触点所在的元素**的 touch-action。气泡（.pin-bubble）
 *    不再拦截指针事件、继承地图的 touch-action:none（见 base.css），手指落在气泡上
 *    再放第二指同样算地图手势；早期气泡设 pointer-events:auto 而自身 touch-action
 *    还是 auto 时，Safari 会把这次双指当成页面缩放，随即对页面发 pointercancel，
 *    地图的捏合当场断掉——表现成「有时能缩、有时只平移」。同理 CSS 已把
 *    .map-viewport 整个子树统一成 touch-action:none。
 * 2. iOS 一直忽略 user-scalable=no（无障碍策略），页面本身仍可被双指放大；只靠
 *    touch-action 在个别版本上仍会被系统手势抢先。所以这里用非被动的 touchstart /
 *    touchmove 在多指时 preventDefault，并拦掉 WebKit 私有的 gesturestart，
 *    双指根本不会升级成页面缩放。
 * 3. iOS 的隐式指针捕获会让第二根手指的 pointermove 时有时无，pointers 里凑不齐两个
 *    指针就捏不动。所以捏合改用触摸事件直接算，Pointer Events 只管单指平移和拖点位。
 */
const touchPinch = {
  active: false,
  dist: 0,
  mid: { x: 0, y: 0 },
  rect: null as DOMRect | null,
}

/**
 * 手指按下的抖动容忍半径（px）。
 *
 * 原来统一用「曼哈顿距离 > 8」判成拖拽，手机上按得再稳也会带 5~10px 抖动，
 * 于是很多点击被当成拖动吞掉——表现就是「点道路没反应」。按欧氏距离放宽，
 * 触摸/手写笔 12px，鼠标 6px。
 */
function tapSlop(): number {
  return gesture.pointerType === 'mouse' ? 6 : 12
}
const velocity = { x: 0, y: 0 }

/** 图例：读取 /api/meta 下发的启用配置（与实时地图 / 总图动态同步） */
const legendRoads = computed(() => roadLegends(props.showConflictLegend))
const legendVehicles = computed(() => vehicleLegends())

const roads = computed(() => map.roads)

/** 全量路网折线（含未着色路段）：判断高亮端点是否位于路口，避免交叉处露出底图绿色 */
const roadNetwork = computed(() =>
  roads.value.flatMap((road) =>
    road.geometry.kind === 'polyline'
      ? [{ id: road.id, points: road.geometry.points, band: bandWidth(road) }]
      : [],
  ),
)

/** 当前视口尺寸：底图由后端按 1.4 取景输出（400×286），这里只读不写死，换版本也不怕 */
const viewBoxValue = computed(() => {
  const parts = map.viewBox.trim().split(/[\s,]+/).map(Number)
  const x = Number.isFinite(parts[0]) ? parts[0] : 0
  const y = Number.isFinite(parts[1]) ? parts[1] : 0
  const w = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const h = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 520
  return { x, y, w, h }
})

const viewBoxSize = computed(() => ({ w: viewBoxValue.value.w, h: viewBoxValue.value.h }))

/** 用户是否已自己平移/缩放过地图（抽屉升降不算）：只有用户动过视图，气泡才按长开后的窗口排版 */
const viewUserMoved = computed(() => tf.x !== 0 || tf.y !== 0 || Math.abs(tf.s - 1) > 0.0005)

/** 平移可用高度：指定 panHeight 时覆盖整个长开窗口，否则就是排版高度 */
function panViewH(): number {
  const base = viewportBox.h > 0 ? viewportBox.h : viewBoxSize.value.h
  return Math.max(base, props.panHeight > 0 ? props.panHeight : base)
}

/** 点位气泡排版用的可视高度：抽屉移动时锁定首屏高度，用户拖动/缩放后才用长开后的窗口高度 */
const bubbleVh = computed(() => {
  const base = viewportBox.h > 0 ? viewportBox.h : viewBoxSize.value.h
  if (props.layoutHeight > 0 && viewUserMoved.value) return Math.max(base, panViewH())
  return base
})

/** 视口尺寸比：底图统一按 400 宽设计，字号 / 角标都以此换算，屏幕越大字越清楚 */
const unit = computed(() => viewBoxSize.value.w / 400)

/**
 * 底图道路带宽度（视口单位），与后端 MapProjector 画的绿带逐像素对齐。
 *
 * 所有叠在路面上的高亮——占道色块、选中蓝线、冲突红虚线——线宽都取「路带完整宽度」
 * （见 roadBand.ts），正好等于底图那条绿带的宽度，并且与底图同样用整条折线 + 圆头圆角，
 * 从端点到弯道拐角都逐点重合，完全盖住底图绿带；既不会宽出一圈压掉两侧底图，
 * 也不会因内缩/平头而在路口、弯道外角露出绿色。
 */
function bandWidth(road: MapFeature): number {
  return roadBandWidth(road.props?.width) * unit.value
}

/** 已经有占道色块（slices）的路段，色块本身就是高亮，不必再铺一层蓝/红描边 */
const sliceIds = computed(() => new Set(props.slices.map((item) => item.featureId)))

/**
 * 只有「需要着色」的路才画在底图上层：
 * 不占道的路交给底图自己的浅绿路网，避免整片深绿条糊住厂区。
 *
 * 线宽一律等于路带宽度：主路 4 / 支路 2.4 个图幅单位。
 * 颜色分工不变——主选/选中蓝、冲突红、全半幅色，只把线宽收回到绿道宽度。
 */
function toneStroke(road: MapFeature): { stroke: string; width: number } | null {
  if (sliceIds.value.has(road.id)) return null
  const picked = props.selectedIds.includes(road.id)
  const primary = props.primaryIds.includes(road.id)
  const conflict = props.conflictIds.includes(road.id)
  const tone = props.colorMap?.[road.id]
  const custom = props.roadColors?.[road.id]
  const width = bandWidth(road)
  // 页面指定了颜色（详情页：与 PDF 同一套按路段取色）就照它画，不再统一涂蓝
  if (custom) return { stroke: custom, width }
  if (primary) return { stroke: '#0F3D91', width }
  if (conflict) return { stroke: resolveRoadColor('conflict'), width }
  if (tone && tone !== 'free') return { stroke: resolveRoadColor(tone), width }
  if (picked) return { stroke: '#0F3D91', width }
  return null
}

const roadShapes = computed(() =>
  roads.value
    .map((road) => {
      if (road.geometry.kind !== 'polyline') return null
      const stroke = toneStroke(road)
      if (!stroke) return null
      return {
        id: road.id,
        // 端点/拐角与底图路带逐点一致：底图是圆头 + 圆角，色块也照此画，
        // 不再内缩或切平头，否则端点圆头与弯道外角会露出底图绿色。
        points: road.geometry.points.map((point) => point.join(',')).join(' '),
        stroke: stroke.stroke,
        width: stroke.width,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

/** 不可选道路（区域外）置灰：盖在底图绿带之上、高亮与点位之下，仍可被点击命中并提示 */
const mutedRoadShapes = computed(() => {
  if (!props.mutedIds.length) return []
  const muted = new Set(props.mutedIds)
  return roads.value
    .filter((road) => muted.has(road.id) && road.geometry.kind === 'polyline')
    .map((road) => ({
      id: road.id,
      points: (road.geometry as { points: [number, number][] }).points
        .map((point) => point.join(','))
        .join(' '),
      // 线宽与底图路带一致，置灰层完全盖住底图绿带，不压到两侧建筑
      width: bandWidth(road),
    }))
})

/**
 * 当前占道区域内可选道路：在置灰层之上按底图路网样式（外圈深绿 + 内圈浅绿）重绘。
 *
 * 置灰道路如果直接盖在底图绿带上，会在路口把可选道路「盖断」（竖向道路被横向置灰道路
 * 切出一个缺口，看起来像断开的路线）。这里把可选道路重新画在置灰层上面，路口保持连续。
 */
const allowedRoadShapes = computed(() => {
  if (!props.mutedIds.length) return []
  const muted = new Set(props.mutedIds)
  return roads.value
    .filter((road) => !muted.has(road.id) && road.geometry.kind === 'polyline')
    .map((road) => {
      const band = bandWidth(road)
      return {
        id: road.id,
        points: (road.geometry as { points: [number, number][] }).points
          .map((point) => point.join(','))
          .join(' '),
        band,
        inner: Math.max(0.8, band - 0.8),
      }
    })
})

/** 片区边界叠加层：多边形顶点拼成 points；字母标记取传入坐标或质心 */
const regionViews = computed(() =>
  props.regions.map((region) => {
    const points = region.points.map((point) => point.join(',')).join(' ')
    const cx =
      region.labelX ??
      region.points.reduce((sum, point) => sum + point[0], 0) / Math.max(region.points.length, 1)
    const cy =
      region.labelY ??
      region.points.reduce((sum, point) => sum + point[1], 0) / Math.max(region.points.length, 1)
    return { ...region, points, cx, cy }
  }),
)

/** 按长度比例把折线切成前后两段：切点处线性插值，两段首尾相接、形状不变 */
function splitPolylineAtRatio(
  points: [number, number][],
  ratio: number,
): { before: [number, number][]; after: [number, number][] } {
  const total = polylineLength(points)
  if (total <= 0 || points.length < 2) return { before: points.slice(), after: points.slice() }
  const target = Math.min(1, Math.max(0, ratio)) * total
  const before: [number, number][] = [points[0]!]
  const after: [number, number][] = []
  let acc = 0
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!
    const b = points[i]!
    const len = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (len <= 0) continue
    if (acc + len < target) {
      before.push(b)
    } else if (acc >= target) {
      if (!after.length) after.push(a)
      after.push(b)
    } else {
      const t = (target - acc) / len
      const cut: [number, number] = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]
      before.push(cut)
      after.push(cut, b)
    }
    acc += len
  }
  if (!after.length) after.push(points[points.length - 1]!)
  return { before, after }
}

/** 分段截取模式：待分段道路的前后两段高亮 + 可拖动断点（位置由 ratio 决定） */
const splitView = computed(() => {
  const target = props.splitRoad
  if (!target) return null
  const road = roads.value.find((item) => item.id === target.featureId)
  if (!road || road.geometry.kind !== 'polyline' || road.geometry.points.length < 2) return null
  const points = road.geometry.points
  const ratio = Math.min(0.995, Math.max(0.005, target.ratio))
  const parts = splitPolylineAtRatio(points, ratio)
  const cut = pointAlong(points, ratio)
  const beforeDir = pointAlong(points, Math.max(0, ratio - 0.01))
  const afterDir = pointAlong(points, Math.min(1, ratio + 0.01))
  const dx = afterDir[0] - beforeDir[0]
  const dy = afterDir[1] - beforeDir[1]
  const len = Math.hypot(dx, dy) || 1
  const nx = -dy / len
  const ny = dx / len
  const width = bandWidth(road)
  const r = Math.max(4.2, 5.5 * unit.value)
  return {
    points,
    beforePoints: parts.before.map((point) => point.join(',')).join(' '),
    afterPoints: parts.after.map((point) => point.join(',')).join(' '),
    width: width * 1.08,
    cut,
    nx,
    ny,
    cutLen: width * 0.8,
    cutWidth: Math.max(1.2, 1.6 * unit.value),
    r,
    strokeWidth: r * 0.46,
    beforeColor: target.beforeColor,
    afterColor: target.afterColor,
  }
})

/**
 * 地图内不显示任何路名/注记。
 *
 * 原来这里会给选中的路段在中点压一块白底小字（整条路的全名），
 * 现在一律不画：选中态只靠道路本身的描边高亮、光晕和色块表达，
 * 路名信息留在页面上的卡片/面板里（非地图组件不受影响）。
 */

/** 角标宽度估算：中文按 11px、其余按 6.6px，再加内边距 */
function badgeWidth(text: string): number {
  let width = 0
  for (const ch of text) width += /[\u4e00-\u9fa5]/.test(ch) ? 11 : 6.6
  return Math.max(26, width + 12) * unit.value
}

/** 路段中点的切线 / 法线方向（单位向量）：角标沿法线偏出去，南北走向的路才不会压在路端上 */
function tangentAt(points: [number, number][]): [number, number] {
  const before = pointAlong(points, 0.48)
  const after = pointAlong(points, 0.52)
  const dx = after[0] - before[0]
  const dy = after[1] - before[1]
  const len = Math.hypot(dx, dy)
  if (len < 1e-6) return [0, 1]
  return [dx / len, dy / len]
}

/** 路段角标：常态显示占道单数，不铺详细信息，避免密集时段互相压盖 */
const badgeViews = computed(() => {
  const list = props.badges
    .map((badge) => {
      const road = roads.value.find((item) => item.id === badge.featureId)
      if (!road || road.geometry.kind !== 'polyline') return null
      const mid = polylineMid(road.geometry.points)
      const w = badgeWidth(badge.text)
      const h = 18 * unit.value
      // 角标本身比路宽得多，偏移量要和角标宽度挂钩，才不会压在路面上
      const off = Math.max(15 * unit.value, w / 2 + 3 * unit.value)
      const [tx, ty] = tangentAt(road.geometry.points)
      const nx = -ty
      const ny = tx
      const margin = (x: number, y: number): number =>
        Math.min(
          x - (w / 2 + 4),
          viewBoxSize.value.w - 4 - (x + w / 2),
          y - 16 * unit.value,
          viewBoxSize.value.h - 16 * unit.value - y,
        )
      // 法线两侧都试，取离视口边界更远的一侧，避免把角标挤到边缘外
      const spots = [1, -1].map((sign) => ({
        x: mid[0] + nx * off * sign,
        y: mid[1] + ny * off * sign,
      }))
      const spot = spots.sort((a, b) => margin(b.x, b.y) - margin(a.x, a.y))[0]
      const cx = Math.min(Math.max(spot.x, w / 2 + 4), viewBoxSize.value.w - 4 - w / 2)
      const cy = Math.min(Math.max(spot.y, 14 * unit.value), viewBoxSize.value.h - 16 * unit.value)
      return {
        ...badge,
        color: badge.color || resolveRoadColor('conflict'),
        w,
        h,
        cx,
        cy,
        tx,
        ty,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))

  // 相邻路段并列时角标会叠在一起（旋转后南北向的路都排成一列），
  // 沿道路方向上下错开一格，直到不再压住已放好的角标
  const placed: { cx: number; cy: number; w: number; h: number }[] = []
  for (const box of list) {
    for (let pass = 0; pass < 8; pass += 1) {
      const hit = placed.find(
        (other) =>
          Math.abs(other.cx - box.cx) < (other.w + box.w) / 2 + 2 &&
          Math.abs(other.cy - box.cy) < (other.h + box.h) / 2 + 2,
      )
      if (!hit) break
      // 竖向错开一格：竖排道路上角标本来就在路的左右两侧，上下挪动不会压住路面
      const step = hit.cy <= box.cy ? box.h + 2 : -(box.h + 2)
      const nextY = box.cy + step
      box.cy = Math.min(Math.max(nextY, 14 * unit.value), viewBoxSize.value.h - 16 * unit.value)
      if (box.cy === nextY) break
    }
    placed.push({ cx: box.cx, cy: box.cy, w: box.w, h: box.h })
  }

  return list.map((box) => ({
    featureId: box.featureId,
    text: box.text,
    color: box.color,
    w: box.w,
    h: box.h,
    cx: box.cx,
    cy: box.cy,
    x: box.cx - box.w / 2,
    y: box.cy - box.h / 2,
  }))
})

const dashedViews = computed(() => {
  if (!props.showDashed) return []
  return props.dashedIds
    .map((id) => {
      const road = roads.value.find((item) => item.id === id)
      if (!road || road.geometry.kind !== 'polyline') return null
      const width = bandWidth(road)
      return {
        id,
        width,
        points: road.geometry.points.map((point) => point.join(',')).join(' '),
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
})

const markerViews = computed(() =>
  props.markers
    .map((marker) => {
      const road = roads.value.find((item) => item.id === marker.featureId)
      if (!road || road.geometry.kind !== 'polyline') return null
      const lengthM = road.geometry.lengthM || 0
      // 把里程夹在允许区间内再算比例：数据里残留的越界点位也不会画到路段外面
      const atM = clampMarkerM(marker, lengthM)
      const ratio = lengthM > 0 ? atM / lengthM : 0
      const [x, y] = pointAlong(road.geometry.points, ratio)
      // 图例符号比所在道路的绿色路带略宽一点（1.2 倍：主路 4.8 / 支路 2.88 个图幅单位）：
      // r 取半宽，模板与 PDF 里各形状都按这个外接宽度归一化绘制
      const band = deviceMarkerWidth(road.props?.width) * unit.value
      return {
        ...marker,
        x,
        y,
        r: band / 2,
        // 点位命中区仍保持原来的触摸容差，符号缩小后也容易点中 / 拖动
        hitR: 4.4 * unit.value * 2.1,
        // 选中态由页面传入：卡片正在展示哪个点，地图上就圈哪个点
        active: Boolean(props.activeMarkerId) && marker.id === props.activeMarkerId,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

/** 五角星点位（☆ 登高车）的 polygon points：10 个顶点，外/内半径交替 */
function starPoints(cx: number, cy: number, outer: number, inner: number): string {
  const pts: string[] = []
  for (let i = 0; i < 10; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5
    const r = i % 2 === 0 ? outer : inner
    pts.push(`${(cx + Math.cos(angle) * r).toFixed(2)},${(cy + Math.sin(angle) * r).toFixed(2)}`)
  }
  return pts.join(' ')
}

/** 点位的可拖动里程区间：默认整条路，选段页会传入当前占道范围 */
function clampMarkerM(marker: { atM: number; minM?: number; maxM?: number }, lengthM: number): number {
  const lo = Math.max(0, marker.minM ?? 0)
  const hiRaw = marker.maxM ?? lengthM
  const hi = Math.max(lo, Math.min(hiRaw, lengthM || hiRaw))
  return Math.min(Math.max(marker.atM, lo), hi)
}

/**
 * 点位序号角标：和建筑名/路段角标一样走屏幕坐标，字号固定像素，
 * 位置每帧按 tf 现算，缩放时只挪位置不拉大字，放到最大也不发虚。
 */
const markerBadges = computed(() => {
  const { k, padX, padY } = bldBase.value
  const scale = k * tf.s
  return markerViews.value
    .filter((marker) => marker.label)
    .map((marker) => ({
      id: marker.id,
      text: marker.label as string,
      color: marker.color,
      left: `${tf.x + tf.s * (padX + marker.x * k)}px`,
      // 悬在点位上方：点位半径按当前缩放换算成屏幕像素
      top: `${tf.y + tf.s * (padY + marker.y * k) - (marker.r * scale + 3)}px`,
    }))
})

const sliceViews = computed(() =>
  props.slices
    .map((slice, index) => {
      const road = roads.value.find((item) => item.id === slice.featureId)
      if (!road || road.geometry.kind !== 'polyline') return null
      const whole = slice.startM <= 0.01 && slice.endM >= road.geometry.lengthM - 0.01
      const part = whole
        ? road.geometry.points
        : sliceByMeters(road.geometry.points, road.geometry.lengthM, slice.startM, slice.endM)
      const width = bandWidth(road)
      return {
        key: `${slice.featureId}-${slice.startM}-${slice.endM}-${slice.color}-${index}`,
        // 整条路段与底图路带同形（圆头 + 圆角），完全盖住底图绿带；
        // 只有真正截取中间子区间时才沿用平头内缩，避免色块伸出该区间。
        points: (whole ? part : trimEnds(part, width / 2, { selfId: slice.featureId, network: roadNetwork.value }))
          .map((point) => point.join(','))
          .join(' '),
        width,
        color: slice.color,
        dash: slice.dash,
        cap: whole ? ('round' as const) : ('butt' as const),
        join: whole ? ('round' as const) : ('miter' as const),
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

/* ------------------------------ 建筑名标签 ------------------------------ *//**
 * 建筑名用独立的 HTML 图层画（不是塞进 SVG）。
 *
 * 为什么要这么绕：底图里烘焙的那层文字会跟着容器一起放大（4 倍时一个厂房名糊满半屏、
 * 还压住路）；而把文字放在 SVG 里再按 1/s 反向缩放，虽然位置对得上，但浏览器在
 * 极小的 user unit 字号下排版，字距会被像素量化，缩放到 3~4 倍时字会悄悄变大 10% 以上。
 *
 * 现在的做法：标签层**完全不进缩放容器**，用屏幕坐标逐个定位（见 bldLabelStyle）。
 * 字号就是 8px，父级没有任何 scale，浏览器每个档位都按这个字号重新栅格化，
 * 放到最大也不会被整层拉伸插值，自然不虚。
 *
 * 位置每帧按 `tf` 现算，和底图的 CSS transform 同一批更新，所以平移缩放时不会滞后。
 */
const BLD_FONT_PX = 8

/** 初始视图下 1 个 viewBox 单位 = 多少屏幕像素（不含缩放），排版只算这一份 */
const unitPx = computed(() => {
  const box = viewBoxSize.value
  const w = viewportBox.w > 0 ? viewportBox.w : box.w
  const h = viewportBox.h > 0 ? viewportBox.h : box.h
  return Math.min(w / box.w, h / box.h) || 1
})

const bldLabels = computed(() => {
  const k = unitPx.value
  // 先按锚点铺一遍；相邻竖条厂房的名字会挤在同一行，再在「各自楼内」竖向错开
  const list = map.labels.map((label, index) => ({
    key: `${label.name}-${index}`,
    name: label.name,
    x: label.x,
    /** 错开后的锚点（viewBox 单位） */
    y: label.y,
    /** 文字宽度（屏幕 px），排版避让按它算 */
    w: bldTextWidth(label.name),
    /** 允许上下的偏移上限：不越出楼体，最多 24px，错太开反而看不出属于哪栋 */
    room: Math.max(0, Math.min(24, (label.h * k) / 2 - 4)),
  }))

  const placed: { x: number; y: number; w: number }[] = []
  for (const item of list) {
    const anchor = item.y * k
    let y = anchor
    for (let pass = 0; pass < 8; pass += 1) {
      const hit = placed.find(
        (other) =>
          Math.abs(other.y - y) < BLD_FONT_PX + 2 &&
          Math.abs(other.x - item.x * k) < (other.w + item.w) / 2 + 1,
      )
      if (!hit) break
      const step = BLD_FONT_PX + 4
      const dir = y >= hit.y ? 1 : -1
      // 往「楼里有空」的方向挪；这一侧到头了就换另一侧
      if (Math.abs(y + dir * step - anchor) <= item.room) {
        y += dir * step
      } else if (Math.abs(y - dir * step - anchor) <= item.room) {
        y -= dir * step
      } else {
        break
      }
    }
    placed.push({ x: item.x * k, y, w: item.w })
    item.y = y / k
  }
  return list
})

/** 标签文字宽度（屏幕 px）：用 canvas 量真实字宽，避让判断才准 */
let bldMeasure: CanvasRenderingContext2D | null | undefined
/** 建筑名宽度按文案缓存：地图重排（旋屏 / 图例高度变化）时不必反复量同一条标签 */
const bldWidthCache = new Map<string, number>()

function bldTextWidth(text: string): number {
  const cached = bldWidthCache.get(text)
  if (cached !== undefined) return cached
  if (bldMeasure === undefined) {
    bldMeasure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
    if (bldMeasure) {
      bldMeasure.font = `500 ${BLD_FONT_PX}px -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif`
    }
  }
  if (!bldMeasure) {
    let sum = 0
    for (const ch of text) sum += /[\u2e80-\u9fff\uff00-\uff60]/.test(ch) ? BLD_FONT_PX : BLD_FONT_PX * 0.56
    return sum
  }
  const width = bldMeasure.measureText(text).width
  if (width > 0) bldWidthCache.set(text, width)
  return width
}

/**
 * 标签层的排版基准：底图按 viewBox 等比铺进容器后的比例与留边。
 *
 * 标签层是**屏幕坐标**的（不在缩放容器里），位置要按 `tf` 现算：
 * 屏幕位置 = 平移 + 缩放 ×（留边 + 锚点 × 比例）。
 */
const bldBase = computed(() => {
  const box = viewBoxSize.value
  const k = unitPx.value
  const w = viewportBox.w > 0 ? viewportBox.w : box.w
  const h = viewportBox.h > 0 ? viewportBox.h : box.h
  return { k, padX: (w - box.w * k) / 2, padY: (h - box.h * k) / 2 }
})

/**
 * 路段角标：「1单」这类圆角标签，同样走屏幕坐标。
 * 尺寸跟着地图放大（和原来一致），但文字按当前字号重新栅格化，放大不发虚。
 */
const badgeChips = computed(() => {
  const { k, padX, padY } = bldBase.value
  const scale = k * tf.s
  return badgeViews.value.map((badge) => {
    const w = badge.w * scale
    const h = badge.h * scale
    return {
      key: badge.featureId,
      text: badge.text,
      color: badge.color,
      left: tf.x + tf.s * (padX + badge.cx * k) - w / 2,
      top: tf.y + tf.s * (padY + badge.cy * k) - h / 2,
      w,
      h,
      radius: Math.max(4, 9 * unit.value * scale),
      font: Math.max(9, 11 * unit.value * scale),
    }
  })
})

/** 标签屏幕坐标：字号恒为 BLD_FONT_PX，任何缩放档位都由浏览器按这个字号重新栅格化，不会发虚 */
function bldLabelStyle(label: { x: number; y: number }): Record<string, string> {
  const { k, padX, padY } = bldBase.value
  return {
    left: `${tf.x + tf.s * (padX + label.x * k)}px`,
    top: `${tf.y + tf.s * (padY + label.y * k)}px`,
    fontSize: `${BLD_FONT_PX}px`,
  }
}

/** 市政路名（武威路 / 黄金园路辅路 / 黄金园路）的字号：同样是屏幕像素，放大不发虚。外围市政路整层下线后不再有实际渲染。 */
const ROAD_FONT_PX = 9

/**
 * 三条市政路名的屏幕位置。
 *
 * 与建筑名同一套换算：底图 viewBox 坐标 → 屏幕坐标，跟着 tf 走；文字按沿路角度
 * 旋转（屏幕坐标系与 viewBox 同向，角度可直接用），字号固定，缩放只挪位置。
 */
const ctxRoadLabels = computed(() => {
  const { k, padX, padY } = bldBase.value
  return map.roadLabels.map((label) => ({
    key: `${label.name}-${label.x}-${label.y}`,
    name: label.name,
    angle: label.angle,
    left: tf.x + tf.s * (padX + label.x * k),
    top: tf.y + tf.s * (padY + label.y * k),
  }))
})


interface BubbleView {
  key: string
  left: number
  top: number
  w: number
  h: number
  title: string
  subtitle: string
  /** 标题 / 副标题切好的片段：只有时间与全幅/半幅是高亮段 */
  titleParts: BubbleTextPart[]
  subParts: BubbleTextPart[]
  hint: string
  color: string
}

/**
 * 信息气泡：一律按**屏幕坐标 + 固定像素尺寸**排版，交给 HTML 层渲染。
 *
 * 原来画在 SVG 里、按 1/s 反向缩放来保持大小：位置是对的，但整层被 CSS transform
 * 放大后浏览器是拿旧位图铺开，放到最大框里的字就糊了。改成 HTML 之后字号是实打实的
 * 像素，浏览器每个档位都重新排版栅格化，气泡大小不变、字也始终清楚。
 */
interface BubbleLayoutEntry {
  view: BubbleView
  /** 路段中点（viewBox 坐标）：实时锚点每帧按 tf 现算 */
  mid: [number, number]
  /** 冻结视图下的锚点屏幕坐标与气泡左上角 */
  anchorX: number
  anchorY: number
  x: number
  y: number
}

/**
 * 无连线信息气泡的排版结果（按冻结视图算一次，手势中不重排）。
 * 最终位置 = 冻结框 + 锚点相对冻结视图的位移，平移缩放时随路段中点平滑移动。
 */
const bubbleLayout = computed(() => {
  const { k, padX, padY } = bldBase.value
  const vf = layoutTf.value
  const vw = viewportBox.w > 0 ? viewportBox.w : viewBoxSize.value.w
  const vh = viewportBox.h > 0 ? viewportBox.h : viewBoxSize.value.h
  const items: {
    view: BubbleView
    mid: [number, number]
    ax: number
    ay: number
    tangent: [number, number]
    prior?: [number, number]
  }[] = []
  const prior = layoutPrior.value?.bubble
  for (const bubble of props.bubbles) {
    const road = roads.value.find((item) => item.id === bubble.featureId)
    if (!road || road.geometry.kind !== 'polyline' || !bubble.lines.length) continue
    const mid = polylineMid(road.geometry.points)
    const ax = vf.x + vf.s * (padX + mid[0] * k)
    const ay = vf.y + vf.s * (padY + mid[1] * k)
    const first = bubble.lines[0]
    const vehicles = first.vehicles.length ? first.vehicles.join('/') : '无车辆'
    const more = bubble.lines.length > 1 ? ` 等${bubble.lines.length}单` : ''
    const title = `${first.unit}·${first.occupy}·${first.time}${more}`
    const subtitle = `${vehicles} · ${first.detail}`
    // 宽度按实测文字定（标题普通字重 400、只有幅别/时间等加粗 700；副标题整行加粗 700），
    // 但不超过可视区；超宽时文字折行
    const cap = Math.max(150, vw - 16)
    const chrome = BUBBLE_PAD_X * 2 + BUBBLE_BORDER * 2 + 1
    const w = Math.min(
      262,
      cap,
      Math.max(138, Math.ceil(Math.max(bubbleTextWidth(title, 10, 400), bubbleTextWidth(subtitle, 9, 700)) + chrome)),
    )
    // 高度按「实际折出来的行数 × 行高 + 内边距 + 描边」算，和 CSS 严格对齐，文字不会被裁
    const inner = w - BUBBLE_PAD_X * 2 - BUBBLE_BORDER * 2
    const lines =
      textLines(title, 10, inner, 400) +
      textLines(subtitle, 9, inner, 700) +
      (props.bubbleHint ? 1 : 0)
    const h = Math.max(
      props.bubbleHint ? 46 : 34,
      Math.ceil(lines * BUBBLE_LINE_H + BUBBLE_PAD_Y * 2 + BUBBLE_BORDER * 2),
    )
    // 路中点走向：和其他气泡同一套「横向路走上/下、纵向路走左/右」的判定
    const before = pointAlong(road.geometry.points, 0.48)
    const after = pointAlong(road.geometry.points, 0.52)
    const prev = prior?.get(bubble.featureId)
    items.push({
      view: {
        key: bubble.featureId,
        left: 0,
        top: 0,
        w,
        h,
        title,
        subtitle,
        titleParts: bubbleParts(title),
        subParts: bubbleParts(subtitle),
        hint: props.bubbleHint,
        color: resolveRoadColor(bubble.tone) || '#0F3D91',
      },
      mid,
      ax,
      ay,
      tangent: [after[0] - before[0], after[1] - before[1]],
      prior: prev ? [ax + prev[0], ay + prev[1]] : undefined,
    })
  }
  // 位置统一交给 bubbleLayout：不压路段、不互相压、不出可视区，贴边时收进来而不是裁掉
  // 路段角标（「N单」）也尽量别压：只作软障碍，压住会扣分，但不逼气泡离开自己那条路
  const scale = k * vf.s
  const chipGuards = badgeViews.value.map((badge) => {
    const w = badge.w * scale
    const h = badge.h * scale
    return {
      x: vf.x + vf.s * (padX + badge.cx * k) - w / 2,
      y: vf.y + vf.s * (padY + badge.cy * k) - h / 2,
      w,
      h,
    }
  })
  const placed = layoutBubbles(
    items.map((item) => ({
      id: item.view.key,
      x: item.ax,
      y: item.ay,
      w: item.view.w,
      h: item.view.h,
      tangent: item.tangent,
      prior: item.prior,
    })),
    [],
    { minX: 0, minY: 0, maxX: vw, maxY: vh },
    { inset: 4, gap: 10, obstacles: chipGuards, includeOffscreen: true },
  )
  const byId = new Map(placed.map((entry) => [entry.id, entry]))
  const entries: BubbleLayoutEntry[] = []
  for (const item of items) {
    const box = byId.get(item.view.key)
    // 路段中点被平移出可视区时不给它硬塞一个贴边气泡
    if (!box) continue
    entries.push({
      view: item.view,
      mid: item.mid,
      anchorX: item.ax,
      anchorY: item.ay,
      x: box.x,
      y: box.y,
    })
  }
  return { entries }
})

/**
 * 手势期间不重排：每个气泡保持相对锚点的固定偏移，位置 = 实时锚点 + 偏移，随地图平移 / 缩放
 * 平滑跟随点位，不会在离散候选位之间跳动；点位移出屏幕时气泡跟随，进入视野后直接可见。
 * 缩放停手后由 relayoutSmooth 按新视图重排，并用过渡偏移把气泡缓缓挪到合法位置（见 settle）。
 */
const bubbleViews = computed<BubbleView[]>(() => {
  const { k, padX, padY } = bldBase.value
  return bubbleLayout.value.entries.map((entry) => {
    const la = tf.x + tf.s * (padX + entry.mid[0] * k)
    const lb = tf.y + tf.s * (padY + entry.mid[1] * k)
    const [dx, dy] = bubbleOffsetNow(entry)
    return {
      ...entry.view,
      left: la + dx,
      top: lb + dy,
    }
  })
})

/**
 * 信息气泡的排版常量：必须与 app.css 里 .map-bubble 的行高 / 内边距 / 描边（统一蓝色）一致。
 *
 * 高度是按这几个数字算出来写进 inline style 的，两边一旦对不上，
 * iOS 上（字体度量与 Android/桌面不同）就会出现最后一行被圆角裁掉一截的情况。
 */
const BUBBLE_LINE_H = 12
const BUBBLE_PAD_X = 8
const BUBBLE_PAD_Y = 4
const BUBBLE_BORDER = 1.2

/**
 * 气泡文字宽度：用一个隐藏的 DOM 节点按**真实字体**量。
 *
 * 以前用 `canvas.measureText`：iOS 上 canvas 的字体回退和 DOM 不一致（PingFang 在画布里
 * 常落到别的字族），而高亮段还是 700 粗体、明细行带 tabular-nums，量出来比真实渲染窄
 * 15%~20%。气泡宽度按它定，时间就装不下一行、被折成第二行，整个气泡从两行变三行。
 *
 * 这里改成量 DOM：字体、字重、数字宽度都和气泡完全一致，量多宽就是渲染多宽，
 * 窄屏要不要折行、折几行也才算得准（高度随之变化，iOS 上也不会再裁字）。
 */
let measureEl: HTMLSpanElement | null = null
let measureBox: HTMLDivElement | null = null

/**
 * 文字宽度缓存：同一个文案 + 字号 + 字重只量一次。
 * 气泡重排（视口稳定、图例高度变化、缩放停手）会反复走同一批文案，
 * 没有缓存时每次都把整页强制回流一遍，是老设备上首屏卡顿的主因之一。
 */
const textWidthCache = new Map<string, number>()
const TEXT_WIDTH_CACHE_MAX = 800

function textWidthKey(text: string, px: number, weight: number, tabular: boolean): string {
  return `${px}|${weight}|${tabular ? 1 : 0}|${text}`
}

function rememberTextWidth(key: string, width: number): void {
  if (textWidthCache.size >= TEXT_WIDTH_CACHE_MAX) textWidthCache.clear()
  textWidthCache.set(key, width)
}

function measureNode(): HTMLSpanElement | null {
  if (typeof document === 'undefined') return null
  if (measureEl?.isConnected) return measureEl
  const el = document.createElement('span')
  el.className = 'bubble-measure'
  el.setAttribute('aria-hidden', 'true')
  document.body.appendChild(el)
  measureEl = el
  return el
}

function measureBoxNode(): HTMLDivElement | null {
  if (typeof document === 'undefined') return null
  if (measureBox?.isConnected) return measureBox
  const el = document.createElement('div')
  el.className = 'bubble-measure-box'
  el.setAttribute('aria-hidden', 'true')
  document.body.appendChild(el)
  measureBox = el
  return el
}

/**
 * 批量预量文字宽度：把所有未命中的文案一次性塞进同一个隐藏容器，再统一读宽度。
 * 整批只触发一次同步排版，替代原来「每个气泡两次 setInnerHTML + getBoundingClientRect」
 * 的逐条强制回流（33 个气泡约 130 次 → 1 次）。
 */
function prewarmTextWidths(
  items: { text: string; px: number; weight?: number; tabular?: boolean }[],
): void {
  const box = measureBoxNode()
  if (!box) return
  const misses: { key: string; text: string; px: number; weight: number; tabular: boolean }[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const weight = item.weight ?? 500
    const tabular = Boolean(item.tabular)
    const key = textWidthKey(item.text, item.px, weight, tabular)
    if (textWidthCache.has(key) || seen.has(key)) continue
    seen.add(key)
    misses.push({ key, text: item.text, px: item.px, weight, tabular })
  }
  if (!misses.length) return
  const nodes: HTMLSpanElement[] = []
  for (const miss of misses) {
    const span = document.createElement('span')
    span.className = 'bubble-measure-item'
    span.style.fontSize = `${miss.px}px`
    span.style.fontWeight = String(miss.weight)
    span.style.fontVariantNumeric = miss.tabular ? 'tabular-nums' : 'normal'
    span.innerHTML = runsHtml(miss.text)
    box.appendChild(span)
    nodes.push(span)
  }
  const widths = nodes.map((node) => node.getBoundingClientRect().width)
  box.replaceChildren()
  widths.forEach((width, index) => {
    if (width > 0) rememberTextWidth(misses[index].key, width)
  })
}

const HTML_ESCAPE: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }

function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => HTML_ESCAPE[ch] || ch)
}

/** 按高亮片段拼成 innerHTML：高亮段加 700，量出来的宽度才和渲染一致 */
function runsHtml(text: string): string {
  return bubbleParts(text)
    .map((part) => (part.hl ? `<span class="is-hl">${escapeHtml(part.text)}</span>` : escapeHtml(part.text)))
    .join('')
}

/**
 * @param weight  基础字重（高亮段固定 700），要和 CSS 里该行的 font-weight 一致
 * @param tabular 明细行用等宽数字（对应 CSS 的 font-variant-numeric: tabular-nums）
 */
function bubbleTextWidth(text: string, px: number, weight = 500, tabular = false): number {
  const key = textWidthKey(text, px, weight, tabular)
  const cached = textWidthCache.get(key)
  if (cached !== undefined) return cached
  const host = measureNode()
  if (host) {
    host.style.fontSize = `${px}px`
    host.style.fontWeight = String(weight)
    host.style.fontVariantNumeric = tabular ? 'tabular-nums' : 'normal'
    host.innerHTML = runsHtml(text)
    const width = host.getBoundingClientRect().width
    if (width > 0) {
      rememberTextWidth(key, width)
      return width
    }
  }
  // 兜底（无 DOM 环境）：按字符粗估
  return [...text].reduce((sum, ch) => sum + (/[\u2e80-\u9fff]/.test(ch) ? px : px * 0.56), 0)
}

/** 折行后的行数：宽度不够时文字会换行，气泡高度要跟着长 */
function textLines(text: string, px: number, avail: number, weight = 500, tabular = false): number {
  const width = bubbleTextWidth(text, px, weight, tabular)
  return Math.max(1, Math.ceil(width / Math.max(1, avail)))
}

/* ------------------------------ 点位气泡 ------------------------------ */

/** 正在拖动（或刚按下）的点位：它的气泡排在最上层 */
const dragMarkerId = ref<string | null>(null)
/** 气泡/点位的视觉焦点：拖动中的优先，其次是页面选中的那个点 */
const focusMarkerId = computed(() => dragMarkerId.value || props.activeMarkerId || '')

interface PinBubbleView {
  id: string
  left: number
  top: number
  w: number
  h: number
  title: string
  subtitle: string
  titleParts: BubbleTextPart[]
  subParts: BubbleTextPart[]
  color: string
  /** 气泡框描边色：不传时沿用默认蓝色（审批角色 / 实时地图 / 详情页不变） */
  borderColor?: string
  z: number
  /** 超窄屏（容器 ≤340px）紧凑字号：8.5px，宽度才够三列排布 */
  compact: boolean
  /** 气泡很多（>24 个，如总图全天）时收一档字号：9px，保证能三列排布且全部落在可视区 */
  dense: boolean
  /** 地图可视区外（窄屏排不下时允许溢出到地图外展示）：不再拦截点击，页面控件仍可操作 */
  outsideMap: boolean
  /** 气泡到点位的连线（屏幕坐标），从气泡边缘连到点位圆点外缘 */
  leader: { x1: number; y1: number; x2: number; y2: number }
  /** 是否存在有效连线（极短/重合时不画尾角） */
  hasLeader: boolean
  /** 交汇处的平滑尾角外轮廓（相对气泡外框左上角）：与气泡框同色同宽的一整条闭合轮廓 */
  tail: BubbleTailGeo | null
  /** 气泡描边宽度与圆角半径（CSS 像素）：与 app.css 的 .pin-bubble 严格一致 */
  border: number
  radius: number
}

const PIN_BUBBLE_H = 27
/** 点位气泡的行高 / 内边距 / 描边：与 app.css 的 .pin-bubble 保持一致 */
const PIN_LINE_H = 11
const PIN_PAD_X = 2
const PIN_PAD_Y = 1
const PIN_BORDER = 1.2
/** 气泡很多时（总图全天等）的收窄规格（.pin-bubble.is-dense，见 app.css） */
const PIN_DENSE_H = 25
const PIN_DENSE_TITLE = 9
const PIN_DENSE_SUB = 9
const PIN_DENSE_COUNT = 24
/** 超窄屏紧凑规格（.pin-bubble.is-compact，见 app.css） */
const PIN_COMPACT_H = 24
const PIN_COMPACT_LINE_H = 10
const PIN_COMPACT_TITLE = 8.5
const PIN_COMPACT_SUB = 8.5
const PIN_COMPACT_BORDER = 1
const PIN_COMPACT_MAX_W = 340
/** 气泡与点位的间距、气泡之间的最小间隙（屏幕像素） */
const PIN_GAP = 5
const PIN_PAD = 2

/**
 * 有连线的气泡：气泡框与尾角合成一整条平滑闭合轮廓（见 bubbleTail.ts，与 PDF 共用），
 * 尾根与边框切线连续，轮廓统一用蓝色描边；交汇处不画圆点，也不做主题色外晕 / 强调线。
 */
function pinLeaderVisual(
  box: BubbleRect,
  border: number,
  radius: number,
  leader: { x1: number; y1: number; x2: number; y2: number },
): { hasLeader: boolean; tail: BubbleTailGeo | null } {
  const dx = leader.x2 - leader.x1
  const dy = leader.y2 - leader.y1
  const len = Math.hypot(dx, dy)
  if (len <= 0.5) return { hasLeader: false, tail: null }
  const tail = bubbleTailGeo({
    w: box.w,
    h: box.h,
    border,
    radius,
    leader: {
      x1: leader.x1 - box.x,
      y1: leader.y1 - box.y,
      x2: leader.x2 - box.x,
      y2: leader.y2 - box.y,
    },
  })
  if (!tail) return { hasLeader: false, tail: null }
  return { hasLeader: true, tail }
}

/**
 * 点位处的路段走向：气泡按它决定主方向（横向路走上/下，纵向路走左/右）。
 * 与 PDF 导出、总图气泡用的是同一套判定，三处表现一致。
 */
function markerTangent(marker: { x: number; y: number; featureId: string }): [number, number] {
  const road = roads.value.find((item) => item.id === marker.featureId)
  if (!road || road.geometry.kind !== 'polyline') return [1, 0]
  const ratio = ratioAtPoint([marker.x, marker.y], road.geometry.points)
  const before = pointAlong(road.geometry.points, Math.max(0, ratio - 0.02))
  const after = pointAlong(road.geometry.points, Math.min(1, ratio + 0.02))
  return [after[0] - before[0], after[1] - before[1]]
}

/**
 * 跟随车辆点位的气泡。
 *
 * 每个气泡只和它自己的点位绑定：锚点用点位当前的屏幕坐标现算，
 * 因此拖动点位、平移缩放地图时气泡都实时跟随。
 * 位置统一交给 bubbleLayout（与 PDF 导出、总图气泡同一套规则）：
 * 优先落在路段垂直方向，沿路错开、逐级外让，不压任何点位、不压其它气泡、不出可视区；
 * 实在排不下时取损失最小的位置并收边，不会出现被裁掉一角的气泡。
 * 层级：按点位顺序递增，正在拖（或页面选中）的那个点位的气泡置顶。
 */
interface PinLayoutEntry {
  id: string
  /** 原始点位顺序：决定气泡层级与同层覆盖次序 */
  order: number
  /** 冻结视图下的点位屏幕坐标与气泡左上角 */
  anchorX: number
  anchorY: number
  x: number
  y: number
  w: number
  h: number
  /** 点位在冻结视图主边界之外：气泡允许在屏幕外，随平移到进入视野 */
  offscreen: boolean
  bubble: { id: string; color: string; title: string; subtitle: string; borderColor?: string }
}

/**
 * 跟随点位的带引线气泡：排版只在冻结视图上跑一次（见 layoutTf）。
 * 手势中不重跑排布，最终位置由下方 pinBubbleViews 按「冻结框 + 锚点位移」平滑跟随点位；
 * 停手后再用最新视图重排，把气泡校正回不压点位、不互相压、不出可视区的位置。
 */
const pinBubbleLayout = computed(() => {
  const empty = {
    entries: [] as PinLayoutEntry[],
    compact: false,
    dense: false,
    border: PIN_BORDER,
    radius: 5,
  }
  if (!props.pointBubbles.length || !markerViews.value.length) return empty
  const { k, padX, padY } = bldBase.value
  const vf = layoutTf.value
  const vw = viewportBox.w > 0 ? viewportBox.w : viewBoxSize.value.w
  // 排版高度与 bubbleVh 同一口径，但只读冻结视图，避免手势中触发重排
  const baseVh = viewportBox.h > 0 ? viewportBox.h : viewBoxSize.value.h
  const layoutMoved = vf.x !== 0 || vf.y !== 0 || Math.abs(vf.s - 1) > 0.0005
  const vh =
    props.layoutHeight > 0 && layoutMoved
      ? Math.max(baseVh, props.panHeight > 0 ? props.panHeight : baseVh)
      : baseVh
  // 地图上的复位 / 缩放控件：作为硬避让区交给排版，气泡绝不压到按钮上（文字不被控件挡住）
  const host = viewport.value?.getBoundingClientRect()
  const avoid: BubbleRect[] = []
  if (host && viewport.value) {
    for (const el of viewport.value.querySelectorAll('.map-reset, .map-zoom')) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.height > 0) {
        avoid.push({
          x: r.left - host.left - 2,
          y: r.top - host.top - 2,
          w: r.width + 4,
          h: r.height + 4,
        })
      }
    }
  }
  const scale = k * vf.s
  // 避让半径比实际绘制的圆点大一圈：气泡贴边不压点位，视觉上留出呼吸感
  const dotR = Math.max(5, 4.4 * unit.value * scale)
  const dotClear = dotR + 5

  // 所有点位圆点的屏幕位置：气泡要避开全部点位（含自己的）
  const dots = markerViews.value.map((marker) => {
    // 连线收到点位符号外框外缘（含白色描边与选中环），不留多余空白
    const outline = marker.r * DEVICE_MARKER_OUTLINE_RATIO
    const baseR = marker.r * (marker.shape === 'triangle' ? 1.05 : 1) + outline / 2
    const ringW = Math.max(marker.r * 0.36, 0.9 * unit.value)
    const ringR = marker.r * 1.7 + ringW / 2
    return {
      id: marker.id,
      x: vf.x + vf.s * (padX + marker.x * k),
      y: vf.y + vf.s * (padY + marker.y * k),
      r: dotClear,
      tipR: (marker.active ? Math.max(baseR, ringR) : baseR) * scale,
    }
  })

  // 拖拽中的点位先占位（它跟着手指跑、最容易被挤），其余保持点位顺序
  const ranked = (id: string): number => (id === focusMarkerId.value ? 1 : 0)
  const ordered = [...props.pointBubbles].sort((a, b) => ranked(b.id) - ranked(a.id))
  /*
   * 气泡字号按密度自适应（文字格式不变，只收字号保证排得下）：
   * - 超窄屏（≤340px）：紧凑规格（8.5px / 行高 10 / 内边距 1px），宽约 102px 才够三列排布；
   * - 气泡 >24 个（总图全天 33 个）：密集规格（9px / 行高 10 / 内边距 1px），宽约 108px，三列排布；
   * - 其余（详情 / 实时等）：常规规格（标题 11px、副标题 10px、行高 11）。 */
  const compact = vw <= PIN_COMPACT_MAX_W
  const dense = !compact && props.pointBubbles.length > PIN_DENSE_COUNT
  const tight = compact || dense
  const titleSize = compact ? PIN_COMPACT_TITLE : dense ? PIN_DENSE_TITLE : 11
  const subSize = compact ? PIN_COMPACT_SUB : dense ? PIN_DENSE_SUB : 10
  const lineH = compact ? PIN_COMPACT_LINE_H : dense ? 10 : PIN_LINE_H
  const bPadX = tight ? 1 : PIN_PAD_X
  const bPadY = tight ? 1 : PIN_PAD_Y
  const bBorder = compact ? PIN_COMPACT_BORDER : PIN_BORDER
  const bRadius = tight ? 4 : 5
  const minH = compact ? PIN_COMPACT_H : dense ? PIN_DENSE_H : PIN_BUBBLE_H

  // 先把这一批气泡的文字宽度一次性量完（只触发一次排版），后面全部走缓存
  prewarmTextWidths(
    ordered.flatMap((bubble) => [
      { text: bubble.title, px: titleSize, weight: 400 },
      { text: bubble.subtitle, px: subSize, weight: 700, tabular: true },
    ]),
  )
  const dotById = new Map(dots.map((dot) => [dot.id, dot]))
  const markerById = new Map(markerViews.value.map((marker) => [marker.id, marker]))
  const specs: (BubbleSpec & { bubble: (typeof props.pointBubbles)[number] })[] = []
  for (const bubble of ordered) {
    const dot = dotById.get(bubble.id)
    if (!dot) continue
    // 标题基础 400（只有幅别/时间等加粗 700）、副标题整行 700 + 等宽数字：
    // 字号、字重、数字宽度都按真实渲染量，气泡才不会比文字窄
    const titleW = bubbleTextWidth(bubble.title, titleSize, 400)
    const subW = bubbleTextWidth(bubble.subtitle, subSize, 700, true)
    // 内边距 + 描边 + 1px 余量；上限是可视区宽，只有真的放不下（<320px 窄屏）才折行
    const chrome = bPadX * 2 + bBorder * 2 + 1
    const w = Math.min(Math.ceil(Math.max(titleW, subW) + chrome), Math.max(tight ? 72 : 96, vw - 8))
    const inner = w - bPadX * 2 - bBorder * 2
    const lines =
      textLines(bubble.title, titleSize, inner, 400) + textLines(bubble.subtitle, subSize, inner, 700, true)
    const marker = markerById.get(bubble.id)
    const prev = layoutPrior.value?.pin.get(bubble.id)
    specs.push({
      bubble,
      id: bubble.id,
      x: dot.x,
      y: dot.y,
      w,
      // 折行时才长高；正常两行贴合 27px（紧凑规格 24px），紧凑且不会裁字
      h: Math.max(minH, Math.ceil(lines * lineH + bPadY * 2 + bBorder * 2)),
      tangent: marker ? markerTangent(marker) : [1, 0],
      prior: prev ? [dot.x + prev[0], dot.y + prev[1]] : undefined,
    })
  }

  /*
   * 主边界是地图可视区（底部扣掉图例等浮层）：气泡优先全部排在地图内。
   * 极窄屏 / 超密排不下时，允许排版位置向地图外临时扩展（避免气泡互相压住），
   * 但整层始终被地图区域裁剪：超出地图边框的部分直接被裁掉，绝不遮挡地图外的页面按钮。
   */
  const reserve = Math.max(0, props.bottomInset || 0)
  const mapBottom = reserve > 0 && vh - reserve > 140 ? vh - reserve : vh
  const primary = { minX: 0, minY: 0, maxX: vw, maxY: mapBottom }
  const shell = viewport.value?.closest('.app')?.getBoundingClientRect()
  const fallback =
    shell && host && host.width > 0 && host.height > 0
      ? {
          minX: Math.min(0, shell.left - host.left),
          minY: Math.min(0, shell.top - host.top),
          maxX: Math.max(vw, shell.right - host.left),
          // 不往地图下方扩：底部依次是图例与底部导航
          maxY: mapBottom,
        }
      : undefined
  const placed = layoutBubbles(specs, dots, primary, {
    inset: PIN_PAD,
    gap: PIN_GAP,
    leaderInset: 6,
    spacing: 2,
    avoid,
    fallbackBounds: fallback,
    // 被屏幕 / 抽屉遮挡的点位也要生成气泡：气泡随点位一起进入视野，边缘处由地图区域裁切
    includeOffscreen: true,
  })

  const specById = new Map(specs.map((entry) => [entry.id, entry]))
  const orderById = new Map(props.pointBubbles.map((entry, index) => [entry.id, index]))
  const entries: PinLayoutEntry[] = []
  for (const item of placed) {
    const spec = specById.get(item.id)
    const dot = dotById.get(item.id)
    if (!spec || !dot) continue
    const order = orderById.get(item.id) ?? -1
    entries.push({
      id: item.id,
      order: Math.max(0, order),
      anchorX: dot.x,
      anchorY: dot.y,
      x: item.x,
      y: item.y,
      w: item.w,
      h: item.h,
      offscreen: Boolean(item.offscreen),
      bubble: spec.bubble,
    })
  }
  return {
    entries,
    compact,
    dense,
    border: bBorder,
    radius: bRadius,
  }
})

/**
 * 跟随车辆点位的气泡：冻结排版结果按地图内容坐标随地图整体平移 / 缩放，
 * 连线与尾角每帧按实时位置重算，因此平移缩放时整体平滑移动，不会重排抖动。
 */
const pinBubbleViews = computed<PinBubbleView[]>(() => {
  const layout = pinBubbleLayout.value
  if (!layout.entries.length) return []
  const { k, padX, padY } = bldBase.value
  const { compact, dense, border: bBorder, radius: bRadius } = layout
  const vw = viewportBox.w > 0 ? viewportBox.w : viewBoxSize.value.w
  const vh = bubbleVh.value
  const scale = k * tf.s
  // 避让半径比实际绘制的圆点大一圈：气泡贴边不压点位，视觉上留出呼吸感
  const dotR = Math.max(5, 4.4 * unit.value * scale)
  const dotClear = dotR + 5
  const markers = new Map(markerViews.value.map((marker) => [marker.id, marker]))
  const views: PinBubbleView[] = []
  for (const entry of layout.entries) {
    const marker = markers.get(entry.id)
    if (!marker) continue
    const liveX = tf.x + tf.s * (padX + marker.x * k)
    const liveY = tf.y + tf.s * (padY + marker.y * k)
    const [dx, dy] = pinOffsetNow(entry)
    const box: BubbleRect = {
      x: liveX + dx,
      y: liveY + dy,
      w: entry.w,
      h: entry.h,
    }
    // 连线收到点位符号外框外缘（含白色描边与选中环），不留多余空白
    const outline = marker.r * DEVICE_MARKER_OUTLINE_RATIO
    const baseR = marker.r * (marker.shape === 'triangle' ? 1.05 : 1) + outline / 2
    const ringW = Math.max(marker.r * 0.36, 0.9 * unit.value)
    const ringR = marker.r * 1.7 + ringW / 2
    const tipR = (marker.active ? Math.max(baseR, ringR) : baseR) * scale
    const leader = leaderOf(box, { x: liveX, y: liveY, r: dotClear, tipR }, 6)
    const visual = pinLeaderVisual(box, bBorder, bRadius, leader)
    views.push({
      id: entry.id,
      left: box.x,
      top: box.y,
      w: box.w,
      h: box.h,
      title: entry.bubble.title,
      subtitle: entry.bubble.subtitle,
      titleParts: bubbleParts(entry.bubble.title),
      subParts: bubbleParts(entry.bubble.subtitle),
      color: props.bubbleMono ? '#000000' : (entry.bubble.color ?? '#0F3D91'),
      borderColor: props.bubbleMono ? undefined : entry.bubble.borderColor,
      compact,
      dense,
      outsideMap:
        box.x < -0.5 || box.y < -0.5 || box.x + box.w > vw + 0.5 || box.y + box.h > vh + 0.5,
      // 拖动中的点位气泡置顶；其余按点位顺序递增，后出的不挡住先出的
      z: entry.id === focusMarkerId.value ? 60 : 6 + entry.order,
      leader,
      hasLeader: visual.hasLeader,
      tail: visual.tail,
      border: bBorder,
      radius: bRadius,
    })
  }
  return views
})

/* -------------------------------- 手势与视图 -------------------------------- */

/**
 * 交互对齐高德地图的习惯：
 * - 滚轮 / 触控板捏合以指针所在点为锚点缩放，指针下的地物保持不动
 * - 双指捏合以两指中点为锚点缩放，并跟随中点平移
 * - 双击原地放大一档，已到上限则双击回全景
 * - 拖动松手带惯性，缩放后底图始终铺满视口，拖不出白边
 */
const MIN_SCALE = 1
const MAX_SCALE = 4
/** 滚轮每像素的缩放系数，指数曲线，手感接近地图产品 */
const WHEEL_RATE = 0.0016

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value))
}

function clamp(next: { x: number; y: number; s: number }): { x: number; y: number; s: number } {
  const s = clampScale(next.s)
  const panH = panViewH()
  // 1 倍：横向完全贴合，纵向若地图窗口向下长开（panH > 排版高度），
  // 内容可在多出来的这段高度里上下拖动，但仍允许停留在首屏原位（不强制移动）。
  if (s <= 1.0005) {
    if (panH > viewportBox.h + 0.5) {
      return { s: 1, x: 0, y: Math.min(panH - viewportBox.h, Math.max(0, next.y)) }
    }
    // 回到 1 倍就完全归位，避免浮点残留导致画面轻微错位
    return { s: 1, x: 0, y: 0 }
  }
  // 放大后内容边界限制在窗口范围内：能覆盖时盖满不露白边，覆盖不了时可在剩余高度里滑动
  const contentH = viewportBox.h * s
  const minY = Math.min(0, panH - contentH)
  const maxY = Math.max(0, panH - contentH)
  return {
    s,
    x: Math.min(0, Math.max(viewportBox.w - viewportBox.w * s, next.x)),
    y: Math.min(maxY, Math.max(minY, next.y)),
  }
}

function apply(next: { x: number; y: number; s: number }): void {
  Object.assign(tf, clamp(next))
  scheduleViewEmit()
}

/* ------------------------- 视图上报（供页面记现场） ------------------------- */

/**
 * 拖动、惯性、滚轮缩放都会连续改 tf：每帧都 emit 会让父页面的响应式与
 * sessionStorage 写入变成无谓的抖动，这里节流到 120ms 上报一次。
 * 真正的精确值在页面卸载前用 getView() 一次性取（见 defineExpose）。
 */
let viewEmittedAt = 0
let viewTimer = 0

function emitView(): void {
  viewEmittedAt = performance.now()
  emit('viewChange', { x: tf.x, y: tf.y, s: tf.s })
}

function scheduleViewEmit(): void {
  if (performance.now() - viewEmittedAt >= 120) {
    emitView()
    return
  }
  if (viewTimer) return
  viewTimer = window.setTimeout(() => {
    viewTimer = 0
    emitView()
  }, 120)
}

/** 当前视图（页面在卸载前取一次，保证拿到的是最后一次手势后的精确位置） */
function getView(): MapViewState {
  return { x: tf.x, y: tf.y, s: tf.s }
}

/* ------------------------- 地图 / 页面滚动交接 ------------------------- */

/**
 * 地图嵌在可滚动的页面里，两者是嵌套滚动关系。期望行为：
 *
 *   手指上滑 → 地图先平移；地图顶到下边界后，**同一次手势**的剩余位移接着滚页面；
 *   手指下滑 → 同理先平移，顶到上边界后转交页面，继续展示地图上方内容。
 *
 * 为什么必须自己写 scrollTop，不能「放开手让浏览器滚」：
 *   1. `.map-viewport` 整个子树是 touch-action:none，系统滚动手势在这里被彻底禁掉；
 *   2. 一次手势只要 preventDefault 过一次（捏合、或者别的原因），浏览器就不会再为它
 *      启动原生滚动，中途「交还」不存在这个机制。
 *   所以这里读手指位移、按帧写外层 scrollTop，跟手滚动。
 */

/** 本次手势里页面已经滚过的像素总量：>0 说明手势尾部由页面接管，松手不再甩地图 */
let pageScrolled = 0

/**
 * 滚动累积器。慢速滑动时每帧位移常常不足 1px，直接写 scrollTop 会被取整吃掉，
 * 表现为「慢慢滑完全不动」。先攒着，攒够整像素再写，零头留到下一帧。
 */
let scrollRest = 0

/** 页面滚动的速度与惯性帧（和地图惯性互斥，谁最后接管手势谁甩） */
let pageVelocity = 0
let pageInertiaRaf = 0

/** 找最近的可纵向滚动祖先：跳过 overflow:hidden 的包装层，只认真正滚得动的 */
function scrollParentOf(el: HTMLElement | null): HTMLElement | null {
  let node = el?.parentElement ?? null
  while (node && node !== document.body && node !== document.documentElement) {
    const style = getComputedStyle(node)
    if (/auto|scroll|overlay/.test(style.overflowY) && node.scrollHeight > node.clientHeight + 1) {
      return node
    }
    node = node.parentElement
  }
  return null
}

/**
 * 把地图没消化掉的纵向位移交给页面。
 * dy = 手指位移 − 地图实际位移：手指上滑为负，此时 scrollTop 要增大（页面往下滚）。
 */
function handoffScroll(dy: number): void {
  const scroller = gesture.scroller
  if (!scroller || !dy) return
  pageVelocity = pageVelocity * 0.35 + -dy * 0.65
  scrollRest += dy
  const step = Math.trunc(scrollRest)
  if (!step) return
  scrollRest -= step
  const before = scroller.scrollTop
  scroller.scrollTop = before - step
  pageScrolled += Math.abs(scroller.scrollTop - before)
}

function stopPageInertia(): void {
  if (pageInertiaRaf) cancelAnimationFrame(pageInertiaRaf)
  pageInertiaRaf = 0
}

/** 松手后让页面接着滑一段，手感和原生滚动一致；顶到上下边界立即停，不回弹 */
function startPageInertia(): void {
  stopPageInertia()
  if (Math.abs(pageVelocity) < 1.5) return
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return
  }
  const step = (): void => {
    pageVelocity *= 0.94
    if (Math.abs(pageVelocity) < 0.4) {
      pageInertiaRaf = 0
      return
    }
    const scroller = gesture.scroller
    if (!scroller) {
      pageInertiaRaf = 0
      return
    }
    const before = scroller.scrollTop
    scroller.scrollTop = before + pageVelocity
    // 已经到顶/到底：滚动值没变，直接停手，别耗一帧帧空转
    if (scroller.scrollTop === before) {
      pageInertiaRaf = 0
      return
    }
    pageInertiaRaf = requestAnimationFrame(step)
  }
  pageInertiaRaf = requestAnimationFrame(step)
}

const zoomed = computed(() => Math.abs(tf.s - 1) > 0.001 || tf.x !== 0 || tf.y !== 0)
const canZoomIn = computed(() => tf.s < MAX_SCALE - 0.001)
const canZoomOut = computed(() => tf.s > MIN_SCALE + 0.001)

/**
 * 以视口内 (px,py) 为锚点缩放，该点下的地物保持不动。
 * dx/dy 叠加在结果上，供双指捏合跟随中点平移。
 */
function zoomAt(px: number, py: number, factor: number, dx = 0, dy = 0): void {
  const next = clampScale(tf.s * factor)
  const k = next / tf.s
  apply({ s: next, x: px - k * (px - tf.x) + dx, y: py - k * (py - tf.y) + dy })
  emitUserAct('zoom')
}

/** 按钮缩放：没有指针位置时以视口中心为锚点（地图产品习惯） */
function zoomBy(factor: number): void {
  stopInertia()
  zoomAt(viewportBox.w / 2, viewportBox.h / 2, factor)
}

/**
 * 回到全景。
 *
 * `silent` 用于程序化复位（底图异步到位后的重新对位）：那不是用户操作，
 * 不能再发 userAct —— 详情页收到 userAct 会把信息抽屉收成 peek，
 * 于是底图一到，抽屉就自己缩下去（申请详情偶发「一打开就是收起状态」就是这个）。
 */
function reset(options: { silent?: boolean } = {}): void {
  stopInertia()
  stopPageInertia()
  pointers.clear()
  dragging.value = false
  Object.assign(tf, { x: 0, y: 0, s: 1 })
  relayoutNow()
  if (!options.silent) emitUserAct('zoom')
  scheduleViewEmit()
}

/**
 * 把视图恢复到 initialView（没有就回到全景）。
 *
 * 两个时机都要走这里：
 *   1. 组件挂载、容器量好尺寸之后 —— 占道总图从详情页返回时靠它还原；
 *   2. 底图异步到位（map.viewBox 变化）之后 —— 原来的实现直接 reset()，
 *      会把刚还原的缩放与中心位置又打回全景。
 */
function restoreView(): void {
  const init = props.initialView
  if (init && Number.isFinite(init.s) && init.s > MIN_SCALE + 0.0005) {
    stopInertia()
    stopPageInertia()
    pointers.clear()
    dragging.value = false
    Object.assign(tf, clamp({ x: init.x, y: init.y, s: init.s }))
    relayoutNow()
    return
  }
  reset({ silent: true })
}

/* 惯性：松手后按摩擦衰减继续平移，碰到边界立即停 */
let inertiaRaf = 0

function stopInertia(): void {
  if (inertiaRaf) cancelAnimationFrame(inertiaRaf)
  inertiaRaf = 0
}

function startInertia(): void {
  stopInertia()
  if (tf.s <= 1.0005) return
  if (typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return
  }
  let vx = velocity.x
  let vy = velocity.y
  if (Math.hypot(vx, vy) < 1.5) return
  const step = (): void => {
    vx *= 0.92
    vy *= 0.92
    if (Math.hypot(vx, vy) < 0.35) {
      inertiaRaf = 0
      return
    }
    const beforeX = tf.x
    const beforeY = tf.y
    apply({ s: tf.s, x: beforeX + vx, y: beforeY + vy })
    // 已经顶到边界，不用再跑
    if (tf.x === beforeX && tf.y === beforeY) {
      inertiaRaf = 0
      return
    }
    inertiaRaf = requestAnimationFrame(step)
  }
  inertiaRaf = requestAnimationFrame(step)
}

/* 缩放控件：按住不放连续缩放，和地图产品的按钮手感一致 */
let holdDelay = 0
let holdRepeat = 0

function pressZoom(factor: number): void {
  zoomBy(factor)
  stopHold()
  holdDelay = window.setTimeout(() => {
    holdRepeat = window.setInterval(() => zoomBy(factor), 80)
  }, 420)
}

function stopHold(): void {
  window.clearTimeout(holdDelay)
  window.clearInterval(holdRepeat)
  holdDelay = 0
  holdRepeat = 0
}

/** 指针点击已由 pointerdown 处理，这里只接键盘触发的 click（detail 为 0） */
function onZoomClick(factor: number, event: MouseEvent): void {
  if (event.detail !== 0) return
  zoomBy(factor)
}

/**
 * 屏幕坐标 → 地图 viewBox 坐标。
 *
 * 这里不能再用 `getScreenCTM()`：地图的缩放平移是加在父元素 `.map-transform`
 * 上的 CSS transform，部分移动端内核（iOS Safari / 各家 WebView）计算
 * `getScreenCTM` 时不会把祖先生效的 CSS transform 算进去，1 倍时正好蒙对，
 * 一放大就整体偏移，表现为「放大后点路没反应」。
 *
 * 改用 `getBoundingClientRect()`：它一定包含所有祖先的 CSS transform，
 * 再按 preserveAspectRatio="xMidYMid meet"（默认值）把 viewBox 等比铺进去，
 * 各家浏览器结果一致。viewBox 自带 x/y 偏移时也一并算上。
 */
function localPoint(clientX: number, clientY: number): { x: number; y: number } | null {
  const svg = svgRef.value
  if (!svg) return null
  const rect = svg.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  const box = viewBoxValue.value
  // meet：整段 viewBox 必须装进元素，取较小的缩放比，剩余部分居中留边
  const k = Math.min(rect.width / box.w, rect.height / box.h)
  const padX = (rect.width - box.w * k) / 2
  const padY = (rect.height - box.h * k) / 2
  return {
    x: box.x + (clientX - rect.left - padX) / k,
    y: box.y + (clientY - rect.top - padY) / k,
  }
}

/** 当前 1 个 viewBox 单位等于多少屏幕像素（含 CSS 缩放），命中半径按它折算 */
function pxPerUnit(): number {
  const svg = svgRef.value
  const rect = svg?.getBoundingClientRect()
  if (!rect || !rect.width) return unit.value
  return Math.min(rect.width / viewBoxValue.value.w, rect.height / viewBoxValue.value.h)
}

function hitRoad(at: { x: number; y: number }): string | null {
  let best: { id: string; dist: number } | null = null
  // 命中半径按当前实际缩放折算成屏幕像素：手指比鼠标粗，容差给宽一点，
  // 让「点在路边上」也能选中；放大后按比例缩回，不会一点就选中一大片
  const screenPx = gesture.pointerType === 'mouse' ? 16 : 24
  const tolerance = screenPx / Math.max(pxPerUnit(), 0.01)
  for (const road of roads.value) {
    if (road.geometry.kind !== 'polyline') continue
    const dist = distanceToPolyline([at.x, at.y], road.geometry.points)
    if (dist <= tolerance && (!best || dist < best.dist)) best = { id: road.id, dist }
  }
  return best?.id ?? null
}

/** 分段截取模式命中：断点圆点或待分段道路本身都算按中（按住道路任意位置即可拖动断点） */
function hitSplitRoad(at: { x: number; y: number }): boolean {
  const target = splitView.value
  if (!target || !props.splitRoad) return false
  const screenPx = gesture.pointerType === 'mouse' ? 16 : 26
  const tolerance = screenPx / Math.max(pxPerUnit(), 0.01)
  if (Math.hypot(at.x - target.cut[0], at.y - target.cut[1]) <= Math.max(tolerance, target.r * 2.2)) {
    return true
  }
  return distanceToPolyline([at.x, at.y], target.points) <= tolerance
}

/** 分段截取模式下指针位置对应道路上的长度比例 */
function splitRatioAt(at: { x: number; y: number }): number | null {
  const target = splitView.value
  if (!target) return null
  return ratioAtPoint([at.x, at.y], target.points)
}

/**
 * 气泡命中：气泡已经是屏幕坐标了，直接拿指针位置和屏幕矩形比，
 * 不用再把点换算回 viewBox（那样反而容易和渲染差一截）。
 */
/**
 * 点位气泡（带引线的 pin 气泡）命中：与没有引线的 .map-bubble 一样，
 * 气泡本身不拦截指针事件，统一由地图容器按屏幕矩形判定。
 * 这样手指落在气泡上也能直接拖动地图 / 捏合缩放；只有没有形成拖动的短按
 * 才在 onPointerUp 里派发 bubbleClick。
 *
 * 倒序遍历：后渲染的气泡盖在前面，命中优先级与视觉层级一致；
 * 溢出到地图可视区外的气泡（is-outside）不参与命中，避免挡住页面控件。
 */
function hitPinBubble(clientX: number, clientY: number): string | null {
  const box = viewport.value?.getBoundingClientRect()
  if (!box) return null
  const px = clientX - box.left
  const py = clientY - box.top
  const list = pinBubbleViews.value
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const pin = list[i]
    if (pin.outsideMap) continue
    if (
      px >= pin.left &&
      px <= pin.left + pin.w &&
      py >= pin.top &&
      py <= pin.top + pin.h
    ) {
      return pin.id
    }
  }
  return null
}

function hitBubble(clientX: number, clientY: number): string | null {
  const box = viewport.value?.getBoundingClientRect()
  if (!box) return null
  const px = clientX - box.left
  const py = clientY - box.top
  for (const bubble of bubbleViews.value) {
    if (
      px >= bubble.left &&
      px <= bubble.left + bubble.w &&
      py >= bubble.top &&
      py <= bubble.top + bubble.h
    ) {
      return bubble.key
    }
  }
  return null
}

/**
 * 点位命中：SVG 层是 pointer-events:none（指针事件统一由容器判定），
 * 所以不能靠 event.target 找 data-marker-id，得按屏幕容差做几何判定。
 */
function hitMarker(at: { x: number; y: number }): { id: string; featureId: string } | null {
  const screenPx = gesture.pointerType === 'mouse' ? 11 : 17
  const tolerance = screenPx / Math.max(pxPerUnit(), 0.01)
  let best: { id: string; featureId: string; dist: number } | null = null
  for (const marker of markerViews.value) {
    const dist = Math.hypot(at.x - marker.x, at.y - marker.y)
    if (dist <= tolerance && (!best || dist < best.dist)) {
      best = { id: marker.id, featureId: marker.featureId, dist }
    }
  }
  return best ? { id: best.id, featureId: best.featureId } : null
}

/** 双指落下：拦掉 Safari 的页面缩放，并接管这次手势（不再平移、不再拖点位） */
function onTouchStart(event: TouchEvent): void {
  if (!props.interactive || event.touches.length < 2) return
  // 关键：在 touchstart 就 preventDefault，Safari 才不会把这次双指升级成页面缩放
  event.preventDefault()
  const a = event.touches[0]
  const b = event.touches[1]
  touchPinch.active = true
  touchPinch.dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  touchPinch.mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
  touchPinch.rect = viewport.value?.getBoundingClientRect() ?? gesture.rect
  stopInertia()
  dragging.value = false
  // 双指之前那根手指可能已经按在点位上：这次手势到此为止，别在松手后又接着拖点位
  if (gesture.marker) flushMarkerMove()
  if (gesture.split) flushSplitMove()
  gesture.split = false
  gesture.marker = null
  dragMarkerId.value = null
  // 清空指针表：Pointer Events 那边不再参与这次双指手势，避免与触摸捏合重复缩放
  pointers.clear()
}

function onTouchMove(event: TouchEvent): void {
  if (!props.interactive || !touchPinch.active || event.touches.length < 2) return
  event.preventDefault()
  const a = event.touches[0]
  const b = event.touches[1]
  const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
  const mid = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
  const box = touchPinch.rect
  if (box && touchPinch.dist > 0 && dist > 0) {
    zoomAt(
      touchPinch.mid.x - box.left,
      touchPinch.mid.y - box.top,
      dist / touchPinch.dist,
      mid.x - touchPinch.mid.x,
      mid.y - touchPinch.mid.y,
    )
  }
  touchPinch.dist = dist
  touchPinch.mid = mid
}

function onTouchEnd(event: TouchEvent): void {
  // 少于两指就结束这次捏合；剩下一根手指抬手后重新按下才开始平移
  if (event.touches.length < 2) touchPinch.active = false
}

/** WebKit 私有手势事件：直接拦掉，双指不会把整页放大 */
function onGestureStart(event: Event): void {
  if (!props.interactive) return
  event.preventDefault()
}

function onPointerDown(event: PointerEvent): void {
  if (!props.interactive) return
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const host = event.currentTarget as HTMLElement
  stopInertia()
  stopPageInertia()
  try {
    host.setPointerCapture(event.pointerId)
  } catch {
    /* 个别 WebView 不支持，忽略即可 */
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  gesture.rect = host.getBoundingClientRect()
  gesture.pointerType = event.pointerType || 'mouse'
  // 按在车辆点位上：这次拖动是在挪车，不是平移地图（只读点位不做判定，按上去照样平移）
  const at = localPoint(event.clientX, event.clientY)
  gesture.split = false
  if (pointers.size === 1 && props.splitRoad && at && hitSplitRoad(at)) {
    // 分段截取模式：按住断点或待分段道路任意位置 → 拖动断点调整截取位置（不平移地图）
    gesture.split = true
    gesture.marker = null
    dragMarkerId.value = null
    gesture.moved = false
    gesture.startX = event.clientX
    gesture.startY = event.clientY
    gesture.lastDist = 0
    gesture.lastMid = null
    velocity.x = 0
    velocity.y = 0
    gesture.scroller = scrollParentOf(host)
    pageScrolled = 0
    scrollRest = 0
    pageVelocity = 0
    const ratio = splitRatioAt(at)
    if (ratio !== null) queueSplitMove(ratio)
    return
  }
  gesture.marker = props.markerDraggable && at ? hitMarker(at) : null
  // 正在拖的点位，它的气泡临时提到最上层，避免被相邻气泡压住看不见
  dragMarkerId.value = gesture.marker?.id ?? null
  // 按下就通知页面切卡片：点位 → 下方数据是「按下即联动」，不用等拖动或抬手
  if (gesture.marker) emit('markerPick', gesture.marker.id, gesture.marker.featureId)
  if (pointers.size === 1) {
    gesture.moved = false
    gesture.startX = event.clientX
    gesture.startY = event.clientY
    gesture.lastDist = 0
    gesture.lastMid = null
    velocity.x = 0
    velocity.y = 0
    // 每次手势起始重算滚动容器：列表/详情内容长度会变，缓存会失效
    gesture.scroller = scrollParentOf(host)
    pageScrolled = 0
    scrollRest = 0
    pageVelocity = 0
  } else {
    // 多指落下说明是捏合，抬手时不能再当成点选路段
    gesture.moved = true
    gesture.lastDist = 0
    gesture.lastMid = null
    dragging.value = false
    // 第一根手指可能正按在点位上：先把已算出的里程落库，再放弃这次拖动，
    // 否则捏合结束后松掉一根手指，点位会被剩下那根接着拖走
    if (gesture.marker) flushMarkerMove()
    gesture.marker = null
    gesture.split = false
    dragMarkerId.value = null
  }
}

/**
 * 拖动点位的里程回写：按帧合并。
 *
 * pointermove 在手机上可以比屏幕刷新快（120Hz 采样、60Hz 渲染），逐条回写会让上层
 * 表单反复重建、卡片文字抖动。这里只保留「本帧最新值」，每帧最多派发一次；
 * 抬手前再 flush 一次，保证最后落点不会丢。
 */
let pendingMarkerMove: { id: string; atM: number } | null = null
let markerMoveFrame = 0

function queueMarkerMove(id: string, atM: number): void {
  pendingMarkerMove = { id, atM }
  if (markerMoveFrame) return
  markerMoveFrame = requestAnimationFrame(() => {
    markerMoveFrame = 0
    flushMarkerMove()
  })
}

function flushMarkerMove(): void {
  if (markerMoveFrame) {
    cancelAnimationFrame(markerMoveFrame)
    markerMoveFrame = 0
  }
  const payload = pendingMarkerMove
  pendingMarkerMove = null
  if (payload) emit('markerMove', payload.id, payload.atM)
}

/** 分段断点拖动回传：同样按帧合并，避免高频 pointermove 让上层反复重算 */
let pendingSplitRatio: number | null = null
let splitMoveFrame = 0

function queueSplitMove(ratio: number): void {
  pendingSplitRatio = ratio
  if (splitMoveFrame) return
  splitMoveFrame = requestAnimationFrame(() => {
    splitMoveFrame = 0
    flushSplitMove()
  })
}

function flushSplitMove(): void {
  if (splitMoveFrame) {
    cancelAnimationFrame(splitMoveFrame)
    splitMoveFrame = 0
  }
  const ratio = pendingSplitRatio
  pendingSplitRatio = null
  if (ratio !== null) emit('splitMove', ratio)
}

function onPointerMove(event: PointerEvent): void {
  const prev = pointers.get(event.pointerId)
  if (!prev) return
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (
    Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > tapSlop()
  ) {
    gesture.moved = true
  }
  if (!props.interactive) return
  const list = [...pointers.values()]
  if (gesture.split && list.length === 1) {
    // 拖动分段断点：投影回待分段道路，沿道路移动截取位置
    const at = localPoint(event.clientX, event.clientY)
    if (at) {
      const ratio = splitRatioAt(at)
      if (ratio !== null) queueSplitMove(ratio)
    }
    gesture.moved = true
    return
  }
  if (gesture.marker && list.length === 1) {
    // 拖动车辆点位：投影回所属路段，换算成里程;超出该点位的可拖动区间就贴在边界上
    const at = localPoint(event.clientX, event.clientY)
    const road = roads.value.find((item) => item.id === gesture.marker?.featureId)
    if (at && road && road.geometry.kind === 'polyline') {
      const lengthM = road.geometry.lengthM || 0
      const marker = props.markers.find((item) => item.id === gesture.marker?.id)
      if (marker) {
        const ratio = ratioAtPoint([at.x, at.y], road.geometry.points)
        const [px, py] = pointAlong(road.geometry.points, ratio)
        // 指针离这条路段太远（多半是拖到别的路段上去了）就不跟手，点位停在最后一个合法位置
        const slack = 36 / Math.max(pxPerUnit(), 0.0001)
        if (Math.hypot(at.x - px, at.y - py) <= slack) {
          const raw = ratio * lengthM
          const lo = Math.max(0, marker.minM ?? 0)
          const hi = Math.max(lo, Math.min(marker.maxM ?? lengthM, lengthM || marker.maxM || 0))
          queueMarkerMove(gesture.marker.id, Math.round(Math.min(Math.max(raw, lo), hi)))
        }
      }
    }
    gesture.moved = true
    return
  }
  if (list.length === 1) {
    // 手势已经构成拖动（哪怕地图正贴着边界、位移交给了页面）：通知页面把面板收起。
    // 判定用「手指位移」而不是「地图有没有真的动」，否则初始就贴合取景时永远收不起来。
    if (gesture.moved) emitUserAct('pan')
    const dx = event.clientX - prev.x
    const dy = event.clientY - prev.y
    const beforeX = tf.x
    const beforeY = tf.y
    apply({ s: tf.s, x: tf.x + dx, y: tf.y + dy })
    // 地图真正消化掉的位移；顶到边界后 clamp 会吃掉一部分
    const usedX = tf.x - beforeX
    const usedY = tf.y - beforeY
    if (usedX || usedY) dragging.value = true
    // 地图吃不下的纵向位移接着滚页面，一次手势内完成交接
    handoffScroll(dy - usedY)
    // 惯性只按地图真实位移算：页面在滚的时候，不该带着地图一起甩出去
    velocity.x = velocity.x * 0.35 + usedX * 0.65
    velocity.y = velocity.y * 0.35 + usedY * 0.65
    return
  }
  // 触摸设备上捏合由 onTouchMove 负责；这里只服务「不发 touch 事件」的指针设备，
  // 两套都跑会把缩放速率叠成两倍
  if (list.length === 2 && !touchPinch.active) {
    const [a, b] = list
    const dist = Math.hypot(a.x - b.x, a.y - b.y)
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const box = gesture.rect
    if (box && gesture.lastDist > 0 && gesture.lastMid) {
      zoomAt(
        gesture.lastMid.x - box.left,
        gesture.lastMid.y - box.top,
        dist / gesture.lastDist,
        mid.x - gesture.lastMid.x,
        mid.y - gesture.lastMid.y,
      )
    }
    gesture.lastDist = dist
    gesture.lastMid = mid
  }
}

/**
 * 触摸抬起后浏览器还会补发一次 click（点击穿透）。如果这次 click 落在刚刚弹出的
 * 弹层遮罩上，遮罩的「点空白关闭」会立刻把弹层关掉 —— 手机上表现为「点了道路，
 * 信息一闪就没了」甚至「完全没反应」。这里在捕获阶段吞掉紧跟点击的那一次 click。
 */
let ghostClickUntil = 0
let ghostTimer = 0

function swallowGhostClick(event: MouseEvent): void {
  if (performance.now() > ghostClickUntil) {
    releaseGhostClick()
    return
  }
  ghostClickUntil = 0
  event.preventDefault()
  event.stopPropagation()
}

function releaseGhostClick(): void {
  document.removeEventListener('click', swallowGhostClick, true)
  window.clearTimeout(ghostTimer)
  ghostTimer = 0
  ghostClickUntil = 0
}

function guardGhostClick(): void {
  ghostClickUntil = performance.now() + 320
  document.addEventListener('click', swallowGhostClick, true)
  window.clearTimeout(ghostTimer)
  ghostTimer = window.setTimeout(releaseGhostClick, 360)
}

function onPointerUp(event: PointerEvent): void {
  // 捏合开始时指针表被清空、或被 Safari 判成页面手势后取消：这类抬起不再当点选
  if (!pointers.has(event.pointerId)) return
  pointers.delete(event.pointerId)
  if (pointers.size < 2) {
    gesture.lastDist = 0
    gesture.lastMid = null
  }
  if (pointers.size > 0) return
  dragging.value = false
  if (gesture.split) {
    // 拖完分段断点后这次抬起不再参与点选/双击判定；先把最后一帧还没派发的比例补发出去
    flushSplitMove()
    gesture.split = false
    gesture.lastTapHit = true
    return
  }
  if (gesture.marker) {
    // 拖完点位后这次抬起不再参与点选/双击判定；先把最后一帧还没派发的里程补发出去
    flushMarkerMove()
    gesture.marker = null
    dragMarkerId.value = null
    gesture.lastTapHit = true
    return
  }
  // 抬起时再量一次位移：移动事件丢了也能兜住，避免把手抖当成拖拽
  if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > tapSlop()) {
    gesture.moved = true
  }
  if (gesture.moved) {
    // 这次手势的尾部交给了页面滚动：松手后让页面接着滑，地图别再跟着甩
    if (props.interactive) {
      if (pageScrolled > 0) startPageInertia()
      else startInertia()
    }
    return
  }
  const box = gesture.rect
  const now = performance.now()
  // 上一次点击已经选中了路段/气泡时，这次点击是要「打开信息」，不是双击缩放
  const doubleTap =
    !gesture.lastTapHit &&
    now - gesture.lastTapAt < 320 &&
    Math.hypot(event.clientX - gesture.lastTapX, event.clientY - gesture.lastTapY) < 24
  if (doubleTap && box && props.interactive) {
    gesture.lastTapAt = 0
    zoomAt(
      event.clientX - box.left,
      event.clientY - box.top,
      canZoomIn.value ? 1.7 : 1 / Math.max(1.7, tf.s),
    )
    return
  }
  gesture.lastTapAt = now
  gesture.lastTapX = event.clientX
  gesture.lastTapY = event.clientY
  // 点位气泡（带引线）与普通气泡同一口径：气泡不拦截指针事件，
  // 手势已在上方判成拖动就直接平移/缩放地图；只有没拖动时这里才当点击派发。
  // 放在 tapLocked 之前：旧实现里 pin 气泡由自身 click 触发，全屏锁定点选时也照常响应。
  const pinBubble = hitPinBubble(event.clientX, event.clientY)
  if (pinBubble) {
    gesture.lastTapHit = true
    if (event.pointerType !== 'mouse') guardGhostClick()
    emit('bubbleClick', pinBubble)
    emitUserAct('tap')
    return
  }
  // 锁定点选时不响应点路/点气泡：全屏里仍可挪点位、平移和缩放，但不会误加路段
  if (props.tapLocked) {
    emitUserAct('tap')
    return
  }
  const at = localPoint(event.clientX, event.clientY)
  if (!at) return
  // 气泡压在道路上方，先判气泡，避免点气泡被当成点路
  const bubble = hitBubble(event.clientX, event.clientY)
  if (bubble) {
    gesture.lastTapHit = true
    if (event.pointerType !== 'mouse') guardGhostClick()
    emit('bubbleClick', bubble)
    emitUserAct('tap')
    return
  }
  const id = hitRoad(at)
  gesture.lastTapHit = Boolean(id)
  if (id) {
    if (event.pointerType !== 'mouse') guardGhostClick()
    emit('roadClick', id, { x: at.x, y: at.y })
    return
  }
  // 点在空白处：没有选中任何内容，只当作「我看地图」——让下方面板收下去
  emitUserAct('tap')
}

function onPointerCancel(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  stopPageInertia()
  if (pointers.size === 0) {
    dragging.value = false
    gesture.marker = null
    dragMarkerId.value = null
    // 取消时不丢当前落点：按最后一帧的值落库，卡片显示的位置与点位一致
    flushMarkerMove()
    if (gesture.split) flushSplitMove()
    gesture.split = false
  }
}

function onWheel(event: WheelEvent): void {
  // 小尺寸只读地图（表单里的缩略图）不接管滚轮，页面该滚就滚
  if (!props.interactive) return
  event.preventDefault()
  const box = viewport.value?.getBoundingClientRect()
  if (!box) return
  stopInertia()
  // 触控板捏合走 ctrlKey 的滚轮事件，每格位移更小，斜率要放大
  const rate = event.ctrlKey ? 0.006 : WHEEL_RATE
  zoomAt(
    event.clientX - box.left,
    event.clientY - box.top,
    Math.exp(-event.deltaY * rate),
  )
}

onMounted(() => {
  const host = viewport.value
  if (!host) return
  syncViewport = (): void => {
    // clientWidth/Height 在 iOS 上是小数，取整后再用于排版：气泡收边不会差半个像素被圆角切到
    const w = Math.round(host.clientWidth)
    // 指定 layoutHeight 时排版按固定高度走：地图窗口向下长开时内容不重排、不位移
    const h = props.layoutHeight > 0 ? Math.round(props.layoutHeight) : Math.round(host.clientHeight)
    // 尺寸没变就直接跳过：ResizeObserver / visualViewport 常在首屏连发多次，
    // 每次写 viewportBox 都会让气泡重新排版一遍
    if (w === viewportBox.w && h === viewportBox.h) return
    viewportBox.w = w
    viewportBox.h = h
    // 容器尺寸变了（旋屏、键盘收起），已放大的视图重新夹到合法范围
    if (zoomed.value) apply({ ...tf })
  }
  syncViewport()
  // 挂载即还原：从详情页返回总图时，缩放级别与中心位置跟离开前一模一样
  restoreView()
  resizeObserver = new ResizeObserver(() => syncViewport?.())
  resizeObserver.observe(host)
  /*
   * 触摸手势必须是非被动监听，才能在双指时 preventDefault 掉 Safari 的页面缩放
   * （被动监听里的 preventDefault 无效，手势照样被系统接管）。
   * gesturestart 是 WebKit 私有事件，拦掉它可以彻底关掉「整页双指放大」。
   */
  host.addEventListener('touchstart', onTouchStart, { passive: false })
  host.addEventListener('touchmove', onTouchMove, { passive: false })
  host.addEventListener('touchend', onTouchEnd)
  host.addEventListener('touchcancel', onTouchEnd)
  host.addEventListener('gesturestart', onGestureStart as EventListener)
  /*
   * iOS 18 Safari 的地址栏 / 工具栏收起时，visualViewport 先变、布局容器后跟上，
   * 中间这一小段里容器高度还是旧的，气泡会按旧高度收边、被底栏压住一截。
   * 这里跟着 visualViewport 的 resize 再同步一次，气泡立刻按新高度重排。
   */
  const vv = window.visualViewport
  if (vv) {
    viewportListener = (): void => {
      syncViewport?.()
    }
    vv.addEventListener('resize', viewportListener)
    vv.addEventListener('scroll', viewportListener)
  }
})

/*
 * 底图换了（换了路网快照 / 首次异步到位）要重新对位：有 initialView 就还原到它，
 * 没有就回全景。这里不能用 reset()，否则从详情页返回后底图一到就又把视图打回原样。
 */
watch(
  () => map.viewBox,
  () => restoreView(),
)

/*
 * 排版高度切换（如全屏 / 退出全屏）后重新同步视口基准；
 * 抽屉拖动不会改 layoutHeight，因此不会触发这里，地图内容保持不动。
 */
watch(
  () => props.layoutHeight,
  () => {
    syncViewport?.()
  },
  { flush: 'post' },
)

/*
 * 缩放停手后再重排：手势期间（滚轮 / 捏合 / 按钮连点）气泡只按固定偏移跟随锚点，
 * 不逐帧重排；缩放值稳定一小段时间后按当前视图重排一次，并平滑过渡到新布局。
 * 纯平移不改 tf.s，因此不会触发重排。
 */
watch(
  () => tf.s,
  (s) => {
    if (Math.abs(s - layoutTf.value.s) < 1e-4) {
      if (zoomSettleTimer) {
        clearTimeout(zoomSettleTimer)
        zoomSettleTimer = 0
      }
      return
    }
    if (zoomSettleTimer) clearTimeout(zoomSettleTimer)
    zoomSettleTimer = window.setTimeout(() => {
      zoomSettleTimer = 0
      if (Math.abs(tf.s - layoutTf.value.s) < 1e-4) return
      relayoutSmooth()
    }, ZOOM_SETTLE_DELAY)
  },
  { flush: 'post' },
)

/*
 * 数据内容、视口尺寸或气泡规格变化：立即用当前视图重排，保证新数据一出现就落在合法位置。
 * 平移 / 缩放的视图变化不走这里（由 apply / reset / restoreView 驱动，停手后才重排）。
 */
watch(
  [
    () => viewportBox.w,
    () => viewportBox.h,
    () => props.layoutHeight,
    () => props.bottomInset,
    () => props.markers,
    () => props.pointBubbles,
    () => props.bubbles,
    () => props.badges,
    () => props.bubbleMono,
    () => props.bubbleHint,
    () => roads.value,
  ],
  () => relayoutNow(),
  { flush: 'post' },
)

onBeforeUnmount(() => {
  if (viewTimer) {
    clearTimeout(viewTimer)
    viewTimer = 0
  }
  if (zoomSettleTimer) {
    clearTimeout(zoomSettleTimer)
    zoomSettleTimer = 0
  }
  stopSettle()
  resizeObserver?.disconnect()
  resizeObserver = null
  const host = viewport.value
  if (host) {
    host.removeEventListener('touchstart', onTouchStart)
    host.removeEventListener('touchmove', onTouchMove)
    host.removeEventListener('touchend', onTouchEnd)
    host.removeEventListener('touchcancel', onTouchEnd)
    host.removeEventListener('gesturestart', onGestureStart as EventListener)
  }
  touchPinch.active = false
  // 隐藏测量节点跟着组件一起回收，别在 body 上越攒越多
  measureEl?.remove()
  measureEl = null
  measureBox?.remove()
  measureBox = null
  if (viewportListener) {
    const vv = window.visualViewport
    vv?.removeEventListener('resize', viewportListener)
    vv?.removeEventListener('scroll', viewportListener)
    viewportListener = null
  }
  syncViewport = null
  stopInertia()
  stopHold()
  releaseGhostClick()
  if (markerMoveFrame) cancelAnimationFrame(markerMoveFrame)
  markerMoveFrame = 0
  pendingMarkerMove = null
  pointers.clear()
})

/**
 * 供外部（如选段页顶部「复位」按钮）把地图恢复到初始视图；
 * getView 供页面在卸载前取当前视图（占道总图记现场用）。
 */
defineExpose({ reset, getView })
</script>

<template>
  <div class="map-block">
    <div
      ref="viewport"
      class="map-viewport"
      :class="{ 'is-live': interactive, 'is-dragging': dragging }"
      :style="viewportStyle"
      :data-zoom-zone="interactive ? 'map' : undefined"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @wheel="onWheel"
    >
      <div class="map-transform" :style="{ transform: mapTransform }">
        <div
          class="map-canvas"
          :class="{ 'is-labeled': bldLabels.length > 0 }"
          v-html="map.baseContent"
        />
      </div>

      <!--
        市政路名：底图里那三条（武威路 / 黄金园路辅路 / 黄金园路）用屏幕坐标重绘，
        字号固定、沿路旋转，缩放不糊。外围市政路整层下线后底图没有这些折线，
        ctxRoadLabels 为空，这一层整块不渲染。
      -->
      <div v-if="ctxRoadLabels.length" class="road-label-layer">
        <span
          v-for="label in ctxRoadLabels"
          :key="label.key"
          class="road-map-label"
          :style="{
            left: `${label.left}px`,
            top: `${label.top}px`,
            fontSize: `${ROAD_FONT_PX}px`,
            transform: `translate(-50%, -50%) rotate(${label.angle}deg)`,
          }"
        >
          {{ label.name }}
        </span>
      </div>

      <!--
        建筑名独立成层，且不在缩放容器里：字号是屏幕像素，缩放时只挪位置不缩放文字，
        放到最大也是浏览器按 8px 重新排的字，不会像整层拉伸那样发虚。
      -->
      <div v-if="bldLabels.length" class="bld-layer">
        <span
          v-for="label in bldLabels"
          :key="label.key"
          class="bld-name"
          :style="bldLabelStyle(label)"
        >
          {{ label.name }}
        </span>
      </div>

      <div class="map-transform is-overlay" :style="{ transform: mapTransform }">
        <svg ref="svgRef" class="map-overlay" :viewBox="map.viewBox">
          <g v-if="regionViews.length" class="map-region-overlays">
            <g v-for="region in regionViews" :key="`region-${region.id}`">
              <polygon
                :points="region.points"
                :fill="region.color"
                fill-opacity="0.08"
                :stroke="region.color"
                stroke-width="1.8"
                stroke-linejoin="round"
                stroke-linecap="round"
              />
              <g :transform="`translate(${region.cx} ${region.cy})`">
                <circle r="8.5" :fill="region.color" stroke="#ffffff" stroke-width="1.6" />
                <text
                  text-anchor="middle"
                  y="3.4"
                  font-size="10"
                  font-weight="700"
                  fill="#ffffff"
                >
                  {{ region.label }}
                </text>
              </g>
            </g>
          </g>

          <!-- 区域外道路置灰：视觉上区分当前占道区域的可选道路；可选道路随后按底图样式重绘在置灰层之上，避免路口被盖断 -->
          <g v-if="mutedRoadShapes.length" class="map-muted-roads">
            <polyline
              v-for="road in mutedRoadShapes"
              :key="`muted-${road.id}`"
              :points="road.points"
              fill="none"
              stroke="#D5DCE5"
              :stroke-width="road.width"
              stroke-linecap="round"
              stroke-linejoin="round"
              opacity="0.92"
            />
          </g>
          <g v-if="allowedRoadShapes.length" class="map-allowed-roads">
            <template v-for="road in allowedRoadShapes" :key="`allowed-${road.id}`">
              <polyline
                :points="road.points"
                fill="none"
                stroke="#8ED390"
                :stroke-width="road.band"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
              <polyline
                :points="road.points"
                fill="none"
                stroke="#9AE59D"
                :stroke-width="road.inner"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </template>
          </g>

          <g>
            <template v-for="road in roadShapes" :key="road.id">
              <polyline
                :points="road.points"
                fill="none"
                :stroke="road.stroke"
                :stroke-width="road.width"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </template>
          </g>

          <!-- 分段截取模式：待分段道路前后两段高亮 + 可拖动断点 -->
          <g v-if="splitView" class="map-split-overlay">
            <polyline
              :points="splitView.beforePoints"
              fill="none"
              :stroke="splitView.beforeColor"
              :stroke-width="splitView.width"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <polyline
              :points="splitView.afterPoints"
              fill="none"
              :stroke="splitView.afterColor"
              :stroke-width="splitView.width"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <line
              :x1="splitView.cut[0] - splitView.nx * splitView.cutLen"
              :y1="splitView.cut[1] - splitView.ny * splitView.cutLen"
              :x2="splitView.cut[0] + splitView.nx * splitView.cutLen"
              :y2="splitView.cut[1] + splitView.ny * splitView.cutLen"
              stroke="#ffffff"
              :stroke-width="splitView.cutWidth"
              stroke-linecap="round"
            />
            <circle
              :cx="splitView.cut[0]"
              :cy="splitView.cut[1]"
              :r="splitView.r"
              fill="#ffffff"
              stroke="#111827"
              :stroke-width="splitView.strokeWidth"
            />
            <circle
              :cx="splitView.cut[0]"
              :cy="splitView.cut[1]"
              :r="splitView.r * 0.42"
              fill="#111827"
            />
          </g>

          <g v-for="dash in dashedViews" :key="`dash-${dash.id}`">
            <polyline
              :points="dash.points"
              fill="none"
              :stroke="resolveRoadColor('conflict')"
              :stroke-width="dash.width"
              :stroke-dasharray="`${dash.width} ${dash.width}`"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
          </g>

          <g v-for="slice in sliceViews" :key="slice.key">
            <polyline
              :points="slice.points"
              fill="none"
              :stroke="slice.color"
              :stroke-width="slice.width"
              :stroke-linecap="slice.cap"
              :stroke-linejoin="slice.join"
              :stroke-dasharray="slice.dash"
            />
          </g>

          <g
            v-for="marker in markerViews"
            :key="`marker-${marker.id}`"
            :data-marker-shape="marker.shape || 'circle'"
            :data-marker-key="marker.id"
          >
            <!-- 选中态：只套一圈细环，圆点大小、命中范围和拖动都不变（不放大） -->
            <circle
              v-if="marker.active"
              class="marker-ring"
              :cx="marker.x"
              :cy="marker.y"
              :r="marker.r * 1.7"
              fill="none"
              :stroke="marker.color"
              :stroke-width="Math.max(marker.r * 0.36, 0.9 * unit)"
            />
            <circle
              :cx="marker.x"
              :cy="marker.y"
              :r="marker.hitR"
              fill="transparent"
              :data-marker-id="marker.id"
              :data-marker-feature="marker.featureId"
            />
            <!-- 点位形状：带 shape 的按车型画 □ / ○ / ◇ / △ / ☆ / ◎，不传仍是原来的圆点；外框统一加一圈白色描边线 -->
            <rect
              v-if="marker.shape === 'square'"
              :x="marker.x - marker.r"
              :y="marker.y - marker.r"
              :width="marker.r * 2"
              :height="marker.r * 2"
              :rx="marker.r * 0.18"
              :fill="marker.color"
              stroke="#ffffff"
              :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              stroke-linejoin="round"
            />
            <polygon
              v-else-if="marker.shape === 'diamond'"
              :points="`${marker.x},${marker.y - marker.r} ${marker.x + marker.r},${marker.y} ${marker.x},${marker.y + marker.r} ${marker.x - marker.r},${marker.y}`"
              :fill="marker.color"
              stroke="#ffffff"
              :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              stroke-linejoin="round"
            />
            <polygon
              v-else-if="marker.shape === 'triangle'"
              :points="`${marker.x},${marker.y - marker.r * 1.05} ${marker.x + marker.r},${marker.y + marker.r * 0.83} ${marker.x - marker.r},${marker.y + marker.r * 0.83}`"
              :fill="marker.color"
              stroke="#ffffff"
              :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              stroke-linejoin="round"
            />
            <polygon
              v-else-if="marker.shape === 'star'"
              :points="starPoints(marker.x, marker.y, marker.r, marker.r * 0.426)"
              :fill="marker.color"
              stroke="#ffffff"
              :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              stroke-linejoin="round"
            />
            <polygon
              v-else-if="isCustomLegendShape(marker.shape)"
              :points="customLegendShapePoints(marker.shape, marker.x, marker.y, marker.r)"
              :fill="marker.color"
              stroke="#ffffff"
              :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              stroke-linejoin="round"
            />
            <g v-else-if="marker.shape === 'target'">
              <circle
                :cx="marker.x"
                :cy="marker.y"
                :r="marker.r"
                :fill="marker.color"
                stroke="#ffffff"
                :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              />
              <circle :cx="marker.x" :cy="marker.y" :r="marker.r * 0.596" fill="#ffffff" />
              <circle :cx="marker.x" :cy="marker.y" :r="marker.r * 0.288" :fill="marker.color" />
            </g>
            <circle
              v-else
              :cx="marker.x"
              :cy="marker.y"
              :r="marker.r"
              :fill="marker.color"
              stroke="#ffffff"
              :stroke-width="marker.r * DEVICE_MARKER_OUTLINE_RATIO"
              :data-marker-id="marker.id"
              :data-marker-feature="marker.featureId"
            />
          </g>

          <g
            v-for="feature in map.features.filter((f) => f.type === 'ENTRANCE' && f.geometry.kind === 'point')"
            :key="feature.id"
          >
            <template v-if="feature.geometry.kind === 'point'">
              <circle :cx="feature.geometry.x" :cy="feature.geometry.y" r="5" fill="#0F3D91" />
              <text
                :x="feature.geometry.x + 7"
                :y="feature.geometry.y + 4"
                font-size="11"
                fill="#0F3D91"
              >
                {{ feature.name }}
              </text>
            </template>
          </g>

          <g
            v-for="feature in map.features.filter((f) => f.type === 'FACILITY' && f.geometry.kind === 'point')"
            :key="feature.id"
          >
            <template v-if="feature.geometry.kind === 'point'">
              <rect
                :x="feature.geometry.x - 5"
                :y="feature.geometry.y - 5"
                width="10"
                height="10"
                rx="2"
                fill="#E07A2F"
              />
              <text
                :x="feature.geometry.x + 8"
                :y="feature.geometry.y + 4"
                font-size="11"
                fill="#8A4B16"
              >
                {{ feature.name }}
              </text>
            </template>
          </g>
        </svg>
      </div>

      <!--
        角标与信息气泡：屏幕坐标的 HTML 层，压在要素之上。
        字按当前字号现排现栅格化，放大到最大也不会像整层拉伸那样发虚。
      -->
      <div
        v-if="badgeChips.length || bubbleViews.length || markerBadges.length || pinBubbleViews.length"
        class="chip-layer"
      >
        <span
          v-for="badge in markerBadges"
          :key="`point-${badge.id}`"
          class="point-badge"
          :style="{ left: badge.left, top: badge.top, '--point': badge.color }"
        >
          {{ badge.text }}
        </span>

        <div
          v-for="chip in badgeChips"
          :key="`chip-${chip.key}`"
          class="map-chip"
          :style="{
            left: `${chip.left}px`,
            top: `${chip.top}px`,
            width: `${chip.w}px`,
            height: `${chip.h}px`,
            borderRadius: `${chip.radius}px`,
            borderColor: chip.color,
            color: chip.color,
            fontSize: `${chip.font}px`,
          }"
        >
          {{ chip.text }}
        </div>

        <div
          v-for="bubble in bubbleViews"
          :key="`bubble-${bubble.key}`"
          class="map-bubble"
          :style="{
            left: `${bubble.left}px`,
            top: `${bubble.top}px`,
            width: `${bubble.w}px`,
            minHeight: `${bubble.h}px`,
            '--bubble': bubble.color,
          }"
        >
          <b class="bubble-title">
            <span
              v-for="(part, index) in bubble.titleParts"
              :key="`t-${index}`"
              :class="{ 'is-hl': part.hl }"
            >{{ part.text }}</span>
          </b>
          <span class="bubble-sub">
            <span
              v-for="(part, index) in bubble.subParts"
              :key="`s-${index}`"
              :class="{ 'is-hl': part.hl }"
            >{{ part.text }}</span>
          </span>
          <i v-if="bubble.hint" class="bubble-hint">
            {{ bubble.hint }}
          </i>
        </div>

        <svg
          v-if="pinBubbleViews.length"
          class="pin-links"
          :width="viewportBox.w"
          :height="viewportBox.h"
        >
          <g v-for="pin in pinBubbleViews" :key="`pin-link-${pin.id}`">
            <!-- 连线本体：黑色圆头细线，从点位符号外缘连到气泡边缘（与气泡尾角无高亮衔接） -->
            <line
              class="pin-link-base"
              :x1="pin.leader.x1"
              :y1="pin.leader.y1"
              :x2="pin.leader.x2"
              :y2="pin.leader.y2"
              stroke="#000000"
              stroke-width="1.2"
              stroke-linecap="round"
            />
          </g>
        </svg>

        <div
          v-for="pin in pinBubbleViews"
          :key="`pin-bubble-${pin.id}`"
          class="pin-bubble"
          :class="{ 'is-mono': bubbleMono, 'is-compact': pin.compact, 'is-dense': pin.dense, 'is-outside': pin.outsideMap, 'has-leader': pin.hasLeader }"
          :data-pin-id="pin.id"
          :style="{
            left: `${pin.left}px`,
            top: `${pin.top}px`,
            width: `${pin.w}px`,
            minHeight: `${pin.h}px`,
            // 与 .pin-bubble 的描边保持同一口径：尾角外轮廓的描边宽度与气泡框一致
            '--pb-border': `${pin.border}px`,
            // 气泡框 / 尾角颜色：默认统一蓝色，劳务总图按单据状态传入覆盖
            '--pb-color': pin.borderColor || '#3b7cff',
            zIndex: pin.z,
          }"
        >
          <!-- 气泡框 + 平滑尾角的完整外轮廓：白底 + 统一蓝色描边，尾根与边框一条路径连续连接 -->
          <svg v-if="pin.tail" class="pin-bubble-tail" aria-hidden="true">
            <path class="pin-tail-outline" :d="pin.tail.outline" />
          </svg>
          <b class="pin-bubble-title">
            <span
              v-for="(part, index) in pin.titleParts"
              :key="`pt-${index}`"
              :class="{ 'is-hl': part.hl }"
            >{{ part.text }}</span>
          </b>
          <span class="pin-bubble-sub">
            <span
              v-for="(part, index) in pin.subParts"
              :key="`ps-${index}`"
              :class="{ 'is-hl': part.hl }"
            >{{ part.text }}</span>
          </span>
        </div>
      </div>

      <div v-if="!map.ready" class="map-state">
        <span>{{ map.error || '地图加载中…' }}</span>
        <button v-if="map.error" type="button" @pointerdown.stop @click="map.load(true)">
          重新加载
        </button>
      </div>

      <div
        v-if="showZoom"
        class="map-zoom"
        role="group"
        aria-label="地图缩放"
        @pointerdown.stop
        @pointerup.stop
        @pointercancel.stop
        @click.stop
        @wheel.stop
      >
        <button
          type="button"
          :class="{ 'is-off': !canZoomIn }"
          aria-label="放大"
          @pointerdown.prevent.stop="pressZoom(1.5)"
          @pointerup="stopHold"
          @pointerleave="stopHold"
          @pointercancel="stopHold"
          @click="onZoomClick(1.5, $event)"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              d="M12 5v14M5 12h14"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              fill="none"
            />
          </svg>
        </button>
        <i class="zoom-split" aria-hidden="true" />
        <button
          type="button"
          :class="{ 'is-off': !canZoomOut }"
          aria-label="缩小"
          @pointerdown.prevent.stop="pressZoom(1 / 1.5)"
          @pointerup="stopHold"
          @pointerleave="stopHold"
          @pointercancel="stopHold"
          @click="onZoomClick(1 / 1.5, $event)"
        >
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
            <path
              d="M5 12h14"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              fill="none"
            />
          </svg>
        </button>
      </div>

      <button
        v-if="interactive && showReset && (zoomed || resetAlign === 'left-top')"
        type="button"
        class="map-reset"
        :class="`is-${resetAlign}`"
        @pointerdown.stop
        @pointerup.stop
        @pointercancel.stop
        @click.stop="reset()"
      >
        {{ resetAlign === 'left-top' ? '复位' : '全图' }}
      </button>
    </div>

    <div v-if="showLegend" class="legend">
      <div v-if="legendRoads.length" class="legend-row">
        <span v-for="item in legendRoads" :key="item.id ?? item.roadTone">
          <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
          {{ item.name }}
        </span>
      </div>
      <div v-if="legendVehicles.length" class="legend-row vehicles">
        <span v-for="item in legendVehicles" :key="item.id ?? item.vehicleType">
          <DeviceShapeGlyph :shape="item.shape" :color="item.color" />
          {{ item.name }}
        </span>
      </div>
    </div>
  </div>
</template>
