import type {
  Application,
  FormValue,
  HistoryChange,
  MapFeature,
  OccupySegment,
  RoadStop,
  VehicleLine,
} from '@/types'
import { guessShort, occupyText, roadLengthM, segmentText, vehiclesText } from './format'
import {
  applyPeriodText,
  cycleStartOf,
  nextDateISO,
  occupySpanText,
  shiftCycleWindow,
  shiftDateIssue,
  shiftOffset,
  shiftTimeChoices,
  shiftWindow,
  toMinutes,
  type ShiftWindow,
} from './time'

/** 去掉未选类型 / 数量为 0 的空行 */
export function cleanVehicles(lines: VehicleLine[]): VehicleLine[] {
  return lines
    .filter((line) => line.type && line.count > 0)
    .map((line) => ({ type: line.type, count: line.count, note: line.note?.trim() || undefined }))
}

/**
 * 单位简称：改单时如果新单位只能退回「前两个字」，保留原来的简称，
 * 免得审批列表与冲突对比里的「三局」突然变成「中建」。
 */
export function shortOf(unit: string, previous?: string): string {
  const guessed = guessShort(unit)
  if (previous && guessed === unit.slice(0, 2) && previous !== guessed) return previous
  return guessed
}

/** 劳务端占道窗口固定为「当日 18:00 → 次日 18:00」，与设计稿一致 */
export const SHIFT_START = '18:00'
export const SHIFT_END = '18:00'

/** 固定窗口：日期取单据日期，结束落在次日 */
export function laborWindow(date: string): ShiftWindow {
  return shiftWindow({ date, endDate: nextDateISO(date), startTime: SHIFT_START, endTime: SHIFT_END })
}

/**
 * 单据的申请时段由用户在新建页选周期决定：所选日 18:00 → 次日 18:00。
 * 占道时段不再由这里推导 —— 它取选段页里所有车辆的最早开始/最晚结束，
 * 见 `stopSpan` / `withStopSummary`。
 */
export function laborSlot(date: string): { startTime: string; endTime: string; endDate: string } {
  return { startTime: SHIFT_START, endTime: SHIFT_END, endDate: nextDateISO(date) }
}

/**
 * 占道时段 = 所有车辆里最早的开始 ~ 最晚的结束（设计稿口径）。
 *
 * 没有车辆时返回 null：调用方保持原值/显示空态，不凭空造一个时段。
 */
export function stopSpan(
  form: Pick<FormValue, 'segments'>,
): { startTime: string; endTime: string } | null {
  const stops = form.segments.flatMap((seg) => seg.stops ?? [])
  if (!stops.length) return null
  const starts = [...stops].sort((a, b) => shiftOffset(a.startTime) - shiftOffset(b.startTime))
  const ends = [...stops].sort((a, b) => shiftOffset(a.endTime, true) - shiftOffset(b.endTime, true))
  return { startTime: starts[0].startTime, endTime: ends[ends.length - 1].endTime }
}

/**
 * 把车辆汇总写回单据级字段（选段页「确定」时调用）：
 * 占道时段取最早开始~最晚结束，占道类型跟着车辆全/半幅走，车辆设备列表也一并刷新。
 */
export function withStopSummary(form: FormValue): FormValue {
  const span = stopSpan(form)
  if (!span) return form
  const segments = form.segments.map((seg) => {
    const list = (seg.stops ?? []).map((stop) => ({
      ...stop,
      occupyType: (stop.occupyType === 'FULL' ? 'FULL' : 'HALF') as 'FULL' | 'HALF',
    }))
    const occupyType = list.some((stop) => stop.occupyType === 'FULL')
      ? ('FULL' as const)
      : list.length
        ? ('HALF' as const)
        : seg.occupyType
    return { ...seg, occupyType, stops: list }
  })
  const summarized = segments.flatMap((seg) => seg.stops ?? [])
  return {
    ...form,
    segments,
    startTime: span.startTime,
    endTime: span.endTime,
    defaultOccupy: summarized.some((stop) => stop.occupyType === 'FULL') ? 'FULL' : 'HALF',
    vehicles: summarized
      .filter((stop) => stop.type)
      .map((stop) => ({ type: stop.type, count: Math.max(1, stop.count) })),
  }
}

/** 申请单位展示名最多 4 个字（与后端 UnitShortMaxRunes 一致） */
export const UNIT_SHORT_MAX = 4

/** 按字符（Unicode 码点）截断到 4 个字：中文 / 英文 / 数字均算 1 个字 */
export function limitUnitShort(value: string): string {
  return Array.from(value ?? '').slice(0, UNIT_SHORT_MAX).join('')
}

/** 联系电话格式：与后端 phonePattern 同口径（6~20 位数字 / + / -） */
export const PHONE_PATTERN = /^[0-9+\-]{6,20}$/

export function emptyLaborForm(
  profile: { unit: string; unitShort?: string; name: string; phone: string },
  now = new Date(),
  opts?: {
    /**
     * 通用分包账号：申请单位 / 联系人 / 联系电话三个字段均不做默认回填，保持为空。
     * applicantUnit 仍保留账号单位作为提交时后端解析依据（移动端不展示该隐藏字段）。
     */
    blankIdentity?: boolean
  },
): FormValue {
  void now
  const blankIdentity = opts?.blankIdentity === true
  return {
    applicantUnit: profile.unit,
    // 申请页上的「申请单位」是随单可改的四字展示名：默认取账号维护的四字别名，
    // 别名缺失时退回单位全称截前 4 个字，保证输入框初始值不超过 4 个字。
    unitShort: blankIdentity
      ? ''
      : limitUnitShort((profile.unitShort ?? '').trim() || (profile.unit ?? '').trim()),
    districtId: null,
    contact: blankIdentity ? '' : profile.name,
    phone: blankIdentity ? '' : profile.phone,
    reason: '',
    purpose: '',
    // 申请时段、占道位置、占道时段在新建时都留空：都要用户自己选，
    // 不能预填日期/钟点，否则页面上会出现用户根本没选过的时段
    date: '',
    endDate: '',
    startTime: '',
    endTime: '',
    defaultOccupy: '',
    segments: [],
    vehicles: [{ type: '', count: 1 }],
    // 与设计稿一致：新建时默认勾选这三项常用措施
    safety: ['交通警示标志', '警戒线', '指挥人员'],
    remark: '',
  }
}

/** 详情里的车辆按路段还原成 stops；旧单据没有路段归属，返回空让表单沿用 vehicles */
/**
 * 单据 → 表单里的「路段 + 车辆行」。
 *
 * 已绑路段的车按 featureId 归到各自路段；旧单据的车辆 `segment_id` 可能是空的
 * （后端只按 segment_id 反推 featureId），这类车**不能丢**：与详情地图、实时地图同口径，
 * 整批挂到第一条路段。改单保存时它们会按路段重新落库，segment_id 就被补回来了。
 */
export function stopsFromVehicles(app: Application, segments: OccupySegment[]): OccupySegment[] {
  if (!segments.length) return segments
  const firstRoad = segments[0].featureId
  const roadOf = (line: VehicleLine) => line.featureId || firstRoad
  const vehicles = app.vehicles.filter((line) => line.type)
  if (!vehicles.length) return segments
  return segments.map((seg) => ({
    ...seg,
    stops: vehicles
      .filter((line) => roadOf(line) === seg.featureId)
      .map((line, index) => ({
        id: `stop-${seg.featureId}-${index}`,
        type: line.type,
        count: line.count,
        startTime: line.startTime || app.startTime,
        endTime: line.endTime || app.endTime,
        occupyType: line.occupyType || seg.occupyType,
        atM: line.atM ?? 0,
        note: line.note,
      })),
  }))
}

export function formFromApp(app: Application): FormValue {
  const segments = app.segments.map((seg) => ({ ...seg }))
  /**
   * 申请时段一律表达成「周期起点 + 次日」。
   *
   * 新单据 `apply_end_date` 有值、`apply_date` 存的就是周期起点；早期单据没有
   * `apply_end_date`，只存了占用日 —— 这时要按开始钟点反推（上午的单子属于前一晚
   * 起的那个周期，见 cycleStartOf）。不归一化的话，编辑页会把「12月7日 18:00 至
   * 12月8日 18:00」显示成「12月8日 18:00 至 12月9日 18:00」，与审批详情差一天，
   * 选段页的时间窗口也会整体后移一天。
   */
  const cycleStart = cycleStartOf(app) || app.date
  return {
    applicantUnit: app.applicantUnit,
    unitShort: limitUnitShort((app.unitShort ?? '').trim() || (app.applicantUnit ?? '').trim()),
    districtId: app.districtId ?? null,
    contact: app.contact,
    phone: app.phone,
    reason: app.reason,
    purpose: app.purpose,
    date: cycleStart,
    endDate: cycleStart ? nextDateISO(cycleStart) : '',
    startTime: app.startTime,
    endTime: app.endTime,
    defaultOccupy: app.defaultOccupy,
    segments: stopsFromVehicles(app, segments),
    vehicles: app.vehicles.length
      ? app.vehicles.map((line) => ({ ...line }))
      : [{ type: '', count: 1 }],
    safety: [...app.safety],
    remark: app.remark,
  }
}

/** 校验失败要定位到的字段（对应模板里的 data-field） */
export type FormField =
  | 'unit'
  | 'district'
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

/** 时段先后：跨日时按窗口偏移比较，同日按钟点比较 */
export function timeOrderOk(form: FormValue): boolean {
  if (form.endDate) return shiftOffset(form.endTime, true) > shiftOffset(form.startTime)
  return toMinutes(form.endTime) > toMinutes(form.startTime)
}

/** 第一段校验：申请信息本身 */
export function step1Issue(
  form: FormValue,
  opts?: {
    requireReason?: boolean
    requireSafety?: boolean
    requireOccupy?: boolean
    /** 劳务端：占道时段段由用户自己选，没选就提交不了 */
    requireSlot?: boolean
    /** 移动端申请页：申请单位（四字展示名）必填且最多 4 个字 */
    requireUnitShort?: boolean
    /** 移动端申请页：占道区域必选（选后占道位置只展示该区域道路） */
    requireDistrict?: boolean
  },
): FormIssue | null {
  const requireReason = opts?.requireReason !== false
  const requireSafety = opts?.requireSafety !== false
  // 占道位置由地图选段带出类型时（withMap），不单独要求先选类型
  const requireOccupy = opts?.requireOccupy !== false
  if (opts?.requireUnitShort) {
    const unitShort = (form.unitShort ?? '').trim()
    if (!unitShort) return { field: 'unit', message: '请填写申请单位' }
    if (Array.from(unitShort).length > UNIT_SHORT_MAX)
      return { field: 'unit', message: '申请单位最多 4 个字' }
  } else if (!form.applicantUnit.trim()) {
    return { field: 'unit', message: '请填写申请单位' }
  }
  if (opts?.requireDistrict && !form.districtId) {
    return { field: 'district', message: '请选择占道区域' }
  }
  if (requireOccupy && !form.defaultOccupy) return { field: 'occupy', message: '请选择占道类型' }
  if (!form.contact.trim()) return { field: 'contact', message: '请填写联系人' }
  if (!form.phone.trim()) return { field: 'phone', message: '请填写联系电话' }
  if (!PHONE_PATTERN.test(form.phone.trim()))
    return { field: 'phone', message: '联系电话格式不正确' }
  // 申请时段在表单里位于「占道位置」之上，报错顺序也按这个来
  if (opts?.requireSlot) {
    const issue = shiftDateIssue(form.date)
    if (issue) return { field: 'time', message: issue }
  }
  if (requireReason && !form.reason.trim())
    return { field: 'reason', message: '请填写申请原因 / 作业内容' }
  if (requireSafety && !form.safety.length) return { field: 'safety', message: '请选择安全措施' }
  if (form.startTime && form.endTime && !timeOrderOk(form))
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
  if (requirePurpose && !form.purpose) return { field: 'purpose', message: '请选择用途' }
  if (form.startTime && form.endTime && !timeOrderOk(form))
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
    if (feature.props.allowHalf === false && (seg.stops ?? []).some((stop) => stop.occupyType === 'HALF')) {
      return { field: 'occupy', message: `${feature.name} 不允许半占，只能全占` }
    }
    const length = roadLengthM(feature)
    if (seg.startM < 0 || seg.endM > length)
      return { field: 'segment', message: '占道范围超出该道路里程' }
  }
  return null
}

/** 车辆校验：放在提交前，对应设计稿的 stopError */
export function stopIssue(form: FormValue): FormIssue | null {
  if (!form.segments.length) return { field: 'segment', message: '请在地图上选择占道道路' }
  const win = form.date ? shiftCycleWindow(form.date) : null
  // 允许选择已经过去的时间，但必须落在申请时段窗口（所选日 18:00 → 次日 18:00）内
  const starts = win ? shiftTimeChoices(win, 0, win.endOffset - 1) : []
  const ends = win ? shiftTimeChoices(win, 1, win.endOffset) : []
  for (const seg of form.segments) {
    const stops = seg.stops ?? []
    if (!stops.length) return { field: 'segment', message: '请为每条道路添加车辆' }
    for (const stop of stops) {
      if (!stop.type) return { field: 'segment', message: '请选择车辆类型' }
      if (stop.count < 1) return { field: 'segment', message: '车辆数量至少为 1' }
      if (shiftOffset(stop.endTime, true) <= shiftOffset(stop.startTime))
        return { field: 'segment', message: '车辆占道结束时间要晚于开始时间' }
      if (
        win &&
        (!starts.some((item) => item.value === stop.startTime) ||
          !ends.some((item) => item.value === stop.endTime))
      )
        return { field: 'segment', message: '车辆占道时段需在申请时段范围内' }
    }
  }
  return vehicleBindingIssue(form)
}

/**
 * 车辆归属校验：选了路段之后，每一台车都必须能落到其中一条路段上。
 *
 * 为什么必须拦：后端 `occupy_vehicle.segment_id` 空着落库时，详情地图与占道总图
 * 只能退化成灰色的「路段占道」，车型与辆数在审批环节等于丢了。
 * 只有一条路段时归属唯一，提交前会自动补上（见 toSaveRequest），不算错误；
 * 多条路段又不说明挂在哪儿，就没法猜，只能让用户自己选。
 */
export function vehicleBindingIssue(form: FormValue): FormIssue | null {
  if (!form.segments.length) return null
  const roads = new Set(form.segments.map((seg) => seg.featureId))
  const stops = flatStops(form)
  if (stops.length) {
    // 按路段录入的车：featureId 由路段带出，只要它还挂在已选路段上就合法
    return stops.some((line) => !line.featureId || !roads.has(line.featureId))
      ? { field: 'segment', message: '有车辆挂在已移除的道路上，请重新选择所属道路' }
      : null
  }
  const unbound = form.vehicles.filter((line) => line.type && !line.featureId)
  if (unbound.length && form.segments.length > 1)
    return { field: 'segment', message: '请把车辆绑定到已选的道路' }
  return null
}

/** 新建路段上的第一台车，位置按路段长度均匀铺开 */
export function newRoadStop(
  length: number,
  index: number,
  startTime: string,
  endTime: string,
  occupyType: 'FULL' | 'HALF' = 'HALF',
): RoadStop {
  const slot = index + 1
  const atM = Math.round((length * slot) / (slot + 1))
  return {
    id: `stop-${Date.now().toString(36)}-${index}-${Math.floor(Math.random() * 1000)}`,
    type: '汽车吊',
    count: 1,
    startTime,
    endTime,
    occupyType,
    atM: Math.min(length, Math.max(0, atM)),
  }
}

/** 表单里的车辆按路段摊平，供保存请求与「申请级车辆」列表使用 */
export function flatStops(form: FormValue): VehicleLine[] {
  const out: VehicleLine[] = []
  for (const seg of form.segments) {
    for (const stop of seg.stops ?? []) {
      if (!stop.type || stop.count < 1) continue
      out.push({
        type: stop.type,
        count: stop.count,
        note: stop.note?.trim() || undefined,
        featureId: seg.featureId,
        startTime: stop.startTime,
        endTime: stop.endTime,
        occupyType: stop.occupyType,
        atM: Math.round(stop.atM),
      })
    }
  }
  return out
}

export function makeSegment(feature: MapFeature, occupy: 'FULL' | 'HALF'): OccupySegment {
  const type = feature.props.allowHalf === false ? 'FULL' : occupy
  return { featureId: feature.id, rangeMode: 'ALL', startM: 0, endM: roadLengthM(feature), occupyType: type }
}

/** 差异对比用的时段文案：申请时段由日期定，占道时段取车辆汇总后的起止钟点 */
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
    [
      '申请时段',
      applyPeriodText({ date: before.date, endDate: before.applyEndDate, startTime: before.startTime }),
      applyPeriodText(form),
    ],
    [
      '占道时段',
      occupySpanText({
        date: before.date,
        endDate: before.applyEndDate,
        startTime: before.startTime,
        endTime: before.endTime,
      }),
      occupySpanText(form),
    ],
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
