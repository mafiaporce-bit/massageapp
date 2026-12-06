import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, CalendarOff, CheckCircle2, ChevronLeft, ChevronRight, FileText, Pencil, Plus, Users } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad, useRealtime } from '../lib/hooks'
import { addDays, addMonths, dayName, dayRange, monthLabel, monthStart, prettyDate, prettyDateTime, timeAgo, titleCase, todayIn, weekStart } from '../lib/format'
import { LEAVE_COLOR, ROLE_LABEL } from '../lib/constants'
import type { Appt, LeaveRequest, LeaveType } from '../lib/types'
import { ActionButton, Avatar, Badge, Button, Card, Empty, ErrorNote, Field, Loadable, Modal, PageHeader, Spinner, Tabs, cx, useToast } from '../components/ui'
import { AppointmentModal, ApptRow } from '../components/AppointmentModal'

type Tab = 'requests' | 'reassign' | 'calendar' | 'balances' | 'types'

export default function Leave() {
  const { branch, profile } = useAuth()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'requests'
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const owner = profile?.role === 'owner'
  const [review, setReview] = useState<LeaveRequest | null>(null)
  const [fix, setFix] = useState<Appt | null>(null)

  const reqs = useLoad(() => api.leaveRequests(branch?.id, addDays(today, -60), null), [branch?.id, today])
  const affected = useLoad(async () => {
    const [from] = dayRange(today, tz)
    const [, to] = dayRange(today, tz, 90)
    return (await api.appointments(from, to, { branchId: branch!.id })).filter((a) => a.therapist_on_leave)
  }, [branch?.id, today])
  useRealtime(['leave_requests', 'appointments'], () => { void reqs.reload(true); void affected.reload(true) })

  const pending = (reqs.data ?? []).filter((r) => r.status === 'pending')
  return (
    <>
      <PageHeader title="Leave Management" subtitle={branch?.name} />
      <Tabs value={tab} onChange={(k) => setParams(k === 'requests' ? {} : { tab: k }, { replace: true })}
        tabs={[
          { key: 'requests', label: 'Requests', count: pending.length },
          { key: 'reassign', label: 'Needs reassignment', count: affected.data?.length },
          { key: 'calendar', label: 'Team calendar' },
          { key: 'balances', label: 'Balances' },
          ...(owner ? [{ key: 'types' as Tab, label: 'Leave types' }] : []),
        ]} />

      {tab === 'requests' && (
        <Loadable state={reqs}>
          {(list) => list.length === 0 ? <Card><Empty icon={<CalendarOff className="h-8 w-8" />} title="No leave requests" hint="Requests from your team appear here for approval." /></Card> : (
            <div className="space-y-2">
              {list.map((r) => (
                <Card key={r.id} className={cx('flex flex-wrap items-center gap-3 p-4', r.status === 'pending' && 'border-brand/50')}>
                  <Avatar name={r.employee_name} size={42} />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{r.employee_name}</span>
                      <span className="text-xs text-muted">{ROLE_LABEL[r.employee_role]}</span>
                      <Badge color={LEAVE_COLOR[r.status]} dot>{titleCase(r.status)}</Badge>
                    </div>
                    <div className="mt-0.5 text-sm">{r.leave_type} · {prettyDate(r.start_date)}{r.end_date !== r.start_date ? ` to ${prettyDate(r.end_date)}` : ''} · <span className="font-semibold">{r.days} day{r.days === 1 ? '' : 's'}</span></div>
                    {r.reason && <div className="text-sm text-muted">“{r.reason}”</div>}
                    {r.decision_note && <div className="text-xs text-muted">Decision note: {r.decision_note}</div>}
                    <div className="text-xs text-muted">Requested {timeAgo(r.created_at)}</div>
                  </div>
                  {r.status === 'pending' && r.profile_id !== profile?.id && <Button variant="primary" onClick={() => setReview(r)}>Review</Button>}
                  {r.status === 'pending' && r.profile_id === profile?.id && <span className="text-xs text-muted">Waiting for the owner</span>}
                </Card>
              ))}
            </div>
          )}
        </Loadable>
      )}

      {tab === 'reassign' && (
        <Loadable state={affected}>
          {(list) => list.length === 0 ? <Card><Empty icon={<CheckCircle2 className="h-8 w-8" />} title="Nothing to reassign" hint="When leave is approved for a therapist who already has bookings, those bookings are listed here. They are never cancelled automatically." /></Card> : (
            <>
              <p className="mb-3 rounded-xl border border-warn/40 bg-warn/10 px-3 py-2.5 text-sm text-warn">
                These customers are booked with a therapist who is now on approved leave. Open each one to give it to another therapist or move it to another time.
              </p>
              <div className="space-y-2">{list.map((a) => <ApptRow key={a.id} a={a} tz={tz} onPick={setFix} showDate />)}</div>
            </>
          )}
        </Loadable>
      )}

      {tab === 'calendar' && <TeamCalendar requests={reqs.data ?? []} today={today} branchId={branch?.id} />}
      {tab === 'balances' && <Balances branchId={branch?.id} owner={owner} />}
      {tab === 'types' && owner && <LeaveTypes />}

      {review && <ReviewModal req={review} tz={tz} onClose={() => setReview(null)} onDone={() => { void reqs.reload(true); void affected.reload(true) }} />}
      <AppointmentModal appt={fix} startInReschedule onClose={() => setFix(null)} onChanged={() => void affected.reload(true)} />
    </>
  )
}

function ReviewModal({ req, tz, onClose, onDone }: { req: LeaveRequest; tz: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const impact = useLoad(() => api.leaveImpact(req.id), [req.id])

  const decide = async (approve: boolean) => {
    if (!approve && !note.trim()) return toast.error('Please give a reason for rejecting')
    setBusy(approve ? 'yes' : 'no')
    try {
      const r = await api.decideLeave(req.id, approve, note.trim() || null)
      toast.ok(approve ? (r.conflicts ? `Approved. ${r.conflicts} booking(s) now need reassigning.` : 'Leave approved') : 'Leave rejected')
      onDone(); onClose()
    } catch (e) { toast.error(e) } finally { setBusy(null) }
  }
  const openDoc = async () => {
    try { window.open(await api.leaveDocUrl(req.document_path!), '_blank', 'noopener') } catch (e) { toast.error(e) }
  }

  const i = impact.data
  const short = i?.staffing.filter((s) => s.scheduled > 0 && s.working_if_approved <= Math.max(1, Math.floor(s.scheduled / 2) - 1)) ?? []
  return (
    <Modal open onClose={onClose} wide title={`${req.employee_name} · ${req.leave_type}`}
      subtitle={`${prettyDate(req.start_date, { year: true })}${req.end_date !== req.start_date ? ' to ' + prettyDate(req.end_date, { year: true }) : ''} · ${req.days} day${req.days === 1 ? '' : 's'}`}
      footer={<>
        <Button variant="ghost" onClick={onClose}>Decide later</Button>
        <Button variant="danger" busy={busy === 'no'} onClick={() => void decide(false)}>Reject</Button>
        <Button variant="primary" busy={busy === 'yes'} disabled={!i || (i.has_balance && (i.remaining_after ?? 0) < 0)} onClick={() => void decide(true)}>Approve</Button>
      </>}>
      {req.reason && <p className="mb-3 rounded-xl bg-raised px-3 py-2.5 text-sm"><span className="font-semibold">Reason: </span>{req.reason}</p>}
      {req.document_path && <Button size="sm" icon={<FileText className="h-4 w-4" />} className="mb-3" onClick={() => void openDoc()}>View supporting document</Button>}

      {impact.error ? <ErrorNote error={impact.error} onRetry={() => void impact.reload()} /> : !i ? <Spinner label="Checking balance, bookings and staffing…" /> : (
        <div className="space-y-4">
          <div className="grid grid-cols-3 gap-2 text-center">
            {[
              ['Balance now', i.has_balance ? `${(i.entitled ?? 0) - (i.used ?? 0)} d` : 'No limit'],
              ['This request', `${i.days} d`],
              ['Left after', i.has_balance ? `${i.remaining_after} d` : '—'],
            ].map(([l, v]) => (
              <div key={l} className="rounded-xl border border-line p-3"><div className="text-xs text-muted">{l}</div><div className="font-display text-2xl font-semibold">{v}</div></div>
            ))}
          </div>
          {i.has_balance && (i.remaining_after ?? 0) < 0 && <p className="text-sm text-danger">Not enough balance to approve this request.</p>}

          <div>
            <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold"><AlertTriangle className={cx('h-4 w-4', i.conflicts.length ? 'text-warn' : 'text-ok')} /> Existing bookings on these dates: {i.conflicts.length}</h3>
            {i.conflicts.length === 0 ? <p className="text-sm text-muted">No customer bookings are affected.</p> : (
              <>
                <ul className="divide-y divide-line/70 rounded-xl border border-line text-sm">
                  {i.conflicts.map((c) => <li key={c.id} className="flex justify-between gap-3 px-3 py-2"><span className="truncate">{c.customer_name} · {c.service_name}</span><span className="shrink-0 text-muted">{prettyDateTime(c.starts_at, tz)}</span></li>)}
                </ul>
                <p className="mt-1.5 text-xs text-muted">If you approve, these bookings are <span className="font-semibold">not cancelled</span>. They move to “Needs reassignment” so you can give them to another therapist or reschedule them.</p>
              </>
            )}
          </div>

          <div>
            <h3 className="mb-1.5 flex items-center gap-2 text-sm font-semibold"><Users className={cx('h-4 w-4', short.length ? 'text-warn' : 'text-ok')} /> Staffing if approved</h3>
            <div className="table-wrap rounded-xl border border-line">
              <table className="data">
                <thead><tr><th>Day</th><th className="text-right">Scheduled</th><th className="text-right">Already off</th><th className="text-right">Working</th><th className="text-right">Bookings</th></tr></thead>
                <tbody>
                  {i.staffing.map((s) => {
                    const low = short.includes(s)
                    return (
                      <tr key={s.date}>
                        <td className="whitespace-nowrap">{prettyDate(s.date)}</td>
                        <td className="tabular text-right">{s.scheduled}</td><td className="tabular text-right">{s.on_leave}</td>
                        <td className={cx('tabular text-right font-semibold', low && 'text-warn')}>{s.working_if_approved}{low ? ' ⚠' : ''}</td>
                        <td className="tabular text-right">{s.bookings}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {short.length > 0 && <p className="mt-1.5 text-xs text-warn">Staffing would be thin on {short.length} day{short.length === 1 ? '' : 's'}.</p>}
          </div>

          <Field label="Note to the employee (required when rejecting)"><textarea className="input" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
        </div>
      )}
    </Modal>
  )
}

function TeamCalendar({ requests, today, branchId }: { requests: LeaveRequest[]; today: string; branchId?: string }) {
  const [month, setMonth] = useState(monthStart(today))
  const more = useLoad(() => api.leaveRequests(branchId, addDays(month, -7), addDays(addMonths(month, 1), 7)), [branchId, month])
  const list = (more.data ?? requests).filter((r) => r.status === 'approved' || r.status === 'pending')
  const gridStart = weekStart(month)
  const days = useMemo(() => Array.from({ length: 42 }, (_, i) => addDays(gridStart, i)), [gridStart])
  return (
    <Card className="p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <Button size="sm" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
          <Button size="sm" onClick={() => setMonth(monthStart(today))}>This month</Button>
          <Button size="sm" aria-label="Next month" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
        </div>
        <div className="font-display text-xl font-semibold">{monthLabel(month)}</div>
      </div>
      <div className="mb-2 flex flex-wrap gap-3 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: 'rgb(var(--st-on_leave))' }} /> Approved</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm border border-dashed" style={{ borderColor: 'rgb(var(--brand))' }} /> Waiting for decision</span>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] font-semibold uppercase tracking-wider text-muted">{[1, 2, 3, 4, 5, 6, 0].map((w) => <div key={w} className="py-1">{dayName(w)}</div>)}</div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((d) => {
          const inMonth = d.slice(0, 7) === month.slice(0, 7)
          const off = list.filter((r) => r.start_date <= d && r.end_date >= d)
          return (
            <div key={d} className={cx('min-h-[70px] rounded-lg border p-1 md:min-h-[92px]', inMonth ? 'border-line' : 'border-transparent opacity-30', d === today && 'border-brand')}>
              <div className={cx('mb-0.5 text-xs font-semibold', d === today && 'text-brand')}>{Number(d.slice(8))}</div>
              <div className="space-y-0.5">
                {off.slice(0, 3).map((r) => (
                  <div key={r.id} title={`${r.employee_name} · ${r.leave_type} · ${r.status}`}
                    className={cx('truncate rounded px-1 py-0.5 text-[10.5px] font-semibold leading-tight', r.status === 'pending' && 'border border-dashed')}
                    style={r.status === 'approved' ? { background: 'rgb(var(--st-on_leave) / 0.18)', color: 'rgb(var(--st-on_leave))' } : { borderColor: 'rgb(var(--brand))', color: 'rgb(var(--brand))' }}>
                    {r.employee_name.split(' ')[0]}
                  </div>
                ))}
                {off.length > 3 && <div className="text-[10px] text-muted">+{off.length - 3} more</div>}
              </div>
            </div>
          )
        })}
      </div>
    </Card>
  )
}

function Balances({ branchId, owner }: { branchId?: string; owner: boolean }) {
  const data = useLoad(() => api.balances(branchId), [branchId])
  const [edit, setEdit] = useState<{ id: string; name: string; type: string; entitled: string } | null>(null)
  return (
    <Loadable state={data}>
      {(rows) => rows.length === 0 ? <Card><Empty title="No balances yet" hint="A balance row is created the first time someone opens their leave page or requests leave." /></Card> : (
        <Card className="overflow-hidden">
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Employee</th><th>Leave type</th><th className="text-right">Allowance</th><th className="text-right">Used</th><th className="text-right">Remaining</th>{owner && <th />}</tr></thead>
              <tbody>
                {[...rows].sort((a, b) => a.profile.full_name.localeCompare(b.profile.full_name) || a.leave_type.name.localeCompare(b.leave_type.name)).map((r) => (
                  <tr key={r.id}>
                    <td><span className="font-medium">{r.profile.full_name}</span> <span className="text-xs text-muted">{ROLE_LABEL[r.profile.role]}</span></td>
                    <td>{r.leave_type.name}</td>
                    <td className="tabular text-right">{Number(r.entitled)}</td>
                    <td className="tabular text-right">{Number(r.used)}</td>
                    <td className="tabular text-right font-semibold">{Number(r.entitled) - Number(r.used)}</td>
                    {owner && <td className="text-right"><Button size="sm" variant="ghost" aria-label="Edit allowance" onClick={() => setEdit({ id: r.id, name: r.profile.full_name, type: r.leave_type.name, entitled: String(Number(r.entitled)) })}><Pencil className="h-3.5 w-3.5" /></Button></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Modal open={!!edit} onClose={() => setEdit(null)} title="Change allowance" subtitle={edit ? `${edit.name} · ${edit.type} · this year` : ''}
            footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
              <ActionButton variant="primary" done="Allowance updated" onAction={async () => {
                const n = Number(edit!.entitled)
                if (Number.isNaN(n) || n < 0) throw new Error('Enter a number of days')
                await api.setEntitled(edit!.id, n); setEdit(null); await data.reload(true)
              }}>Save</ActionButton></>}>
            <Field label="Days allowed this year"><input className="input" type="number" min="0" step="0.5" value={edit?.entitled ?? ''} onChange={(e) => setEdit({ ...edit!, entitled: e.target.value })} autoFocus /></Field>
            <p className="mt-2 text-xs text-muted">This changes only this person. To change the default for everyone, use “Leave types”.</p>
          </Modal>
        </Card>
      )}
    </Loadable>
  )
}

function LeaveTypes() {
  const data = useLoad(() => api.leaveTypes(), [])
  const [edit, setEdit] = useState<(Partial<LeaveType> & { days: string }) | null>(null)
  const save = async () => {
    if (!edit?.name?.trim()) throw new Error('Enter a name')
    const row = {
      name: edit.name.trim(), default_days: edit.days === '' ? null : Number(edit.days), is_paid: edit.is_paid ?? true,
      requires_document: edit.requires_document ?? false, is_active: edit.is_active ?? true,
    }
    await api.saveLeaveType(edit.id ?? null, edit.id ? row : { ...row, code: edit.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30) })
    setEdit(null); await data.reload(true)
  }
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm text-muted">Company leave policy. New allowances apply to balances created after the change.</p>
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ days: '', is_paid: true, is_active: true })}>Add leave type</Button>
      </div>
      <Loadable state={data}>
        {(rows) => (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {rows.map((t) => (
              <Card key={t.id} className={cx('p-4', !t.is_active && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-display text-2xl font-semibold leading-tight">{t.name}</div>
                  <Button size="sm" variant="ghost" aria-label={`Edit ${t.name}`} onClick={() => setEdit({ ...t, days: t.default_days == null ? '' : String(t.default_days) })}><Pencil className="h-3.5 w-3.5" /></Button>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge color="--brand">{t.default_days == null ? 'No fixed allowance' : `${t.default_days} days / year`}</Badge>
                  <Badge color={t.is_paid ? '--ok' : '--muted'}>{t.is_paid ? 'Paid' : 'Unpaid'}</Badge>
                  {t.requires_document && <Badge color="--info">Document expected</Badge>}
                  {!t.is_active && <Badge>Inactive</Badge>}
                </div>
              </Card>
            ))}
          </div>
        )}
      </Loadable>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit leave type' : 'Add leave type'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Saved">Save</ActionButton></>}>
        <div className="space-y-3">
          <Field label="Name"><input className="input" value={edit?.name ?? ''} onChange={(e) => setEdit({ ...edit!, name: e.target.value })} placeholder="e.g. Study leave" /></Field>
          <Field label="Days per year" hint="Leave empty for no fixed allowance (for example unpaid leave)">
            <input className="input" type="number" min="0" step="0.5" value={edit?.days ?? ''} onChange={(e) => setEdit({ ...edit!, days: e.target.value })} />
          </Field>
          {([['is_paid', 'Paid leave'], ['requires_document', 'Supporting document expected'], ['is_active', 'Available to request']] as const).map(([k, l]) => (
            <label key={k} className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-line px-3 text-sm">
              <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={!!edit?.[k]} onChange={(e) => setEdit({ ...edit!, [k]: e.target.checked })} />{l}
            </label>
          ))}
        </div>
      </Modal>
    </>
  )
}
