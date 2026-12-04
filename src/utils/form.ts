import type {
  Application,
  FormValue,
  HistoryChange,
  MapFeature,
  OccupySegment,
  VehicleLine,
} from '@/types'
import { guessShort, occupyText, roadLengthM, segmentText, vehiclesText } from './format'
import { toMinutes, tomorrowISO } from './time'

/** 去掉未选类型 / 数量为 0 的空行 */
export function cleanVehicles(lines: VehicleLine[]): VehicleLine[] {
  return lines
    .filter((line) => line.type && line.count > 0)
    .map((line) => ({ type: line.type, count: line.count, note: line.note?.trim() || undefined }))
}

/**
 * 单位简称：改单时如果新单位只能退回「前两个字」，保留原来的简称，
 * 免得协调会列表里的「三局」突然变成「中建」。
 */
export function shortOf(unit: string, previous?: string): string {
  const guessed = guessShort(unit)
  if (previous && guessed === unit.slice(0, 2) && previous !== guessed) return previous
  return guessed
}

export function emptyLaborForm(
  profile: { unit: string; name: string; phone: string },
  now = new Date(),
): FormValue {
  return {
    applicantUnit: profile.unit,
    contact: profile.name,
    phone: profile.phone,
    reason: '',
    purpose: '',
    date: tomorrowISO(now),
    startTime: '08:00',
    endTime: '18:00',
    defaultOccupy: '',
    segments: [],
    vehicles: [{ type: '', count: 1 }],
    safety: [],
    remark: '',
  }
}

export function formFromApp(app: Application): FormValue {
  return {
    applicantUnit: app.applicantUnit,
    contact: app.contact,
    phone: app.phone,
    reason: app.reason,
    purpose: app.purpose,
    date: app.date,
    startTime: app.startTime,
    endTime: app.endTime,
    defaultOccupy: app.defaultOccupy,
    segments: app.segments.map((seg) => ({ ...seg })),
    vehicles: app.vehicles.length ? app.vehicles.map((line) => ({ ...line })) : [{ type: '', count: 1 }],
    safety: [...app.safety],
    remark: app.remark,
  }
}

/** 校验失败要定位到的字段（对应模板里的 data-field） */
export type FormField =
  | 'unit'
  | 'contact'
  | 'phone'
  | 'occupy'
  | 'reason'
  | 'safety'
  | 'time'
  | 'purpose'
  | 'segment'

export interface FormIssue {
  field: FormField
  message: string
}

/** 第一段校验：申请信息本身 */
export function step1Issue(
  form: FormValue,
  opts?: { requireReason?: boolean; requireSafety?: boolean; requireOccupy?: boolean },
): FormIssue | null {
  const requireReason = opts?.requireReason !== false
  const requireSafety = opts?.requireSafety !== false
  // 占道位置由地图选段带出类型时（withMap），不单独要求先选类型
  const requireOccupy = opts?.requireOccupy !== false
  if (!form.applicantUnit.trim()) return { field: 'unit', message: '请填写申请单位' }
  if (requireOccupy && !form.defaultOccupy) return { field: 'occupy', message: '请选择占道类型' }
  if (!form.contact.trim()) return { field: 'contact', message: '请填写联系人' }
  if (!form.phone.trim()) return { field: 'phone', message: '请填写联系电话' }
  if (requireReason && !form.reason.trim())
    return { field: 'reason', message: '请填写申请原因 / 作业内容' }
  if (requireSafety && !form.safety.length) return { field: 'safety', message: '请选择安全措施' }
  if (toMinutes(form.endTime) <= toMinutes(form.startTime))
    return { field: 'time', message: '结束时间必须晚于开始时间' }
  return null
}

/** 只校验安全措施：放在最后，保证按表单从上到下的顺序报错 */
export function safetyIssue(form: FormValue): FormIssue | null {
  if (form.safety.length) return null
  return { field: 'safety', message: '请选择安全措施' }
}

/** 第二段校验：路段与里程 */
export function step2Issue(
  form: FormValue,
  features: MapFeature[],
  opts?: { requirePurpose?: boolean },
): FormIssue | null {
  const requirePurpose = opts?.requirePurpose !== false
  if (!form.segments.length) return { field: 'segment', message: '请至少选择一段道路' }
  if (form.segments.length > 3) return { field: 'segment', message: '一条申请最多 3 段' }
  if (requirePurpose && !form.purpose) return { field: 'purpose', message: '请选择用途' }
  if (toMinutes(form.endTime) <= toMinutes(form.startTime))
    return { field: 'time', message: '结束时间必须晚于开始时间' }
  for (const seg of form.segments) {
    const feature = features.find((item) => item.id === seg.featureId)
    if (!feature || feature.type !== 'ROAD')
      return { field: 'segment', message: '占道必须绑定道路要素' }
    if (seg.endM - seg.startM < 10)
      return { field: 'segment', message: '占道范围至少 10 米' }
    if (feature.props.allowHalf === false && seg.occupyType === 'HALF') {
      return { field: 'occupy', message: `${feature.name} 不允许半占，只能全占` }
    }
    const length = roadLengthM(feature)
    if (seg.startM < 0 || seg.endM > length)
      return { field: 'segment', message: '占道范围超出该道路里程' }
  }
  return null
}

export function makeSegment(feature: MapFeature, occupy: 'FULL' | 'HALF'): OccupySegment {
  const type = feature.props.allowHalf === false ? 'FULL' : occupy
  return { featureId: feature.id, rangeMode: 'ALL', startM: 0, endM: roadLengthM(feature), occupyType: type }
}

export function diffForm(
  before: Application,
  form: FormValue,
  features: MapFeature[],
): HistoryChange[] {
  const afterVehicles: VehicleLine[] = cleanVehicles(form.vehicles)
  const rows: [string, string, string][] = [
    ['申请单位', before.applicantUnit, form.applicantUnit.trim()],
    ['占道类型', occupyText(before.defaultOccupy), occupyText(form.defaultOccupy || before.defaultOccupy)],
    ['联系人', before.contact, form.contact.trim()],
    ['联系电话', before.phone, form.phone.trim()],
    ['作业内容', before.reason, form.reason.trim()],
    ['用途', before.purpose, form.purpose || before.purpose],
    ['时段', `${before.startTime}–${before.endTime}`, `${form.startTime}–${form.endTime}`],
    [
      '占道位置',
      before.segments.map((seg) => segmentText(seg, features)).join('；'),
      form.segments.map((seg) => segmentText(seg, features)).join('；'),
    ],
    ['车辆设备', vehiclesText(before.vehicles), vehiclesText(afterVehicles)],
    ['安全措施', before.safety.join('、') || '无', form.safety.join('、') || '无'],
    ['备注', before.remark || '无', form.remark.trim() || '无'],
  ]
  return rows
    .filter(([, from, to]) => from !== to)
    .map(([field, from, to]) => ({ field, from, to }))
}
