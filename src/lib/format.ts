// Dates are always shown in the BRANCH's time zone, not the phone's.

const pad = (n: number) => String(n).padStart(2, '0')

function parts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  })
  const o: Record<string, string> = {}
  for (const p of f.formatToParts(d)) o[p.type] = p.value
  return o
}

/** YYYY-MM-DD of a moment, as seen in the branch */
export function dateInTz(d: Date | string, tz: string): string {
  const p = parts(new Date(d), tz)
  return `${p.year}-${p.month}-${p.day}`
}
export const todayIn = (tz: string) => dateInTz(new Date(), tz)

/** HH:MM of a moment, as seen in the branch */
export function timeInTz(d: Date | string, tz: string): string {
  const p = parts(new Date(d), tz)
  return `${p.hour}:${p.minute}`
}
export function minutesInTz(d: Date | string, tz: string): number {
  const p = parts(new Date(d), tz)
  return Number(p.hour) * 60 + Number(p.minute)
}

/** The real moment for a wall-clock date + time in the branch */
export function zonedToUtc(dateStr: string, time: string, tz: string): Date {
  const guess = new Date(`${dateStr}T${time.length === 5 ? time + ':00' : time}Z`)
  const off = (d: Date) => {
    const p = parts(d, tz)
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(d.getTime() / 1000) * 1000
  }
  let t = new Date(guess.getTime() - off(guess))
  t = new Date(guess.getTime() - off(t)) // second pass handles daylight-saving edges
  return t
}

export function addDays(dateStr: string, n: number): string {
  const d = new Date(dateStr + 'T12:00:00Z')
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}
export const weekdayOf = (dateStr: string) => new Date(dateStr + 'T12:00:00Z').getUTCDay()
/** Monday of the week containing dateStr */
export function weekStart(dateStr: string): string {
  const wd = weekdayOf(dateStr)
  return addDays(dateStr, wd === 0 ? -6 : 1 - wd)
}
export const monthStart = (dateStr: string) => dateStr.slice(0, 8) + '01'
export function addMonths(dateStr: string, n: number): string {
  const d = new Date(dateStr.slice(0, 8) + '01T12:00:00Z')
  d.setUTCMonth(d.getUTCMonth() + n)
  return d.toISOString().slice(0, 10)
}
/** [start, end) of a branch day as ISO strings */
export function dayRange(dateStr: string, tz: string, days = 1): [string, string] {
  return [zonedToUtc(dateStr, '00:00', tz).toISOString(), zonedToUtc(addDays(dateStr, days), '00:00', tz).toISOString()]
}

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const dayName = (wd: number, long = false) => (long ? DAY_LONG : DAY)[wd]

/** "Sun 6 Dec" from YYYY-MM-DD */
export function prettyDate(dateStr: string, opts: { year?: boolean; long?: boolean } = {}): string {
  const [y, m, d] = dateStr.split('-').map(Number)
  const wd = weekdayOf(dateStr)
  return `${opts.long ? DAY_LONG[wd] : DAY[wd]} ${d} ${MON[m - 1]}${opts.year ? ' ' + y : ''}`
}
export const monthLabel = (dateStr: string) => {
  const [y, m] = dateStr.split('-').map(Number)
  return `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m - 1]} ${y}`
}
/** "Sun 6 Dec, 14:30" for a moment */
export const prettyDateTime = (iso: string, tz: string) => `${prettyDate(dateInTz(iso, tz))}, ${timeInTz(iso, tz)}`

export function relativeDay(dateStr: string, tz: string): string {
  const t = todayIn(tz)
  if (dateStr === t) return 'Today'
  if (dateStr === addDays(t, 1)) return 'Tomorrow'
  if (dateStr === addDays(t, -1)) return 'Yesterday'
  return prettyDate(dateStr)
}

export function timeAgo(iso: string): string {
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 60) return 'just now'
  if (s < 3600) return `${Math.floor(s / 60)} min ago`
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`
  return `${Math.floor(s / 86400)} d ago`
}

/** mm:ss or h:mm:ss until a moment (never negative) */
export function countdown(toIso: string, now: number): string {
  const s = Math.max(0, Math.floor((new Date(toIso).getTime() - now) / 1000))
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`
}
export function duration(min: number): string {
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60), m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}
export function hours(min: number): string {
  return (Math.round((min / 60) * 10) / 10).toLocaleString('en', { maximumFractionDigits: 1 })
}

export function money(n: number | string | null | undefined, currency = 'AED'): string {
  const v = Number(n ?? 0)
  return `${currency} ${v.toLocaleString('en', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`
}
export const qty = (n: number | string | null | undefined) =>
  Number(n ?? 0).toLocaleString('en', { maximumFractionDigits: 2 })

export const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : '')
export const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')
export const titleCase = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
