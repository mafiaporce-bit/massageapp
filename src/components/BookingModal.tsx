// Front-desk booking form: customer → service → date → therapist → time.
// Only offers times the database says are really free, and the database
// checks everything again when the booking is saved.
import { useEffect, useMemo, useState } from 'react'
import { Check, Search, Star, UserPlus, X } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useDebounced, useLoad } from '../lib/hooks'
import { addDays, dateInTz, duration, money, prettyDate, timeInTz, todayIn, zonedToUtc } from '../lib/format'
import { SOURCES, specLabel } from '../lib/constants'
import type { Branch, Customer, Service } from '../lib/types'
import { Badge, Button, ErrorNote, Field, Modal, Spinner, cx, useToast } from './ui'

export interface BookingInitial { date?: string; time?: string; therapistId?: string; customer?: Customer | null; source?: string }

export function BookingModal({ open, onClose, branch, initial, onBooked }: {
  open: boolean; onClose: () => void; branch: Branch; initial?: BookingInitial; onBooked: () => void
}) {
  const { currency } = useAuth()
  const toast = useToast()
  const tz = branch.timezone

  const [customer, setCustomer] = useState<Customer | null>(null)
  const [search, setSearch] = useState('')
  const [adding, setAdding] = useState(false)
  const [newName, setNewName] = useState('')
  const [newPhone, setNewPhone] = useState('')
  const [serviceId, setServiceId] = useState('')
  const [date, setDate] = useState(todayIn(tz))
  const [therapistId, setTherapistId] = useState('')
  const [secondId, setSecondId] = useState('')
  const [slot, setSlot] = useState('')
  const [source, setSource] = useState('reception')
  const [notes, setNotes] = useState('')
  const [weeks, setWeeks] = useState(1)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: string[]; failed: string[]; warnings: string[] } | null>(null)

  // reset each time the form opens
  useEffect(() => {
    if (!open) return
    setCustomer(initial?.customer ?? null); setSearch(''); setAdding(false); setNewName(''); setNewPhone('')
    setServiceId(''); setDate(initial?.date ?? todayIn(tz)); setTherapistId(initial?.therapistId ?? ''); setSecondId('')
    setSlot(''); setSource(initial?.source ?? 'reception'); setNotes(''); setWeeks(1); setResult(null)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps

  const term = useDebounced(search, 250)
  const found = useLoad(() => (open && !customer && term.trim().length >= 2 ? api.customers(term, 8) : Promise.resolve([])), [term, open, customer?.id])
  const services = useLoad(() => (open ? api.services() : Promise.resolve([])), [open])
  const therapists = useLoad(() => (open ? api.therapists(branch.id) : Promise.resolve([])), [open, branch.id])
  const service = services.data?.find((s) => s.id === serviceId) as Service | undefined

  const qualified = useMemo(() => (therapists.data ?? []).filter((t) =>
    !service?.required_specialization || t.specializations.includes(service.required_specialization)), [therapists.data, service])

  // a therapist picked for one service may not do the next one
  useEffect(() => {
    if (therapistId && service && !qualified.some((t) => t.id === therapistId)) setTherapistId('')
    setSlot('')
  }, [serviceId]) // eslint-disable-line react-hooks/exhaustive-deps

  const slots = useLoad(
    () => (open && serviceId && date ? api.slots(branch.id, serviceId, date, therapistId || null) : Promise.resolve([])),
    [open, branch.id, serviceId, date, therapistId])
  useEffect(() => {
    // keep a pre-chosen time (from clicking the calendar) if it is free
    if (!slots.data) return
    if (slot && slots.data.some((s) => s.slot === slot)) return
    const want = initial?.time && date === (initial.date ?? date) ? slots.data.find((s) => timeInTz(s.slot, tz) === initial.time) : undefined
    setSlot(want?.slot ?? '')
  }, [slots.data]) // eslint-disable-line react-hooks/exhaustive-deps

  const recs = useLoad(
    () => (open && serviceId && slot ? api.recommend(branch.id, serviceId, slot, customer?.id ?? null) : Promise.resolve([])),
    [open, serviceId, slot, customer?.id])

  const addCustomer = async () => {
    if (newName.trim().length < 2) return toast.error('Enter the customer\'s name')
    setBusy(true)
    try {
      const c = await api.saveCustomer(null, { full_name: newName.trim(), phone: newPhone.trim() || null, home_branch_id: branch.id })
      setCustomer(c); setAdding(false)
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  const submit = async () => {
    if (!customer || !service || !slot) return
    setBusy(true)
    const ok: string[] = [], failed: string[] = [], warnings: string[] = []
    const time = timeInTz(slot, tz)
    const day0 = dateInTz(slot, tz)
    const recurrenceId = weeks > 1 ? crypto.randomUUID() : null
    for (let i = 0; i < weeks; i++) {
      const d = addDays(day0, i * 7)
      try {
        const r = await api.book({
          branchId: branch.id, customerId: customer.id, serviceId: service.id, startsAt: zonedToUtc(d, time, tz).toISOString(),
          therapistId: therapistId || null, secondTherapistId: secondId || null, source, notes: notes || null, recurrenceId,
        })
        ok.push(`${prettyDate(d)} ${time} · ${r.therapist_name}`)
        warnings.push(...(r.warnings ?? []))
      } catch (e) {
        failed.push(`${prettyDate(d)} ${time}: ${e instanceof Error ? e.message : String(e)}`)
      }
    }
    setBusy(false)
    if (ok.length) onBooked()
    if (weeks === 1 && ok.length && !warnings.length) { toast.ok(`Booked: ${ok[0]}`); onClose(); return }
    if (weeks === 1 && failed.length) { toast.error(failed[0].split(': ').slice(1).join(': ')); void slots.reload(true); return }
    setResult({ ok, failed, warnings: [...new Set(warnings)] })
  }

  if (result) {
    return (
      <Modal open={open} onClose={onClose} title="Booking summary" footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        {result.ok.length > 0 && (
          <div className="mb-3">
            <p className="mb-1.5 text-sm font-semibold text-ok">Booked ({result.ok.length})</p>
            <ul className="space-y-1 text-sm">{result.ok.map((x) => <li key={x} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" />{x}</li>)}</ul>
          </div>
        )}
        {result.failed.length > 0 && (
          <div className="mb-3">
            <p className="mb-1.5 text-sm font-semibold text-danger">Not booked ({result.failed.length})</p>
            <ul className="space-y-1 text-sm">{result.failed.map((x) => <li key={x} className="flex gap-2"><X className="mt-0.5 h-4 w-4 shrink-0 text-danger" />{x}</li>)}</ul>
          </div>
        )}
        {result.warnings.map((w) => <p key={w} className="mt-2 rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-sm text-warn">{w}</p>)}
      </Modal>
    )
  }

  const two = service?.therapists_required === 2
  return (
    <Modal open={open} onClose={onClose} title="New booking" subtitle={branch.name} wide
      footer={<>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="primary" busy={busy} disabled={!customer || !service || !slot} onClick={() => void submit()}>
          {weeks > 1 ? `Book ${weeks} visits` : 'Confirm booking'}
        </Button>
      </>}>
      <div className="grid gap-4 md:grid-cols-2">
        {/* customer */}
        <div className="md:col-span-2">
          <span className="label">Customer</span>
          {customer ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-brand/40 px-3 py-2.5" style={{ background: 'rgb(var(--brand) / 0.07)' }}>
              <div className="min-w-0"><div className="truncate font-semibold">{customer.full_name}</div><div className="text-xs text-muted">{customer.phone ?? customer.email ?? 'No contact details'}</div></div>
              <Button size="sm" variant="ghost" onClick={() => setCustomer(null)}>Change</Button>
            </div>
          ) : adding ? (
            <div className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[1fr_1fr_auto]">
              <input className="input" placeholder="Full name" value={newName} autoFocus onChange={(e) => setNewName(e.target.value)} />
              <input className="input" placeholder="Mobile number" inputMode="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
              <div className="flex gap-2"><Button variant="primary" busy={busy} onClick={() => void addCustomer()}>Save</Button><Button variant="ghost" onClick={() => setAdding(false)}>Back</Button></div>
            </div>
          ) : (
            <>
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input className="input !pl-9" placeholder="Search name or phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
                </div>
                <Button icon={<UserPlus className="h-4 w-4" />} onClick={() => { setAdding(true); setNewName(search) }}>New</Button>
              </div>
              {term.trim().length >= 2 && (
                <div className="mt-2 overflow-hidden rounded-xl border border-line">
                  {found.loading ? <div className="px-3 py-2.5 text-sm text-muted">Searching…</div>
                    : (found.data ?? []).length === 0 ? <div className="px-3 py-2.5 text-sm text-muted">No customer found. Tap “New” to add them.</div>
                    : found.data!.map((c) => (
                      <button key={c.id} onClick={() => setCustomer(c)} className="flex w-full items-center justify-between gap-3 border-b border-line/70 px-3 py-2.5 text-left last:border-b-0 hover:bg-raised">
                        <span className="truncate font-medium">{c.full_name}</span><span className="shrink-0 text-xs text-muted">{c.phone}</span>
                      </button>
                    ))}
                </div>
              )}
            </>
          )}
        </div>

        <Field label="Service" className="md:col-span-2">
          <select className="input" value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
            <option value="">Choose a service…</option>
            {[...new Set((services.data ?? []).map((s) => s.category))].map((cat) => (
              <optgroup key={cat} label={cat}>
                {services.data!.filter((s) => s.category === cat).map((s) => <option key={s.id} value={s.id}>{s.name} — {money(s.price, currency)}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>

        <Field label="Date"><input className="input" type="date" min={todayIn(tz)} value={date} onChange={(e) => { setDate(e.target.value); setSlot('') }} /></Field>
        <Field label={two ? 'First therapist' : 'Therapist'} hint={therapistId ? undefined : 'The system picks the best free therapist'}>
          <select className="input" value={therapistId} onChange={(e) => { setTherapistId(e.target.value); setSlot('') }}>
            <option value="">Best available (recommended)</option>
            {qualified.map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}
          </select>
        </Field>
        {two && (
          <Field label="Second therapist" className="md:col-span-2" hint="Couples sessions need two therapists in one room">
            <select className="input" value={secondId} onChange={(e) => setSecondId(e.target.value)}>
              <option value="">Best available</option>
              {qualified.filter((t) => t.id !== therapistId).map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}
            </select>
          </Field>
        )}

        {/* times */}
        <div className="md:col-span-2">
          <span className="label">Time {service && <span className="font-normal">· {duration(service.duration_min)} + {service.buffer_min} min room preparation</span>}</span>
          {!serviceId ? <p className="text-sm text-muted">Choose a service to see free times.</p>
            : slots.error ? <ErrorNote error={slots.error} onRetry={() => void slots.reload()} />
            : slots.loading ? <Spinner label="Checking availability…" />
            : (slots.data ?? []).length === 0 ? (
              <p className="rounded-xl border border-line px-3 py-3 text-sm text-muted">
                No free time on {prettyDate(date)}{therapistId ? ' for this therapist' : ''}. Try another date{therapistId ? ' or “Best available”' : ''}.
              </p>
            ) : (
              <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 md:grid-cols-8">
                {slots.data!.map((s) => (
                  <button key={s.slot} onClick={() => setSlot(s.slot)} aria-pressed={slot === s.slot}
                    className={cx('tabular min-h-[42px] rounded-lg border text-sm font-semibold transition',
                      slot === s.slot ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>
                    {timeInTz(s.slot, tz)}
                  </button>
                ))}
              </div>
            )}
        </div>

        {/* smart assignment */}
        {slot && !therapistId && !two && (recs.data ?? []).length > 0 && (
          <div className="md:col-span-2">
            <span className="label">Suggested therapist for {timeInTz(slot, tz)} · tap to choose someone else</span>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {recs.data!.slice(0, 6).map((r, i) => (
                <button key={r.therapist_id} disabled={!r.available} onClick={() => setTherapistId(r.therapist_id)}
                  className={cx('flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm transition',
                    r.available ? 'border-line hover:border-brand' : 'cursor-not-allowed border-line/60 opacity-55',
                    i === 0 && r.available && 'border-brand/60')}>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 font-semibold">
                      <span className="truncate">{r.display_name}</span>
                      {i === 0 && r.available && <Badge color="--brand">Best match</Badge>}
                      {r.is_preferred && <Star className="h-3.5 w-3.5 fill-current text-brand" aria-label="Customer's preferred therapist" />}
                    </span>
                    <span className="block truncate text-xs text-muted">
                      {r.available ? `${duration(r.booked_minutes ?? 0)} booked that day · ${r.week_sessions ?? 0} sessions this week` : r.reason}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
        {service?.required_specialization && (
          <p className="text-xs text-muted md:col-span-2">Needs a therapist qualified in {specLabel(service.required_specialization)}.</p>
        )}

        <Field label="Booking type">
          <select className="input" value={source} onChange={(e) => setSource(e.target.value)}>
            {SOURCES.filter((s) => s.key !== 'online').map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Repeat weekly" hint={weeks > 1 ? `Same day and time for ${weeks} weeks` : 'One visit only'}>
          <select className="input" value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
            <option value={1}>Does not repeat</option>
            {[2, 3, 4, 6, 8, 12].map((n) => <option key={n} value={n}>{n} weeks</option>)}
          </select>
        </Field>
        <Field label="Notes for the therapist (optional)" className="md:col-span-2">
          <textarea className="input" value={notes} maxLength={500} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. focus on shoulders, light pressure" />
        </Field>
      </div>
    </Modal>
  )
}
