const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

export const HALF_HOUR_SLOTS = Array.from({ length: 48 }, (_, i) => {
  const h = Math.floor(i / 2)
  const m = i % 2 ? 30 : 0
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
})

export function startOfDay(d: Date): Date {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  return x
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d)
  x.setDate(x.getDate() + n)
  return x
}

export function toISODate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

export function parseISODate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, (m || 1) - 1, d || 1)
}

export function todayISO(now = new Date()): string {
  return toISODate(now)
}

export function tomorrowISO(now = new Date()): string {
  return toISODate(addDays(now, 1))
}

export function yesterdayISO(now = new Date()): string {
  return toISODate(addDays(now, -1))
}

export function toMinutes(hm: string): number {
  if (hm === '24:00') return 24 * 60
  const [h, m] = hm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

export function parseDateTime(date: string, hm: string): Date {
  const [y, m, d] = date.split('-').map(Number)
  if (hm === '24:00') return new Date(y, (m || 1) - 1, (d || 1) + 1, 0, 0, 0, 0)
  const [hh, mm] = hm.split(':').map(Number)
  return new Date(y, (m || 1) - 1, d || 1, hh || 0, mm || 0, 0, 0)
}

/** 两张单据在同一日期上的时间重叠分钟数 */
export function overlapMinutes(date: string, a0: string, a1: string, b0: string, b1: string): number {
  const as = parseDateTime(date, a0).getTime()
  const ae = parseDateTime(date, a1).getTime()
  const bs = parseDateTime(date, b0).getTime()
  const be = parseDateTime(date, b1).getTime()
  return Math.max(0, (Math.min(ae, be) - Math.max(as, bs)) / 60000)
}

export function formatCnDate(input: Date | string): string {
  const d = typeof input === 'string' ? parseISODate(input) : input
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEK[d.getDay()]}`
}

export function formatCnDateTime(d: Date): string {
  return `${formatCnDate(d)} ${formatHm(d)}`
}

export function formatIsoCn(iso: string): string {
  return formatCnDateTime(new Date(iso))
}

export function formatHm(d: Date): string {
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 提交时间样式：2026-12-04 09:10:22 */
export function formatStamp(iso: string): string {
  const d = new Date(iso)
  const pad = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

export function timeOptions(include24 = false): string[] {
  return include24 ? [...HALF_HOUR_SLOTS, '24:00'] : HALF_HOUR_SLOTS.slice()
}

export const TIME_PRESETS = [
  { label: '上午', start: '08:00', end: '12:00' },
  { label: '下午', start: '12:00', end: '18:00' },
  { label: '夜间', start: '18:00', end: '23:30' },
  { label: '全天', start: '08:00', end: '18:00' },
]

/** 当前时刻是否落在 [start, end) 内 */
export function containsInstant(date: string, start: string, end: string, at: Date): boolean {
  const t = at.getTime()
  return t >= parseDateTime(date, start).getTime() && t < parseDateTime(date, end).getTime()
}

export function durationMinutes(start: string, end: string): number {
  return Math.max(0, toMinutes(end) - toMinutes(start))
}

/** 只取「12月8日」，不带星期 */
export function monthDayText(iso: string): string {
  const d = parseISODate(iso)
  return `${d.getMonth() + 1}月${d.getDate()}日`
}

/** 次日日期（跨日时段的结束日期） */
export function nextDateISO(iso: string): string {
  return toISODate(addDays(parseISODate(iso), 1))
}

/** 占道时段一行文案：同日 12月8日 08:00 至 12月8日 18:00；跨日 12月8日 18:00 至 12月9日 18:00 */
export function windowText(date: string, start: string, end: string, endDate?: string): string {
  const tail = endDate ? `${monthDayText(endDate)} ${end}` : `${monthDayText(date)} ${end}`
  return `${monthDayText(date)} ${start} 至 ${tail}`
}

/** 详情页时段文案：同日 12月9日 周三 18:00–18:30；跨日 12月9日 周三 18:00 至 12月10日 周四 18:00 */
export function slotCnText(date: string, start: string, end: string, endDate?: string): string {
  if (endDate && endDate !== date) {
    return `${formatCnDate(date)} ${start} 至 ${formatCnDate(endDate)} ${end}`
  }
  return `${formatCnDate(date)} ${start}–${end}`
}

/** 时长副标题：共 10 小时 / 共 9.5 小时；跨日按「到 24:00 + 次日时长」累计 */
export function spanText(start: string, end: string, endDate?: string): string {
  const minutes = endDate
    ? 24 * 60 - toMinutes(start) + toMinutes(end)
    : durationMinutes(start, end)
  const hours = minutes / 60
  return `共 ${Number.isInteger(hours) ? hours : hours.toFixed(1)} 小时`
}

/* ------------------------------ 跨日时段 ------------------------------ */

function padHm(total: number): string {
  const h = Math.floor(total / 60)
  const m = total % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

/**
 * 钟点在「当日 18:00 → 次日 18:00」窗口里的位置（分钟）。
 * 结束侧的 18:00 表示次日 18:00，用 asEnd 区分。
 */
export function shiftOffset(hm: string, asEnd = false): number {
  if (hm === '24:00') return 6 * 60
  const m = toMinutes(hm)
  if (asEnd && m === 18 * 60) return 24 * 60
  if (m >= 18 * 60) return m - 18 * 60
  return m + 6 * 60
}

/** 窗口内可选钟点：先当日 18:00–23:30，再次日 00:00–18:00 */
export function shiftChoices(role: 'start' | 'end', startDate?: string): { value: string; label: string; offset: number }[] {
  const sameDay = startDate ? monthDayText(startDate) : ''
  const nextDay = startDate ? monthDayText(nextDateISO(startDate)) : ''
  const out: { value: string; label: string; offset: number }[] = []
  for (let m = 18 * 60; m < 24 * 60; m += 30) {
    if (role === 'end' && m === 18 * 60) continue
    const value = padHm(m)
    out.push({ value, label: sameDay ? `${sameDay} ${value}` : value, offset: m - 18 * 60 })
  }
  const last = role === 'end' ? 18 * 60 : 17 * 60 + 30
  for (let m = 0; m <= last; m += 30) {
    const value = padHm(m)
    out.push({ value, label: nextDay ? `${nextDay} ${value}` : `次日 ${value}`, offset: m + 6 * 60 })
  }
  return out
}

/**
 * 车辆时段文案：12月8日 18:00–12月9日 02:00；起止同一天时写成 12月9日 14:22–18:00
 *
 * 按分钟轴判断属于「当日」还是「次日」——选段页的滚轮是 1 分钟一格的，14:59 这种
 * 不在半小时档位上的时间也要能算出日期，所以不能再去半小时选项表里查
 * （查不到会退化成只有钟点、没有日期）。
 *
 * 结束端**只在跨天时重复日期**：同一段 14:22–18:00 写两遍「12月9日」没有任何信息量，
 * 却让手机地图上的气泡宽出 60 多像素、时间被折成第二行（整个气泡变三行）。
 */
export function shiftRangeText(start: string, end: string, startDate?: string): string {
  const dayOf = (hm: string, asEnd: boolean): string => {
    // 窗口是「当日 18:00 → 次日 18:00」：偏移 ≥ 360 分钟（次日 00:00）就是次日
    const nextDay = shiftOffset(hm, asEnd) >= 6 * 60
    if (startDate) return monthDayText(nextDay ? nextDateISO(startDate) : startDate)
    return nextDay ? '次日' : '当日'
  }
  const headDay = dayOf(start, false)
  const tailDay = dayOf(end, true)
  const head = `${headDay} ${start}`
  const tail = tailDay === headDay ? end : `${tailDay} ${end}`
  return `${head}–${tail}`
}

/**
 * 气泡用紧凑时段（总图 / 详情 / 实时 / 导出 PDF 统一这一套格式）：
 *   `{M/D 或 M/D–D} {HH:mm}–{HH:mm}`
 * 例：
 *   - 同日：`12/16 08:00–11:30`
 *   - 跨天：`12/15–16 18:00–18:00`（跨月写 `12/31–1/1 18:00–18:00`）
 * 日期一律用 `M/D`（跨天用起止日号），时间一律补足两位小时、用 `–` 连接。
 * 辆数放在气泡第一行「车型 · N辆 · 幅别」里（见 stopTitle），副标题只放时段。
 */
export function compactBubbleRange(start: string, end: string, startDate?: string): string {
  const full = shiftRangeText(start, end, startDate)
  const matched = full.match(
    /^(?:(\d+)月(\d+)日|(当日|次日))\s+(\d{1,2}:\d{2})–(?:(\d+)月(\d+)日\s+)?(\d{1,2}:\d{2})$/,
  )
  const hm = (value: string): string => {
    const [h, m] = value.split(':')
    return `${String(Number(h) || 0).padStart(2, '0')}:${m}`
  }
  if (!matched) return full
  const [, m1, d1, dayWord, t1, m2, d2, t2] = matched
  if (!m2) {
    // 同一天（或没有日期时的「当日」）
    if (!m1 || !d1) return `${dayWord} ${hm(t1)}–${hm(t2)}`
    return `${m1}/${d1} ${hm(t1)}–${hm(t2)}`
  }
  // 跨天：保留月份 + 起止日号（同月不重复月份）
  const date = m1 === m2 ? `${m1}/${d1}–${d2}` : `${m1}/${d1}–${m2}/${d2}`
  return `${date} ${hm(t1)}–${hm(t2)}`
}

/** 起始钟点之后的第一个结束选项 */
export function nextShiftEnd(start: string): string {
  const after = shiftOffset(start)
  return shiftChoices('end').find((item) => item.offset > after)?.value ?? '18:00'
}

/* ------------------------------ 申请时段（周期） ------------------------------ */

/**
 * 申请时段是「某日 18:00 → 次日 18:00」这样一个周期。
 *
 * 可选范围：18:00 之前还算昨天的周期没结束，所以最早能选昨日；
 * 18:00 之后昨日周期已结束，只能从今日起选。只保留最早的两个周期。
 */
export function earliestShiftDate(now = new Date()): string {
  const start = startOfDay(now)
  const cutoff = new Date(start)
  cutoff.setHours(18, 0, 0, 0)
  return toISODate(now.getTime() >= cutoff.getTime() ? start : addDays(start, -1))
}

/** 最远只能选最早起的两个周期（不再提供四段选择） */
export function latestShiftDate(now = new Date()): string {
  return toISODate(addDays(parseISODate(earliestShiftDate(now)), 1))
}

/** 周期不再按 16:00 关闭：保留函数兼容旧调用，始终返回 false */
export function isShiftClosed(_date: string, _now = new Date()): boolean {
  void _date
  void _now
  return false
}

/** 周期能不能选；null 表示合法 */
export function shiftDateIssue(date: string, now = new Date()): string | null {
  if (!date) return '请选择申请时段'
  if (date < earliestShiftDate(now)) {
    return now.getHours() >= 18 ? '已过 18:00，请选择下一个周期' : '不能选择更早的周期'
  }
  if (date > latestShiftDate(now)) return '最多只能选择未来 1 日内的周期'
  return null
}

/** 可选周期起点，按时间升序：只保留最早的两个周期 */
export function shiftCycleStarts(now = new Date()): string[] {
  const last = latestShiftDate(now)
  const out: string[] = []
  let cursor = parseISODate(earliestShiftDate(now))
  while (toISODate(cursor) <= last) {
    out.push(toISODate(cursor))
    cursor = addDays(cursor, 1)
  }
  return out
}

/**
 * 默认周期：当天所处的那个周期（18:00 前是昨日起的，18:00 后是今日起的）。
 *
 * 两个 tab 按 shiftCycleStarts 排：00:00–18:00（已过当天 0 点）选第二个 tab，
 * 18:00–24:00（当前周期刚在当天 18:00 开始、尚未过 0 点）选第一个 tab。
 * 两种情况落到的都是「今天起的 18:00 周期」，因此直接取 today 那一项。
 */
export function defaultShiftDate(now = new Date()): string {
  const starts = shiftCycleStarts(now)
  const today = todayISO(now)
  if (starts.includes(today)) return today
  return now.getHours() < 18 ? (starts[1] ?? starts[0] ?? '') : (starts[0] ?? '')
}

/** 历史命名：默认周期，等价于 defaultShiftDate */
export function firstOpenShift(now = new Date()): string {
  return defaultShiftDate(now)
}

/** 申请时段文案：12月9日 18:00 至 12月10日 18:00 */
export function shiftWindowText(startDate: string): string {
  return `${monthDayText(startDate)} 18:00 至 ${monthDayText(nextDateISO(startDate))} 18:00`
}

/** 这个周期是不是「正在进行的」那一个（用于列表里标「当前」） */
export function isCurrentShift(date: string, now = new Date()): boolean {
  const start = parseDateTime(date, '18:00').getTime()
  const end = parseDateTime(nextDateISO(date), '18:00').getTime()
  const t = now.getTime()
  return t >= start && t < end
}

/**
 * 旧单据的周期起点：以前 startTime 存的是占道开始钟点，18:00 之前的单据
 * 实际属于前一天的周期，要往前挪一天才对得上「申请时段」。
 *
 * 同时认 `endDate` 与 `applyEndDate`：调用方有的传表单字段（endDate），
 * 有的直接传单据（Application 上是 applyEndDate）。只要结束日有值，
 * 就说明 date 已经是周期起点，不能再往前挪。
 */
export function cycleStartOf(value: {
  date: string
  endDate?: string
  applyEndDate?: string
  startTime?: string
}): string {
  if (!value.date) return ''
  if (value.endDate || value.applyEndDate) return value.date
  if (value.startTime && toMinutes(value.startTime) >= 18 * 60) return value.date
  return toISODate(addDays(parseISODate(value.date), -1))
}

/** 申请时段文案（由单据的日期推出，与占道时段的钟点无关） */
export function applyPeriodText(value: { date: string; endDate?: string; startTime?: string }): string {
  const start = cycleStartOf(value)
  return start ? shiftWindowText(start) : ''
}

/** 占道时段文案：车辆的起止钟点带日期，中间用「至」 */
export function occupySpanText(value: {
  date: string
  endDate?: string
  startTime: string
  endTime: string
}): string {
  const start = cycleStartOf(value)
  if (!start || !value.startTime || !value.endTime) return ''
  return windowSpanText(shiftCycleWindow(start), value.startTime, value.endTime)
}

/* -------------------- 占道时段窗口（按单据动态，不写死 18:00） -------------------- */

/**
 * 单据的占道时段窗口。
 *
 * 车辆的具体作业时间不能超出它，所以先把「日期 + 起止钟点」折算成一条 0 起算的
 * 分钟轴：0 = 占道开始那一刻，endOffset = 占道结束那一刻。跨日单据的次日部分
 * 自然落在 endOffset 以内的刻度上，比较先后时不用再区分日期。
 */
export interface ShiftWindow {
  /** 占道开始日 / 结束日（同日单据两者相同） */
  date: string
  endDate: string
  /** 起点钟点（分钟） */
  startClock: number
  /** 终点钟点（分钟） */
  endClock: number
  crossDay: boolean
  /** 窗口总长（分钟） */
  endOffset: number
  /** 两天的「12月9日」文案，跨日时才用得到第二项 */
  dayTexts: [string, string]
}

export function shiftWindow(value: {
  date: string
  endDate?: string
  startTime: string
  endTime: string
}): ShiftWindow {
  const startClock = toMinutes(value.startTime)
  const endClock = toMinutes(value.endTime)
  // endDate 与开始日相同（或为空）都按同日处理，只有真正跨到后一天才走次日刻度
  const crossDay = Boolean(value.endDate) && value.endDate !== value.date
  const endDate = crossDay ? (value.endDate as string) : value.date
  const endOffset = crossDay
    ? 24 * 60 - startClock + endClock
    : Math.max(0, endClock - startClock)
  return {
    date: value.date,
    endDate,
    startClock,
    endClock,
    crossDay,
    endOffset,
    dayTexts: [monthDayText(value.date), monthDayText(endDate)],
  }
}

/** 分钟轴 → 钟点字符串；末端固定还原成单据里写的结束钟点 */
export function offsetHm(offset: number, win: ShiftWindow): string {
  const off = Math.max(0, Math.min(Math.round(offset), win.endOffset))
  if (off >= win.endOffset) return padHm(win.endClock)
  return padHm((win.startClock + off) % 1440)
}/** 钟点字符串 → 分钟轴；end 侧与外层窗口终点同钟点时按末端算（跨日即次日那一档） */
export function offsetOf(hm: string, role: 'start' | 'end', win: ShiftWindow): number {
  const m = toMinutes(hm)
  if (role === 'end' && m === win.endClock) return win.endOffset
  const raw = m - win.startClock
  const off = win.crossDay && raw < 0 ? raw + 1440 : raw
  return Math.max(0, Math.min(off, win.endOffset))
}

/** 分钟轴落在第几天：0 = 占道开始日，1 = 次日 */
export function offsetDay(offset: number, win: ShiftWindow): number {
  if (offset >= win.endOffset) return win.crossDay ? 1 : 0
  const day = Math.floor((win.startClock + Math.max(0, offset)) / 1440)
  return Math.max(0, Math.min(win.crossDay ? 1 : 0, day))
}

/** 滚轮里的一格：分钟级可选时间 */
export interface TimeChoice {
  offset: number
  /** 写回表单的钟点（HH:mm） */
  value: string
  day: number
  hour: number
  minute: number
  dayText: string
  /** 12月9日 18:00 */
  label: string
}

/**
 * 窗口内 [from, to] 的每一分钟。
 *
 * 可选范围直接由占道时段的起止夹出来，滚轮因此不会出现越界或倒序的格子；
 * 1 分钟一格是「自由选择具体时间」的基础，不再是半小时档位。
 */
export function shiftTimeChoices(win: ShiftWindow, from: number, to: number): TimeChoice[] {
  const lo = Math.max(0, Math.min(from, to))
  const hi = Math.min(win.endOffset, Math.max(from, to))
  const out: TimeChoice[] = []
  for (let offset = lo; offset <= hi; offset += 1) {
    const day = offsetDay(offset, win)
    const value = offsetHm(offset, win)
    const [hour, minute] = value.split(':').map(Number)
    out.push({
      offset,
      value,
      day,
      hour: hour || 0,
      minute: minute || 0,
      dayText: day < win.dayTexts.length ? win.dayTexts[day] : win.dayTexts[win.dayTexts.length - 1],
      label: `${day < win.dayTexts.length ? win.dayTexts[day] : win.dayTexts[win.dayTexts.length - 1]} ${value}`,
    })
  }
  return out
}

/** 单个钟点的完整文案：12月9日 18:00 */
export function windowTimeLabel(win: ShiftWindow, hm: string, role: 'start' | 'end'): string {
  const offset = offsetOf(hm, role, win)
  const day = offsetDay(offset, win)
  return `${win.dayTexts[day] ?? win.dayTexts[0]} ${offsetHm(offset, win)}`
}

/** 车辆时段文案（带日期）：12月9日 20:00–12月10日 02:00 */
export function windowRangeText(win: ShiftWindow, start: string, end: string): string {
  return `${windowTimeLabel(win, start, 'start')}–${windowTimeLabel(win, end, 'end')}`
}

/* ------------------------------ 占道时段（车辆汇总） ------------------------------ */

/** 申请时段那个固定窗口：所选日 18:00 → 次日 18:00 */
export function shiftCycleWindow(startDate: string): ShiftWindow {
  return shiftWindow({ date: startDate, endDate: nextDateISO(startDate), startTime: '18:00', endTime: '18:00' })
}

/** 车辆时段文案（用「至」连接，带日期）：12月19日 18:00 至 12月20日 18:00 */
export function windowSpanText(win: ShiftWindow, start: string, end: string): string {
  return `${windowTimeLabel(win, start, 'start')} 至 ${windowTimeLabel(win, end, 'end')}`
}

/** 周期起点 18:00 加上分钟偏移 → 绝对时间 */
export function shiftInstant(win: ShiftWindow, offset: number): Date {
  return new Date(parseDateTime(win.date, '18:00').getTime() + offset * 60000)
}

/** 当前时刻落在窗口里的偏移（分钟）：负数表示周期还没开始 */
export function nowOffsetOf(win: ShiftWindow, now = new Date()): number {
  return (now.getTime() - parseDateTime(win.date, '18:00').getTime()) / 60000
}

/**
 * 只剩「当前时刻之后」的格子。
 *
 * 周期内已经过去的钟点不能再选（设计稿规则），滚轮直接不出现这些格，
 * 用户怎么滚都不会选到一个已经过去的时间。
 */
export function openTimeChoices(
  win: ShiftWindow,
  from: number,
  to: number,
  now = new Date(),
): TimeChoice[] {
  return shiftTimeChoices(win, from, to).filter(
    (item) => shiftInstant(win, item.offset).getTime() > now.getTime(),
  )
}

/** 新车辆默认时段：还能选的最早开始 → 本周期终点 18:00；没有剩余时间返回 null */
export function defaultOpenStop(win: ShiftWindow, now = new Date()): { startTime: string; endTime: string } | null {
  const starts = openTimeChoices(win, 0, win.endOffset - 1, now)
  if (!starts.length) return null
  const first = starts[0]
  if (first.offset >= win.endOffset) return null
  return { startTime: first.value, endTime: offsetHm(win.endOffset, win) }
}
