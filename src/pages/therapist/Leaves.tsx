// "My Leaves" for therapists (also used as "My Leave" by receptionists and managers).
import { useState } from 'react'
import { CalendarOff, FileUp, Plus } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import { addDays, prettyDate, titleCase, todayIn } from '../../lib/format'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, useAsk, useToast } from '../../components/ui'
import { LEAVE_COLOR } from '../../lib/constants'

export default function MyLeaves() {
  const { profile, branch } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const today = todayIn(branch?.timezone ?? 'Asia/Dubai')
  const [open, setOpen] = useState(false)
  const [typeId, setTypeId] = useState('')
  const [start, setStart] = useState(addDays(today, 7))
  const [end, setEnd] = useState(addDays(today, 7))
  const [reason, setReason] = useState('')
  const [file, setFile] = useState<File | null>(null)

  const balances = useLoad(() => api.myBalances(), [profile?.id])
  const types = useLoad(async () => (await api.leaveTypes()).filter((t) => t.is_active), [])
  const reqs = useLoad(async () => (await api.leaveRequests()).filter((r) => r.profile_id === profile?.id), [profile?.id])
  useRealtime(['leave_requests'], () => { void reqs.reload(true); void balances.reload(true) })

  const submit = async () => {
    if (!typeId) throw new Error('Choose the type of leave')
    if (!reason.trim()) throw new Error('Please give a reason')
    if (file && file.size > 5 * 1024 * 1024) throw new Error('The document must be smaller than 5 MB')
    const path = file ? await api.uploadLeaveDoc(profile!.id, file) : null
    await api.requestLeave(typeId, start, end, reason.trim(), path)
    setOpen(false); setReason(''); setFile(null)
    await Promise.all([reqs.reload(true), balances.reload(true)])
  }
  const cancel = async (id: string, approved: boolean) => {
    if (!(await ask({ title: 'Cancel this leave request?', body: approved ? 'Your days will be returned to your balance and you will be available for bookings again.' : undefined, confirm: 'Cancel request', danger: true }))) return
    try { await api.cancelLeave(id); toast.ok('Request cancelled'); void reqs.reload(true); void balances.reload(true) } catch (e) { toast.error(e) }
  }
  const type = types.data?.find((t) => t.id === typeId)

  return (
    <>
      <PageHeader title={profile?.role === 'therapist' ? 'My Leaves' : 'My Leave'} subtitle="Balances and requests"
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => { setTypeId(types.data?.[0]?.id ?? ''); setOpen(true) }}>Request leave</Button>} />

      <Loadable state={balances}>
        {(rows) => (
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            {rows.map((b) => (
              <Card key={b.leave_type_id} className="p-4">
                <div className="text-[13px] font-semibold text-muted">{b.name}</div>
                <div className="tabular mt-1 font-display text-[34px] font-semibold leading-none">{b.remaining}<span className="ml-1 text-base text-muted">days left</span></div>
                <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-brand" style={{ width: `${b.entitled ? Math.min(100, (b.used / b.entitled) * 100) : 0}%` }} /></div>
                <div className="mt-1.5 text-xs text-muted">{b.used} used of {b.entitled}{b.pending ? ` · ${b.pending} waiting` : ''}</div>
              </Card>
            ))}
          </div>
        )}
      </Loadable>

      <h2 className="mb-2 text-2xl font-semibold">My requests</h2>
      <Loadable state={reqs}>
        {(list) => list.length === 0 ? <Card><Empty icon={<CalendarOff className="h-8 w-8" />} title="No leave requests yet" hint="Tap “Request leave” to send one to your manager." /></Card> : (
          <div className="space-y-2">
            {list.map((r) => (
              <Card key={r.id} className="flex flex-wrap items-center gap-3 p-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2"><span className="font-semibold">{r.leave_type}</span><Badge color={LEAVE_COLOR[r.status]} dot>{titleCase(r.status)}</Badge></div>
                  <div className="text-sm">{prettyDate(r.start_date, { year: true })}{r.end_date !== r.start_date ? ` to ${prettyDate(r.end_date, { year: true })}` : ''} · {r.days} day{r.days === 1 ? '' : 's'}</div>
                  {r.reason && <div className="text-sm text-muted">“{r.reason}”</div>}
                  {r.decision_note && <div className="mt-1 text-sm"><span className="font-semibold">Manager: </span>{r.decision_note}</div>}
                </div>
                {(r.status === 'pending' || (r.status === 'approved' && r.start_date > today)) && <Button size="sm" onClick={() => void cancel(r.id, r.status === 'approved')}>Cancel</Button>}
              </Card>
            ))}
          </div>
        )}
      </Loadable>

      <Modal open={open} onClose={() => setOpen(false)} title="Request leave"
        footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button><ActionButton variant="primary" onAction={submit} done="Request sent to your manager">Send request</ActionButton></>}>
        <div className="space-y-3">
          <Field label="Type of leave" hint={type ? `${type.is_paid ? 'Paid' : 'Unpaid'}${type.default_days != null ? ` · ${balances.data?.find((b) => b.leave_type_id === type.id)?.remaining ?? type.default_days} days left` : ''}` : undefined}>
            <select className="input" value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              {(types.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="First day"><input type="date" className="input" value={start} min={addDays(today, -7)} onChange={(e) => { setStart(e.target.value); if (e.target.value > end) setEnd(e.target.value) }} /></Field>
            <Field label="Last day"><input type="date" className="input" value={end} min={start} onChange={(e) => setEnd(e.target.value)} /></Field>
          </div>
          <Field label="Reason"><textarea className="input" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
          <Field label={`Supporting document ${type?.requires_document ? '(recommended for this type)' : '(optional)'}`} hint="PDF or photo, up to 5 MB. Only you and your manager can open it.">
            <label className="input flex cursor-pointer items-center gap-2 text-sm text-muted">
              <FileUp className="h-4 w-4 shrink-0" /><span className="truncate">{file ? file.name : 'Choose a file…'}</span>
              <input type="file" className="sr-only" accept="application/pdf,image/jpeg,image/png,image/webp" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
            </label>
          </Field>
          <p className="text-xs text-muted">Only your working days are counted. Your manager sees your balance, any bookings you already have on those dates and the team's staffing before deciding.</p>
        </div>
      </Modal>
    </>
  )
}
