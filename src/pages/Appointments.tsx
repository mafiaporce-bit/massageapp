import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarDays, ChevronLeft, ChevronRight, Plus, AlertTriangle, Users } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useInterval, useLoad, useRealtime } from '../lib/hooks'
import {
  addDays, addMonths, dateInTz, dayName, dayRange, minutesInTz, monthLabel, monthStart, prettyDate,
  relativeDay, timeInTz, todayIn, weekStart, weekdayOf, zonedToUtc,
} from '../lib/format'
import { APPT_STATUS } from '../lib/constants'
import type { Appt, ApptStatus, Branch, Therapist } from '../lib/types'
import { Avatar, Button, Card, Empty, ErrorNote, PageHeader, Spinner, cx } from '../components/ui'
import { AppointmentModal, ApptRow } from '../components/AppointmentModal'
import { BookingModal, type BookingInitial } from '../components/BookingModal'
import { GroupBookingModal } from '../components/CustomerCare'

type View = 'day' | 'week' | 'month'
const LIVE: ApptStatus[] = ['confirmed', 'checked_in', 'in_progress', 'completed']
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))
const ROW = 34 // px per 30 minutes

export default function Appointments() {
  const { branch } = useAuth()
  if (!branch) return <Empty title="No branch selected" />
  return <Inner key={branch.id} branch={branch} />
}

function Inner({ branch }: { branch: Branch }) {
  const tz = branch.timezone
  const [params, setParams] = useSearchParams()
  const view = (params.get('view') as View) || 'day'
  const date = params.get('date') || todayIn(tz)
  const set = (p: Record<string, string>) => setParams({ view, date, ...p }, { replace: true })

  const [therapistFilter, setTherapistFilter] = useState('')
  const [showInactive, setShowInactive] = useState(false)
  const [selected, setSelected] = useState<Appt | null>(null)
  const [booking, setBooking] = useState<BookingInitial | null>(null)
  const [group, setGroup] = useState(false)

  const range = useMemo<[string, string]>(() => {
    if (view === 'day') return dayRange(date, tz)
    if (view === 'week') return dayRange(weekStart(date), tz, 7)
    const m0 = monthStart(date)
    return [zonedToUtc(m0, '00:00', tz).toISOString(), zonedToUtc(addMonths(m0, 1), '00:00', tz).toISOString()]
  }, [view, date, tz])

  const appts = useLoad(() => api.appointments(range[0], range[1], { branchId: branch.id }), [range[0], range[1], branch.id])
  const therapists = useLoad(() => api.therapists(branch.id), [branch.id])
  const schedules = useLoad(async () => api.schedules((await api.therapists(branch.id)).map((t) => t.id)), [branch.id])
  useRealtime(['appointments'], () => void appts.reload(true))
  useInterval(() => void appts.reload(true), 60_000)

  const list = useMemo(() => (appts.data ?? []).filter((a) =>
    (!therapistFilter || a.therapist_id === therapistFilter) && (showInactive || LIVE.includes(a.status))), [appts.data, therapistFilter, showInactive])
  const counts = useMemo(() => {
    const c: Record<string, number> = {}
    for (const a of appts.data ?? []) c[a.status] = (c[a.status] ?? 0) + 1
    return c
  }, [appts.data])
  const needsReassign = (appts.data ?? []).filter((a) => a.therapist_on_leave).length

  const step = (n: number) => set({ date: view === 'day' ? addDays(date, n) : view === 'week' ? addDays(date, 7 * n) : addMonths(monthStart(date), n) })
  const title = view === 'day' ? `${relativeDay(date, tz)}${relativeDay(date, tz) !== prettyDate(date) ? ' · ' + prettyDate(date) : ''}`
    : view === 'week' ? `${prettyDate(weekStart(date))} – ${prettyDate(addDays(weekStart(date), 6))}` : monthLabel(date)

  return (
    <>
      <PageHeader title="Appointments" subtitle={branch.name}
        actions={<>
          <Button icon={<Users className="h-4 w-4" />} onClick={() => setGroup(true)}>Group booking</Button>
          <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setBooking({ date: date < todayIn(tz) ? todayIn(tz) : date })}>New booking</Button>
        </>} />

      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1">
            <Button size="sm" onClick={() => step(-1)} aria-label="Previous"><ChevronLeft className="h-4 w-4" /></Button>
            <Button size="sm" onClick={() => set({ date: todayIn(tz) })}>Today</Button>
            <Button size="sm" onClick={() => step(1)} aria-label="Next"><ChevronRight className="h-4 w-4" /></Button>
          </div>
          <input type="date" aria-label="Go to date" className="input !min-h-[36px] !w-auto !py-0 text-sm" value={date} onChange={(e) => e.target.value && set({ date: e.target.value })} />
          <div className="font-display text-xl font-semibold">{title}</div>
          <div className="flex-1" />
          <div className="flex rounded-lg border border-line p-0.5" role="tablist" aria-label="Calendar view">
            {(['day', 'week', 'month'] as View[]).map((v) => (
              <button key={v} role="tab" aria-selected={view === v} onClick={() => set({ view: v })}
                className={cx('min-h-[32px] rounded-md px-3 text-sm font-semibold capitalize', view === v ? 'bg-brand text-brand-ink' : 'text-muted')}>{v}</button>
            ))}
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <select aria-label="Filter by therapist" className="input !min-h-[36px] !w-auto !py-0 text-sm" value={therapistFilter} onChange={(e) => setTherapistFilter(e.target.value)}>
            <option value="">All therapists</option>
            {(therapists.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}
          </select>
          <label className="flex min-h-[36px] cursor-pointer items-center gap-2 rounded-lg border border-line px-3 text-muted">
            <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} className="accent-[rgb(var(--brand))]" />
            Show cancelled &amp; no-shows
          </label>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(APPT_STATUS) as ApptStatus[]).filter((s) => counts[s]).map((s) => (
              <span key={s} className="chip" style={{ color: `rgb(var(${APPT_STATUS[s].var}))`, background: `rgb(var(${APPT_STATUS[s].var}) / 0.12)` }}>{counts[s]} {APPT_STATUS[s].label.toLowerCase()}</span>
            ))}
          </div>
        </div>
        {needsReassign > 0 && (
          <div className="mt-3 flex items-center gap-2 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2 text-sm text-warn">
            <AlertTriangle className="h-4 w-4 shrink-0" /> {needsReassign} booking(s) in this view belong to a therapist on approved leave and need reassigning.
          </div>
        )}
      </Card>

      {appts.error && appts.data === undefined ? <ErrorNote error={appts.error} onRetry={() => void appts.reload()} />
        : appts.data === undefined ? <Spinner />
        : view === 'day' ? (
          <>
            <div className="hidden lg:block">
              <DayGrid branch={branch} date={date} appts={list} therapists={(therapists.data ?? []).filter((t) => !therapistFilter || t.id === therapistFilter)}
                schedules={schedules.data ?? []} onPick={setSelected} onNew={(time, therapistId) => setBooking({ date, time, therapistId })} />
            </div>
            <div className="lg:hidden"><DayList appts={list} tz={tz} onPick={setSelected} /></div>
          </>
        ) : view === 'week' ? <WeekView date={date} tz={tz} appts={list} onPick={setSelected} onDay={(d) => set({ view: 'day', date: d })} />
        : <MonthView date={date} tz={tz} appts={list} onDay={(d) => set({ view: 'day', date: d })} />}

      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void appts.reload(true)} />
      {group && <GroupBookingModal branch={branch} onClose={() => setGroup(false)} onBooked={() => void appts.reload(true)} />}
      <BookingModal open={!!booking} initial={booking ?? undefined} branch={branch} onClose={() => setBooking(null)} onBooked={() => void appts.reload(true)} />
    </>
  )
}

function apptStyle(a: Appt) {
  const v = APPT_STATUS[a.status].var
  return { borderLeft: `3px solid rgb(var(${v}))`, background: `rgb(var(${v}) / 0.13)` }
}

/** Desktop: one column per therapist, time down the side. Click an empty spot to book it. */
function DayGrid({ branch, date, appts, therapists, schedules, onPick, onNew }: {
  branch: Branch; date: string; appts: Appt[]; therapists: Therapist[]
  schedules: { therapist_id: string; weekday: number; start_time: string; end_time: string; break_start: string | null; break_end: string | null }[]
  onPick: (a: Appt) => void; onNew: (time: string, therapistId: string) => void
}) {
  const tz = branch.timezone
  const open = toMin(branch.open_time), close = toMin(branch.close_time)
  const rows = Math.ceil((close - open) / 30)
  const wd = weekdayOf(date)
  const isToday = date === todayIn(tz)
  const nowMin = minutesInTz(new Date(), tz)
  const past = date < todayIn(tz)
  if (therapists.length === 0) return <Card><Empty title="No therapists at this branch yet" hint="Add therapists on the Employees page." /></Card>

  return (
    <Card className="overflow-hidden">
      <div className="overflow-x-auto">
        <div style={{ minWidth: 70 + therapists.length * 170 }}>
          <div className="sticky top-0 z-10 flex border-b border-line bg-surface">
            <div className="w-[70px] shrink-0" />
            {therapists.map((t) => {
              const n = appts.filter((a) => a.therapist_id === t.id && a.status !== 'cancelled' && a.status !== 'no_show').length
              return (
                <div key={t.id} className="flex min-w-0 flex-1 items-center gap-2 border-l border-line px-2.5 py-2">
                  <Avatar name={t.display_name} src={t.photo_url} size={30} />
                  <div className="min-w-0 leading-tight"><div className="truncate text-sm font-semibold">{t.display_name}</div><div className="text-[11px] text-muted">{n} booking{n === 1 ? '' : 's'}</div></div>
                </div>
              )
            })}
          </div>
          <div className="relative flex" style={{ height: rows * ROW }}>
            <div className="w-[70px] shrink-0">
              {Array.from({ length: rows }, (_, i) => (
                <div key={i} style={{ height: ROW }} className="relative">
                  {i % 2 === 0 && i > 0 && <span className="tabular absolute -top-2 right-2 text-[11px] text-muted">{`${String(Math.floor((open + i * 30) / 60)).padStart(2, '0')}:00`}</span>}
                  {i === 0 && <span className="tabular absolute right-2 top-0.5 text-[11px] text-muted">{`${String(Math.floor(open / 60)).padStart(2, '0')}:00`}</span>}
                </div>
              ))}
            </div>
            {therapists.map((t) => {
              const sch = schedules.find((s) => s.therapist_id === t.id && s.weekday === wd)
              const mine = appts.filter((a) => a.therapist_id === t.id)
              return (
                <div key={t.id} className="relative flex-1 border-l border-line">
                  {Array.from({ length: rows }, (_, i) => {
                    const m = open + i * 30
                    const working = !!sch && m >= toMin(sch.start_time) && m < toMin(sch.end_time) && !(sch.break_start && m >= toMin(sch.break_start) && m < toMin(sch.break_end!))
                    const gone = past || (isToday && m + 30 <= nowMin)
                    const label = `${String(Math.floor(m / 60)).padStart(2, '0')}:${m % 60 === 0 ? '00' : '30'}`
                    return (
                      <button key={i} disabled={!working || gone} onClick={() => onNew(label, t.id)} aria-label={`Book ${t.display_name} at ${label}`}
                        style={{ height: ROW, background: working ? undefined : 'repeating-linear-gradient(135deg, rgb(var(--line) / 0.55) 0 1px, transparent 1px 7px)' }}
                        className={cx('block w-full border-b text-left', i % 2 ? 'border-line/70' : 'border-line/30', working && !gone && 'hover:bg-brand/10', gone && working && 'opacity-60')} />
                    )
                  })}
                  {!sch && <div className="pointer-events-none absolute inset-x-0 top-3 text-center text-[11px] font-semibold uppercase tracking-wider text-muted">Day off</div>}
                  {mine.map((a) => {
                    const top = ((minutesInTz(a.starts_at, tz) - open) / 30) * ROW
                    const h = Math.max(ROW * 0.9, (a.duration_min / 30) * ROW - 2)
                    const off = a.status === 'cancelled' || a.status === 'no_show'
                    return (
                      <button key={a.id} onClick={() => onPick(a)} style={{ top, height: h, ...apptStyle(a) }}
                        className={cx('absolute inset-x-1 overflow-hidden rounded-md px-2 py-1 text-left text-[12px] leading-tight transition hover:brightness-110', off && 'opacity-50 line-through', a.therapist_on_leave && 'ring-2 ring-warn')}>
                        <div className="truncate font-semibold">{timeInTz(a.starts_at, tz)} {a.customer_name}</div>
                        {h > 40 && <div className="truncate text-muted">{a.service_name}</div>}
                        {h > 58 && <div className="truncate text-muted">{a.room_name}</div>}
                      </button>
                    )
                  })}
                </div>
              )
            })}
            {isToday && nowMin >= open && nowMin <= close && (
              <div className="pointer-events-none absolute inset-x-0 z-[5] flex items-center" style={{ top: ((nowMin - open) / 30) * ROW }}>
                <div className="w-[70px] pr-1 text-right text-[10px] font-bold text-danger">NOW</div><div className="h-px flex-1 bg-danger" />
              </div>
            )}
          </div>
        </div>
      </div>
    </Card>
  )
}

function DayList({ appts, tz, onPick }: { appts: Appt[]; tz: string; onPick: (a: Appt) => void }) {
  if (appts.length === 0) return <Card><Empty icon={<CalendarDays className="h-8 w-8" />} title="No bookings this day" hint="Tap “New booking” to add one." /></Card>
  return <div className="space-y-2">{appts.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={onPick} />)}</div>
}

function WeekView({ date, tz, appts, onPick, onDay }: { date: string; tz: string; appts: Appt[]; onPick: (a: Appt) => void; onDay: (d: string) => void }) {
  const start = weekStart(date)
  const today = todayIn(tz)
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-7 xl:gap-2">
      {Array.from({ length: 7 }, (_, i) => {
        const d = addDays(start, i)
        const day = appts.filter((a) => dateInTz(a.starts_at, tz) === d)
        return (
          <Card key={d} className={cx('flex flex-col overflow-hidden', d === today && 'border-brand/60')}>
            <button onClick={() => onDay(d)} className="flex items-center justify-between border-b border-line px-3 py-2 text-left hover:bg-raised">
              <span className="font-semibold">{dayName(weekdayOf(d))} <span className="text-muted">{Number(d.slice(8))}</span></span>
              <span className="chip bg-raised text-muted">{day.length}</span>
            </button>
            <div className="max-h-[420px] flex-1 space-y-1 overflow-y-auto p-1.5">
              {day.length === 0 ? <p className="px-2 py-3 text-center text-xs text-muted">No bookings</p> : day.map((a) => (
                <button key={a.id} onClick={() => onPick(a)} style={apptStyle(a)} className="block w-full rounded-md px-2 py-1.5 text-left text-[12px] leading-tight hover:brightness-110">
                  <div className="truncate font-semibold"><span className="tabular">{timeInTz(a.starts_at, tz)}</span> {a.customer_name}</div>
                  <div className="truncate text-muted">{a.therapist_name}</div>
                </button>
              ))}
            </div>
          </Card>
        )
      })}
    </div>
  )
}

function MonthView({ date, tz, appts, onDay }: { date: string; tz: string; appts: Appt[]; onDay: (d: string) => void }) {
  const m0 = monthStart(date)
  const gridStart = weekStart(m0)
  const today = todayIn(tz)
  const byDay = useMemo(() => {
    const m: Record<string, Appt[]> = {}
    for (const a of appts) (m[dateInTz(a.starts_at, tz)] ??= []).push(a)
    return m
  }, [appts, tz])
  const max = Math.max(1, ...Object.values(byDay).map((x) => x.length))
  return (
    <Card className="overflow-hidden p-2">
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wider text-muted">
        {[1, 2, 3, 4, 5, 6, 0].map((w) => <div key={w} className="py-1.5">{dayName(w)}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 42 }, (_, i) => {
          const d = addDays(gridStart, i)
          const inMonth = d.slice(0, 7) === m0.slice(0, 7)
          const n = byDay[d]?.length ?? 0
          const done = byDay[d]?.filter((a) => a.status === 'completed').length ?? 0
          if (i >= 35 && !inMonth && addDays(gridStart, 35).slice(0, 7) !== m0.slice(0, 7)) return null
          return (
            <button key={d} onClick={() => onDay(d)} disabled={!inMonth}
              className={cx('flex min-h-[64px] flex-col rounded-lg border p-1.5 text-left transition md:min-h-[86px]', inMonth ? 'border-line hover:border-brand' : 'border-transparent opacity-30', d === today && 'border-brand')}
              style={inMonth && n ? { background: `rgb(var(--brand) / ${0.04 + 0.16 * (n / max)})` } : undefined}>
              <span className={cx('text-sm font-semibold', d === today && 'text-brand')}>{Number(d.slice(8))}</span>
              {inMonth && n > 0 && (
                <span className="mt-auto leading-tight">
                  <span className="tabular block font-display text-xl font-semibold">{n}</span>
                  <span className="hidden text-[11px] text-muted md:block">{done ? `${done} done` : 'booked'}</span>
                </span>
              )}
            </button>
          )
        })}
      </div>
    </Card>
  )
}
