// One appointment: details plus the actions this user is allowed to take.
import { useEffect, useState, type ReactNode } from 'react'
import { AlertTriangle, CalendarClock, CheckCircle2, DoorOpen, HeartPulse, LogIn, Play, ReceiptText, UserRound, UserX, XCircle } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad, useNow } from '../lib/hooks'
import { countdown, dateInTz, duration, money, prettyDate, prettyDateTime, timeInTz, todayIn } from '../lib/format'
import { APPT_STATUS, sourceLabel } from '../lib/constants'
import type { Appt } from '../lib/types'
import { Badge, Button, ErrorNote, Field, Modal, Spinner, cx, useAsk, useToast } from './ui'

export function ApptStatusBadge({ status }: { status: Appt['status'] }) {
  const s = APPT_STATUS[status]
  return <Badge color={s.var} dot>{s.label}</Badge>
}

/** One appointment as a tappable card (used in lists on every role's screens). */
export function ApptRow({ a, tz, onPick, showDate }: { a: Appt; tz: string; onPick: (a: Appt) => void; showDate?: boolean }) {
  return (
    <button onClick={() => onPick(a)} className={cx('card flex w-full items-center gap-3 p-3 text-left transition hover:border-brand/60', a.therapist_on_leave && 'border-warn/60')}>
      <div className="tabular w-[52px] shrink-0 text-center leading-tight">
        <div className="font-display text-xl font-semibold">{timeInTz(a.starts_at, tz)}</div>
        <div className="text-[11px] text-muted">{showDate ? prettyDate(dateInTz(a.starts_at, tz)) : timeInTz(a.ends_at, tz)}</div>
      </div>
      <div className="h-10 w-[3px] shrink-0 rounded-full" style={{ background: `rgb(var(${APPT_STATUS[a.status].var}))` }} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold">{a.customer_name}</div>
        <div className="truncate text-sm text-muted">{a.service_name}</div>
        <div className="truncate text-xs text-muted">{a.therapist_name} · {a.room_name}</div>
      </div>
      <div className="shrink-0"><ApptStatusBadge status={a.status} /></div>
    </button>
  )
}

function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <span className="mt-0.5 text-brand/80">{icon}</span>
      <div className="min-w-0 flex-1"><div className="text-xs font-semibold text-muted">{label}</div><div className="text-[15px]">{children}</div></div>
    </div>
  )
}

export function AppointmentModal({ appt, onClose, onChanged, startInReschedule }: {
  appt: Appt | null; onClose: () => void; onChanged: () => void; startInReschedule?: boolean
}) {
  const { profile, currency } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const now = useNow(1000)
  const [busy, setBusy] = useState<string | null>(null)
  const [moving, setMoving] = useState(false)
  const nav = useNavigate()
  const role = profile!.role
  const staff = role === 'owner' || role === 'manager' || role === 'receptionist'

  useEffect(() => { setMoving(!!startInReschedule && !!appt); setBusy(null) }, [appt?.id, startInReschedule]) // eslint-disable-line
  const care = useLoad(() => (appt && role !== 'customer' && ['confirmed', 'checked_in', 'in_progress'].includes(appt.status)
    ? api.apptCareNote(appt.id).catch(() => null) : Promise.resolve(null)), [appt?.id, appt?.status])

  if (!appt) return null
  const tz = appt.timezone
  const started = new Date(appt.starts_at).getTime() <= now

  const run = async (key: string, fn: () => Promise<unknown>, done: string, close = true) => {
    setBusy(key)
    try { await fn(); toast.ok(done); onChanged(); if (close) onClose() } catch (e) { toast.error(e) } finally { setBusy(null) }
  }

  const cancel = async () => {
    const r = await ask({
      title: 'Cancel this booking?', danger: true, confirm: 'Cancel booking',
      body: <>{appt.customer_name} · {appt.service_name} · {prettyDateTime(appt.starts_at, tz)}{appt.group_id ? '. Both guests of this couples booking will be cancelled.' : ''}</>,
      input: staff ? { label: 'Reason (optional)', placeholder: 'e.g. customer called to cancel' } : undefined,
    })
    if (r === false) return
    await run('cancel', () => api.cancel(appt.id, typeof r === 'string' ? r : null), 'Booking cancelled')
  }

  const complete = () => run('complete', async () => {
    const r = await api.completeSession(appt.id)
    if (r.supplies.length) toast.info('Stock used: ' + r.supplies.map((s) => `${s.quantity} ${s.unit} ${s.item}`).join(', '))
  }, 'Session completed')

  const expectedEnd = appt.started_at
    ? new Date(new Date(appt.started_at).getTime() + appt.duration_min * 60000).toISOString() : appt.ends_at

  return (
    <Modal open onClose={onClose} title={moving ? 'Move booking' : appt.service_name} wide={moving}
      subtitle={moving ? `${appt.customer_name} · ${appt.service_name}` : <span className="flex flex-wrap items-center gap-2"><ApptStatusBadge status={appt.status} /> {prettyDate(dateInTz(appt.starts_at, tz), { long: true })}</span>}
      footer={moving ? undefined : (
        <>
          {appt.status === 'confirmed' && staff && <Button variant="primary" busy={busy === 'in'} icon={<LogIn className="h-4 w-4" />} onClick={() => void run('in', () => api.checkIn(appt.id), 'Customer checked in, therapist notified')}>Check in</Button>}
          {appt.status === 'checked_in' && (staff || role === 'therapist') && <Button variant="primary" busy={busy === 'start'} icon={<Play className="h-4 w-4" />} onClick={() => void run('start', () => api.startSession(appt.id), 'Session started', false)}>Start session</Button>}
          {appt.status === 'in_progress' && (staff || role === 'therapist') && <Button variant="primary" busy={busy === 'complete'} icon={<CheckCircle2 className="h-4 w-4" />} onClick={() => void complete()}>Complete session</Button>}
          {(appt.status === 'confirmed' || (appt.status === 'checked_in' && staff)) && role !== 'therapist' && <Button icon={<CalendarClock className="h-4 w-4" />} onClick={() => setMoving(true)}>{appt.therapist_on_leave ? 'Reassign / move' : 'Reschedule'}</Button>}
          {['checked_in', 'in_progress', 'completed'].includes(appt.status) && staff && (
            <Button busy={busy === 'bill'} icon={<ReceiptText className="h-4 w-4" />} onClick={async () => {
              setBusy('bill')
              try { const id = await api.createInvoice({ appointmentId: appt.id }); onClose(); nav(`/billing?invoice=${id}`) } catch (e) { toast.error(e) } finally { setBusy(null) }
            }}>Bill</Button>
          )}
          {appt.status === 'confirmed' && staff && started && <Button busy={busy === 'ns'} icon={<UserX className="h-4 w-4" />} onClick={() => void run('ns', () => api.noShow(appt.id), 'Marked as no-show')}>No-show</Button>}
          {(appt.status === 'confirmed' || (appt.status === 'checked_in' && staff)) && role !== 'therapist' && <Button variant="danger" busy={busy === 'cancel'} icon={<XCircle className="h-4 w-4" />} onClick={() => void cancel()}>Cancel</Button>}
        </>
      )}>
      {moving ? <Reschedule appt={appt} onBack={() => (startInReschedule ? onClose() : setMoving(false))} onDone={() => { onChanged(); onClose() }} /> : (
        <>
          {appt.therapist_on_leave && (
            <div className="mb-3 flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{appt.therapist_name} is on approved leave that day. Reassign this booking to another therapist or move it.</span>
            </div>
          )}
          {appt.status === 'in_progress' && (
            <div className="mb-3 rounded-xl border border-line p-4 text-center" style={{ background: 'rgb(var(--st-in_session) / 0.08)' }}>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">Time remaining</div>
              <div className="tabular font-display text-5xl font-semibold" style={{ color: 'rgb(var(--st-in_session))' }}>{countdown(expectedEnd, now)}</div>
              <div className="text-xs text-muted">Started {appt.started_at ? timeInTz(appt.started_at, tz) : ''} · ends about {timeInTz(expectedEnd, tz)}</div>
            </div>
          )}
          <div className="divide-y divide-line/70">
            <Row icon={<UserRound className="h-4 w-4" />} label={role === 'customer' ? 'Therapist' : 'Customer'}>
              {role === 'customer' ? appt.therapist_name : <>{appt.customer_name}{appt.customer_phone && <a className="ml-2 text-sm text-brand" href={`tel:${appt.customer_phone}`}>{appt.customer_phone}</a>}</>}
            </Row>
            <Row icon={<CalendarClock className="h-4 w-4" />} label="When">
              {timeInTz(appt.starts_at, tz)} to {timeInTz(appt.ends_at, tz)} <span className="text-muted">· {duration(appt.duration_min)}</span>
            </Row>
            {role !== 'customer' && <Row icon={<UserRound className="h-4 w-4" />} label="Therapist">{appt.therapist_name}</Row>}
            <Row icon={<DoorOpen className="h-4 w-4" />} label="Where">{appt.room_name} <span className="text-muted">· {appt.branch_name}</span></Row>
          </div>
          <div className="mt-3 flex flex-wrap gap-2 text-xs">
            <Badge>{sourceLabel(appt.source)}</Badge>
            <Badge color="--brand">{money(appt.price, currency)}</Badge>
            {appt.group_id && <Badge color="--info">Couples booking</Badge>}
            {appt.recurrence_id && <Badge color="--info">Repeats weekly</Badge>}
            {appt.actual_minutes != null && <Badge color="--ok">Actual: {duration(appt.actual_minutes)}</Badge>}
          </div>
          {appt.notes && <p className="mt-3 rounded-xl bg-raised px-3 py-2.5 text-sm"><span className="font-semibold">Notes: </span>{appt.notes}</p>}
          {care.data && (
            <div className="mt-3 rounded-xl border border-brand/40 px-3 py-2.5 text-sm" style={{ background: 'rgb(var(--brand) / 0.06)' }}>
              <div className="mb-0.5 flex items-center gap-1.5 font-semibold text-brand"><HeartPulse className="h-4 w-4" />Care note (private)</div>{care.data.note}
            </div>
          )}
          {appt.cancel_reason && <p className="mt-3 rounded-xl bg-raised px-3 py-2.5 text-sm"><span className="font-semibold">Cancelled: </span>{appt.cancel_reason}</p>}
          {appt.status === 'checked_in' && role === 'therapist' && <p className="mt-3 text-sm text-muted">Your customer has arrived. Prepare the room, then press Start session.</p>}
        </>
      )}
    </Modal>
  )
}

function Reschedule({ appt, onBack, onDone }: { appt: Appt; onBack: () => void; onDone: () => void }) {
  const { profile } = useAuth()
  const toast = useToast()
  const tz = appt.timezone
  const staff = profile!.role !== 'customer'
  const [date, setDate] = useState(() => {
    const d = dateInTz(appt.starts_at, tz)
    return d < todayIn(tz) ? todayIn(tz) : d
  })
  const [therapistId, setTherapistId] = useState(appt.therapist_on_leave ? '' : appt.therapist_id)
  const [slot, setSlot] = useState('')
  const [busy, setBusy] = useState(false)

  const therapists = useLoad(() => api.therapists(appt.branch_id), [appt.branch_id])
  const slots = useLoad(() => api.slots(appt.branch_id, appt.service_id, date, therapistId || null, [appt.id]), [date, therapistId, appt.id])
  const recs = useLoad(() => (slot && !therapistId ? api.recommend(appt.branch_id, appt.service_id, slot, appt.customer_id, [appt.id]) : Promise.resolve([])), [slot, therapistId])
  useEffect(() => { setSlot('') }, [date, therapistId])

  const save = async () => {
    setBusy(true)
    try {
      // "Any therapist" → the best free one for that time
      const pick = therapistId || recs.data?.find((r) => r.available)?.therapist_id || null
      if (!pick) throw new Error('No therapist is free at that time')
      await api.reschedule(appt.id, slot, pick !== appt.therapist_id ? pick : null)
      toast.ok('Booking updated. Everyone involved has been notified.')
      onDone()
    } catch (e) { toast.error(e); void slots.reload(true) } finally { setBusy(false) }
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Currently {prettyDateTime(appt.starts_at, tz)} with {appt.therapist_name}.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New date"><input type="date" className="input" min={todayIn(tz)} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Therapist">
          <select className="input" value={therapistId} onChange={(e) => setTherapistId(e.target.value)}>
            <option value="">Any free therapist</option>
            {(therapists.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.display_name}{t.id === appt.therapist_id ? ' (current)' : ''}</option>)}
          </select>
        </Field>
      </div>
      <div>
        <span className="label">Free times</span>
        {slots.error ? <ErrorNote error={slots.error} onRetry={() => void slots.reload()} />
          : slots.loading ? <Spinner label="Checking availability…" />
          : (slots.data ?? []).length === 0 ? <p className="rounded-xl border border-line px-3 py-3 text-sm text-muted">No free time that day{therapistId ? ' for this therapist' : ''}. Try another date{staff && therapistId ? ' or “Any free therapist”' : ''}.</p>
          : (
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 md:grid-cols-8">
              {slots.data!.map((s) => (
                <button key={s.slot} onClick={() => setSlot(s.slot)} aria-pressed={slot === s.slot}
                  className={cx('tabular min-h-[42px] rounded-lg border text-sm font-semibold transition', slot === s.slot ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>
                  {timeInTz(s.slot, tz)}
                </button>
              ))}
            </div>
          )}
      </div>
      {slot && !therapistId && recs.data?.find((r) => r.available) && (
        <p className="text-sm text-muted">Will be assigned to <span className="font-semibold text-ink">{recs.data.find((r) => r.available)!.display_name}</span> (lightest workload).</p>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="ghost" onClick={onBack}>Back</Button>
        <Button variant="primary" busy={busy} disabled={!slot || (!therapistId && recs.loading)} onClick={() => void save()}>Save change</Button>
      </div>
    </div>
  )
}
