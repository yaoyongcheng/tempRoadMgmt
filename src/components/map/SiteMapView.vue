<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { MapFeature, RoadTone } from '@/types'
import { ROAD_HEX, DEVICE_COLORS } from '@/types'
import { useMapStore } from '@/stores/map'
import { distanceToPolyline, pointAlong, polylineMid, ratioAtPoint, sliceByMeters, trimEnds } from '@/utils/geometry'
import { layoutBubbles, type BubbleRect, type BubbleSpec } from '@/utils/bubbleLayout'
import { bubbleTailGeo, type BubbleTailGeo } from '@/utils/bubbleTail'
import { DEVICE_MARKER_OUTLINE_RATIO, deviceMarkerWidth, roadBandWidth } from '@/utils/roadBand'
import { bubbleParts, type BubbleTextPart } from '@/utils/bubbleText'
import VehicleGlyph from './VehicleGlyph.vue'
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
     * 外框在所有地图上都固定为浅灰色（见 app.css），这里不再随车型变色。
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
      /** 点位形状：不传按圆点画（实时地图「全部占道」按车型传 □ / ○ / ◇ / △ / ☆ / ◎） */
      shape?: 'square' | 'circle' | 'diamond' | 'triangle' | 'star' | 'target'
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
     * 地图底部被页面浮层（如总图图例）占掉的高度（屏幕像素）。
     * 气泡排版会把这块让出来，避免气泡落在图例下面被压住文字；
     * 只有地图内确实排不下时才走 fallbackBounds 溢出。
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
  roadClick: [id: string]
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
/** 容器当前真实高度（窗口向下长开时大于排版高度）：只用于手势与气泡可视边界 */
const domH = ref(0)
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
  /** 本次手势对应的外层滚动容器：地图顶到边界后，剩余位移交给它 */
  scroller: null as HTMLElement | null,
}

/**
 * 双指捏合状态（走触摸事件，不走 Pointer Events）。
 *
 * iOS 18 Safari 上「偶发捏合不缩放」是三层原因叠出来的：
 *
 * 1. Safari 判断一次手势时看的是**触点所在的元素**的 touch-action。气泡（.pin-bubble）
 *    为了吃掉点击设了 pointer-events:auto，它自己的 touch-action 还是默认的 auto，
 *    手指先落在气泡上再放第二指时，Safari 会把这次双指当成页面缩放，随即对页面发
 *    pointercancel，地图的捏合当场断掉——所以表现成「有时能缩、有时只平移」。
 *    CSS 已把 .map-viewport 整个子树统一成 touch-action:none（见 base.css）。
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

/** 图例车辆类型：与字典保持同一口径（登高车为设计稿新增，其他为兜底类型） */
const MAP_VEHICLES = ['汽车吊', '天泵', '随车吊', '地泵', '登高车', '其他']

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
 * （见 roadBand.ts），正好等于底图那条绿带的宽度：高亮就是这条路本身，
 * 不会宽出一圈把两侧底图（建筑名、用地边界）压掉，也不会细到露出绿边。
 * 端点用平头并各内缩半个笔宽，色块停在路口中心线以内，不会探出去半截。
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
  if (conflict) return { stroke: ROAD_HEX.conflict, width }
  if (tone && tone !== 'free') return { stroke: ROAD_HEX[tone], width }
  if (picked) return { stroke: '#0F3D91', width }
  return null
}

/**
 * 平头端点：孤立端点收半个笔宽；接在路口/其它道路上的端点沿端段外延半个笔宽，
 * 盖住底图圆头路带在交叉处的绿色，让高亮色块与相邻路段在路口拼合。
 */
function strokePoints(points: [number, number][], width: number, roadId: string): string {
  return trimEnds(points, width / 2, { selfId: roadId, network: roadNetwork.value })
    .map((point) => point.join(','))
    .join(' ')
}

const roadShapes = computed(() =>
  roads.value
    .map((road) => {
      if (road.geometry.kind !== 'polyline') return null
      const stroke = toneStroke(road)
      if (!stroke) return null
      return {
        id: road.id,
        points: strokePoints(road.geometry.points, stroke.width, road.id),
        stroke: stroke.stroke,
        width: stroke.width,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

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
        color: badge.color || ROAD_HEX.conflict,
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
        points: strokePoints(road.geometry.points, width, id),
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
      const part = sliceByMeters(
        road.geometry.points,
        road.geometry.lengthM,
        slice.startM,
        slice.endM,
      )
      const width = bandWidth(road)
      return {
        key: `${slice.featureId}-${slice.startM}-${slice.endM}-${slice.color}-${index}`,
        points: strokePoints(part, width, slice.featureId),
        width,
        color: slice.color,
        dash: slice.dash,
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

function bldTextWidth(text: string): number {
  if (bldMeasure === undefined) {
    bldMeasure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  }
  if (!bldMeasure) {
    let sum = 0
    for (const ch of text) sum += /[\u2e80-\u9fff\uff00-\uff60]/.test(ch) ? BLD_FONT_PX : BLD_FONT_PX * 0.56
    return sum
  }
  bldMeasure.font = `500 ${BLD_FONT_PX}px -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif`
  return bldMeasure.measureText(text).width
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
const bubbleViews = computed<BubbleView[]>(() => {
  const { k, padX, padY } = bldBase.value
  const vw = viewportBox.w > 0 ? viewportBox.w : viewBoxSize.value.w
  const vh = viewportBox.h > 0 ? viewportBox.h : viewBoxSize.value.h
  const items: {
    view: BubbleView
    ax: number
    ay: number
    tangent: [number, number]
  }[] = []
  for (const bubble of props.bubbles) {
    const road = roads.value.find((item) => item.id === bubble.featureId)
    if (!road || road.geometry.kind !== 'polyline' || !bubble.lines.length) continue
    const mid = polylineMid(road.geometry.points)
    const ax = tf.x + tf.s * (padX + mid[0] * k)
    const ay = tf.y + tf.s * (padY + mid[1] * k)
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
        color: ROAD_HEX[bubble.tone] || '#0F3D91',
      },
      ax,
      ay,
      tangent: [after[0] - before[0], after[1] - before[1]],
    })
  }
  // 位置统一交给 bubbleLayout：不压路段、不互相压、不出可视区，贴边时收进来而不是裁掉
  // 路段角标（「N单」）也尽量别压：只作软障碍，压住会扣分，但不逼气泡离开自己那条路
  const chipGuards = badgeChips.value.map((chip) => ({ x: chip.left, y: chip.top, w: chip.w, h: chip.h }))
  const placed = layoutBubbles(
    items.map((item) => ({
      id: item.view.key,
      x: item.ax,
      y: item.ay,
      w: item.view.w,
      h: item.view.h,
      tangent: item.tangent,
    })),
    [],
    { minX: 0, minY: 0, maxX: vw, maxY: vh },
    { inset: 4, gap: 10, obstacles: chipGuards },
  )
  const byId = new Map(placed.map((entry) => [entry.id, entry]))
  return items.flatMap((item) => {
    const box = byId.get(item.view.key)
    // 路段中点被平移出可视区时不给它硬塞一个贴边气泡
    if (!box) return []
    return [
      {
        key: item.view.key,
        left: box.x,
        top: box.y,
        w: item.view.w,
        h: item.view.h,
        title: item.view.title,
        subtitle: item.view.subtitle,
        titleParts: item.view.titleParts,
        subParts: item.view.subParts,
        hint: item.view.hint,
        color: item.view.color,
      },
    ]
  })
})

/**
 * 信息气泡的排版常量：必须与 app.css 里 .map-bubble 的行高 / 内边距 / 描边（固定浅灰）一致。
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
  const host = measureNode()
  if (host) {
    host.style.fontSize = `${px}px`
    host.style.fontWeight = String(weight)
    host.style.fontVariantNumeric = tabular ? 'tabular-nums' : 'normal'
    host.innerHTML = runsHtml(text)
    const width = host.getBoundingClientRect().width
    if (width > 0) return width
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
  z: number
  /** 超窄屏（容器 ≤340px）紧凑字号：8.5px，宽度才够三列排布 */
  compact: boolean
  /** 气泡很多（>24 个，如总图全天）时收一档字号：9px，保证能三列排布且全部落在可视区 */
  dense: boolean
  /** 地图可视区外（窄屏排不下时允许溢出到地图外展示）：不再拦截点击，页面控件仍可操作 */
  outsideMap: boolean
  /** 气泡到点位的连线（屏幕坐标），从气泡边缘连到点位圆点外缘 */
  leader: { x1: number; y1: number; x2: number; y2: number }
  /** 是否存在有效连线（极短/重合时不画尾形与强调段） */
  hasLeader: boolean
  /** 连线靠气泡一端的主题色强调段（屏幕坐标）：从尾尖向外绘制 */
  leaderAccent: { x1: number; y1: number; x2: number; y2: number } | null
  /** 交汇处的尾形外框（相对气泡外框左上角）：与气泡边框同色同宽并包住连线接入点 */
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
const PIN_LEADER_ACCENT_LEN = 8

/**
 * 有连线的气泡：交汇处用原边框顺延出的尾形外框包住连线接入点（见 bubbleTail.ts，
 * 与 PDF 共用），尾形内部白底、外边同色同宽描边，交汇处不画圆点、气泡内侧不另画圆弧填充。
 * 主题色强调段从尾尖开始，长度仍不超过 PIN_LEADER_ACCENT_LEN。
 */
function pinLeaderVisual(
  box: BubbleRect,
  border: number,
  radius: number,
  leader: { x1: number; y1: number; x2: number; y2: number },
): {
  hasLeader: boolean
  leaderAccent: { x1: number; y1: number; x2: number; y2: number } | null
  tail: BubbleTailGeo | null
} {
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
  const dx = leader.x2 - leader.x1
  const dy = leader.y2 - leader.y1
  const len = Math.hypot(dx, dy)
  if (!tail || len <= 0.5) {
    return { hasLeader: false, leaderAccent: null, tail: null }
  }
  const ux = dx / len
  const uy = dy / len
  const accentLen = Math.min(Math.max(0, len - tail.length), PIN_LEADER_ACCENT_LEN)
  const accent =
    accentLen > 0.4
      ? {
          x1: box.x + tail.tip.x,
          y1: box.y + tail.tip.y,
          x2: box.x + tail.tip.x + ux * accentLen,
          y2: box.y + tail.tip.y + uy * accentLen,
        }
      : null
  return { hasLeader: true, leaderAccent: accent, tail }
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
const pinBubbleViews = computed<PinBubbleView[]>(() => {
  if (!props.pointBubbles.length || !markerViews.value.length) return []
  const { k, padX, padY } = bldBase.value
  const vw = viewportBox.w > 0 ? viewportBox.w : viewBoxSize.value.w
  const vh = bubbleVh.value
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
  const scale = k * tf.s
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
      x: tf.x + tf.s * (padX + marker.x * k),
      y: tf.y + tf.s * (padY + marker.y * k),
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

  const specs: (BubbleSpec & { bubble: (typeof props.pointBubbles)[number] })[] = []
  for (const bubble of ordered) {
    const dot = dots.find((item) => item.id === bubble.id)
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
    const marker = markerViews.value.find((item) => item.id === bubble.id)
    specs.push({
      bubble,
      id: bubble.id,
      x: dot.x,
      y: dot.y,
      w,
      // 折行时才长高；正常两行贴合 27px（紧凑规格 24px），紧凑且不会裁字
      h: Math.max(minH, Math.ceil(lines * lineH + bPadY * 2 + bBorder * 2)),
      tangent: marker ? markerTangent(marker) : [1, 0],
    })
  }

  // 主边界是地图可视区（底部扣掉图例等浮层高度）；极端窄屏 / 超密点位排不下时，
  // 允许气泡落到整屏范围（地图范围外，需求允许），调用方据 pinOverflow 取消裁剪并抬高层级。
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
          // 不往地图下方扩：底部依次是图例与底部导航，气泡压上去会盖住图例文字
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
  })

  return placed.map((item) => {
    const spec = specs.find((entry) => entry.id === item.id)
    const order = props.pointBubbles.findIndex((entry) => entry.id === item.id)
    const visual = pinLeaderVisual(item, bBorder, bRadius, item.leader)
    return {
      id: item.id,
      left: item.x,
      top: item.y,
      w: item.w,
      h: item.h,
      title: spec?.bubble.title ?? '',
      subtitle: spec?.bubble.subtitle ?? '',
      titleParts: bubbleParts(spec?.bubble.title ?? ''),
      subParts: bubbleParts(spec?.bubble.subtitle ?? ''),
      color: props.bubbleMono ? '#000000' : (spec?.bubble.color ?? '#0F3D91'),
      compact,
      dense,
      outsideMap:
        item.x < -0.5 || item.y < -0.5 || item.x + item.w > vw + 0.5 || item.y + item.h > vh + 0.5,
      // 拖动中的点位气泡置顶；其余按点位顺序递增，后出的不挡住先出的
      z: item.id === focusMarkerId.value ? 60 : 6 + Math.max(0, order),
      leader: item.leader,
      hasLeader: visual.hasLeader,
      leaderAccent: visual.leaderAccent,
      tail: visual.tail,
      border: bBorder,
      radius: bRadius,
    }
  })
})

/**
 * 是否有气泡被挤到地图可视区之外（窄屏 / 点位过密时的兜底）。
 * 为 true 时取消 chip-layer 与地图视口的裁剪、抬高层级，让地图外的气泡也能完整显示。
 */
const pinOverflow = computed(() => {
  const vw = viewportBox.w > 0 ? viewportBox.w : viewBoxSize.value.w
  const vh = Math.max(viewportBox.h > 0 ? viewportBox.h : viewBoxSize.value.h, domH.value || 0)
  return pinBubbleViews.value.some(
    (item) => item.left < -0.5 || item.top < -0.5 || item.left + item.w > vw + 0.5 || item.top + item.h > vh + 0.5,
  )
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

/**
 * 气泡命中：气泡已经是屏幕坐标了，直接拿指针位置和屏幕矩形比，
 * 不用再把点换算回 viewBox（那样反而容易和渲染差一截）。
 */
/**
 * 点位气泡（带引线的 pin 气泡）自己吃掉了 pointerdown / pointerup（防止从气泡上起手拖动地图），
 * 所以地图容器判不到这次点击。补一个 click：点气泡仍然是「看这条信息/收起下方面板」，
 * 与没有引线的 .map-bubble 口径一致，不会出现「点气泡完全没反应」。
 */
function onPinBubbleClick(id: string): void {
  emit('bubbleClick', id)
  emitUserAct('tap')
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
  const at = props.markerDraggable ? localPoint(event.clientX, event.clientY) : null
  gesture.marker = at ? hitMarker(at) : null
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
    emit('roadClick', id)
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
    viewportBox.w = Math.round(host.clientWidth)
    domH.value = Math.round(host.clientHeight)
    // 指定 layoutHeight 时排版按固定高度走：地图窗口向下长开时内容不重排、不位移
    viewportBox.h =
      props.layoutHeight > 0 ? Math.round(props.layoutHeight) : Math.round(host.clientHeight)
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

onBeforeUnmount(() => {
  if (viewTimer) {
    clearTimeout(viewTimer)
    viewTimer = 0
  }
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
      :class="{ 'is-live': interactive, 'is-dragging': dragging, 'is-bubble-overflow': pinOverflow }"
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
          <g>
            <template v-for="road in roadShapes" :key="road.id">
              <polyline
                :points="road.points"
                fill="none"
                :stroke="road.stroke"
                :stroke-width="road.width"
                stroke-linecap="butt"
              />
            </template>
          </g>

          <g v-for="dash in dashedViews" :key="`dash-${dash.id}`">
            <polyline
              :points="dash.points"
              fill="none"
              :stroke="ROAD_HEX.conflict"
              :stroke-width="dash.width"
              :stroke-dasharray="`${dash.width} ${dash.width}`"
              stroke-linecap="butt"
            />
          </g>

          <g v-for="slice in sliceViews" :key="slice.key">
            <polyline
              :points="slice.points"
              fill="none"
              :stroke="slice.color"
              :stroke-width="slice.width"
              stroke-linecap="butt"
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
        :class="{ 'is-overflow': pinOverflow }"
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
            <!-- 连线本体：黑色圆头细线，从点位符号外缘连到气泡边缘 -->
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
            <!-- 靠气泡一端的主题色强调段：与气泡上的高亮接点衔接，线「插入」气泡的关系更明确 -->
            <line
              v-if="pin.leaderAccent"
              class="pin-link-accent"
              :x1="pin.leaderAccent.x1"
              :y1="pin.leaderAccent.y1"
              :x2="pin.leaderAccent.x2"
              :y2="pin.leaderAccent.y2"
              :stroke="pin.color"
              stroke-width="2.2"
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
          @pointerdown.stop
          @pointerup.stop
          @click.stop="onPinBubbleClick(pin.id)"
          :style="{
            left: `${pin.left}px`,
            top: `${pin.top}px`,
            width: `${pin.w}px`,
            minHeight: `${pin.h}px`,
            '--pin': pin.color,
            // 与 .pin-bubble 的描边保持同一口径：尾形外框的描边宽度与裁切覆盖范围对齐
            '--pb-border': `${pin.border}px`,
            zIndex: pin.z,
          }"
        >
          <!-- 交汇处的尾形外框：原边框顺延成轮廓把连线接入点包住（与 PDF 共用同一套路径） -->
          <svg v-if="pin.tail" class="pin-bubble-tail" aria-hidden="true">
            <!-- 主题色外晕：让顺延出的尾形轮廓从底图与连线中凸显出来 -->
            <path class="pin-tail-halo" :d="pin.tail.stroke" />
            <path class="pin-tail-fill" :d="pin.tail.fill" />
            <path class="pin-tail-stroke" :d="pin.tail.stroke" />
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
      <div class="legend-row">
        <span><i :style="{ background: ROAD_HEX.full }" />全幅</span>
        <span><i :style="{ background: ROAD_HEX.half }" />半幅</span>
        <span><i :style="{ background: ROAD_HEX.free }" />不占道</span>
        <span v-if="showConflictLegend"
          ><i :style="{ background: ROAD_HEX.conflict }" />占道冲突</span
        >
      </div>
      <div class="legend-row vehicles">
        <span v-for="name in MAP_VEHICLES" :key="name" :style="{ color: DEVICE_COLORS[name] }">
          <VehicleGlyph :name="name" />
          {{ name }}
        </span>
      </div>
    </div>
  </div>
</template>
