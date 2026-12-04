<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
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
/** 视口高度：小尺寸地图（表单里的 240px 选段）不铺方位标签，否则会糊成一团 */
const viewportH = ref(0)
let resizeObserver: ResizeObserver | null = null
const svgRef = ref<SVGSVGElement | null>(null)

const tf = reactive({ x: 0, y: 0, s: 1 })
const pointers = new Map<number, { x: number; y: number }>()
const gesture = { lastDist: 0, moved: false, startX: 0, startY: 0 }

const MAP_VEHICLES = ['汽车吊', '天泵', '随车吊', '地泵']

/** 底图上的道路名（位置与 site-base.svg 的图块对应） */
const ROAD_NAMES: { title: string; x: number; y: number; rotate?: number }[] = [
  { title: '4#危废库北路', x: 186, y: 26 },
  { title: '4#危废库南路', x: 196, y: 134 },
  { title: '5#动力站房北路', x: 308, y: 214 },
  { title: '4#结构件库北路', x: 196, y: 324 },
  { title: '4#电芯成品库南路', x: 128, y: 504 },
  { title: '4#包膜车间西路', x: 22, y: 246, rotate: -90 },
  { title: '4#动力电芯车间西路', x: 136, y: 200, rotate: -90 },
  { title: '4#动力电芯车间东路', x: 276, y: 118, rotate: -90 },
  { title: '5#储能电芯车间东路', x: 396, y: 250, rotate: -90 },
]

const roads = computed(() => map.roads)

function pointsOf(feature: MapFeature): string {
  if (feature.geometry.kind !== 'polyline') return ''
  return feature.geometry.points.map((p) => p.join(',')).join(' ')
}

function toneStroke(id: string): { stroke: string; width: number } {
  const picked = props.selectedIds.includes(id)
  const primary = props.primaryIds.includes(id)
  const conflict = props.conflictIds.includes(id)
  const tone = props.colorMap?.[id]
  const stroke = primary
    ? '#0F3D91'
    : tone
      ? ROAD_HEX[tone]
      : conflict || picked
        ? conflict
          ? ROAD_HEX.conflict
          : '#0F3D91'
        : '#8E9AAB'
  const width = primary || conflict || picked || (tone && tone !== 'free') ? 11 : 7
  return { stroke, width }
}

const roadShapes = computed(() =>
  roads.value.map((road) => {
    const { stroke, width } = toneStroke(road.id)
    return {
      id: road.id,
      points: pointsOf(road),
      stroke,
      width,
      picked: props.selectedIds.includes(road.id),
      halo: props.selectedIds.includes(road.id) && Boolean(props.colorMap?.[road.id]),
    }
  }),
)

/**
 * 路段小字：没有着色时（选段、详情、冲突对比）每条路都标方位后缀（西段/北段…），
 * 选中的那条改为标全名；总图已经按颜色区分，只标当前点开的路段，避免文字糊成一片。
 */
const pieceLabels = computed(() => {
  // 总图按颜色区分，只标点开的那条；其余页面整屏标方位后缀，但小地图只标选中的
  const roomy = viewportH.value >= 300
  // 已经展开气泡的路段不再重复标名（气泡就压在上面）
  const withBubble = new Set(props.bubbles.map((item) => item.featureId))
  return roads.value
    .filter(
      (road) =>
        road.geometry.kind === 'polyline' &&
        !withBubble.has(road.id) &&
        (props.selectedIds.includes(road.id) || (!props.colorMap && roomy)),
    )
    .map((road) => {
      const geom = road.geometry
      if (geom.kind !== 'polyline') return null
      const picked = props.selectedIds.includes(road.id)
      const mid = polylineMid(geom.points)
      const horizontal =
        Math.abs(geom.points[1][0] - geom.points[0][0]) >=
        Math.abs(geom.points[1][1] - geom.points[0][1])
      return {
        id: road.id,
        name: picked ? road.name : road.name.match(/(北段|中段|南段|西段|东段|下段)$/)?.[0] ?? road.name,
        x: horizontal ? mid[0] : mid[0] + 16,
        y: horizontal ? mid[1] - 16 : mid[1],
        anchor: horizontal ? 'middle' : 'start',
      }
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
})

/** 角标宽度估算：中文按 11px、其余按 6.6px，再加内边距 */
function badgeWidth(text: string): number {
  let width = 0
  for (const ch of text) width += /[\u4e00-\u9fa5]/.test(ch) ? 11 : 6.6
  return Math.max(26, width + 12)
}

/** 路段角标：常态显示占道单数，不铺详细信息，避免密集时段互相压盖 */
const badgeViews = computed(() =>
  props.badges
    .map((badge) => {
      const road = roads.value.find((item) => item.id === badge.featureId)
      if (!road || road.geometry.kind !== 'polyline') return null
      const mid = polylineMid(road.geometry.points)
      const w = badgeWidth(badge.text)
      const cx = Math.min(Math.max(mid[0], w / 2 + 4), 396 - w / 2)
      const cy = Math.min(Math.max(mid[1] + 16, 14), 504)
      return {
        ...badge,
        color: badge.color || ROAD_HEX.conflict,
        x: cx - w / 2,
        y: cy - 9,
        w,
        h: 18,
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
    const x = Math.min(Math.max(mid[0] - w / 2, 4), 396 - w)
    const y = Math.min(Math.max(mid[1] - h - 10, 4), 516 - h)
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
  for (let index = 0; index < boxes.length; index += 1) {
    const box = boxes[index]
    for (let pass = 0; pass < 12; pass += 1) {
      const hit = boxes.slice(0, index).find((other) => overlapBox(other, box))
      if (!hit) break
      const down = hit.y + hit.h + 4
      box.y = down + box.h <= 516 ? down : Math.max(4, hit.y - box.h - 4)
    }
    box.y = Math.min(Math.max(box.y, 4), 516 - box.h)
  }
  return boxes
})

function overlapBox(a: BubbleBox, b: BubbleBox): boolean {
  return a.x < b.x + b.w + 2 && b.x < a.x + a.w + 2 && a.y < b.y + b.h + 2 && b.y < a.y + a.h + 2
}

/* -------------------------------- 手势与视图 -------------------------------- */

function clamp(next: { x: number; y: number; s: number }): { x: number; y: number; s: number } {
  const box = viewport.value?.getBoundingClientRect()
  const w = box?.width ?? 320
  const h = box?.height ?? 320
  const s = Math.min(3.5, Math.max(1, next.s))
  const limitX = w * (s - 1) + 24
  const limitY = h * (s - 1) + 24
  return {
    s,
    x: Math.min(24, Math.max(-limitX, next.x)),
    y: Math.min(24, Math.max(-limitY, next.y)),
  }
}

function apply(next: { x: number; y: number; s: number }): void {
  Object.assign(tf, clamp(next))
}

const zoomed = computed(() => tf.s !== 1 || tf.x !== 0 || tf.y !== 0)

function zoomBy(factor: number): void {
  apply({ ...tf, s: tf.s * factor })
}

function reset(): void {
  Object.assign(tf, { x: 0, y: 0, s: 1 })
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
  for (const road of roads.value) {
    if (road.geometry.kind !== 'polyline') continue
    const dist = distanceToPolyline([at.x, at.y], road.geometry.points)
    // 手指比鼠标粗，命中半径给到 18（viewBox 单位）
    if (dist <= 18 && (!best || dist < best.dist)) best = { id: road.id, dist }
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
  const host = event.currentTarget as HTMLElement
  try {
    host.setPointerCapture(event.pointerId)
  } catch {
    /* 个别 WebView 不支持，忽略即可 */
  }
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  gesture.moved = false
  gesture.startX = event.clientX
  gesture.startY = event.clientY
  gesture.lastDist = 0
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
    apply({ ...tf, x: tf.x + event.clientX - prev.x, y: tf.y + event.clientY - prev.y })
  } else if (list.length === 2) {
    const dist = Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y)
    if (gesture.lastDist) apply({ ...tf, s: tf.s * (dist / gesture.lastDist) })
    gesture.lastDist = dist
  }
}

function onPointerUp(event: PointerEvent): void {
  pointers.delete(event.pointerId)
  if (pointers.size < 2) gesture.lastDist = 0
  if (pointers.size === 0 && !gesture.moved) {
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
}

function onPointerCancel(event: PointerEvent): void {
  pointers.delete(event.pointerId)
}

onMounted(() => {
  const host = viewport.value
  if (!host) return
  const sync = (): void => {
    viewportH.value = host.clientHeight
  }
  sync()
  resizeObserver = new ResizeObserver(sync)
  resizeObserver.observe(host)
})

onBeforeUnmount(() => {
  resizeObserver?.disconnect()
  resizeObserver = null
  pointers.clear()
})
</script>

<template>
  <div class="map-block">
    <div
      ref="viewport"
      class="map-viewport"
      :class="{ 'is-live': interactive }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @wheel.prevent="interactive && zoomBy($event.deltaY > 0 ? 0.92 : 1.08)"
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
                :stroke-width="road.width + 6"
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
              stroke-width="7"
              stroke-dasharray="7 5"
              stroke-linecap="round"
            />
          </g>

          <g v-for="slice in sliceViews" :key="slice.key">
            <polyline
              :points="slice.points"
              fill="none"
              :stroke="slice.color"
              stroke-width="12"
              stroke-linecap="round"
              :stroke-dasharray="slice.dash"
            />
          </g>

          <g v-for="label in pieceLabels" :key="`label-${label.id}`">
            <text
              :x="label.x"
              :y="label.y"
              :text-anchor="label.anchor"
              font-size="8"
              fill="#243044"
              stroke="#fff"
              stroke-width="2"
              paint-order="stroke"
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
              rx="9"
              fill="#fff"
              :stroke="badge.color"
              stroke-width="1.4"
            />
            <text
              :x="badge.cx"
              :y="badge.cy + 4"
              text-anchor="middle"
              font-size="11"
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

          <g v-for="label in ROAD_NAMES" :key="label.title">
            <text
              :x="label.x"
              :y="label.y"
              text-anchor="middle"
              font-size="10"
              font-weight="700"
              fill="#243044"
              stroke="#fff"
              stroke-width="3"
              paint-order="stroke"
              :transform="label.rotate ? `rotate(${label.rotate} ${label.x} ${label.y})` : undefined"
            >
              {{ label.title }}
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

      <div v-if="showZoom" class="map-zoom">
        <button type="button" aria-label="放大" @click="zoomBy(1.25)">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
        <button type="button" aria-label="缩小" @click="zoomBy(0.8)">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
            <path d="M5 12h14" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
        </button>
      </div>

      <button v-if="interactive && zoomed" type="button" class="map-reset" @click="reset">
        复位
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

<style scoped>
.map-zoom button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
</style>
