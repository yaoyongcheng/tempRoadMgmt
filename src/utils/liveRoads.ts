import type { LiveMapVO, LivePointVO } from '@/api/vo'
import type { RoadTone } from '@/types'
import { DEVICE_COLORS } from '@/types'
import { occupyWidthText } from './format'
import { bubbleHeadline } from './occupyView'
import { parseDateTime, shiftRangeText, toMinutes } from './time'

/**
 * 实时地图的呈现层：把后端「此刻正在占道」的点位整理成地图组件直接可用的形状。
 *
 * 时间判定只在后端做一次（src/api/service.ts 的 fetchLiveMap）：前端不再根据
 * 本地时钟二次筛选，避免手机时间不准时「后端说有占道、页面不亮」。
 * 这里只负责取色与文案口径，和详情页 / PDF 的气泡保持一致。
 */

/** 无车辆的路段占道（申请了占道但没登记车辆）的默认点位色 */
const ROAD_ONLY_COLOR = '#6B7785'

/** 「全部占道」图例 / 点位的形状（□ ○ ◇ △ ☆ ◎） */
export type LiveShape = 'square' | 'circle' | 'diamond' | 'triangle' | 'star' | 'target'

/** 实时地图「全部占道」的六类设备图例：形状 + 各自颜色（顺序固定） */
export const LIVE_DEVICE_LEGEND: { name: string; shape: LiveShape; color: string }[] = [
  { name: '汽车吊', shape: 'square', color: DEVICE_COLORS['汽车吊'] },
  { name: '天泵', shape: 'circle', color: DEVICE_COLORS['天泵'] },
  { name: '随车吊', shape: 'diamond', color: DEVICE_COLORS['随车吊'] },
  { name: '地泵', shape: 'triangle', color: DEVICE_COLORS['地泵'] },
  { name: '登高车', shape: 'star', color: DEVICE_COLORS['登高车'] },
  { name: '其他', shape: 'target', color: DEVICE_COLORS['其他'] || ROAD_ONLY_COLOR },
]

/**
 * 车型归到六类图例之一：表里没有的（如历史「混凝土泵车」、未登记车型）统一算「其他」，
 * 保证地图点位、气泡与图例颜色 / 形状完全一致。
 */
export function liveDeviceOf(vehicleType?: string): { shape: LiveShape; color: string } {
  const hit = LIVE_DEVICE_LEGEND.find((item) => item.name === vehicleType)
  return hit ?? LIVE_DEVICE_LEGEND[LIVE_DEVICE_LEGEND.length - 1]
}

export interface LiveMarker {
  id: string
  featureId: string
  atM: number
  color: string
  shape: LiveShape
}

export interface LiveBubble {
  id: string
  color: string
  title: string
  subtitle: string
  /** 即将占道（尚未开始） */
  upcoming?: boolean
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
  return liveDeviceOf(point.vehicleType).color
}

/** 即将占道点位的提前显示窗口：距开始 ≤ 30 分钟才上地图 */
const UPCOMING_WINDOW_MS = 30 * 60 * 1000

export type LivePhase = 'ACTIVE' | 'UPCOMING'

export interface LivePointTiming {
  phase: LivePhase
  startAt: Date
  endAt: Date
}

function onFirstDay(hm: string, asEnd: boolean): boolean {
  if (hm.trim() === '24:00') return true
  const minutes = toMinutes(hm)
  if (asEnd && minutes === 18 * 60) return false
  return minutes >= 18 * 60
}

/**
 * 点位时段 → 绝对起止时刻。
 *
 * 优先用后端回的 startAt / endAt；旧数据 / 旧接口夹具没有这两个字段时，按与后端
 * liveSpan 完全一致的口径从 date / endDate / startTime / endTime 折算。
 */
function liveSpanOf(point: LivePointVO): { startAt: Date; endAt: Date } | null {
  if (point.startAt && point.endAt) {
    const startAt = new Date(point.startAt)
    const endAt = new Date(point.endAt)
    if (!Number.isNaN(startAt.getTime()) && !Number.isNaN(endAt.getTime())) return { startAt, endAt }
  }
  if (!point.date || !point.startTime || !point.endTime) return null
  let startDay = point.date
  let endDay = point.date
  if (point.endDate) {
    if (!onFirstDay(point.startTime, false)) startDay = point.endDate
    if (!onFirstDay(point.endTime, true)) endDay = point.endDate
  }
  return {
    startAt: parseDateTime(startDay, point.startTime),
    endAt: parseDateTime(endDay, point.endTime),
  }
}

/**
 * 当前时刻下点位的阶段：正在占道 / 30 分钟内即将占道 / 不展示（已结束或还太早）。
 * 页面每分钟推进一次「当前时刻」，因此即将开始 / 已结束会在页面上自然切换。
 */
export function liveTimingOf(point: LivePointVO, nowMs: number): LivePointTiming | null {
  const span = liveSpanOf(point)
  if (!span) return null
  const { startAt, endAt } = span
  const startMs = startAt.getTime()
  const endMs = endAt.getTime()
  if (nowMs >= startMs && nowMs < endMs) return { phase: 'ACTIVE', startAt, endAt }
  if (nowMs < startMs && startMs - nowMs <= UPCOMING_WINDOW_MS && endMs > nowMs) {
    return { phase: 'UPCOMING', startAt, endAt }
  }
  return null
}

/** 倒计时文案：X 时 Y 分 / Y 分（不足 1 分钟按 1 分钟显示，避免出现 0 分） */
export function liveCountdownText(minutes: number): string {
  const total = Math.max(1, Math.ceil(minutes))
  const hours = Math.floor(total / 60)
  const rest = total % 60
  return hours > 0 ? `${hours} 时 ${rest} 分` : `${rest} 分`
}

/** 气泡 / 列表的倒计时副标题：剩余占道：3 时 25 分 / 即将占道：25 分 */
export function liveCountdownSubtitle(timing: LivePointTiming, now: Date): string {
  const nowMs = now.getTime()
  if (timing.phase === 'UPCOMING') {
    const minutes = (timing.startAt.getTime() - nowMs) / 60000
    return `即将占道：${liveCountdownText(minutes)}`
  }
  const minutes = (timing.endAt.getTime() - nowMs) / 60000
  return `剩余占道：${liveCountdownText(minutes)}`
}

export function liveViewOf(vo: LiveMapVO | null, now: Date = new Date()): LiveView {
  if (!vo) return EMPTY_LIVE_VIEW
  const points = vo.points ?? []
  const colors: Record<string, RoadTone> = {}
  // 显式写 free：地图组件按「undefined = 默认色」画，写了 free 才是绿道本色
  for (const road of vo.roads ?? []) colors[road.featureId] = road.tone
  const nowMs = now.getTime()
  const live = points
    .map((point) => {
      const timing = liveTimingOf(point, nowMs)
      return timing ? { point, timing } : null
    })
    .filter((item): item is { point: LivePointVO; timing: LivePointTiming } => Boolean(item))

  return {
    colors,
    markers: live.map(({ point }) => ({
      id: point.key,
      featureId: point.featureId,
      atM: point.atM,
      color: pointColor(point),
      shape: liveDeviceOf(point.vehicleType).shape,
    })),
    bubbles: live.map(({ point, timing }) => ({
      id: point.key,
      color: pointColor(point),
      // 与总图 / 审批详情一致：申请单位放在第一行最前面
      title: bubbleHeadline(point.applicantUnit || point.unitShort, liveTitle(point)),
      subtitle: liveCountdownSubtitle(timing, now),
      upcoming: timing.phase === 'UPCOMING',
    })),
    rows: live.map(({ point, timing }) => ({
      id: point.key,
      appId: String(point.appId),
      code: point.code,
      featureId: point.featureId,
      roadName: point.roadName,
      color: pointColor(point),
      title: liveTitle(point),
      subtitle: liveCountdownSubtitle(timing, now),
      statusLabel: point.statusLabel,
      unit: point.unitShort || point.applicantUnit,
    })),
    fullRoads: vo.fullCount ?? 0,
    halfRoads: vo.halfCount ?? 0,
    roadCount: vo.roadCount ?? 0,
  }
}
