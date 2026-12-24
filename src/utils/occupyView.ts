import type { Application, MapFeature, OccupySegment, OccupyType, VehicleLine } from '@/types'
import { occupyWidthText } from './format'
import { resolveRoadColor } from './mapLegends'
import type { AppPoint } from './points'
import { applyPeriodText, cycleStartOf, occupySpanText, shiftRangeText } from './time'

/**
 * 占道信息在页面上的统一呈现口径（对齐设计稿 lib/occupyView.ts）。
 *
 * 列表卡片、详情页「占道信息汇总」、选段页汇总区三处共用同一份取色与分组，
 * 保证「同一条路段在三个页面上是同一种颜色、同一行文案」。
 */

/** 路段调色板：按 segments 顺序取色，地图上的路段与汇总里的路段名同色 */
export const ROAD_PALETTE = [
  '#2457D6',
  '#EA580C',
  '#059669',
  '#7C3AED',
  '#DB2777',
  '#0891B2',
  '#D97706',
  '#0F766E',
]

export function roadPaletteColor(index: number): string {
  return ROAD_PALETTE[Math.max(0, index) % ROAD_PALETTE.length]
}

export function roadColorsFor(segments: { featureId: string }[]): Record<string, string> {
  return Object.fromEntries(segments.map((seg, index) => [seg.featureId, roadPaletteColor(index)]))
}

/** 路段占道状态 → 地图高亮色：与实时地图「仅显示道路」图例同一口径（全幅 / 半幅图例配置色） */
export function occupyRoadColor(occupyType: OccupyType): string {
  return resolveRoadColor(occupyType === 'FULL' ? 'full' : 'half')
}

/**
 * 详情页地图 / 导出 PDF 的占道路段取色：
 * - 本单占道（有点位）的路段按幅别着色：取启用中的「全幅 / 半幅」图例颜色；
 * - 未占道路段不返回颜色，保持底图道路原本的绿色。
 * 同一路段多条记录里只要有一条全幅，优先显示全幅色。
 */
export function roadMapColors(
  segments: { featureId: string; occupyType: OccupyType }[],
): Record<string, string> {
  const occupied = new Map<string, OccupyType>()
  for (const seg of segments) {
    const prev = occupied.get(seg.featureId)
    if (!prev || seg.occupyType === 'FULL') occupied.set(seg.featureId, seg.occupyType)
  }
  const colors: Record<string, string> = {}
  for (const [id, type] of occupied) colors[id] = occupyRoadColor(type)
  return colors
}

export interface ViewStop {
  id: string
  type: string
  count: number
  occupyType: OccupyType
  startTime: string
  endTime: string
  atM: number
}

export interface ViewSegment {
  featureId: string
  name: string
  occupyType: OccupyType
  stops: ViewStop[]
}

/**
 * 单据 → 按路段分组的车辆列表。
 *
 * 优先用路段自带的 `stops`（新建流程里的表单数据）；后端回参只有申请级 `vehicles`
 * 时按 `featureId` 归到各路段。旧版单据的车辆没有路段归属，全部挂到第一条路段上，
 * 不重复出现在每一条路段里。
 */
export function viewSegments(app: Application, features: { id: string; name: string }[] = []): ViewSegment[] {
  const nameOf = (seg: OccupySegment) =>
    features.find((item) => item.id === seg.featureId)?.name || seg.roadName || seg.featureId
  return app.segments.map((seg, segIndex) => ({
    featureId: seg.featureId,
    name: nameOf(seg),
    occupyType: seg.occupyType,
    stops: segmentViewStops(app, seg, segIndex),
  }))
}

function segmentViewStops(app: Application, seg: OccupySegment, segIndex: number): ViewStop[] {
  const span = Math.max(1, seg.endM - seg.startM)
  if (seg.stops?.length) {
    return seg.stops.map((stop) => ({
      id: stop.id,
      type: stop.type || '未选类型',
      count: stop.count,
      occupyType: stop.occupyType || seg.occupyType,
      startTime: stop.startTime,
      endTime: stop.endTime,
      atM: stop.atM,
    }))
  }
  const linked = app.vehicles.filter((line) => line.type && line.featureId === seg.featureId)
  const lines: VehicleLine[] = linked.length
    ? linked
    : segIndex === 0
      ? app.vehicles.filter((line) => line.type && !line.featureId)
      : []
  return lines.map((line, index) => ({
    id: `${seg.featureId}-view-${index}`,
    type: line.type,
    count: Math.max(1, line.count || 1),
    occupyType: line.occupyType || seg.occupyType,
    startTime: line.startTime || app.startTime,
    endTime: line.endTime || app.endTime,
    atM: typeof line.atM === 'number' ? line.atM : seg.startM + Math.round((span * (index + 1)) / (lines.length + 1)),
  }))
}

/** 车辆行的时间文案（带日期）：12月9日 08:00 至 12月9日 18:00 */
export function stopTimeText(app: Application, stop: { startTime: string; endTime: string }): string {
  return shiftRangeText(stop.startTime, stop.endTime, cycleStartOf(app))
}

/** 气泡标题：汽车吊·1辆·半幅（紧凑分隔，省出宽度给单位别名与时间，尽量控制在两行内） */
export function stopTitle(stop: { type: string; count: number; occupyType: OccupyType }): string {
  return `${stop.type || '未选类型'}·${Math.max(1, stop.count)}辆·${occupyWidthText(stop.occupyType)}`
}

/**
 * 列表卡片的可搜索文本：申请原因 / 申请时段 / 占道时段 / 占道信息（路名 + 每台车的车型、幅别、辆数、时间）。
 *
 * 用的就是卡片上那套文案函数，保证「搜到的词」与「看到的词」一致；
 * 单号一并带上，便于直接按单号定位。
 */
export function cardSearchText(app: Application, features: MapFeature[] = []): string {
  const period = applyPeriodText({ date: app.date, endDate: app.applyEndDate, startTime: app.startTime })
  const span = occupySpanText({
    date: app.date,
    endDate: app.applyEndDate,
    startTime: app.startTime,
    endTime: app.endTime,
  })
  const occupyInfo = viewSegments(app, features).flatMap((seg) => [
    seg.name,
    ...seg.stops.map((stop) => `${stopTitle(stop)} ${stopTimeText(app, stop)}`),
  ])
  // 搜索索引与卡片上看得见的字段对齐：申请单位（全称与四字别名）都印在卡片上，搜它就应该能搜到
  return [app.code, app.reason, app.applicantUnit, app.unitShort, period, span, app.roadNamesText, ...occupyInfo].join(' ')
}

/**
 * 气泡第一行：申请单位（四字别名）放在所有信息的最前面，其余文案与顺序原样保留。
 * 用紧凑分隔符 `·` 串起来，避免空格把气泡挤成三行。
 *
 * 单位为空（老数据 / 兜底点位）时退回原串，绝不留下开头多余的「· 」。
 */
export function bubbleHeadline(unit: string | null | undefined, body: string): string {
  const name = (unit ?? '').trim()
  return name ? `${name}·${body}` : body
}

/**
 * 点位气泡：标题/副标题按设计稿口径拼，位置由地图组件按点位屏幕坐标现算。
 *
 * 点位本身仍由 buildAppPoints 产出（含状态、地址、序号），这里只补气泡文案，
 * 因此气泡与角标序号天然一一对应。
 *
 * 标题首段固定是「申请单位」：片区经理与场保在总图 / 审批详情看到的第一条信息
 * 就是这单是谁报的，后面仍是「汽车吊 · 1 辆 · 半幅」，两行排版不受影响。
 */
export function pointBubbles(
  points: AppPoint[],
  unit = '',
): { id: string; color: string; title: string; subtitle: string }[] {
  return points.map((point) => ({
    id: point.id,
    color: point.color,
    title: bubbleHeadline(
      unit,
      point.vehicle
        ? stopTitle({
            type: point.vehicle.type,
            count: point.vehicle.count,
            occupyType: point.vehicle.occupyType,
          })
        : '路段占道',
    ),
    subtitle: point.range,
  }))
}
