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

/** 当日 15:30 之后不再受理次日申请 */
export function isPastDeadline(now = new Date()): boolean {
  return now.getHours() > 15 || (now.getHours() === 15 && now.getMinutes() >= 30)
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
