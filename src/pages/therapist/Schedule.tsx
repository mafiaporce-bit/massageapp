import { useMemo, useState } from 'react'
import { CalendarClock, CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import { addDays, addMonths, dateInTz, dayName, dayRange, hhmm, monthLabel, monthStart, prettyDate, relativeDay, todayIn, weekStart, zonedToUtc } from '../../lib/format'
import type { Appt } from '../../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, cx } from '../../components/ui'
import { AppointmentModal, ApptRow } from '../../components/AppointmentModal'

type View = 'day' | 'week' | 'month'

export default function TherapistSchedule() {
  const { branch, therapist } = useAuth()
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const [view, setView] = useState<View>('week')
  const [date, setDate] = useState(todayIn(tz))
  const [selected, setSelected] = useState<Appt | null>(null)

  const range = useMemo<[string, string]>(() => {
    if (view === 'day') return dayRange(date, tz)
    if (view === 'week') return dayRange(weekStart(date), tz, 7)
    return [zonedToUtc(monthStart(date), '00:00', tz).toISOString(), zonedToUtc(addMonths(monthStart(date), 1), '00:00', tz).toISOString()]
  }, [view, date, tz])
  const appts = useLoad(() => api.appointments(range[0], range[1]), [range[0], range[1]])
  const hours = useLoad(() => (therapist ? api.schedules([therapist.id]) : Promise.resolve([])), [therapist?.id])
  useRealtime(['appointments'], () => void appts.reload(true))
  const today = todayIn(tz)
  const shifts = useLoad(async () => (branch && therapist ? (await api.teamSchedule(branch.id, today, addDays(today, 13))).filter((x) => x.therapist_id === therapist.id) : []), [branch?.id, therapist?.id, today])
  const reqs = useLoad(() => api.shiftRequests(), [])
  const team = useLoad(() => api.therapists(branch?.id), [branch?.id])
  useRealtime(['shift_requests'], () => { void reqs.reload(true); void shifts.reload(true) })
  const [ask, setAsk] = useState<null | { kind: 'change' | 'off' | 'swap'; date: string; start: string; end: string; swap: string; reason: string }>(null)

  const step = (n: number) => setDate(view === 'day' ? addDays(date, n) : view === 'week' ? addDays(date, 7 * n) : addMonths(monthStart(date), n))
  const title = view === 'day' ? relativeDay(date, tz) : view === 'week' ? `${prettyDate(weekStart(date))} – ${prettyDate(addDays(weekStart(date), 6))}` : monthLabel(date)

  return (
    <>
      <PageHeader title="My Schedule" subtitle="Your appointments and working hours" />
      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" aria-label="Previous" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></Button>
          <Button size="sm" onClick={() => setDate(todayIn(tz))}>Today</Button>
          <Button size="sm" aria-label="Next" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></Button>
          <div className="font-display text-xl font-semibold">{title}</div>
          <div className="flex-1" />
          <div className="flex rounded-lg border border-line p-0.5">
            {(['day', 'week', 'month'] as View[]).map((v) => (
              <button key={v} aria-pressed={view === v} onClick={() => setView(v)} className={cx('min-h-[32px] rounded-md px-3 text-sm font-semibold capitalize', view === v ? 'bg-brand text-brand-ink' : 'text-muted')}>{v}</button>
            ))}
          </div>
        </div>
      </Card>

      <Loadable state={appts}>
        {(all) => {
          const list = all.filter((a) => a.status !== 'cancelled' && a.status !== 'no_show')
          if (list.length === 0) return <Card><Empty icon={<CalendarDays className="h-8 w-8" />} title="No appointments in this period" /></Card>
          const days = [...new Set(list.map((a) => dateInTz(a.starts_at, tz)))]
          return (
            <div className="space-y-4">
              {days.map((d) => {
                const day = list.filter((a) => dateInTz(a.starts_at, tz) === d)
                return (
                  <section key={d}>
                    <h2 className="mb-2 flex items-baseline gap-2 text-xl font-semibold">{relativeDay(d, tz)} <span className="font-sans text-xs font-medium text-muted">{day.length} appointment{day.length === 1 ? '' : 's'} · rooms: {[...new Set(day.map((a) => a.room_name))].join(', ')}</span></h2>
                    <div className="space-y-2">{day.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setSelected} />)}</div>
                  </section>
                )
              })}
            </div>
          )
        }}
      </Loadable>

      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h2 className="text-2xl font-semibold">Next 14 days</h2>
            <Button size="sm" icon={<CalendarClock className="h-4 w-4" />} onClick={() => setAsk({ kind: 'change', date: addDays(today, 1), start: '10:00', end: '19:00', swap: '', reason: '' })}>Request a change</Button>
          </div>
          <Loadable state={shifts}>
            {(list) => (
              <ul className="divide-y divide-line/70 text-sm">
                {list.map((d) => {
                  const off = !d.start_time || ['off', 'leave', 'holiday'].includes(d.source)
                  return (
                    <li key={d.work_date} className="flex items-center justify-between gap-2 py-2">
                      <span className={cx('font-medium', d.work_date === today && 'text-brand')}>{relativeDay(d.work_date, tz)}</span>
                      <span className="flex items-center gap-2 text-right">
                        {d.source === 'changed' && <Badge color="--brand">changed</Badge>}
                        {off ? <span className="text-muted">{d.source === 'leave' ? 'On leave' : d.source === 'holiday' ? `Closed · ${d.holiday ?? ''}` : 'Day off'}</span>
                          : <span className="tabular">{hhmm(d.start_time)}–{hhmm(d.end_time)}{d.break_start ? <span className="text-xs text-muted"> · break {hhmm(d.break_start)}</span> : null}</span>}
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </Loadable>
        </Card>
        <Card className="p-4">
          <h2 className="mb-2 text-2xl font-semibold">My requests</h2>
          <Loadable state={reqs}>
            {(list) => list.length === 0 ? <p className="text-sm text-muted">No requests yet. Ask for different hours, a day off or a swap with a colleague.</p> : (
              <ul className="divide-y divide-line/70 text-sm">
                {list.slice(0, 12).map((r) => (
                  <li key={r.id} className="flex items-start justify-between gap-2 py-2">
                    <div className="min-w-0">
                      <div className="font-medium">{prettyDate(r.work_date)} · {r.kind === 'off' ? 'Day off' : r.kind === 'swap' ? (r.therapist_id === therapist?.id ? `Swap with ${r.swap_name}` : `${r.therapist_name} wants to swap`) : `${hhmm(r.start_time)}–${hhmm(r.end_time)}`}</div>
                      <div className="truncate text-xs text-muted">{r.reason}{r.decision_note ? ` · ${r.decision_note}` : ''}</div>
                    </div>
                    <span className="flex shrink-0 items-center gap-2">
                      <Badge color={r.status === 'pending' ? '--warn' : r.status === 'approved' ? '--ok' : '--st-off_duty'}>{r.status}</Badge>
                      {r.status === 'pending' && r.therapist_id === therapist?.id && <ActionButton size="sm" variant="ghost" done="Request withdrawn" onAction={async () => { await api.cancelShiftRequest(r.id); await reqs.reload(true) }}>Withdraw</ActionButton>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Loadable>
        </Card>
      </div>

      <Card className="mt-4 p-4">
        <h2 className="mb-2 text-2xl font-semibold">My usual weekly hours</h2>
        <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
          {[1, 2, 3, 4, 5, 6, 0].map((wd) => {
            const s = hours.data?.find((x) => x.weekday === wd)
            return (
              <div key={wd} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-sm">
                <span className="font-semibold">{dayName(wd, true)}</span>
                {s ? <span className="tabular text-right text-muted">{hhmm(s.start_time)}–{hhmm(s.end_time)}{s.break_start ? <span className="block text-xs">break {hhmm(s.break_start)}–{hhmm(s.break_end)}</span> : null}</span> : <span className="text-muted">Day off</span>}
              </div>
            )
          })}
        </div>
      </Card>

      <Modal open={!!ask} onClose={() => setAsk(null)} title="Request a shift change" subtitle="Your manager decides. You get a notification either way."
        footer={<><Button variant="ghost" onClick={() => setAsk(null)}>Cancel</Button>
          <ActionButton variant="primary" done="Shift request sent to your manager" onAction={async () => {
            const a = ask!
            await api.requestShift(a.kind, a.date, { start: a.kind === 'change' ? a.start : null, end: a.kind === 'change' ? a.end : null, swapWith: a.kind === 'swap' ? a.swap || null : null, reason: a.reason })
            setAsk(null); await reqs.reload(true)
          }}>Send request</ActionButton></>}>
        {ask && (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup">
              {([['change', 'Other hours'], ['off', 'Day off'], ['swap', 'Swap']] as const).map(([k, l]) => (
                <button key={k} role="radio" aria-checked={ask.kind === k} onClick={() => setAsk({ ...ask, kind: k })}
                  className={cx('min-h-[44px] rounded-xl border text-sm font-semibold', ask.kind === k ? 'border-brand bg-brand text-brand-ink' : 'border-line')}>{l}</button>
              ))}
            </div>
            <Field label="Day"><input type="date" className="input" min={today} value={ask.date} onChange={(e) => setAsk({ ...ask, date: e.target.value })} /></Field>
            {ask.kind === 'change' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Start"><input type="time" className="input" value={ask.start} onChange={(e) => setAsk({ ...ask, start: e.target.value })} /></Field>
                <Field label="End"><input type="time" className="input" value={ask.end} onChange={(e) => setAsk({ ...ask, end: e.target.value })} /></Field>
              </div>
            )}
            {ask.kind === 'swap' && (
              <Field label="Swap with">
                <select className="input" value={ask.swap} onChange={(e) => setAsk({ ...ask, swap: e.target.value })}>
                  <option value="">Choose a colleague…</option>
                  {(team.data ?? []).filter((t) => t.id !== therapist?.id).map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Reason"><textarea className="input" value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} placeholder="e.g. doctor appointment" /></Field>
            {ask.kind !== 'change' && <p className="text-xs text-muted">{ask.kind === 'swap' ? 'You take their hours that day and they take yours.' : 'Any bookings that day are kept and moved by reception if needed.'}</p>}
          </div>
        )}
      </Modal>
      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void appts.reload(true)} />
    </>
  )
}
