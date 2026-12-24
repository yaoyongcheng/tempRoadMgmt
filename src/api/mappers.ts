import type {
  Application,
  ConflictHitView,
  FormValue,
  OccupyType,
  Purpose,
  SafetyMeasure,
  UserProfile,
  VehicleLine,
  VehicleType,
} from '@/types'
import type { ConflictGroup } from '@/utils/conflict'
import { cleanVehicles, flatStops } from '@/utils/form'
import type {
  ApplicationDetailVO,
  ApplicationSummaryVO,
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
    unitShort: vo.unitShort,
    phone: vo.phone,
    title: vo.title || vo.roleLabel,
    role: vo.role,
  }
}

function mapVehicle(line: VehicleVO): VehicleLine {
  return {
    type: line.type as VehicleType,
    count: line.count,
    note: line.note || undefined,
    featureId: line.featureId || undefined,
    startTime: line.startTime || undefined,
    endTime: line.endTime || undefined,
    occupyType: line.occupyType === 'FULL' || line.occupyType === 'HALF' ? line.occupyType : undefined,
    atM: typeof line.atM === 'number' ? line.atM : undefined,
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

/** 列表摘要：与详情同构地带回原因、路段与车辆，卡片按设计稿直接展开 */
export function mapSummary(vo: ApplicationSummaryVO): Application {
  return {
    id: String(vo.id),
    code: vo.code,
    ownerId: String(vo.ownerId ?? ''),
    applicantUnit: vo.applicantUnit,
    unitShort: vo.unitShort,
    contact: vo.contact,
    phone: vo.phone,
    reason: vo.reason ?? '',
    purpose: vo.purpose as Purpose,
    date: vo.applyDate,
    applyEndDate: vo.applyEndDate || undefined,
    startTime: vo.startTime,
    endTime: vo.endTime,
    defaultOccupy: vo.occupyType === 'HALF' ? 'HALF' : 'FULL',
    segments: mapSegments(vo.segments),
    vehicles: (vo.vehicles ?? []).map(mapVehicle),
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
    districtId: vo.districtId ?? null,
    purpose: vo.purpose as Purpose,
    date: vo.applyDate,
    applyEndDate: vo.applyEndDate || undefined,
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
    areaApproval: vo.areaApproval
      ? {
          approver: vo.areaApproval.approver,
          dept: vo.areaApproval.dept,
          time: vo.areaApproval.time,
          opinion: vo.areaApproval.opinion,
          action: vo.areaApproval.action,
          adjustNote: vo.areaApproval.adjustNote,
        }
      : undefined,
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

function splitTime(text: string): [string, string] {
  const [start, end] = text.split(/[-–~]/)
  return [start?.trim() || '00:00', end?.trim() || '24:00']
}

/** 总图接口里的占道条目（摘要在道路下）→ 卡片可用的 Application */
/**
 * 总图路段抽屉里的一张单据。
 *
 * 后端按「本单在这条路上」切出了里程段与车辆点位（vo.stops），这里还原成一条
 * 只有单个路段的 Application，卡片就能用与申请列表、详情页同一套
 * 「路段 + 车辆行」版式渲染（含申请单位、申请原因、申请时段、占道时段）。
 */
export function mapOverviewApplication(vo: OverviewApplicationVO, road: OverviewRoadVO, date: string): Application {
  const [startTime, endTime] = splitTime(vo.time)
  // 后端给了单据自己的申请日期就用它（老单据 ApplyDate 是占道当天，按钟点反推会错一天）
  const applyDate = vo.applyDate || date
  const applyEndDate = vo.applyEndDate || undefined
  const stops = (vo.stops ?? []).map((stop, index) => ({
    id: `${vo.id}-${road.featureId}-${index}`,
    type: (stop.type as VehicleType) || '',
    count: Math.max(1, stop.count || 1),
    startTime: stop.startTime || startTime,
    endTime: stop.endTime || endTime,
    occupyType: (stop.occupyType as OccupyType) || (vo.occupyType as OccupyType),
    atM: typeof stop.atM === 'number' ? stop.atM : 0,
  }))
  return {
    id: String(vo.id),
    code: vo.code,
    ownerId: '',
    applicantUnit: vo.applicantUnit,
    unitShort: vo.unitShort,
    contact: vo.contact,
    phone: vo.phone,
    reason: vo.reason ?? '',
    purpose: vo.purpose as Purpose,
    date: applyDate,
    applyEndDate: applyEndDate,
    startTime,
    endTime,
    defaultOccupy: vo.occupyType === 'HALF' ? 'HALF' : 'FULL',
    segments: [
      {
        featureId: road.featureId,
        roadName: road.name,
        rangeMode: vo.rangeMode === 'CUSTOM' ? 'CUSTOM' : 'ALL',
        startM: vo.startM ?? 0,
        endM: vo.endM ?? 0,
        occupyType: vo.occupyType === 'FULL' ? 'FULL' : 'HALF',
        stops,
      },
    ],
    vehicles: [],
    safety: [],
    remark: '',
    status: vo.status,
    source: 'LABOR',
    createdAt: '',
    updatedAt: '',
    history: [],
    occupyText: vo.occupyText,
    roadNamesText: road.name,
    slotText: `${applyDate.slice(5)} ${startTime}-${endTime}`,
    statusLabel: vo.statusLabel,
    conflict: Boolean(vo.conflict),
  }
}

/**
 * 表单 → 保存请求（草稿 / 提交 / 管理员编辑 / 现场补录共用）。
 *
 * includeUnitShort=true 仅劳务移动端使用：动作页上用户可改的四字申请单位随单提交，
 * 不传时后端按账号单位自动匹配 / 生成别名，管理端编辑不至于误覆盖单位别名。
 */
export function toSaveRequest(
  form: FormValue,
  submit: boolean,
  includeUnitShort = false,
): Record<string, unknown> {
  const segments = form.segments.map((seg) => ({
    featureId: seg.featureId,
    rangeMode: seg.rangeMode,
    startM: seg.startM,
    endM: seg.endM,
    occupyType: seg.occupyType,
  }))
  // 车辆：选了路段后按路段摊平（带路段、时段、点位）；否则退回申请级车辆
  const stops = flatStops(form)
  /*
   * 只有一条路段时归属唯一，直接把 featureId 补上：库里 occupy_vehicle.segment_id
   * 一旦为空，详情地图与总图只能退化画「路段占道」。多条路段缺归属的情况
   * 由 vehicleBindingIssue 在保存前拦住，不会走到这里。
   */
  const onlyRoad = segments.length === 1 ? segments[0].featureId : ''
  const vehicles = (stops.length ? stops : cleanVehicles(form.vehicles)).map((line) => ({
    type: line.type,
    count: line.count,
    note: line.note || '',
    featureId: line.featureId || onlyRoad,
    startTime: line.startTime || '',
    endTime: line.endTime || '',
    occupyType: line.occupyType || '',
    atM: typeof line.atM === 'number' ? line.atM : null,
  }))
  return {
    applicantUnit: form.applicantUnit.trim(),
    ...(includeUnitShort ? { unitShort: (form.unitShort ?? '').trim() } : {}),
    contact: form.contact.trim(),
    phone: form.phone.trim(),
    // 劳务端选路模式下「作业内容」在表单里不展示（设计稿如此），后端要求必填，
    // 这里按用途给一个可读的默认值，避免用户被一个看不见的字段卡住。
    reason: form.reason.trim() || `${form.purpose || '临时占道'}作业`,
    districtId: form.districtId ?? null,
    purpose: form.purpose || '其他',
    applyDate: form.date,
    applyEndDate: form.endDate || '',
    startTime: form.startTime,
    endTime: form.endTime,
    defaultOccupy: form.defaultOccupy || segments[0]?.occupyType || 'FULL',
    segments,
    vehicles,
    safety: form.safety,
    remark: form.remark.trim(),
    submit,
  }
}
