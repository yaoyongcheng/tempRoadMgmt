import { ref } from 'vue'
import {
  ROAD_HEX,
  type LegendShape,
  type LegendType,
  type MapLegendConfig,
  type RoadLegendTone,
  type RoadTone,
} from '@/types'
import { isLegendShape, LEGEND_SHAPES as BUILTIN_LEGEND_SHAPES } from './legendShapes'

/**
 * 图例配置运行时（移动端）：
 * - 页面启动时由 useMetaStore 调用 setActiveLegends 注入 GET /api/meta 下发的启用图例；
 * - 解析函数 liveDeviceOf / resolveRoadColor 都读取同一份响应式配置，配置更新后地图点位、
 *   图例栏与导出 PDF 自动同步；
 * - 未配置或停用的绑定对象使用内置默认样式兜底，保证历史单据点位不会消失。
 */

/** 内置图例形状 + 标签（自定义形状通过 legendShapes.ts 解析与渲染） */
export const LEGEND_SHAPES = BUILTIN_LEGEND_SHAPES

export const ROAD_LEGEND_TONES: { value: RoadLegendTone; label: string }[] = [
  { value: 'FULL', label: '全幅' },
  { value: 'HALF', label: '半幅' },
  { value: 'FREE', label: '不占道' },
  { value: 'CONFLICT', label: '占道冲突' },
]

/** 内置默认图例：接口不可用 / 尚未配置时的兜底，与后端默认种子保持一致 */
export const DEFAULT_MAP_LEGENDS: MapLegendConfig[] = [
  {
    legendType: 'VEHICLE',
    name: '汽车吊',
    color: '#1D4ED8',
    shape: 'square',
    vehicleType: '汽车吊',
    roadTone: '',
    sortNo: 10,
    enabled: true,
  },
  {
    legendType: 'VEHICLE',
    name: '天泵',
    color: '#0284C7',
    shape: 'circle',
    vehicleType: '天泵',
    roadTone: '',
    sortNo: 20,
    enabled: true,
  },
  {
    legendType: 'VEHICLE',
    name: '随车吊',
    color: '#059669',
    shape: 'diamond',
    vehicleType: '随车吊',
    roadTone: '',
    sortNo: 30,
    enabled: true,
  },
  {
    legendType: 'VEHICLE',
    name: '地泵',
    color: '#7C3AED',
    shape: 'triangle',
    vehicleType: '地泵',
    roadTone: '',
    sortNo: 40,
    enabled: true,
  },
  {
    legendType: 'VEHICLE',
    name: '登高车',
    color: '#C026D3',
    shape: 'star',
    vehicleType: '登高车',
    roadTone: '',
    sortNo: 50,
    enabled: true,
  },
  {
    legendType: 'VEHICLE',
    name: '其他',
    color: '#6B7785',
    shape: 'target',
    vehicleType: '其他',
    roadTone: '',
    sortNo: 60,
    enabled: true,
  },
  {
    legendType: 'ROAD',
    name: '全幅',
    color: '#E23B3B',
    shape: 'circle',
    vehicleType: '',
    roadTone: 'FULL',
    sortNo: 10,
    enabled: true,
  },
  {
    legendType: 'ROAD',
    name: '半幅',
    color: '#F0B429',
    shape: 'circle',
    vehicleType: '',
    roadTone: 'HALF',
    sortNo: 20,
    enabled: true,
  },
  {
    legendType: 'ROAD',
    name: '不占道',
    color: '#2FA36B',
    shape: 'circle',
    vehicleType: '',
    roadTone: 'FREE',
    sortNo: 30,
    enabled: true,
  },
  {
    legendType: 'ROAD',
    name: '占道冲突',
    color: '#7A45D6',
    shape: 'circle',
    vehicleType: '',
    roadTone: 'CONFLICT',
    sortNo: 40,
    enabled: true,
  },
]

const TONE_KEYS = new Set<string>(ROAD_LEGEND_TONES.map((item) => item.value))
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/

const activeLegends = ref<MapLegendConfig[]>(DEFAULT_MAP_LEGENDS.map((item) => ({ ...item })))

function cloneDefaults(): MapLegendConfig[] {
  return DEFAULT_MAP_LEGENDS.map((item) => ({ ...item }))
}

function normalizeLegend(raw: Partial<MapLegendConfig> | null | undefined): MapLegendConfig | null {
  if (!raw) return null
  const legendType = String(raw.legendType ?? '').toUpperCase() as LegendType
  if (legendType !== 'VEHICLE' && legendType !== 'ROAD') return null
  const name = String(raw.name ?? '').trim()
  const color = String(raw.color ?? '').trim()
  const shape = String(raw.shape ?? '').trim().toLowerCase() as LegendShape
  if (!name || !HEX_COLOR.test(color) || !isLegendShape(shape)) return null
  const vehicleType = String(raw.vehicleType ?? '').trim()
  const roadTone = String(raw.roadTone ?? '').toUpperCase() as RoadLegendTone | ''
  if (legendType === 'VEHICLE' && !vehicleType) return null
  if (legendType === 'ROAD' && !TONE_KEYS.has(roadTone)) return null
  return {
    id: typeof raw.id === 'number' ? raw.id : undefined,
    legendType,
    name,
    color,
    shape,
    vehicleType: legendType === 'VEHICLE' ? vehicleType : '',
    roadTone: legendType === 'ROAD' ? roadTone : '',
    description: typeof raw.description === 'string' ? raw.description : '',
    sortNo: typeof raw.sortNo === 'number' ? raw.sortNo : 0,
    enabled: raw.enabled !== false,
  }
}

/** 注入服务端下发的启用图例；传 null/undefined 时恢复内置默认配置 */
export function setActiveLegends(list: MapLegendConfig[] | null | undefined): void {
  if (!Array.isArray(list)) {
    activeLegends.value = cloneDefaults()
    return
  }
  const normalized: MapLegendConfig[] = []
  for (const item of list) {
    const parsed = normalizeLegend(item)
    if (parsed) normalized.push(parsed)
  }
  activeLegends.value = normalized
}

/** 恢复内置默认图例（字典请求失败兜底） */
export function resetActiveLegends(): void {
  activeLegends.value = cloneDefaults()
}

function enabledOfType(legendType: LegendType): MapLegendConfig[] {
  return activeLegends.value
    .filter((item) => item.legendType === legendType && item.enabled !== false)
    .slice()
    .sort((left, right) => (left.sortNo ?? 0) - (right.sortNo ?? 0) || (left.id ?? 0) - (right.id ?? 0))
}

/** 当前启用中的车辆图例（按排序号升序，供图例栏与导出文件渲染） */
export function vehicleLegends(): MapLegendConfig[] {
  return enabledOfType('VEHICLE')
}

/**
 * 当前启用中的道路图例（按排序号升序）。
 * includeConflict=false 时不返回「占道冲突」，对应移动端「仅显示道路」图例口径。
 */
export function roadLegends(includeConflict = true): MapLegendConfig[] {
  const list = enabledOfType('ROAD')
  return includeConflict ? list : list.filter((item) => item.roadTone !== 'CONFLICT')
}

function defaultVehicleOf(vehicleType?: string): { shape: LegendShape; color: string; name: string } {
  const hit = DEFAULT_MAP_LEGENDS.find(
    (item) => item.legendType === 'VEHICLE' && item.vehicleType === (vehicleType ?? ''),
  )
  const fallback = DEFAULT_MAP_LEGENDS.find(
    (item) => item.legendType === 'VEHICLE' && item.vehicleType === '其他',
  )!
  return { shape: (hit ?? fallback).shape, color: (hit ?? fallback).color, name: (hit ?? fallback).name }
}

/**
 * 车辆类型 → 启用中的图例样式。
 * 未匹配到具体车型时退回启用中的「其他」图例；全部停用 / 未配置时退回内置默认样式。
 */
export function resolveVehicleLegend(vehicleType?: string): {
  shape: LegendShape
  color: string
  name: string
} {
  const enabled = enabledOfType('VEHICLE')
  if (enabled.length) {
    const exact = vehicleType ? enabled.find((item) => item.vehicleType === vehicleType) : undefined
    if (exact) return { shape: exact.shape, color: exact.color, name: exact.name }
    const other = enabled.find((item) => item.vehicleType === '其他')
    if (other) return { shape: other.shape, color: other.color, name: other.name }
  }
  return defaultVehicleOf(vehicleType)
}

/** 道路状态 → 启用中的道路图例颜色；未配置时退回内置默认色 */
export function resolveRoadColor(tone: RoadTone): string {
  const key = tone.toUpperCase()
  const hit = activeLegends.value.find(
    (item) => item.legendType === 'ROAD' && item.enabled !== false && item.roadTone === key,
  )
  if (hit) return hit.color
  return ROAD_HEX[tone] ?? '#6B7785'
}
