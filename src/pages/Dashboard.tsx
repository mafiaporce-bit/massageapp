import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Boxes, CalendarCheck, CalendarOff, Coins, DoorOpen, PackageOpen, Plus, ReceiptText, UserCheck, Users } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useInterval, useLoad, useNow, useRealtime } from '../lib/hooks'
import { addDays, dayRange, duration, money, prettyDate, todayIn } from '../lib/format'
import { daysToExpiry, roomState, stockLevel } from '../lib/derive'
import { THERAPIST_STATUS } from '../lib/constants'
import type { Appt } from '../lib/types'
import { Button, Card, Empty, Loadable, PageHeader, Stat } from '../components/ui'
import { AppointmentModal, ApptRow } from '../components/AppointmentModal'
import { BookingModal } from '../components/BookingModal'

export default function Dashboard() {
  const { branch, profile, settings, currency } = useAuth()
  const nav = useNavigate()
  const now = useNow(30_000)
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const mgr = isManager(profile?.role)
  const [selected, setSelected] = useState<Appt | null>(null)
  const [booking, setBooking] = useState(false)

  const data = useLoad(async () => {
    const [from, to] = dayRange(today, tz)
    const [, to30] = dayRange(today, tz, 30)
    const [appts, ahead, board, rooms, stock, leave, requests, cash, unbilled] = await Promise.all([
      api.appointments(from, to, { branchId: branch!.id }),
      api.appointments(to, to30, { branchId: branch!.id }),
      api.board(branch!.id),
      api.rooms(branch!.id),
      api.stock(branch!.id),
      mgr ? api.leaveRequests(branch!.id, today, null) : Promise.resolve([]),
      mgr ? api.stockRequests(branch!.id) : Promise.resolve([]),
      api.cashSummary(branch!.id, today).catch(() => null),
      api.unbilled(branch!.id, today).catch(() => []),
    ])
    return { appts, ahead, board, rooms, stock, leave, requests, cash, unbilled }
  }, [branch?.id, today])
  useRealtime(['appointments', 'attendance', 'rooms', 'inventory_stock', 'leave_requests', 'stock_requests', 'invoices'], () => void data.reload(true))
  useInterval(() => void data.reload(true), 60_000)

  const d = data.data
  const m = useMemo(() => {
    if (!d) return null
    const windowMin = Number(settings.reserved_window_minutes ?? 30)
    const by = (s: string) => d.appts.filter((a) => a.status === s).length
    const states = d.rooms.map((r) => roomState(r, d.appts, now, windowMin).state)
    const reassign = [...d.appts, ...d.ahead].filter((a) => a.therapist_on_leave)
    const upcoming = d.appts.filter((a) => (a.status === 'confirmed' || a.status === 'checked_in') && new Date(a.ends_at).getTime() > now).slice(0, 6)
    const workload = d.board.map((t) => ({
      name: t.display_name, status: t.status,
      minutes: d.appts.filter((a) => a.therapist_id === t.id && !['cancelled', 'no_show'].includes(a.status)).reduce((s, a) => s + a.duration_min, 0),
      sessions: d.appts.filter((a) => a.therapist_id === t.id && !['cancelled', 'no_show'].includes(a.status)).length,
    })).sort((a, b) => b.minutes - a.minutes)
    return {
      total: d.appts.filter((a) => a.status !== 'cancelled').length, completed: by('completed'), cancelled: by('cancelled'), noShow: by('no_show'),
      inProgress: by('in_progress'),
      available: d.board.filter((t) => t.status === 'available').length,
      busy: d.board.filter((t) => t.status === 'in_session' || t.status === 'reserved').length,
      onLeave: d.board.filter((t) => t.status === 'on_leave').length,
      roomsFree: states.filter((s) => s === 'available').length, roomsBusy: states.filter((s) => s === 'occupied').length,
      low: d.stock.filter((s) => stockLevel(s) !== 'ok').length,
      expiring: d.stock.filter((s) => { const x = daysToExpiry(s, today); return x !== null && x <= 30 }).length,
      pendingLeave: d.leave.filter((l) => l.status === 'pending').length,
      pendingStock: d.requests.filter((r) => r.status === 'pending').length,
      reassign, upcoming, workload, maxMin: Math.max(60, ...workload.map((w) => w.minutes)),
    }
  }, [d, now, settings.reserved_window_minutes, today])

  return (
    <>
      <PageHeader title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${profile?.full_name.split(' ')[0]}`}
        subtitle={`${prettyDate(today, { long: true, year: true })} · ${branch?.name ?? ''}`}
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setBooking(true)}>New booking</Button>} />

      <Loadable state={data}>
        {() => m && (
          <div className="space-y-4">
            {m.reassign.length > 0 && (
              <button onClick={() => nav(mgr ? '/leave?tab=reassign' : `/appointments?view=day&date=${today}`)} className="flex w-full items-center gap-3 rounded-2xl border border-warn/40 bg-warn/10 px-4 py-3 text-left text-sm text-warn">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <span><span className="font-semibold">{m.reassign.length} booking{m.reassign.length === 1 ? '' : 's'} need a new therapist.</span> The assigned therapist is on approved leave. Tap to reassign.</span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <Stat label="Sales today" value={money(d!.cash?.sales ?? 0, currency)} icon={<Coins className="h-4 w-4" />} onClick={() => nav(mgr ? '/revenue?p=today' : '/billing')}
                hint={`${d!.cash?.invoices_paid ?? 0} paid · tips ${money(d!.cash?.tips ?? 0, currency)}`} />
              <Stat label="Ready to bill" value={d!.unbilled.length} color={d!.unbilled.length ? '--warn' : undefined} icon={<ReceiptText className="h-4 w-4" />}
                onClick={() => nav('/billing')} hint={`${d!.cash?.open_invoices ?? 0} open invoice${d!.cash?.open_invoices === 1 ? '' : 's'}`} />
              <Stat label="Appointments today" value={m.total} icon={<CalendarCheck className="h-4 w-4" />} onClick={() => nav(`/appointments?view=day&date=${today}`)}
                hint={`${m.completed} completed · ${m.inProgress} in session`} />
              <Stat label="Cancelled / no-show" value={`${m.cancelled} / ${m.noShow}`} onClick={() => nav(`/appointments?view=day&date=${today}`)} hint="today" />
              <Stat label="Therapists available" value={m.available} color="--st-available" icon={<UserCheck className="h-4 w-4" />} onClick={() => nav('/live')}
                hint={`${m.busy} busy · ${m.onLeave} on leave`} />
              <Stat label="Rooms available" value={`${m.roomsFree} / ${d!.rooms.length}`} icon={<DoorOpen className="h-4 w-4" />} onClick={() => nav('/rooms')} hint={`${m.roomsBusy} occupied`} />
              <Stat label="Low-stock items" value={m.low} color={m.low ? '--warn' : undefined} icon={<Boxes className="h-4 w-4" />} onClick={() => nav('/inventory?filter=low')} hint="at or below minimum" />
              <Stat label="Expiring within 30 days" value={m.expiring} color={m.expiring ? '--warn' : undefined} onClick={() => nav('/inventory?filter=expiring')} hint="including expired" />
              {mgr && <Stat label="Pending leave requests" value={m.pendingLeave} color={m.pendingLeave ? '--brand' : undefined} icon={<CalendarOff className="h-4 w-4" />} onClick={() => nav('/leave')} hint="waiting for a decision" />}
              {mgr && <Stat label="Pending stock requests" value={m.pendingStock} color={m.pendingStock ? '--brand' : undefined} icon={<PackageOpen className="h-4 w-4" />} onClick={() => nav('/inventory?tab=requests')} hint="from the team" />}
            </div>

            <div className="grid gap-4 lg:grid-cols-[1.1fr_1fr]">
              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-2xl font-semibold">Coming up today</h2>
                  <Button size="sm" variant="ghost" onClick={() => nav(`/appointments?view=day&date=${today}`)}>See all</Button>
                </div>
                {m.upcoming.length === 0 ? <Empty title="Nothing else booked today" hint={`Tomorrow: ${d!.ahead.filter((a) => a.status === 'confirmed' && a.starts_at < dayRange(addDays(today, 1), tz)[1]).length} booking(s).`} />
                  : <div className="space-y-2">{m.upcoming.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setSelected} />)}</div>}
              </Card>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-2xl font-semibold">Therapist workload today</h2>
                  <Users className="h-4 w-4 text-brand/80" />
                </div>
                {m.workload.length === 0 ? <Empty title="No therapists yet" /> : (
                  <ul className="space-y-2.5">
                    {m.workload.map((w) => (
                      <li key={w.name}>
                        <div className="mb-1 flex items-center justify-between gap-2 text-sm">
                          <span className="flex min-w-0 items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-full" style={{ background: `rgb(var(${THERAPIST_STATUS[w.status].var}))` }} title={THERAPIST_STATUS[w.status].label} /><span className="truncate font-medium">{w.name}</span></span>
                          <span className="tabular shrink-0 text-muted">{w.sessions} · {duration(w.minutes)}</span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-brand transition-all" style={{ width: `${(w.minutes / m.maxMin) * 100}%` }} /></div>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-muted">Sessions and treatment time booked today. Auto-assignment sends new bookings to the lightest day first.</p>
              </Card>
            </div>
          </div>
        )}
      </Loadable>

      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void data.reload(true)} />
      {branch && <BookingModal open={booking} branch={branch} onClose={() => setBooking(false)} onBooked={() => void data.reload(true)} />}
    </>
  )
}
