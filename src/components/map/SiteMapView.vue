<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import type { MapFeature, RoadTone } from '@/types'
import { ROAD_HEX, DEVICE_COLORS } from '@/types'
import { useMapStore } from '@/stores/map'
import { distanceToPolyline, polylineMid, sliceByMeters } from '@/utils/geometry'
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
    /**
     * 进图时自动对焦的路段（总图传当前时段的占道路段）。
     * 只要这些路段画得开就放大取景，画不开就退回全景，避免一进页面厂区被压成一小团。
     */
    focusIds?: string[]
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
    focusIds: () => [],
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
  lastTapAt: 0,
  lastTapX: 0,
  lastTapY: 0,
}
const velocity = { x: 0, y: 0 }

const MAP_VEHICLES = ['汽车吊', '天泵', '随车吊', '地泵']

const roads = computed(() => map.roads)

/** 当前视口尺寸：底图由后端按 1.4 取景输出（400×286），这里只读不写死，换版本也不怕 */
const viewBoxSize = computed(() => {
  const parts = map.viewBox.trim().split(/[\s,]+/).map(Number)
  const w = Number.isFinite(parts[2]) && parts[2] > 0 ? parts[2] : 400
  const h = Number.isFinite(parts[3]) && parts[3] > 0 ? parts[3] : 520
  return { w, h }
})

/** 视口尺寸比：底图统一按 400 宽设计，字号 / 角标都以此换算，屏幕越大字越清楚 */
const unit = computed(() => viewBoxSize.value.w / 400)

function pointsOf(feature: MapFeature): string {
  if (feature.geometry.kind !== 'polyline') return ''
  return feature.geometry.points.map((p) => p.join(',')).join(' ')
}

/** 与底图路宽对齐：主路（8m、可半占）3.2，支路 1.6；选中 / 冲突再加粗一档 */
const ROAD_W_MAIN = 3.2
const ROAD_W_MINOR = 1.6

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
  const base = (road.props?.width ?? 0) >= 7 ? ROAD_W_MAIN : ROAD_W_MINOR
  if (primary) return { stroke: '#0F3D91', width: base + 2 }
  if (conflict) return { stroke: ROAD_HEX.conflict, width: base + 1.6 }
  if (tone && tone !== 'free') return { stroke: ROAD_HEX[tone], width: base + 1.2 }
  if (picked) return { stroke: '#0F3D91', width: base + 2 }
  return null
}

const roadShapes = computed(() =>
  roads.value
    .map((road) => {
      const stroke = toneStroke(road)
      if (!stroke) return null
      return {
        id: road.id,
        points: pointsOf(road),
        stroke: stroke.stroke,
        width: stroke.width,
        picked: props.selectedIds.includes(road.id),
        halo: props.selectedIds.includes(road.id) && !props.colorMap?.[road.id],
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

/** 路段角标：常态显示占道单数，不铺详细信息，避免密集时段互相压盖 */
const badgeViews = computed(() =>
  props.badges
    .map((badge) => {
      const road = roads.value.find((item) => item.id === badge.featureId)
      if (!road || road.geometry.kind !== 'polyline') return null
      const mid = polylineMid(road.geometry.points)
      const w = badgeWidth(badge.text)
      const half = 9 * unit.value
      const cx = Math.min(Math.max(mid[0], w / 2 + 4), viewBoxSize.value.w - 4 - w / 2)
      const cy = Math.min(Math.max(mid[1] + 16 * unit.value, 14 * unit.value), viewBoxSize.value.h - 16 * unit.value)
      return {
        ...badge,
        color: badge.color || ROAD_HEX.conflict,
        x: cx - w / 2,
        y: cy - half,
        w,
        h: 18 * unit.value,
        cx,
        cy,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

const dashedViews = computed(() => {
  if (!props.showDashed) return []
  return props.dashedIds
    .map((id) => {
      const road = roads.value.find((item) => item.id === id)
      if (!road || road.geometry.kind !== 'polyline') return null
      return { id, points: pointsOf(road) }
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
      return {
        key: `${slice.featureId}-${slice.startM}-${slice.endM}-${slice.color}-${index}`,
        points: part.map((p) => p.join(',')).join(' '),
        color: slice.color,
        dash: slice.dash,
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item)),
)

interface BubbleBox {
  key: string
  x: number
  y: number
  w: number
  h: number
  title: string
  subtitle: string
  hint: string
  color: string
}

const bubbleBoxes = computed<BubbleBox[]>(() => {
  const boxes: BubbleBox[] = []
  for (const bubble of props.bubbles) {
    const road = roads.value.find((item) => item.id === bubble.featureId)
    if (!road || road.geometry.kind !== 'polyline' || !bubble.lines.length) continue
    const mid = polylineMid(road.geometry.points)
    const first = bubble.lines[0]
    const vehicles = first.vehicles.length ? first.vehicles.join('/') : '无车辆'
    const more = bubble.lines.length > 1 ? ` 等${bubble.lines.length}单` : ''
    const title = `${first.unit}  ${first.occupy}  ${first.time}${more}`
    const subtitle = `${vehicles} · ${first.detail}`
    const w = Math.min(250, Math.max(128, Math.max(title.length, subtitle.length) * 7.4 + 16))
    const h = props.bubbleHint ? 44 : 32
    const x = Math.min(Math.max(mid[0] - w / 2, 4), viewBoxSize.value.w - 4 - w)
    const y = Math.min(Math.max(mid[1] - h - 10, 4), viewBoxSize.value.h - 4 - h)
    boxes.push({
      key: bubble.featureId,
      x,
      y,
      w,
      h,
      title,
      subtitle,
      hint: props.bubbleHint,
      color: ROAD_HEX[bubble.tone] || '#0F3D91',
    })
  }
  // 简单避让：与已放好的气泡压住时先向下挪，贴到底边再往上挪，避免总图信息互相遮挡
  const bottom = viewBoxSize.value.h - 4
  for (let index = 0; index < boxes.length; index += 1) {
    const box = boxes[index]
    for (let pass = 0; pass < 12; pass += 1) {
      const hit = boxes.slice(0, index).find((other) => overlapBox(other, box))
      if (!hit) break
      const down = hit.y + hit.h + 4
      box.y = down + box.h <= bottom ? down : Math.max(4, hit.y - box.h - 4)
    }
    box.y = Math.min(Math.max(box.y, 4), bottom - box.h)
  }
  return boxes
})

function overlapBox(a: BubbleBox, b: BubbleBox): boolean {
  return a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 2 && b.y < a.y + a.h + 2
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

/**
 * 初始取景：把 focusIds 指向的路段尽量铺开。
 *
 * 全景（s=1）时整块厂区压进 390 宽的屏，底图建筑名只有 6px，看着就是「一团灰」；
 * 按占道路段自动放大到「刚好铺满视口再留一点边」，
 * 既能把占道位置顶到眼前，字也跟着放大到能看清，还不用手动缩。
 * 占道路段本来就铺得很开（或没有占道）时自然退回全景。
 */
const FOCUS_PAD = 0.86
/** 初始取景的放大上限：再多就把厂区裁得只剩一小块，失去总图的意义 */
const FOCUS_MAX = 1.35

function fitToFocus(): void {
  if (!props.interactive || !map.ready || viewportBox.w < 40) return
  const ids = new Set(props.focusIds)
  // 没指定对焦路段（详情页、选路页、缩略图）就保持全景，别和页面自己的取景打架
  const targets = roads.value.filter((road) => ids.has(road.id))
  if (!targets.length) return
  let minX = Number.POSITIVE_INFINITY
  let minY = Number.POSITIVE_INFINITY
  let maxX = Number.NEGATIVE_INFINITY
  let maxY = Number.NEGATIVE_INFINITY
  for (const road of targets) {
    if (road.geometry.kind !== 'polyline') continue
    for (const point of road.geometry.points) {
      minX = Math.min(minX, point[0])
      maxX = Math.max(maxX, point[0])
      minY = Math.min(minY, point[1])
      maxY = Math.max(maxY, point[1])
    }
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return
  // 单条路的包围盒可能是一条线，给个下限，否则会算到 4 倍上限
  const boxW = Math.max(maxX - minX, 26)
  const boxH = Math.max(maxY - minY, 26)
  const next = Math.min(
    FOCUS_MAX,
    clampScale(Math.min(viewportBox.w / boxW, viewportBox.h / boxH) * FOCUS_PAD),
  )
  if (next <= 1.06) {
    reset()
    return
  }
  // 视口单位 → 屏幕像素（底图与容器同宽高比，x/y 比例一致）
  const px = viewportBox.w / viewBoxSize.value.w
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  apply({
    s: next,
    x: viewportBox.w / 2 - cx * px * next,
    y: viewportBox.h / 2 - cy * px * next,
  })
}

/** 数据或筛选变化后取一次景；浏览器下一次布局前容器尺寸才准，所以放到 nextTick 之后 */
let fitTimer = 0

function scheduleFit(): void {
  window.clearTimeout(fitTimer)
  fitTimer = window.setTimeout(fitToFocus, 30)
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

/** 屏幕坐标 → 地图 viewBox 坐标（缩放平移都在父元素上，这里换算回 SVG 内部） */
function localPoint(clientX: number, clientY: number): { x: number; y: number } | null {
  const svg = svgRef.value
  if (!svg) return null
  const point = svg.createSVGPoint()
  point.x = clientX
  point.y = clientY
  const ctm = svg.getScreenCTM()
  if (!ctm) return null
  const local = point.matrixTransform(ctm.inverse())
  return { x: local.x, y: local.y }
}

function hitRoad(at: { x: number; y: number }): string | null {
  let best: { id: string; dist: number } | null = null
  // 命中半径按当前缩放折算：屏幕上始终约 18px，放大后不会一点就选中一大片
  const tolerance = 18 / tf.s
  for (const road of roads.value) {
    if (road.geometry.kind !== 'polyline') continue
    const dist = distanceToPolyline([at.x, at.y], road.geometry.points)
    if (dist <= tolerance && (!best || dist < best.dist)) best = { id: road.id, dist }
  }
  return best?.id ?? null
}

function hitBubble(at: { x: number; y: number }): string | null {
  for (const box of bubbleBoxes.value) {
    if (at.x >= box.x && at.x <= box.x + box.w && at.y >= box.y && at.y <= box.y + box.h) {
      return box.key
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
    Math.abs(event.clientX - gesture.startX) + Math.abs(event.clientY - gesture.startY) >
    8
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

function onPointerUp(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) {
    gesture.lastDist = 0
    gesture.lastMid = null
  }
  if (pointers.size > 0) return
  dragging.value = false
  if (gesture.moved) {
    if (props.interactive) startInertia()
    return
  }
  const box = gesture.rect
  const now = performance.now()
  const doubleTap =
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
  const bubble = hitBubble(at)
  if (bubble) {
    emit('bubbleClick', bubble)
    return
  }
  const id = hitRoad(at)
  if (id) emit('roadClick', id)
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
  // 首屏取景：底图与路段数据可能晚于挂载到达，交给 watch 兜底，这里先试一次
  scheduleFit()
})

watch(
  () => map.viewBox,
  () => {
    reset()
    scheduleFit()
  },
)

// 路段 / 占道范围变化时重新取景：换日期、换时段都直接对焦到当班占道的位置
watch(
  () => `${map.ready}|${roads.value.length}|${props.focusIds.join(',')}`,
  () => scheduleFit(),
)

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  window.clearTimeout(fitTimer)
  stopInertia()
  stopHold()
  pointers.clear()
})
</script>

<template>
  <div class="map-block">
    <div
      ref="viewport"
      class="map-viewport"
      :class="{ 'is-live': interactive, 'is-dragging': dragging }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @wheel="onWheel"
    >
      <div
        class="map-transform"
        :style="{ transform: `translate(${tf.x}px, ${tf.y}px) scale(${tf.s})` }"
      >
        <div class="map-canvas" v-html="map.baseContent" />
        <svg ref="svgRef" class="map-overlay" :viewBox="map.viewBox">
          <g>
            <template v-for="road in roadShapes" :key="road.id">
              <polyline
                v-if="road.halo"
                :points="road.points"
                fill="none"
                stroke="#0F3D91"
                :stroke-width="road.width + 1.8 * unit"
                stroke-linecap="round"
              />
              <polyline
                :points="road.points"
                fill="none"
                :stroke="road.stroke"
                :stroke-width="road.width"
                stroke-linecap="round"
              />
            </template>
          </g>

          <g v-for="dash in dashedViews" :key="`dash-${dash.id}`">
            <polyline
              :points="dash.points"
              fill="none"
              :stroke="ROAD_HEX.conflict"
              :stroke-width="3.2 * unit"
              :stroke-dasharray="`${3.2 * unit} ${3.2 * unit}`"
              stroke-linecap="round"
            />
          </g>

          <g v-for="slice in sliceViews" :key="slice.key">
            <polyline
              :points="slice.points"
              fill="none"
              :stroke="slice.color"
              :stroke-width="5.5 * unit"
              stroke-linecap="round"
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

          <g v-for="badge in badgeViews" :key="`badge-${badge.featureId}`">
            <rect
              :x="badge.x"
              :y="badge.y"
              :width="badge.w"
              :height="badge.h"
              :rx="9 * unit"
              fill="#fff"
              :stroke="badge.color"
              stroke-width="1.4"
            />
            <text
              :x="badge.cx"
              :y="badge.cy + 4 * unit"
              text-anchor="middle"
              :font-size="11 * unit"
              font-weight="700"
              :fill="badge.color"
            >
              {{ badge.text }}
            </text>
          </g>

          <g v-for="box in bubbleBoxes" :key="`bubble-${box.key}`">
            <rect
              :x="box.x"
              :y="box.y"
              :width="box.w"
              :height="box.h"
              rx="6"
              fill="#fff"
              :stroke="box.color"
              stroke-width="1.2"
            />
            <text :x="box.x + 8" :y="box.y + 13" font-size="9" fill="#1C2836">
              {{ box.title }}
            </text>
            <text :x="box.x + 8" :y="box.y + 25" font-size="8" fill="#3d4d66">
              {{ box.subtitle }}
            </text>
            <text
              v-if="box.hint"
              :x="box.x + box.w - 8"
              :y="box.y + 38"
              text-anchor="end"
              font-size="8"
              :fill="box.color"
            >
              {{ box.hint }}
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
