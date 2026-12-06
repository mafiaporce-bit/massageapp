import { useMemo, useState } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import { addDays, addMonths, dateInTz, dayName, dayRange, hhmm, monthLabel, monthStart, prettyDate, relativeDay, todayIn, weekStart, zonedToUtc } from '../../lib/format'
import type { Appt } from '../../lib/types'
import { Button, Card, Empty, Loadable, PageHeader, cx } from '../../components/ui'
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

      <Card className="mt-5 p-4">
        <h2 className="mb-2 text-2xl font-semibold">My working hours</h2>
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
        <p className="mt-3 text-xs text-muted">To change your working hours, speak to your manager. Schedule-change requests arrive in the next update.</p>
      </Card>
      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void appts.reload(true)} />
    </>
  )
}
