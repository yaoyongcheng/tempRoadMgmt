import type { LiveMapVO, LivePointVO } from '@/api/vo'
import type { RoadTone } from '@/types'
import { DEVICE_COLORS } from '@/types'
import { occupyWidthText } from './format'
import { bubbleHeadline } from './occupyView'
import { shiftRangeText } from './time'

/**
 * 实时地图的呈现层：把后端「此刻正在占道」的点位整理成地图组件直接可用的形状。
 *
 * 时间判定只在后端做一次（src/api/service.ts 的 fetchLiveMap）：前端不再根据
 * 本地时钟二次筛选，避免手机时间不准时「后端说有占道、页面不亮」。
 * 这里只负责取色与文案口径，和详情页 / PDF 的气泡保持一致。
 */

/** 无车辆的路段占道（申请了占道但没登记车辆）的默认点位色 */
const ROAD_ONLY_COLOR = '#64748B'

export interface LiveMarker {
  id: string
  featureId: string
  atM: number
  color: string
}

export interface LiveBubble {
  id: string
  color: string
  title: string
  subtitle: string
}

/** 列表 / 汇总行：点位详情的一条 */
export interface LivePointRow {
  id: string
  appId: string
  code: string
  featureId: string
  roadName: string
  color: string
  title: string
  subtitle: string
  statusLabel: string
  unit: string
}

export interface LiveView {
  /** featureId → 路段着色；未出现的路段按 free 处理 */
  colors: Record<string, RoadTone>
  markers: LiveMarker[]
  bubbles: LiveBubble[]
  rows: LivePointRow[]
  fullRoads: number
  halfRoads: number
  roadCount: number
}

export const EMPTY_LIVE_VIEW: LiveView = {
  colors: {},
  markers: [],
  bubbles: [],
  rows: [],
  fullRoads: 0,
  halfRoads: 0,
  roadCount: 0,
}

/**
 * 气泡 / 列表的时间文案：同日去掉前导日期，只留钟点。
 *
 * 12月9日 14:22–18:00 → 14:22–18:00
 * 12月8日 18:00–12月9日 02:00 → 原样保留（跨日必须带日期，否则看不出跨天）
 *
 * 实时地图的气泡本来就窄（贴着车辆点），多一个「12月9日」会把时间挤成两行。
 */
export function liveWhenText(start: string, end: string, date?: string): string {
  const text = shiftRangeText(start, end, date)
  const matched = text.match(/^(\d+月\d+日)\s+(.+)$/)
  // 后半段没有日期 = 同一天，前导日期就是冗余信息
  if (matched && !/\d+月\d+日/.test(matched[2])) return matched[2]
  return text
}

/** 气泡标题：汽车吊 · 1 辆 · 全幅；没登记车辆的路段写作「路段占道 · 全幅」 */
export function liveTitle(point: LivePointVO): string {
  const width = occupyWidthText(point.occupyType as 'FULL' | 'HALF' | '')
  if (!point.vehicleType) return `路段占道 · ${width}`
  return `${point.vehicleType} · ${Math.max(1, point.quantity)} 辆 · ${width}`
}

export function pointColor(point: LivePointVO): string {
  return DEVICE_COLORS[point.vehicleType] || ROAD_ONLY_COLOR
}

export function liveViewOf(vo: LiveMapVO | null): LiveView {
  if (!vo) return EMPTY_LIVE_VIEW
  const points = vo.points ?? []
  const colors: Record<string, RoadTone> = {}
  // 显式写 free：地图组件按「undefined = 默认色」画，写了 free 才是绿道本色
  for (const road of vo.roads ?? []) colors[road.featureId] = road.tone
  return {
    colors,
    markers: points.map((point) => ({
      id: point.key,
      featureId: point.featureId,
      atM: point.atM,
      color: pointColor(point),
    })),
    bubbles: points.map((point) => ({
      id: point.key,
      color: pointColor(point),
      // 与总图 / 审批详情一致：申请单位放在第一行最前面
      title: bubbleHeadline(point.applicantUnit || point.unitShort, liveTitle(point)),
      subtitle: liveWhenText(point.startTime, point.endTime, point.date),
    })),
    rows: points.map((point) => ({
      id: point.key,
      appId: String(point.appId),
      code: point.code,
      featureId: point.featureId,
      roadName: point.roadName,
      color: pointColor(point),
      title: liveTitle(point),
      subtitle: liveWhenText(point.startTime, point.endTime, point.date),
      statusLabel: point.statusLabel,
      unit: point.unitShort || point.applicantUnit,
    })),
    fullRoads: vo.fullCount ?? 0,
    halfRoads: vo.halfCount ?? 0,
    roadCount: vo.roadCount ?? 0,
  }
}
