import type { Application, FormValue, OccupyType } from '@/types'
import { toMinutes } from './time'

/**
 * 冲突规则（与后端 internal/svc/conflict.go 同口径）：
 *
 * 两张未驳回、未失效的单据（待审批 / 预审批 / 已审批），只要同时满足
 *   1. 占的是**同一条路段**（segments 里 featureId 有交集）；
 *   2. **占道时间**有重叠（> 0 分钟）；
 * 即判冲突。双方在该路段均为全幅 → 严重，其余 → 一般。冲突不阻断提交，留给线下统一协商处理。
 *
 * 「占道时间」就是页面「占道时间」那一行显示的字段（Application.startTime / endTime），
 * **不是**申请时段（周期「某日 18:00 → 次日 18:00」）：同一周期内两张单的占道时间可以完全错开，
 * 用周期判会把它们误判成冲突。
 *
 * 占道时间只有钟点、没有日期，所以折算日期时按申请时段的周期起点 18:00 判断：
 * 早于 18:00 的钟点属于结束日（与详情页 occupySpanText 的显示口径一致）。
 */
export type Severity = 'SEVERE' | 'GENERAL'

export interface ConflictHit {
  otherId: string
  featureId: string
  severity: Severity
  overlapMin: number
  otherUnit: string
  otherPurpose: string
  otherTime: string
  otherType: string
  selfTime: string
}

export interface ConflictGroup {
  key: string
  date: string
  featureId: string
  severity: Severity
  apps: Application[]
  overlapText: string
}

/** 判定冲突所需的最小单据字段：Application 与表单草稿都能喂进来 */
type Side = Pick<Application, 'id' | 'date' | 'startTime' | 'endTime' | 'segments' | 'status'> & {
  applyEndDate?: string
  applicantUnit?: string
  purpose?: string
}

/** 一段占道时间，毫秒时间戳，左闭右开 */
interface TimeWindow {
  start: number
  end: number
}

/** 申请时段的周期起点：产品口径恒为「某日 18:00 → 次日 18:00」 */
const SHIFT_CYCLE_START = '18:00'

/** 空结果常量：避免每次调用都新建数组 */
const EMPTY_WINDOWS: TimeWindow[] = []

export function isOpenStatus(status: Application['status']): boolean {
  return status === 'PENDING' || status === 'SITE_PENDING' || status === 'APPROVED'
}

function typeOn(side: Side, featureId: string): OccupyType | null {
  const seg = side.segments.find((item) => item.featureId === featureId)
  return seg ? seg.occupyType : null
}

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** yyyy-MM-dd + HH:mm → 毫秒时间戳 */
function instant(date: string, hm: string): number {
  const [y, m, d] = date.split('-').map(Number)
  if (!y || !m || !d) return Number.NaN
  return new Date(y, m - 1, d).getTime() + toMinutes(hm) * 60000
}

/**
 * 钟点落到跨日窗口的正确一天（与后端 core.VehicleInstant 同口径）：
 * 周期是「当日 18:00 → 次日 18:00」，早于 18:00 的钟点属于结束日；
 * 终点侧用 asEnd，钟点恰好等于 18:00 也算结束日。
 */
function cycleInstant(date: string, endDate: string, hm: string, asEnd: boolean): number {
  if (!endDate || endDate === date) return instant(date, hm)
  const minutes = toMinutes(hm)
  const startMinutes = toMinutes(SHIFT_CYCLE_START)
  if (minutes < startMinutes || (asEnd && minutes === startMinutes)) return instant(endDate, hm)
  return instant(date, hm)
}

/**
 * 单据在某条路上的占道时间窗口：取「占道时间」字段本身，按周期折算到具体日期。
 * 不占这条路段、或占道时间字段缺失时返回空。
 */
export function occupyWindows(side: Side, featureId: string): TimeWindow[] {
  if (!featureId) return EMPTY_WINDOWS
  if (!typeOn(side, featureId)) return EMPTY_WINDOWS
  if (!side.date || !side.startTime || !side.endTime) return EMPTY_WINDOWS
  const endDate = side.applyEndDate || side.date
  const start = cycleInstant(side.date, endDate, side.startTime, false)
  const end = cycleInstant(side.date, endDate, side.endTime, true)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return EMPTY_WINDOWS
  return [{ start, end }]
}

/** 两张单在同一条路上的占道时间重叠分钟数；没有重叠返回 0 */
export function overlapMinutesOn(a: Side, b: Side, featureId: string): number {
  let best = 0
  for (const left of occupyWindows(a, featureId)) {
    for (const right of occupyWindows(b, featureId)) {
      const overlap = Math.min(left.end, right.end) - Math.max(left.start, right.start)
      if (overlap > best) best = overlap
    }
  }
  return Math.round(best / 60000)
}

/** 占道时间文案：同日 "08:00–08:30"，跨日 "12-10 18:00–12-11 09:00" */
function occupyText(side: Side, featureId: string): string {
  const windows = occupyWindows(side, featureId)
  if (!windows.length) return ''
  const a = new Date(windows[0].start)
  const b = new Date(windows[0].end)
  const hmA = `${pad(a.getHours())}:${pad(a.getMinutes())}`
  const hmB = `${pad(b.getHours())}:${pad(b.getMinutes())}`
  const prefix = (d: Date) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())} `
  return a.toDateString() === b.toDateString() ? `${hmA}–${hmB}` : `${prefix(a)}${hmA}–${prefix(b)}${hmB}`
}

/** 两张单的日期区间是否沾边（先做粗筛，避免逐条算时刻） */
function dateRangesTouch(a: Side, b: Side): boolean {
  const aEnd = a.applyEndDate || a.date
  const bEnd = b.applyEndDate || b.date
  return a.date <= bEnd && b.date <= aEnd
}

export function detectConflicts(self: Side, all: Application[]): ConflictHit[] {
  if (!isOpenStatus(self.status) && self.status !== 'DRAFT') return []
  const hits: ConflictHit[] = []
  const seen = new Set<string>()
  for (const other of all) {
    if (other.id === self.id) continue
    if (!isOpenStatus(other.status)) continue
    const candidate: Side = {
      id: other.id,
      date: other.date,
      applyEndDate: other.applyEndDate,
      startTime: other.startTime,
      endTime: other.endTime,
      segments: other.segments,
      status: other.status,
      applicantUnit: other.applicantUnit,
      purpose: other.purpose,
    }
    if (!dateRangesTouch(self, candidate)) continue
    for (const seg of self.segments) {
      const key = `${other.id}__${seg.featureId}`
      if (seen.has(key)) continue
      const otherType = typeOn(candidate, seg.featureId)
      if (!otherType) continue
      // 只有在同一条路上「占道时间」有交集才算冲突
      const minutes = overlapMinutesOn(self, candidate, seg.featureId)
      if (minutes <= 0) continue
      seen.add(key)
      hits.push({
        otherId: other.id,
        featureId: seg.featureId,
        severity: seg.occupyType === 'FULL' && otherType === 'FULL' ? 'SEVERE' : 'GENERAL',
        overlapMin: minutes,
        otherUnit: other.unitShort || other.applicantUnit || '',
        otherPurpose: other.purpose ?? '',
        otherTime: occupyText(candidate, seg.featureId),
        otherType: otherType === 'FULL' ? '全占' : '半占',
        selfTime: occupyText(self, seg.featureId),
      })
    }
  }
  hits.sort((a, b) =>
    a.severity === b.severity
      ? b.overlapMin - a.overlapMin
      : a.severity === 'SEVERE'
        ? -1
        : 1,
  )
  return hits
}

export function detectFormConflicts(
  form: FormValue,
  all: Application[],
  selfId?: string,
): ConflictHit[] {
  return detectConflicts(
    {
      id: selfId ?? '__draft__',
      date: form.date,
      applyEndDate: form.endDate,
      startTime: form.startTime,
      endTime: form.endTime,
      segments: form.segments,
      status: 'PENDING',
      applicantUnit: form.applicantUnit,
      purpose: form.purpose || '其他',
    },
    all,
  )
}

/** 某天（或全部）按路段归并的冲突分组；按占道时间重叠判定 */
export function conflictGroups(all: Application[], date?: string): ConflictGroup[] {
  const covers = (app: Application) => {
    if (!date) return true
    return app.date <= date && (app.applyEndDate || app.date) >= date
  }
  const pool = all.filter((app) => isOpenStatus(app.status) && covers(app))
  const buckets = new Map<string, Application[]>()
  for (const app of pool) {
    const features = new Set(app.segments.map((seg) => seg.featureId))
    for (const featureId of features) {
      const list = buckets.get(featureId) ?? []
      if (!list.some((item) => item.id === app.id)) list.push(app)
      buckets.set(featureId, list)
    }
  }
  const groups: ConflictGroup[] = []
  for (const [featureId, list] of buckets) {
    const involved = new Set<string>()
    let severe = false
    const overlaps: number[] = []
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const minutes = overlapMinutesOn(list[i], list[j], featureId)
        if (minutes <= 0) continue
        involved.add(list[i].id)
        involved.add(list[j].id)
        overlaps.push(minutes)
        if (typeOn(list[i], featureId) === 'FULL' && typeOn(list[j], featureId) === 'FULL') severe = true
      }
    }
    if (!involved.size) continue
    const apps = list
      .filter((app) => involved.has(app.id))
      .sort((a, b) => (a.submittedAt || a.createdAt).localeCompare(b.submittedAt || b.createdAt))
    groups.push({
      key: featureId,
      date: date ?? apps[0]?.date ?? '',
      featureId,
      severity: severe ? 'SEVERE' : 'GENERAL',
      apps,
      overlapText: overlaps.length ? `重叠 ${Math.max(...overlaps)} 分钟` : '',
    })
  }
  groups.sort((a, b) =>
    a.severity === b.severity ? a.featureId.localeCompare(b.featureId) : a.severity === 'SEVERE' ? -1 : 1,
  )
  return groups
}

export function hasConflict(app: Application, all: Application[]): boolean {
  return detectConflicts(app, all).length > 0
}
