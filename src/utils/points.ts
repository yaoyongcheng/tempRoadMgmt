import type { AppStatus, Application, MapFeature, OccupySegment, OccupyType, VehicleLine } from '@/types'
import { chainage, occupyText } from './format'
import { resolveVehicleLegend } from './mapLegends'
import { monthDayText, nextDateISO, parseDateTime, cycleStartOf, shiftOffset, compactBubbleRange, toMinutes } from './time'

/**
 * 申请点位：单据里「占道位置 + 车辆」构成的可用地图点位。
 *
 * 数据全部来自用户填表时在选段页标记/生成的内容：
 * - 每个已选路段下的车辆点名（选段页新增车辆时自动生成首个点位）；
 * - 路段上没有任何车辆时，用路段本身的中点兜一个点位，避免占道位置缺行。
 * 旧版申请只有「申请级车辆」，没有路段归属，因此不产生点位。
 */

export type PointState = 'DRAFT' | 'PENDING' | 'REJECTED' | 'UPCOMING' | 'ACTIVE' | 'FINISHED'

const STATE_TEXT: Record<PointState, string> = {
  DRAFT: '草稿',
  PENDING: '待审批',
  REJECTED: '已驳回',
  UPCOMING: '待开始',
  ACTIVE: '占道中',
  FINISHED: '已结束',
}

export interface AppPoint {
  id: string
  /** 点位序号（从 1 开始，与地图角标一致） */
  index: number
  /** 所属路段，地图按它定位点位 */
  featureId: string
  /** 点位 1 · 汽车吊 ×2 */
  title: string
  /** 4#动力电芯车间东路 K0+118（半幅） */
  address: string
  /** 12月9日 18:00–18:30 / 12月10日 02:00 */
  window: string
  /** 气泡副标题时段（与总图 / PDF 统一）：12/16 08:00–11:30；跨天 12/15–16 18:00–18:00 */
  range: string
  state: PointState
  stateText: string
  color: string
  /** 沿路段里程，便于和地图对应 */
  atM: number | null
  /**
   * 这个点位对应的车辆。地图气泡按它拼「汽车吊 · 1 辆 · 半幅」，
   * 路段兜底点位（没录车辆）没有这一项。
   */
  vehicle?: { type: string; count: number; occupyType: OccupyType }
}

/** 点位状态：单据未通过时随单据状态走，通过之后按点位自身的时刻判断 */
function stateOf(status: AppStatus, startAt: Date, endAt: Date, now: Date): PointState {
  if (status === 'DRAFT') return 'DRAFT'
  if (status === 'PENDING' || status === 'SITE_PENDING') return 'PENDING'
  if (status === 'REJECTED') return 'REJECTED'
  const t = now.getTime()
  if (t < startAt.getTime()) return 'UPCOMING'
  if (t < endAt.getTime()) return 'ACTIVE'
  return 'FINISHED'
}

/** 车辆钟点落在申请时段里的绝对时刻：以申请时段起点为基准，按选段页的 18:00 窗口折算 */
function instantInSlot(base: Date, appStart: string, hm: string, asEnd = false): Date {
  const delta = shiftOffset(hm, asEnd) - shiftOffset(appStart)
  return new Date(base.getTime() + delta * 60000)
}

function windowText(date: string, start: string, end: string, endDate?: string): string {
  const crossDay = Boolean(endDate && endDate !== date) || toMinutes(end) <= toMinutes(start)
  if (!crossDay) return `${monthDayText(date)} ${start}–${end}`
  return `${monthDayText(date)} ${start} 至 ${monthDayText(endDate || nextDateISO(date))} ${end}`
}

/** 车辆点位的起止时刻；缺时段时退回申请时段 */
function vehicleWindow(app: Application, line: VehicleLine): { startAt: Date; endAt: Date; text: string } {
  const base = parseDateTime(app.date, app.startTime)
  if (line.startTime && line.endTime) {
    return {
      startAt: instantInSlot(base, app.startTime, line.startTime),
      endAt: instantInSlot(base, app.startTime, line.endTime, true),
      text: windowText(app.date, line.startTime, line.endTime),
    }
  }
  const text = windowText(app.date, app.startTime, app.endTime, app.applyEndDate)
  return {
    startAt: base,
    endAt: parseDateTime(app.applyEndDate || app.date, app.endTime),
    text,
  }
}

function roadNameOf(featureId: string, seg: OccupySegment | undefined, features: MapFeature[]): string {
  // 同 format.segmentText：地图要素名是最新口径，草稿里的 roadName 只作为兜底
  return features.find((item) => item.id === featureId)?.name || seg?.roadName || `未知道路 ${featureId}`
}

/** 把一张单据展开成点位列表 */
export function buildAppPoints(app: Application, features: MapFeature[], now = new Date()): AppPoint[] {
  const out: AppPoint[] = []
  const base = parseDateTime(app.date, app.startTime)
  const appStartAt = base
  const appEndAt = parseDateTime(app.applyEndDate || app.date, app.endTime)
  const appText = windowText(app.date, app.startTime, app.endTime, app.applyEndDate)
  // 气泡用统一紧凑时段（M/D HH:mm–HH:mm）；周期起点按单据日期折算（旧单据 startTime 存的是开始钟点）
  const cycleStart = cycleStartOf(app) || app.date
  const appRange = compactBubbleRange(app.startTime, app.endTime, cycleStart)

  /*
   * 车辆按路段归堆。
   *
   * 旧单据（以及改单时丢了绑定的单据）在库里 occupy_vehicle.segment_id 为空，
   * 后端 VO 给的 featureId 也就是空。这种车**不能丢**：卡片（segmentViewStops）、
   * 实时地图（livePointsOf）都是「整批挂到第一条路段」，详情地图与导出 PDF 必须同口径，
   * 否则一张明明登记了「汽车吊 ×1」的单据，在审批详情里会退化成灰色的「路段占道」。
   */
  const firstRoad = app.segments[0]?.featureId ?? ''
  const vehiclesByRoad = new Map<string, VehicleLine[]>()
  for (const line of app.vehicles) {
    if (!line.type) continue
    const road = line.featureId || firstRoad
    if (!road) continue
    const list = vehiclesByRoad.get(road) ?? []
    list.push(line)
    vehiclesByRoad.set(road, list)
  }

  const push = (
    id: string,
    title: string,
    featureId: string,
    seg: OccupySegment | undefined,
    atM: number,
    occupyType: OccupySegment['occupyType'],
    startAt: Date,
    endAt: Date,
    text: string,
    color: string,
    vehicle?: { type: string; count: number },
    range = text,
  ): void => {
    const state = stateOf(app.status, startAt, endAt || appEndAt, now)
    const index = out.length + 1
    out.push({
      id,
      index,
      featureId,
      title: `点位 ${index} · ${title}`,
      address: `${roadNameOf(featureId, seg, features)} ${chainage(atM)}（${occupyText(occupyType)}）`,
      window: text,
      range,
      state,
      stateText: STATE_TEXT[state],
      color,
      atM: Number.isFinite(atM) ? Math.round(atM) : null,
      vehicle: vehicle ? { ...vehicle, occupyType } : undefined,
    })
  }

  for (const seg of app.segments) {
    const list = vehiclesByRoad.get(seg.featureId) ?? []
    // 与详情地图 / 选段页一致：路段占道时整条路高亮，兜底点位取整条路中点，
    // 不按 CUSTOM 子区间截取（与历史审批详情口径保持一致）。
    const feature = features.find((item) => item.id === seg.featureId)
    const fullLen = feature && feature.geometry.kind === 'polyline' ? feature.geometry.lengthM : 0
    const mid =
      fullLen > 0 ? fullLen / 2 : seg.endM > seg.startM ? (seg.startM + seg.endM) / 2 : seg.startM
    if (!list.length) {
      // 该路段没录车辆：用路段中点兜一个点位，占道位置不会在列表里丢失
      push(
        `seg-${seg.featureId}`,
        '路段占道',
        seg.featureId,
        seg,
        mid,
        seg.occupyType,
        appStartAt,
        appEndAt,
        appText,
        '#6B7785',
        undefined,
        appRange,
      )
      continue
    }
    list.forEach((line, index) => {
      const atM = typeof line.atM === 'number' ? line.atM : mid
      const window = vehicleWindow(app, line)
      const label = line.type ? `${line.type} ×${Math.max(1, line.count || 1)}` : '未填写车型'
      push(
        `${seg.featureId}-${line.type || 'none'}-${index}-${line.atM ?? 'mid'}`,
        label,
        seg.featureId,
        seg,
        atM,
        line.occupyType || seg.occupyType,
        window.startAt,
        window.endAt,
        window.text,
        resolveVehicleLegend(line.type || '').color,
        { type: line.type, count: Math.max(1, line.count || 1) },
        compactBubbleRange(line.startTime || app.startTime, line.endTime || app.endTime, cycleStart),
      )
    })
  }

  // 兜底：车辆挂在 segments 之外的路段上（脏数据），也照样展示
  for (const [featureId, list] of vehiclesByRoad) {
    if (app.segments.some((seg) => seg.featureId === featureId)) continue
    const seg = app.segments.find((item) => item.featureId === featureId)
    list.forEach((line, index) => {
      const window = vehicleWindow(app, line)
      const label = line.type ? `${line.type} ×${Math.max(1, line.count || 1)}` : '未填写车型'
      push(
        `${featureId}-${line.type || 'none'}-${index}-x`,
        label,
        featureId,
        seg,
        typeof line.atM === 'number' ? line.atM : 0,
        line.occupyType || app.defaultOccupy,
        window.startAt,
        window.endAt,
        window.text,
        resolveVehicleLegend(line.type || '').color,
        { type: line.type, count: Math.max(1, line.count || 1) },
        compactBubbleRange(line.startTime || app.startTime, line.endTime || app.endTime, cycleStart),
      )
    })
  }

  return out
}

/** 点位状态汇总：占道中 2 · 待审批 1 这类一行文案 */
export function pointSummary(points: AppPoint[]): string {
  if (!points.length) return ''
  const counts = new Map<PointState, number>()
  for (const point of points) counts.set(point.state, (counts.get(point.state) ?? 0) + 1)
  const order: PointState[] = ['ACTIVE', 'UPCOMING', 'PENDING', 'DRAFT', 'REJECTED', 'FINISHED']
  return order
    .filter((state) => counts.has(state))
    .map((state) => `${STATE_TEXT[state]} ${counts.get(state)}`)
    .join(' · ')
}
