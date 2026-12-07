import type {
  AppStatus,
  Application,
  Complaint,
  ConflictHitView,
  FormValue,
  Purpose,
  SafetyMeasure,
  UserProfile,
  VehicleType,
} from '@/types'
import type { ConflictGroup } from '@/utils/conflict'
import type {
  ApplicationDetailVO,
  ApplicationSummaryVO,
  ComplaintVO,
  ConflictGroupVO,
  ConflictHitVO,
  OverviewApplicationVO,
  OverviewRoadVO,
  SegmentVO,
  UserVO,
  VehicleVO,
} from './vo'

/** 后端 VO → 页面模型。页面结构与交互不变，差异全部收敛在这里。 */

export function mapUser(vo: UserVO): UserProfile {
  return {
    id: String(vo.id),
    account: vo.account,
    name: vo.name,
    unit: vo.unit,
    phone: vo.phone,
    title: vo.title || vo.roleLabel,
    role: vo.role,
  }
}

function mapVehicle(line: VehicleVO): { type: VehicleType; count: number; note?: string } {
  return {
    type: line.type as VehicleType,
    count: line.count,
    note: line.note || undefined,
  }
}

function mapSegments(list: SegmentVO[] | undefined) {
  return (list ?? []).map((seg) => ({
    featureId: seg.featureId,
    roadName: seg.roadName,
    rangeMode: seg.rangeMode || 'CUSTOM',
    startM: seg.startM,
    endM: seg.endM,
    occupyType: seg.occupyType,
  }))
}

export function mapConflictHit(hit: ConflictHitVO): ConflictHitView {
  return {
    otherId: String(hit.otherId),
    featureId: hit.featureId,
    severity: hit.severity,
    overlapMin: hit.overlapMinutes,
    otherUnit: hit.otherUnit,
    otherPurpose: hit.otherPurpose,
    otherTime: hit.otherTime,
    otherType: hit.otherType,
    selfTime: hit.selfTime,
  }
}

/** 列表摘要：segments 为空，页面靠 occupyText / roadNamesText 展示 */
export function mapSummary(vo: ApplicationSummaryVO): Application {
  return {
    id: String(vo.id),
    code: vo.code,
    ownerId: '',
    applicantUnit: vo.applicantUnit,
    unitShort: vo.unitShort,
    contact: vo.contact,
    phone: vo.phone,
    reason: '',
    purpose: vo.purpose as Purpose,
    date: vo.applyDate,
    startTime: vo.startTime,
    endTime: vo.endTime,
    defaultOccupy: vo.occupyType === 'HALF' ? 'HALF' : 'FULL',
    segments: [],
    vehicles: [],
    safety: [],
    remark: '',
    status: vo.status,
    source: vo.source,
    createdAt: vo.createdAt,
    updatedAt: vo.updatedAt,
    submittedAt: vo.submittedAt,
    history: [],
    occupyText: vo.occupyText,
    roadNamesText: vo.roadNames,
    slotText: vo.slotText,
    statusLabel: vo.statusLabel,
    conflict: Boolean(vo.conflict),
    conflictSeverity: vo.conflictSeverity,
  }
}

export function mapDetail(vo: ApplicationDetailVO): Application {
  const segments = mapSegments(vo.segments)
  return {
    id: String(vo.id),
    code: vo.code,
    ownerId: String(vo.ownerId ?? ''),
    applicantUnit: vo.applicantUnit,
    unitShort: vo.unitShort,
    contact: vo.contact,
    phone: vo.phone,
    reason: vo.reason,
    purpose: vo.purpose as Purpose,
    date: vo.applyDate,
    startTime: vo.startTime,
    endTime: vo.endTime,
    defaultOccupy: vo.defaultOccupy || 'FULL',
    segments,
    vehicles: (vo.vehicles ?? []).map(mapVehicle),
    safety: (vo.safety ?? []) as SafetyMeasure[],
    remark: vo.remark || '',
    status: vo.status,
    source: vo.source,
    createdAt: vo.createdAt,
    updatedAt: vo.updatedAt,
    submittedAt: vo.submittedAt,
    approval: vo.approval
      ? {
          approver: vo.approval.approver,
          dept: vo.approval.dept,
          time: vo.approval.time,
          opinion: vo.approval.opinion,
          action: vo.approval.action,
          adjustNote: vo.approval.adjustNote,
        }
      : undefined,
    history: (vo.history ?? []).map((item) => ({
      time: item.time,
      operator: item.operator,
      action: item.action,
      changes: item.changes ?? [],
    })),
    occupyText: vo.occupyType === 'HALF' ? '半占' : vo.defaultOccupyText || '全占',
    roadNamesText: (vo.segments ?? []).map((seg) => seg.roadName).join('、'),
    slotText: vo.slotText,
    statusLabel: vo.statusLabel,
    statusSentence: vo.statusSentence,
    conflict: Boolean(vo.conflict),
    conflictSeverity: vo.conflictSeverity,
    conflicts: (vo.conflicts ?? []).map(mapConflictHit),
    actions: vo.actions,
  }
}

export function mapConflictGroup(vo: ConflictGroupVO): ConflictGroup {
  return {
    key: vo.key,
    date: vo.date,
    featureId: vo.featureId,
    severity: vo.severity,
    apps: (vo.applications ?? []).map(mapSummary),
    overlapText: vo.overlapText,
  }
}

export function mapComplaint(vo: ComplaintVO): Complaint {
  return {
    id: String(vo.id),
    appId: String(vo.applicationId),
    appCode: vo.appCode,
    ownerId: '',
    applicantUnit: vo.applicantUnit,
    contact: vo.contact,
    phone: vo.phone,
    roadText: vo.roadText,
    date: vo.date,
    startTime: vo.startTime,
    endTime: vo.endTime,
    reason: vo.reason,
    photos: vo.photos ?? [],
    createdAt: vo.createdAt,
    status: vo.status,
    reply: vo.reply
      ? {
          operator: vo.reply.operator,
          dept: vo.reply.dept,
          time: vo.reply.time,
          opinion: vo.reply.opinion,
        }
      : undefined,
  }
}

function splitTime(text: string): [string, string] {
  const [start, end] = text.split(/[-–~]/)
  return [start?.trim() || '00:00', end?.trim() || '24:00']
}

/** 总图接口里的占道条目（摘要在道路下）→ 卡片可用的 Application */
export function mapOverviewApplication(vo: OverviewApplicationVO, road: OverviewRoadVO, date: string): Application {
  const [startTime, endTime] = splitTime(vo.time)
  return {
    id: String(vo.id),
    code: vo.code,
    ownerId: '',
    applicantUnit: vo.applicantUnit,
    unitShort: '',
    contact: vo.contact,
    phone: vo.phone,
    reason: '',
    purpose: vo.purpose as Purpose,
    date,
    startTime,
    endTime,
    defaultOccupy: vo.occupyType === 'HALF' ? 'HALF' : 'FULL',
    segments: [],
    vehicles: (vo.vehicles ?? []).map((type) => ({ type: type as VehicleType, count: 1 })),
    safety: [],
    remark: '',
    status: vo.status,
    source: 'LABOR',
    createdAt: '',
    updatedAt: '',
    history: [],
    occupyText: vo.occupyText,
    roadNamesText: road.name,
    slotText: `${date.slice(5)} ${startTime}-${endTime}`,
    statusLabel: vo.statusLabel,
    conflict: Boolean(vo.conflict),
  }
}

/** 表单 → 保存请求（草稿 / 提交 / 管理员编辑 / 现场补录共用） */
export function toSaveRequest(form: FormValue, submit: boolean): Record<string, unknown> {
  const segments = form.segments.map((seg) => ({
    featureId: seg.featureId,
    rangeMode: seg.rangeMode,
    startM: seg.startM,
    endM: seg.endM,
    occupyType: seg.occupyType,
  }))
  return {
    applicantUnit: form.applicantUnit.trim(),
    contact: form.contact.trim(),
    phone: form.phone.trim(),
    // 劳务端选路模式下「作业内容」在表单里不展示（设计稿如此），后端要求必填，
    // 这里按用途给一个可读的默认值，避免用户被一个看不见的字段卡住。
    reason: form.reason.trim() || `${form.purpose || '临时占道'}作业`,
    purpose: form.purpose || '其他',
    applyDate: form.date,
    startTime: form.startTime,
    endTime: form.endTime,
    defaultOccupy: form.defaultOccupy || segments[0]?.occupyType || 'FULL',
    segments,
    vehicles: form.vehicles
      .filter((line) => line.type && line.count > 0)
      .map((line) => ({ type: line.type, count: line.count, note: line.note || '' })),
    safety: form.safety,
    remark: form.remark.trim(),
    submit,
  }
}

/** 后端状态枚举与前端一致的兜底断言 */
export function asStatus(value: string): AppStatus {
  return value as AppStatus
}
