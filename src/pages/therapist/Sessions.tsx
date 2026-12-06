import { useState } from 'react'
import { ClipboardList } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useInterval, useLoad, useRealtime } from '../../lib/hooks'
import { addDays, dateInTz, dayRange, duration, hours, prettyDate, timeInTz, todayIn } from '../../lib/format'
import type { Appt } from '../../lib/types'
import { Card, Empty, Loadable, PageHeader, Stat, Tabs } from '../../components/ui'
import { AppointmentModal, ApptRow } from '../../components/AppointmentModal'

export default function TherapistSessions() {
  const { branch } = useAuth()
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const [tab, setTab] = useState<'today' | 'history'>('today')
  const [days, setDays] = useState(30)
  const [selected, setSelected] = useState<Appt | null>(null)

  const todayAppts = useLoad(() => { const [f, t] = dayRange(today, tz); return api.appointments(f, t) }, [today])
  const history = useLoad(() => {
    if (tab !== 'history') return Promise.resolve([] as Appt[])
    const [f] = dayRange(addDays(today, -days), tz)
    const [, t] = dayRange(today, tz)
    return api.appointments(f, t)
  }, [tab, days, today])
  useRealtime(['appointments'], () => { void todayAppts.reload(true); if (tab === 'history') void history.reload(true) })
  useInterval(() => void todayAppts.reload(true), 60_000)

  return (
    <>
      <PageHeader title="My Sessions" subtitle="Start, finish and review your massages" />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'today', label: 'Today' }, { key: 'history', label: 'Completed history' }]} />

      {tab === 'today' && (
        <Loadable state={todayAppts}>
          {(all) => {
            const list = all.filter((a) => a.status !== 'cancelled' && a.status !== 'no_show')
            if (list.length === 0) return <Card><Empty icon={<ClipboardList className="h-8 w-8" />} title="No sessions today" /></Card>
            const active = list.filter((a) => a.status === 'in_progress' || a.status === 'checked_in')
            const next = list.filter((a) => a.status === 'confirmed')
            const done = list.filter((a) => a.status === 'completed')
            return (
              <div className="space-y-5">
                {active.length > 0 && <section><h2 className="mb-2 text-xl font-semibold">Now</h2><div className="space-y-2">{active.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setSelected} />)}</div><p className="mt-1.5 text-xs text-muted">Tap a session to start or complete it.</p></section>}
                {next.length > 0 && <section><h2 className="mb-2 text-xl font-semibold">Later today</h2><div className="space-y-2">{next.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setSelected} />)}</div></section>}
                {done.length > 0 && <section><h2 className="mb-2 text-xl font-semibold">Completed today</h2><div className="space-y-2">{done.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setSelected} />)}</div></section>}
              </div>
            )
          }}
        </Loadable>
      )}

      {tab === 'history' && (
        <>
          <div className="mb-3 flex gap-1.5">
            {[7, 30, 90, 365].map((n) => (
              <button key={n} onClick={() => setDays(n)} aria-pressed={days === n} className={`chip min-h-[34px] border px-3 ${days === n ? 'border-brand text-brand' : 'border-line text-muted'}`}>{n === 365 ? 'Last year' : `Last ${n} days`}</button>
            ))}
          </div>
          <Loadable state={history}>
            {(all) => {
              const done = all.filter((a) => a.status === 'completed').reverse()
              const mins = done.reduce((s, a) => s + (a.actual_minutes ?? a.duration_min), 0)
              return (
                <>
                  <div className="mb-4 grid grid-cols-3 gap-3">
                    <Stat label="Completed" value={done.length} />
                    <Stat label="Treatment hours" value={hours(mins)} />
                    <Stat label="Average length" value={done.length ? duration(Math.round(mins / done.length)) : '—'} />
                  </div>
                  {done.length === 0 ? <Card><Empty title="No completed massages in this period" /></Card> : (
                    <Card className="overflow-hidden">
                      <div className="table-wrap">
                        <table className="data">
                          <thead><tr><th>Date</th><th>Time</th><th>Customer</th><th>Service</th><th>Room</th><th className="text-right">Actual</th></tr></thead>
                          <tbody>
                            {done.map((a) => (
                              <tr key={a.id} className="cursor-pointer hover:bg-raised" onClick={() => setSelected(a)}>
                                <td className="whitespace-nowrap">{prettyDate(dateInTz(a.starts_at, tz))}</td>
                                <td className="tabular whitespace-nowrap">{timeInTz(a.starts_at, tz)}</td>
                                <td className="font-medium">{a.customer_name}</td>
                                <td>{a.service_name}</td><td>{a.room_name}</td>
                                <td className="tabular whitespace-nowrap text-right">{duration(a.actual_minutes ?? a.duration_min)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  )}
                  <p className="mt-2 text-xs text-muted">Only completed sessions are counted. Cancelled bookings and no-shows never appear here.</p>
                </>
              )
            }}
          </Loadable>
        </>
      )}
      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => { void todayAppts.reload(true); void history.reload(true) }} />
    </>
  )
}
