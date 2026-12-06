// Customer care pieces for the front desk: care note editor, feedback list,
// waiting list, duplicate finder, and the group booking form.
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, GitMerge, HeartPulse, MessageSquare, Plus, Star, Trash2, UserPlus, Users } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useLoad, useRealtime } from '../lib/hooks'
import { hhmm, prettyDate, prettyDateTime, timeAgo, timeInTz, todayIn } from '../lib/format'
import type { Branch, Customer } from '../lib/types'
import { ActionButton, Avatar, Badge, Button, Card, Empty, ErrorNote, Field, Loadable, Modal, Spinner, cx, useAsk, useToast } from './ui'
import { CustomerPicker } from './InvoiceModal'

export function Stars({ value, size = 16, onPick }: { value: number; size?: number; onPick?: (n: number) => void }) {
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const icon = <Star style={{ width: size, height: size }} className={n <= value ? 'fill-accent text-accent' : 'text-line'} />
        return onPick
          ? <button key={n} type="button" className="p-1" aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => onPick(n)}>{icon}</button>
          : <span key={n}>{icon}</span>
      })}
    </span>
  )
}

/** Care note inside the customer edit form (front desk) or the customer's profile (self). */
export function CareNoteEditor({ customerId, self }: { customerId: string | null; self?: boolean }) {
  const toast = useToast()
  const cur = useLoad(() => (customerId ? api.careNote(customerId) : Promise.resolve(null)), [customerId])
  const [note, setNote] = useState('')
  const [consent, setConsent] = useState(false)
  const [share, setShare] = useState(true)
  useEffect(() => { setNote(cur.data?.note ?? ''); setConsent(!!cur.data); setShare(cur.data?.share_with_therapist ?? true) }, [cur.data])
  if (!customerId) return null
  return (
    <div className="rounded-xl border border-line p-3">
      <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><HeartPulse className="h-4 w-4 text-brand" />{self ? 'My comfort and health notes' : 'Care note (private)'}</div>
      <p className="mb-2 text-xs text-muted">{self ? 'Allergies, injuries, pregnancy or how you like your massage. Only the spa team and your therapist (on the day) can see it.' : 'Allergies, injuries, pressure. Kept only with the customer\'s permission. The therapist sees it only on the day of their session.'}</p>
      <textarea className="input" maxLength={1000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. allergic to nut oils" />
      <div className="mt-2 space-y-1.5 text-sm">
        {!self && <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />The customer agreed that I keep this note</label>}
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={share} onChange={(e) => setShare(e.target.checked)} />Share with the therapist for their sessions</label>
      </div>
      <div className="mt-2 flex justify-end gap-2">
        {cur.data && <ActionButton size="sm" variant="ghost" icon={<Trash2 className="h-4 w-4" />} done="Note removed" onAction={async () => { await api.saveCareNote(customerId, '', true, share); await cur.reload(true) }}>Remove</ActionButton>}
        <ActionButton size="sm" variant="primary" disabled={!note.trim()} onAction={async () => { await api.saveCareNote(customerId, note, self || consent, share); toast.ok('Note saved'); await cur.reload(true) }}>Save note</ActionButton>
      </div>
    </div>
  )
}

export function FeedbackPanel() {
  const { profile, branch } = useAuth()
  const mgr = isManager(profile?.role)
  const ask = useAsk()
  const toast = useToast()
  const list = useLoad(() => api.feedback(profile?.role === 'owner' ? branch?.id : null), [branch?.id])
  const ratings = useLoad(() => api.ratings(branch?.id), [branch?.id])
  useRealtime(['feedback'], () => { void list.reload(true); void ratings.reload(true) })
  const [filter, setFilter] = useState<'all' | 'low'>('all')
  const reply = async (id: string) => {
    const r = await ask({ title: 'Reply to this guest', confirm: 'Send reply', input: { label: 'Your reply (the guest sees it)', required: true } })
    if (typeof r !== 'string') return
    try { await api.replyFeedback(id, r); toast.ok('Reply sent'); await list.reload(true) } catch (e) { toast.error(e) }
  }
  return (
    <div className="grid gap-4 lg:grid-cols-[1fr_2fr]">
      <Card className="p-4">
        <h2 className="mb-3 text-2xl font-semibold">Therapist ratings</h2>
        <Loadable state={ratings}>
          {(rows) => (
            <ul className="space-y-2.5">
              {rows.map((r) => (
                <li key={r.therapist_id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate font-medium">{r.therapist_name}</span>
                  {r.ratings ? <span className="flex items-center gap-2"><Stars value={Math.round(r.average ?? 0)} size={13} /><span className="tabular w-16 text-right text-muted">{r.average?.toFixed(1)} · {r.ratings}</span></span>
                    : <span className="text-xs text-muted">no ratings yet</span>}
                </li>
              ))}
            </ul>
          )}
        </Loadable>
      </Card>
      <div>
        <div className="mb-2 flex gap-1.5">
          {(['all', 'low'] as const).map((k) => <button key={k} onClick={() => setFilter(k)} className={cx('chip min-h-[34px] border', filter === k ? 'border-brand bg-brand text-brand-ink' : 'border-line')}>{k === 'all' ? 'All feedback' : '1–3 stars'}</button>)}
        </div>
        <Loadable state={list}>
          {(rows) => {
            const f = rows.filter((r) => filter === 'all' || r.rating <= 3)
            return f.length === 0 ? <Card><Empty icon={<MessageSquare className="h-8 w-8" />} title="No feedback yet" hint="Guests can rate a visit from their bookings, up to 30 days after." /></Card> : (
              <div className="space-y-2">
                {f.slice(0, 80).map((r) => (
                  <Card key={r.id} className={cx('p-3.5', r.rating <= 2 && 'border-danger/40')}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2"><Stars value={r.rating} /><span className="text-sm font-semibold">{r.customer_name}</span></div>
                      <span className="text-xs text-muted">{timeAgo(r.created_at)}</span>
                    </div>
                    <div className="mt-0.5 text-xs text-muted">{r.service_name} · {r.therapist_name} · {r.branch_name}</div>
                    {r.comment && <p className="mt-1.5 text-sm">“{r.comment}”</p>}
                    {r.reply ? <p className="mt-2 rounded-lg bg-raised px-3 py-2 text-sm"><span className="font-semibold">Reply: </span>{r.reply}</p>
                      : mgr && <div className="mt-2 flex justify-end"><Button size="sm" variant="ghost" onClick={() => void reply(r.id)}>Reply</Button></div>}
                  </Card>
                ))}
              </div>
            )
          }}
        </Loadable>
      </div>
    </div>
  )
}

export function WaitlistPanel() {
  const { branch } = useAuth()
  const toast = useToast()
  const nav = useNavigate()
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const list = useLoad(() => api.waitlist(branch?.id), [branch?.id])
  useRealtime(['waitlist', 'appointments'], () => void list.reload(true))
  const [add, setAdd] = useState(false)
  const set = async (id: string, s: string) => { try { await api.setWaitStatus(id, s); await list.reload(true) } catch (e) { toast.error(e) } }
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-2">
        <p className="text-sm text-muted">Guests who want a time that is full. When a booking that day is cancelled, they and the front desk are told.</p>
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdd(true)}>Add to waiting list</Button>
      </div>
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty title="Nobody is waiting" /></Card> : (
          <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((w) => (
              <Card key={w.id} className={cx('p-3.5', w.status === 'offered' && 'border-ok/60')}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0"><div className="truncate font-semibold">{w.customer_name}</div><div className="text-xs text-muted">{w.customer_phone}</div></div>
                  <Badge color={w.status === 'offered' ? '--ok' : w.status === 'waiting' ? '--warn' : '--st-off_duty'}>{w.status === 'offered' ? 'Slot free!' : w.status}</Badge>
                </div>
                <div className="mt-1.5 text-sm">{w.service_name}</div>
                <div className="text-xs text-muted">{prettyDate(w.wanted_date, { long: true })}{w.time_from ? ` · ${hhmm(w.time_from)}–${hhmm(w.time_to)}` : ' · any time'}{w.therapist_name ? ` · ${w.therapist_name}` : ''}</div>
                {w.note && <p className="mt-1 text-xs text-muted">{w.note}</p>}
                {(w.status === 'waiting' || w.status === 'offered') && (
                  <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                    <Button size="sm" variant="ghost" onClick={() => void set(w.id, 'cancelled')}>Remove</Button>
                    <Button size="sm" variant="ghost" onClick={() => void set(w.id, 'booked')}>Mark booked</Button>
                    <Button size="sm" icon={<CalendarPlus className="h-3.5 w-3.5" />} onClick={() => nav(`/appointments?view=day&date=${w.wanted_date}`)}>Find a time</Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        )}
      </Loadable>
      {add && branch && <AddWait branch={branch} tz={tz} onClose={() => setAdd(false)} onDone={() => void list.reload(true)} />}
    </>
  )
}

function AddWait({ branch, tz, onClose, onDone }: { branch: Branch; tz: string; onClose: () => void; onDone: () => void }) {
  const [c, setC] = useState<{ id: string; full_name: string } | null>(null)
  const [f, setF] = useState({ service: '', date: todayIn(tz), from: '', to: '', note: '' })
  const services = useLoad(() => api.services(), [])
  return (
    <Modal open onClose={onClose} title="Add to waiting list"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <ActionButton variant="primary" disabled={!c || !f.service} done="Added to the waiting list" onAction={async () => {
          await api.joinWaitlist({ branchId: branch.id, serviceId: f.service, date: f.date, from: f.from || null, to: f.to || null, note: f.note || null, customerId: c!.id })
          onDone(); onClose()
        }}>Add</ActionButton></>}>
      <div className="space-y-3">
        {c ? <div className="flex items-center justify-between rounded-xl border border-line p-2.5"><span className="font-semibold">{c.full_name}</span><Button size="sm" variant="ghost" onClick={() => setC(null)}>Change</Button></div>
          : <CustomerPicker onPick={(x) => x && setC(x)} />}
        <Field label="Treatment">
          <select className="input" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}>
            <option value="">Choose…</option>{(services.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-3 gap-2">
          <Field label="Day"><input type="date" className="input" min={todayIn(tz)} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
          <Field label="From (optional)"><input type="time" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="Until"><input type="time" className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        </div>
        <Field label="Note"><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

export function DuplicatesPanel({ onMerged }: { onMerged: () => void }) {
  const ask = useAsk()
  const toast = useToast()
  const list = useLoad(() => api.duplicates(), [])
  const merge = async (keep: string, keepName: string, remove: string, removeName: string) => {
    const ok = await ask({ title: `Merge into ${keepName}?`, confirm: 'Merge', danger: true,
      body: <>Bookings, invoices, packages, points and notes of <b>{removeName}</b> move to <b>{keepName}</b>. Then {removeName}'s record is removed. This cannot be undone.</> })
    if (!ok) return
    try { const r = await api.mergeCustomers(keep, remove); toast.ok(`Merged. ${r.appointments_moved} booking(s) moved.`); await list.reload(true); onMerged() } catch (e) { toast.error(e) }
  }
  return (
    <Loadable state={list}>
      {(rows) => rows.length === 0 ? <Card><Empty icon={<Users className="h-8 w-8" />} title="No likely duplicates" hint="Records with the same phone, email or name show here." /></Card> : (
        <div className="space-y-2">
          {rows.map((p) => (
            <Card key={p.a_id + p.b_id} className="p-3.5">
              <div className="mb-2 flex items-center gap-2"><GitMerge className="h-4 w-4 text-brand" /><Badge color="--warn">{p.reason}</Badge></div>
              <div className="grid gap-2 md:grid-cols-2">
                {[['a', p.a_id, p.a_name, p.a_phone, p.a_email, p.a_visits, p.a_online, p.b_id, p.b_name] as const, ['b', p.b_id, p.b_name, p.b_phone, p.b_email, p.b_visits, p.b_online, p.a_id, p.a_name] as const].map(([k, id, name, phone, email, visits, online, otherId, otherName]) => (
                  <div key={k} className="flex items-center gap-3 rounded-xl border border-line p-2.5">
                    <Avatar name={name} size={36} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{name}{online && <Badge color="--info" className="ml-2">online</Badge>}</div>
                      <div className="truncate text-xs text-muted">{phone ?? 'no phone'} · {email ?? 'no email'} · {visits} visits</div>
                    </div>
                    <Button size="sm" onClick={() => void merge(id, name, otherId, otherName)}>Keep this</Button>
                  </div>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </Loadable>
  )
}

/** Several guests, same treatment, same time (one invoice for the group). */
export function GroupBookingModal({ branch, onClose, onBooked }: { branch: Branch; onClose: () => void; onBooked: () => void }) {
  const toast = useToast()
  const tz = branch.timezone
  const [guests, setGuests] = useState<{ id: string; full_name: string }[]>([])
  const [picking, setPicking] = useState(true)
  const [newName, setNewName] = useState('')
  const [service, setService] = useState('')
  const [date, setDate] = useState(todayIn(tz))
  const [slot, setSlot] = useState('')
  const [notes, setNotes] = useState('')
  const services = useLoad(async () => (await api.services()).filter((s) => s.therapists_required === 1), [])
  const slots = useLoad(() => (service ? api.slots(branch.id, service, date) : Promise.resolve([])), [service, date])
  useEffect(() => setSlot(''), [service, date])
  const enough = (slots.data ?? []).filter((s) => s.free_therapists >= Math.max(2, guests.length))

  const addWalkIn = async () => {
    if (!newName.trim()) return
    try { const c = await api.saveCustomer(null, { full_name: newName.trim(), home_branch_id: branch.id } as Partial<Customer>); setGuests([...guests, c]); setNewName('') } catch (e) { toast.error(e) }
  }
  const book = async () => {
    const r = await api.bookGroup(branch.id, service, slot, guests.map((g) => g.id), notes.trim() || null)
    toast.ok(`Group booked: ${r.bookings.map((b) => b.therapist_name).join(', ')}`)
    onBooked(); onClose()
  }
  return (
    <Modal open onClose={onClose} wide title="Group booking" subtitle={`${branch.name} · everyone at the same time, each with their own therapist`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>
        <ActionButton variant="primary" disabled={guests.length < 2 || !slot} onAction={book}>Book {guests.length} guests</ActionButton></>}>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-2">
          <span className="label">Guests ({guests.length}/8)</span>
          {guests.map((g, i) => (
            <div key={g.id} className="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-sm">
              <span><span className="mr-2 text-muted">{i + 1}.</span>{g.full_name}</span>
              <button className="text-xs font-semibold text-muted hover:text-danger" onClick={() => setGuests(guests.filter((x) => x.id !== g.id))}>Remove</button>
            </div>
          ))}
          {guests.length < 8 && (picking ? <CustomerPicker onPick={(c) => { if (c && !guests.some((g) => g.id === c.id)) setGuests([...guests, c]) }} onCancel={() => setPicking(false)} />
            : <Button size="sm" icon={<Plus className="h-4 w-4" />} onClick={() => setPicking(true)}>Find a customer</Button>)}
          {guests.length < 8 && (
            <div className="flex gap-2">
              <input className="input" placeholder="Or a new guest's name" value={newName} onChange={(e) => setNewName(e.target.value)} />
              <Button icon={<UserPlus className="h-4 w-4" />} disabled={!newName.trim()} onClick={() => void addWalkIn()}>Add</Button>
            </div>
          )}
        </div>
        <div className="space-y-3">
          <Field label="Treatment (same for everyone)">
            <select className="input" value={service} onChange={(e) => setService(e.target.value)}>
              <option value="">Choose…</option>{(services.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
          <Field label="Day"><input type="date" className="input" min={todayIn(tz)} value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {service && (
            <div>
              <span className="label">Times with {Math.max(2, guests.length)}+ therapists free</span>
              {slots.error ? <ErrorNote error={slots.error} /> : slots.loading ? <Spinner /> : enough.length === 0 ? <p className="text-sm text-muted">No time that day has enough free therapists. Try another day.</p> : (
                <div className="grid grid-cols-4 gap-1.5">
                  {enough.map((s) => (
                    <button key={s.slot} onClick={() => setSlot(s.slot)} aria-pressed={slot === s.slot}
                      className={cx('tabular min-h-[42px] rounded-lg border text-sm font-semibold', slot === s.slot ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>
                      {timeInTz(s.slot, tz)}<span className="block text-[10px] font-normal opacity-75">{s.free_therapists} free</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          <Field label="Note (optional)"><input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. birthday group" /></Field>
          {slot && <p className="text-xs text-muted">{prettyDateTime(slot, tz)}. If anyone cannot be booked, nobody is booked. The group is billed on one invoice.</p>}
        </div>
      </div>
    </Modal>
  )
}
