import type { LegendShape } from '@/types'

/**
 * 图例形状工具（前端统一口径）：
 * - 内置 6 种形状：方形 / 圆形 / 菱形 / 三角形 / 五角星 / 圆环；
 * - 自定义形状编码：poly:<边数>（正多边形） / star:<角数>（星形），数量范围 3~12；
 * - 与后端 core.ParseCustomLegendShape / LegendShapeLabel 保持同一套编码与名称。
 */

export const CUSTOM_SHAPE_KINDS = [
  { value: 'poly', label: '正多边形' },
  { value: 'star', label: '星形' },
] as const

export type CustomShapeKind = (typeof CUSTOM_SHAPE_KINDS)[number]['value']

export const CUSTOM_SHAPE_MIN_COUNT = 3
export const CUSTOM_SHAPE_MAX_COUNT = 12

export const LEGEND_SHAPES: { value: LegendShape; label: string }[] = [
  { value: 'square', label: '方形' },
  { value: 'circle', label: '圆形' },
  { value: 'diamond', label: '菱形' },
  { value: 'triangle', label: '三角形' },
  { value: 'star', label: '五角星' },
  { value: 'target', label: '圆环' },
]

const BUILTIN_SHAPE_LABELS = new Map<string, string>(LEGEND_SHAPES.map((item) => [item.value, item.label]))
const BUILTIN_SHAPE_KEYS = new Set<string>(LEGEND_SHAPES.map((item) => item.value))
const CN_COUNT_LABELS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十', '十一', '十二']
const CUSTOM_SHAPE_PATTERN = /^(poly|star):([3-9]|1[0-2])$/

export function isBuiltinLegendShape(value: string | null | undefined): boolean {
  return BUILTIN_SHAPE_KEYS.has(String(value ?? '').trim().toLowerCase())
}

export function parseCustomLegendShape(
  value: string | null | undefined,
): { kind: CustomShapeKind; count: number } | null {
  const raw = String(value ?? '').trim().toLowerCase()
  const match = CUSTOM_SHAPE_PATTERN.exec(raw)
  if (!match) return null
  return { kind: match[1] as CustomShapeKind, count: Number(match[2]) }
}

export function isCustomLegendShape(value: string | null | undefined): boolean {
  return parseCustomLegendShape(value) !== null
}

export function isLegendShape(value: string | null | undefined): boolean {
  const raw = String(value ?? '').trim().toLowerCase()
  return BUILTIN_SHAPE_KEYS.has(raw) || CUSTOM_SHAPE_PATTERN.test(raw)
}

/** 自定义形状编码：poly:6 / star:8 */
export function customLegendShapeValue(kind: CustomShapeKind, count: number): LegendShape {
  const safe = Math.min(CUSTOM_SHAPE_MAX_COUNT, Math.max(CUSTOM_SHAPE_MIN_COUNT, Math.round(count)))
  return `${kind}:${safe}` as LegendShape
}

/** 形状展示名：内置「方形」；自定义 poly:6 → 六边形，star:8 → 八角星 */
export function legendShapeLabel(value: string): string {
  const raw = String(value ?? '').trim().toLowerCase()
  if (BUILTIN_SHAPE_LABELS.has(raw)) return BUILTIN_SHAPE_LABELS.get(raw)!
  const parsed = parseCustomLegendShape(raw)
  if (!parsed) return String(value ?? '')
  const prefix = CN_COUNT_LABELS[parsed.count] ?? String(parsed.count)
  if (parsed.kind === 'poly') return parsed.count === 3 ? '三角形' : `${prefix}边形`
  return `${prefix}角星`
}

/**
 * 自定义形状的顶点（与 SVG 16×16 记号、地图点位、PDF 画布共用）。
 * 多边形 / 星形均从正上方起顺时针排布，星形内外半径交替（内径比 0.426，与内置五角星同一口径）。
 */
export function customLegendShapeVertices(
  shape: string | null | undefined,
  cx: number,
  cy: number,
  radius: number,
): [number, number][] | null {
  const parsed = parseCustomLegendShape(shape)
  if (!parsed) return null
  const { kind, count } = parsed
  const total = kind === 'star' ? count * 2 : count
  const inner = radius * 0.426
  const points: [number, number][] = []
  for (let index = 0; index < total; index += 1) {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / total
    const r = kind === 'star' && index % 2 === 1 ? inner : radius
    points.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r])
  }
  return points
}

/** 自定义形状的 SVG polygon points 字符串 */
export function customLegendShapePoints(
  shape: string | null | undefined,
  cx: number,
  cy: number,
  radius: number,
): string {
  const vertices = customLegendShapeVertices(shape, cx, cy, radius)
  if (!vertices) return ''
  return vertices.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
}
