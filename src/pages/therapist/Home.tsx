import { useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, Coffee, KeyRound, LogIn, LogOut, PackagePlus, Play, Sparkles } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useInterval, useLoad, useNow, useRealtime } from '../../lib/hooks'
import { countdown, dayRange, hours, prettyDate, timeInTz, todayIn } from '../../lib/format'
import { THERAPIST_STATUS } from '../../lib/constants'
import type { Appt } from '../../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Loadable, PageHeader, Stat, useAsk, useToast } from '../../components/ui'
import { AppointmentModal, ApptRow } from '../../components/AppointmentModal'
import { StockRequestModal } from '../../components/StockRequestModal'

export default function TherapistHome() {
  const { profile, branch, therapist } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const now = useNow(1000)
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const [selected, setSelected] = useState<Appt | null>(null)
  const [request, setRequest] = useState<'supply' | 'damage' | null>(null)

  const data = useLoad(async () => {
    const [from, to] = dayRange(today, tz)
    const [board, appts, stats, att, rooms] = await Promise.all([
      api.board(), api.appointments(from, to), api.myStats(), api.myAttendance(profile!.id, today), api.rooms(branch?.id),
    ])
    return { me: board[0] ?? null, appts, stats, att, rooms }
  }, [profile?.id, today])
  useRealtime(['appointments', 'attendance', 'rooms'], () => void data.reload(true))
  useInterval(() => void data.reload(true), 45_000)
  const reload = () => data.reload(true)
  const ask = useAsk()
  const [params, setParams] = useSearchParams()
  const usedCode = useRef(false)

  const checkIn = async (code?: string | null) => {
    const r = await api.attendanceIn(code)
    toast.ok(r.qr ? 'Checked in with the reception code. Have a good shift!' : 'Checked in. Have a good shift!')
    if (r.late_minutes) toast.info(`Recorded as ${r.late_minutes} minutes late`)
    await reload()
  }
  // opened from the QR code at reception: /t/home?checkin=123456
  useEffect(() => {
    const code = params.get('checkin')
    if (!code || usedCode.current || !data.data) return
    usedCode.current = true
    params.delete('checkin'); setParams(params, { replace: true })
    if (data.data.att?.check_in_at) { toast.info('You are already checked in today'); return }
    checkIn(code).catch((e) => toast.error(e))
  }, [params, data.data]) // eslint-disable-line
  const withCode = async () => {
    const c = await ask({ title: 'Check in with the reception code', confirm: 'Check in', body: 'Type the 6-digit code shown at reception, or scan its QR code with your phone camera.',
      input: { label: 'Code', required: true, placeholder: '123456' } })
    if (typeof c !== 'string') return
    try { await checkIn(c.replace(/\D/g, '')) } catch (e) { toast.error(e) }
  }

  if (!therapist) return <Empty title="Your therapist record is not set up yet" hint="Please ask your manager." />

  return (
    <>
      <PageHeader title={`Hello, ${profile?.full_name.split(' ')[0]}`} subtitle={`${prettyDate(today, { long: true })} · ${branch?.name ?? ''}`} />
      <Loadable state={data}>
        {({ me, appts, stats, att, rooms }) => {
          const current = appts.find((a) => a.status === 'in_progress')
          const waiting = appts.filter((a) => a.status === 'checked_in')
          const upcoming = appts.filter((a) => a.status === 'confirmed' && new Date(a.ends_at).getTime() > now)
          const st = me ? THERAPIST_STATUS[me.status] : null
          const checkedIn = !!att?.check_in_at && !att.check_out_at
          const onBreak = !!att?.break_started_at
          const end = current?.started_at ? new Date(new Date(current.started_at).getTime() + current.duration_min * 60000).toISOString() : current?.ends_at
          const secondsLeft = end ? (new Date(end).getTime() - now) / 1000 : 0
          const dirty = rooms.filter((r) => r.status === 'cleaning' && [...waiting, ...upcoming].slice(0, 2).some((a) => a.room_id === r.id))

          return (
            <div className="space-y-4">
              {/* attendance */}
              <Card className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[13px] font-semibold text-muted">My status</div>
                    <div className="mt-1 flex flex-wrap items-center gap-2">
                      {st && <Badge color={st.var} dot className="!text-sm">{st.label}</Badge>}
                      {me?.shift_start ? <span className="text-sm text-muted">Shift {me.shift_start}–{me.shift_end}</span> : <span className="text-sm text-muted">Day off today</span>}
                      {(att?.late_minutes ?? 0) > 0 && <Badge color="--warn">{att!.late_minutes} min late</Badge>}
                    </div>
                    {att?.check_in_at && <div className="mt-1 text-xs text-muted">Checked in {timeInTz(att.check_in_at, tz)}{att.check_out_at ? ` · out ${timeInTz(att.check_out_at, tz)}` : ''}{att.break_minutes ? ` · breaks ${att.break_minutes} min` : ''}</div>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {!att?.check_in_at && <ActionButton variant="primary" icon={<LogIn className="h-4 w-4" />} onAction={() => checkIn()}>Check in</ActionButton>}
                    {!att?.check_in_at && <Button icon={<KeyRound className="h-4 w-4" />} onClick={() => void withCode()}>Use code</Button>}
                    {checkedIn && <ActionButton icon={<Coffee className="h-4 w-4" />} onAction={async () => { const b = await api.toggleBreak(); toast.ok(b ? 'Break started' : 'Welcome back'); await reload() }}>{onBreak ? 'End break' : 'Start break'}</ActionButton>}
                    {checkedIn && <ActionButton icon={<LogOut className="h-4 w-4" />} done="Checked out. See you next time!" onAction={async () => { await api.attendanceOut(); await reload() }}>Check out</ActionButton>}
                  </div>
                </div>
              </Card>

              {/* session in progress */}
              {current && end && (
                <Card className="overflow-hidden">
                  <div className="h-1" style={{ background: 'rgb(var(--st-in_session))' }} />
                  <div className="p-5 text-center">
                    <div className="text-xs font-semibold uppercase tracking-[0.18em] text-muted">Session in progress</div>
                    <div className="tabular my-1 font-display text-[64px] font-semibold leading-none" style={{ color: secondsLeft <= 300 ? 'rgb(var(--warn))' : 'rgb(var(--st-in_session))' }}>{countdown(end, now)}</div>
                    {secondsLeft <= 300 && secondsLeft > 0 && <div className="mb-1 text-sm font-semibold text-warn">Less than 5 minutes left. Begin to wind down.</div>}
                    {secondsLeft <= 0 && <div className="mb-1 text-sm font-semibold text-warn">Session time is up.</div>}
                    <div className="font-semibold">{current.customer_name}</div>
                    <div className="text-sm text-muted">{current.service_name} · {current.room_name} · ends about {timeInTz(end, tz)}</div>
                    <ActionButton variant="primary" className="mt-4 w-full sm:w-auto" icon={<CheckCircle2 className="h-4 w-4" />} done="Session completed. Well done!"
                      onAction={async () => { const r = await api.completeSession(current.id); if (r.supplies.length) toast.info('Stock used: ' + r.supplies.map((s) => `${s.quantity} ${s.unit} ${s.item}`).join(', ')); await reload() }}>
                      Complete session
                    </ActionButton>
                  </div>
                </Card>
              )}

              {/* customer waiting */}
              {!current && waiting.map((a) => (
                <Card key={a.id} className="border-brand/60 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <Badge color="--st-reserved" dot>Customer has arrived</Badge>
                      <div className="mt-1.5 text-lg font-semibold">{a.customer_name}</div>
                      <div className="text-sm text-muted">{a.service_name} · {a.room_name} · {timeInTz(a.starts_at, tz)}</div>
                      {a.notes && <div className="mt-1 text-sm"><span className="font-semibold">Notes: </span>{a.notes}</div>}
                    </div>
                    <ActionButton variant="primary" icon={<Play className="h-4 w-4" />} done="Session started" onAction={async () => { await api.startSession(a.id); await reload() }}>Start session</ActionButton>
                  </div>
                </Card>
              ))}

              {dirty.map((r) => (
                <Card key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="flex items-center gap-2.5 text-sm"><AlertTriangle className="h-4 w-4 text-warn" /><span><span className="font-semibold">{r.name}</span> is waiting for cleaning before your next guest.</span></div>
                  <ActionButton size="sm" variant="primary" icon={<Sparkles className="h-3.5 w-3.5" />} done={`${r.name} is ready`} onAction={async () => { await api.setRoomStatus(r.id, 'available'); await reload() }}>Room is clean</ActionButton>
                </Card>
              ))}

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Massages today" value={stats.today} hint={`${hours(stats.minutes_today)} treatment hours`} />
                <Stat label="This week" value={stats.week} />
                <Stat label="This month" value={stats.month} hint={`${hours(stats.minutes_month)} treatment hours`} />
                <Stat label="This year" value={stats.year} hint={`${hours(stats.minutes_year)} treatment hours`} />
              </div>

              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-2xl font-semibold">Next appointments</h2>
                  <Button size="sm" variant="ghost" onClick={() => nav('/t/schedule')}>My schedule</Button>
                </div>
                {upcoming.length === 0 ? <Empty title="No more appointments today" /> : <div className="space-y-2">{upcoming.slice(0, 5).map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setSelected} />)}</div>}
              </Card>

              <div className="grid gap-3 sm:grid-cols-2">
                <Button icon={<PackagePlus className="h-4 w-4" />} onClick={() => setRequest('supply')}>Request supplies</Button>
                <Button icon={<AlertTriangle className="h-4 w-4" />} onClick={() => setRequest('damage')}>Report damaged or missing</Button>
              </div>
            </div>
          )
        }}
      </Loadable>
      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void reload()} />
      {branch && <StockRequestModal open={!!request} initialKind={request ?? 'supply'} branchId={branch.id} onClose={() => setRequest(null)} />}
    </>
  )
}
