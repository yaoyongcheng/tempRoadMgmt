<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { MapFeature, RoadTone } from '@/types'
import { ROAD_HEX, DEVICE_COLORS } from '@/types'
import { useMapStore } from '@/stores/map'
import { distanceToPolyline, pointAlong, polylineMid, sliceByMeters, trimEnds } from '@/utils/geometry'
import VehicleGlyph from './VehicleGlyph.vue'
import type { MapBubble, MapSlice } from './types'

const props = withDefaults(
  defineProps<{
    colorMap?: Record<string, RoadTone>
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
    interactive?: boolean
    showLegend?: boolean
    showConflictLegend?: boolean
    showZoom?: boolean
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
    bubbleHint: '',
    interactive: true,
    showLegend: false,
    showConflictLegend: true,
    showZoom: false,
  },
)

const emit = defineEmits<{ roadClick: [id: string]; bubbleClick: [id: string] }>()

const map = useMapStore()
const viewport = ref<HTMLDivElement | null>(null)
let resizeObserver: ResizeObserver | null = null
const svgRef = ref<SVGSVGElement | null>(null)

const tf = reactive({ x: 0, y: 0, s: 1 })
/** 底图与要素两层共用同一个变换，保证图形与命中判定同源 */
const mapTransform = computed(() => `translate(${tf.x}px, ${tf.y}px) scale(${tf.s})`)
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

const MAP_VEHICLES = ['汽车吊', '天泵', '随车吊', '地泵']

const roads = computed(() => map.roads)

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

/** 视口尺寸比：底图统一按 400 宽设计，字号 / 角标都以此换算，屏幕越大字越清楚 */
const unit = computed(() => viewBoxSize.value.w / 400)

/**
 * 底图道路带宽度（视口单位），与后端 MapProjector 画的绿带逐像素对齐：
 * 主路「外圈 4 / 内圈 3.2」，支路「外圈 2.4 / 内圈 1.6」（8m 以上算主路）。
 *
 * 占道色块用「外圈宽度」，正好等于底图那条绿带的宽度：色块就是这条路本身，
 * 不再在内圈基础上再加 1.2~1.6 把整条带子连同外圈一起盖掉、宽出路面。
 * 端点用平头并各内缩半个笔宽，色块停在路口中心线以内，不会探出去半截。
 */
const BAND_INNER_MAIN = 3.2
const BAND_INNER_MINOR = 1.6
const BAND_OUTER_MAIN = 4
const BAND_OUTER_MINOR = 2.4

function bandWidth(road: MapFeature, outer = false): number {
  const main = (road.props?.width ?? 0) >= 7
  const base = outer
    ? main
      ? BAND_OUTER_MAIN
      : BAND_OUTER_MINOR
    : main
      ? BAND_INNER_MAIN
      : BAND_INNER_MINOR
  return base * unit.value
}

/** 已经有占道色块（slices）的路段，色块本身就是高亮，不必再铺一层蓝/红描边 */
const sliceIds = computed(() => new Set(props.slices.map((item) => item.featureId)))

/**
 * 只有「需要着色」的路才画在底图上层：
 * 不占道的路交给底图自己的浅绿路网，避免整片深绿条糊住厂区。
 */
function toneStroke(road: MapFeature): { stroke: string; width: number } | null {
  if (sliceIds.value.has(road.id)) return null
  const picked = props.selectedIds.includes(road.id)
  const primary = props.primaryIds.includes(road.id)
  const conflict = props.conflictIds.includes(road.id)
  const tone = props.colorMap?.[road.id]
  const outer = bandWidth(road, true)
  if (primary) return { stroke: '#0F3D91', width: outer + 1.2 * unit.value }
  if (conflict) return { stroke: ROAD_HEX.conflict, width: outer + 1 * unit.value }
  if (tone && tone !== 'free') return { stroke: ROAD_HEX[tone], width: outer }
  if (picked) return { stroke: '#0F3D91', width: outer + 1.2 * unit.value }
  return null
}

/** 平头端点 + 半个笔宽内缩：色块正好收在路口中心线以内，不会多探出一截 */
function strokePoints(points: [number, number][], width: number): string {
  return trimEnds(points, width / 2)
    .map((point) => point.join(','))
    .join(' ')
}

const roadShapes = computed(() =>
  roads.value
    .map((road) => {
      if (road.geometry.kind !== 'polyline') return null
      const stroke = toneStroke(road)
      if (!stroke) return null
      const halo = props.selectedIds.includes(road.id) && !props.colorMap?.[road.id]
      const haloWidth = bandWidth(road, true)
      return {
        id: road.id,
        points: strokePoints(road.geometry.points, stroke.width),
        stroke: stroke.stroke,
        width: stroke.width,
        halo,
        haloPoints: halo
          ? strokePoints(road.geometry.points, haloWidth)
          : '',
        haloWidth,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

/**
 * 路段小字：选中的那条标全名，并且垫一层白底，
 * 避免和底图上的建筑名叠在一起看不清。
 */
const pieceLabels = computed(() => {
  const withBubble = new Set(props.bubbles.map((item) => item.featureId))
  const list = roads.value
    .filter(
      (road) =>
        road.geometry.kind === 'polyline' &&
        !withBubble.has(road.id) &&
        props.selectedIds.includes(road.id),
    )
    .map((road) => {
      const geom = road.geometry
      if (geom.kind !== 'polyline') return null
      const mid = polylineMid(geom.points)
      const size = 7.6 * unit.value
      const w = Math.max(30, road.name.length * size + 10) * unit.value
      return {
        id: road.id,
        name: road.name,
        x: Math.min(Math.max(mid[0], w / 2 + 3), viewBoxSize.value.w - w / 2 - 3),
        y: Math.max(mid[1] - 9 * unit.value, 12 * unit.value),
        w,
        h: 12 * unit.value,
        size,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))

  // 多段同时选中时标签会叠在一起，简单往上错开
  for (let i = 0; i < list.length; i += 1) {
    for (let pass = 0; pass < 6; pass += 1) {
      const hit = list
        .slice(0, i)
        .find(
          (other) =>
            Math.abs(other.x - list[i].x) < (other.w + list[i].w) / 2 + 2 &&
            Math.abs(other.y - list[i].y) < Math.max(other.h, list[i].h) + 2,
        )
      if (!hit) break
      list[i].y = Math.max(hit.y - list[i].h - 2, 12 * unit.value)
    }
  }
  return list
})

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
      const width = bandWidth(road, true)
      return {
        id,
        width,
        points: strokePoints(road.geometry.points, width),
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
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
      const width = bandWidth(road, true)
      return {
        key: `${slice.featureId}-${slice.startM}-${slice.endM}-${slice.color}-${index}`,
        points: strokePoints(part, width),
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


interface BubbleView {
  key: string
  left: number
  top: number
  w: number
  h: number
  title: string
  subtitle: string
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
  const list: BubbleView[] = []
  for (const bubble of props.bubbles) {
    const road = roads.value.find((item) => item.id === bubble.featureId)
    if (!road || road.geometry.kind !== 'polyline' || !bubble.lines.length) continue
    const mid = polylineMid(road.geometry.points)
    const ax = tf.x + tf.s * (padX + mid[0] * k)
    const ay = tf.y + tf.s * (padY + mid[1] * k)
    const first = bubble.lines[0]
    const vehicles = first.vehicles.length ? first.vehicles.join('/') : '无车辆'
    const more = bubble.lines.length > 1 ? ` 等${bubble.lines.length}单` : ''
    const title = `${first.unit}  ${first.occupy}  ${first.time}${more}`
    const subtitle = `${vehicles} · ${first.detail}`
    const w = Math.min(262, Math.max(138, Math.max(bubbleTextWidth(title, 10), bubbleTextWidth(subtitle, 9)) + 20))
    // 高度按「行数 × 行高 + 上下内边距」定，和 CSS 里的字号行高对齐，免得文字被裁
    const h = props.bubbleHint ? 52 : 38
    list.push({
      key: bubble.featureId,
      left: Math.min(Math.max(ax - w / 2, 4), Math.max(4, vw - 4 - w)),
      top: Math.min(Math.max(ay - h - 12, 4), Math.max(4, vh - 4 - h)),
      w,
      h,
      title,
      subtitle,
      hint: props.bubbleHint,
      color: ROAD_HEX[bubble.tone] || '#0F3D91',
    })
  }
  // 避让：两个气泡上下压住时先往下挪，贴到底边再往上挪
  for (let index = 0; index < list.length; index += 1) {
    const box = list[index]
    for (let pass = 0; pass < 12; pass += 1) {
      const hit = list.slice(0, index).find((other) => bubblesOverlap(other, box))
      if (!hit) break
      const down = hit.top + hit.h + 4
      box.top = down + box.h <= vh - 4 ? down : Math.max(4, hit.top - box.h - 4)
    }
    box.top = Math.min(Math.max(box.top, 4), Math.max(4, vh - 4 - box.h))
  }
  return list
})

function bubblesOverlap(a: BubbleView, b: BubbleView): boolean {
  return a.left < b.left + b.w + 2 && b.left < a.left + a.w + 2 && a.top < b.top + b.h + 2 && b.top < a.top + a.h + 2
}

/** 气泡内文字宽度（像素）：按实际字号量，气泡宽度才不会被截断 */
let bubbleMeasure: CanvasRenderingContext2D | null | undefined

function bubbleTextWidth(text: string, px: number): number {
  if (bubbleMeasure === undefined) {
    bubbleMeasure = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  }
  if (!bubbleMeasure) return [...text].reduce((sum, ch) => sum + (/[\u2e80-\u9fff]/.test(ch) ? px : px * 0.56), 0)
  bubbleMeasure.font = `500 ${px}px -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif`
  return bubbleMeasure.measureText(text).width
}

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
  // 回到 1 倍就完全归位，避免浮点残留导致画面轻微错位
  if (s <= 1.0005) return { s: 1, x: 0, y: 0 }
  // 放大后内容边界必须始终盖住视口：x ∈ [w-w*s, 0]
  return {
    s,
    x: Math.min(0, Math.max(viewportBox.w - viewportBox.w * s, next.x)),
    y: Math.min(0, Math.max(viewportBox.h - viewportBox.h * s, next.y)),
  }
}

function apply(next: { x: number; y: number; s: number }): void {
  Object.assign(tf, clamp(next))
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
}

/** 按钮缩放：没有指针位置时以视口中心为锚点（地图产品习惯） */
function zoomBy(factor: number): void {
  stopInertia()
  zoomAt(viewportBox.w / 2, viewportBox.h / 2, factor)
}

function reset(): void {
  stopInertia()
  pointers.clear()
  dragging.value = false
  Object.assign(tf, { x: 0, y: 0, s: 1 })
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

function onPointerDown(event: PointerEvent): void {
  if (event.pointerType === 'mouse' && event.button !== 0) return
  const host = event.currentTarget as HTMLElement
  stopInertia()
  try {
    host.setPointerCapture(event.pointerId)
  } catch {
    /* 个别 WebView 不支持，忽略即可 */
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  gesture.rect = host.getBoundingClientRect()
  gesture.pointerType = event.pointerType || 'mouse'
  if (pointers.size === 1) {
    gesture.moved = false
    gesture.startX = event.clientX
    gesture.startY = event.clientY
    gesture.lastDist = 0
    gesture.lastMid = null
    velocity.x = 0
    velocity.y = 0
  } else {
    // 多指落下说明是捏合，抬手时不能再当成点选路段
    gesture.moved = true
    gesture.lastDist = 0
    gesture.lastMid = null
    dragging.value = false
  }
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
  if (list.length === 1) {
    const dx = event.clientX - prev.x
    const dy = event.clientY - prev.y
    if (dx || dy) dragging.value = true
    apply({ s: tf.s, x: tf.x + dx, y: tf.y + dy })
    // 平滑采样速度，抬手后按最后的手感做惯性
    velocity.x = velocity.x * 0.35 + dx * 0.65
    velocity.y = velocity.y * 0.35 + dy * 0.65
    return
  }
  if (list.length === 2) {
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
  pointers.delete(event.pointerId)
  if (pointers.size < 2) {
    gesture.lastDist = 0
    gesture.lastMid = null
  }
  if (pointers.size > 0) return
  dragging.value = false
  // 抬起时再量一次位移：移动事件丢了也能兜住，避免把手抖当成拖拽
  if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > tapSlop()) {
    gesture.moved = true
  }
  if (gesture.moved) {
    if (props.interactive) startInertia()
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
  const at = localPoint(event.clientX, event.clientY)
  if (!at) return
  // 气泡压在道路上方，先判气泡，避免点气泡被当成点路
  const bubble = hitBubble(event.clientX, event.clientY)
  if (bubble) {
    gesture.lastTapHit = true
    if (event.pointerType !== 'mouse') guardGhostClick()
    emit('bubbleClick', bubble)
    return
  }
  const id = hitRoad(at)
  gesture.lastTapHit = Boolean(id)
  if (id) {
    if (event.pointerType !== 'mouse') guardGhostClick()
    emit('roadClick', id)
  }
}

function onPointerCancel(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  if (pointers.size === 0) dragging.value = false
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
  const sync = (): void => {
    viewportBox.w = host.clientWidth
    viewportBox.w = host.clientWidth
    viewportBox.h = host.clientHeight
    // 容器尺寸变了（旋屏、键盘收起），已放大的视图重新夹到合法范围
    if (zoomed.value) apply({ ...tf })
  }
  sync()
  resizeObserver = new ResizeObserver(sync)
  resizeObserver.observe(host)
})

watch(
  () => map.viewBox,
  () => reset(),
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  stopInertia()
  stopHold()
  releaseGhostClick()
  pointers.clear()
})
</script>

<template>
  <div class="map-block">
    <div
      ref="viewport"
      class="map-viewport"
      :class="{ 'is-live': interactive, 'is-dragging': dragging }"
      :style="{ aspectRatio: `${viewBoxSize.w} / ${viewBoxSize.h}` }"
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
                v-if="road.halo"
                :points="road.haloPoints"
                fill="none"
                stroke="#0F3D91"
                :stroke-width="road.haloWidth"
                stroke-linecap="butt"
              />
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

          <g v-for="label in pieceLabels" :key="`label-${label.id}`">
            <rect
              :x="label.x - label.w / 2"
              :y="label.y - label.h"
              :width="label.w"
              :height="label.h"
              :rx="3 * unit"
              fill="#fff"
              fill-opacity="0.92"
              stroke="#0F3D91"
              stroke-width="0.7"
            />
            <text
              :x="label.x"
              :y="label.y - 3.2 * unit"
              text-anchor="middle"
              :font-size="label.size"
              fill="#0F3D91"
              font-weight="600"
            >
              {{ label.name }}
            </text>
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
      <div v-if="badgeChips.length || bubbleViews.length" class="chip-layer">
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
            height: `${bubble.h}px`,
            borderColor: bubble.color,
          }"
        >
          <b class="bubble-title">{{ bubble.title }}</b>
          <span class="bubble-sub">{{ bubble.subtitle }}</span>
          <i v-if="bubble.hint" class="bubble-hint" :style="{ color: bubble.color }">
            {{ bubble.hint }}
          </i>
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
        v-if="interactive && zoomed"
        type="button"
        class="map-reset"
        @pointerdown.stop
        @pointerup.stop
        @pointercancel.stop
        @click.stop="reset"
      >
        全图
      </button>
    </div>

    <div v-if="showLegend" class="legend">
      <div class="legend-row">
        <span><i :style="{ background: ROAD_HEX.full }" />全占</span>
        <span><i :style="{ background: ROAD_HEX.half }" />半占</span>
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
