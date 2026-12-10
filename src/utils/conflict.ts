import type { Application, FormValue, OccupyType } from '@/types'
import { overlapMinutes } from './time'

/**
 * 冲突规则（独立于页面）：
 * 两张未驳回、未失效的单据（待审批或已通过），同一天、占用道路要素 id 有交集、
 * 时间重叠 ≥ 30 分钟，即判冲突。双方在该要素上均为全幅 → 严重，其余 → 一般。
 * 冲突不阻断提交，留给 16:00 协调会处理。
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

type Side = Pick<Application, 'id' | 'date' | 'startTime' | 'endTime' | 'segments' | 'status'> & {
  applicantUnit?: string
  purpose?: string
}

export function isOpenStatus(status: Application['status']): boolean {
  return status === 'PENDING' || status === 'SITE_PENDING' || status === 'APPROVED'
}

function typeOn(side: Side, featureId: string): OccupyType | null {
  const seg = side.segments.find((item) => item.featureId === featureId)
  return seg ? seg.occupyType : null
}

export function detectConflicts(self: Side, all: Application[]): ConflictHit[] {
  if (!isOpenStatus(self.status) && self.status !== 'DRAFT') return []
  const hits: ConflictHit[] = []
  for (const other of all) {
    if (other.id === self.id) continue
    if (!isOpenStatus(other.status)) continue
    if (other.date !== self.date) continue
    const shared = self.segments.filter((seg) =>
      other.segments.some((item) => item.featureId === seg.featureId),
    )
    for (const seg of shared) {
      const minutes = overlapMinutes(self.date, self.startTime, self.endTime, other.startTime, other.endTime)
      if (minutes < 30) continue
      const otherType = typeOn(other, seg.featureId)
      hits.push({
        otherId: other.id,
        featureId: seg.featureId,
        severity: seg.occupyType === 'FULL' && otherType === 'FULL' ? 'SEVERE' : 'GENERAL',
        overlapMin: Math.round(minutes),
        otherUnit: other.applicantUnit ?? '',
        otherPurpose: other.purpose ?? '',
        otherTime: `${other.startTime}–${other.endTime}`,
        otherType: otherType === 'FULL' ? '全占' : '半占',
        selfTime: `${self.startTime}–${self.endTime}`,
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

export function conflictGroups(all: Application[], date?: string): ConflictGroup[] {
  const pool = all.filter((app) => isOpenStatus(app.status) && (!date || app.date === date))
  const buckets = new Map<string, Application[]>()
  for (const app of pool) {
    for (const seg of app.segments) {
      const key = `${app.date}__${seg.featureId}`
      const list = buckets.get(key) ?? []
      if (!list.some((item) => item.id === app.id)) list.push(app)
      buckets.set(key, list)
    }
  }
  const groups: ConflictGroup[] = []
  for (const [key, list] of buckets) {
    const [groupDate, featureId] = key.split('__')
    const involved = new Set<string>()
    let severe = false
    const overlaps: number[] = []
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const minutes = overlapMinutes(
          groupDate,
          list[i].startTime,
          list[i].endTime,
          list[j].startTime,
          list[j].endTime,
        )
        if (minutes < 30) continue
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
      key,
      date: groupDate,
      featureId,
      severity: severe ? 'SEVERE' : 'GENERAL',
      apps,
      overlapText: overlaps.length ? `重叠 ${Math.round(Math.max(...overlaps))} 分钟` : '',
    })
  }
  groups.sort((a, b) =>
    a.severity === b.severity
      ? a.featureId.localeCompare(b.featureId)
      : a.severity === 'SEVERE'
        ? -1
        : 1,
  )
  return groups
}

export function hasConflict(app: Application, all: Application[]): boolean {
  return detectConflicts(app, all).length > 0
}
