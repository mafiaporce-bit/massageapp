import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { CalendarCheck, Check, Clock, MapPin, Sparkles, Users } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad } from '../../lib/hooks'
import { addDays, dayName, duration, money, prettyDate, prettyDateTime, timeInTz, todayIn, weekdayOf } from '../../lib/format'
import { specLabel } from '../../lib/constants'
import { Avatar, Badge, Button, Card, Empty, ErrorNote, Field, Loadable, PageHeader, Spinner, cx, useToast, ActionButton } from '../../components/ui'
import { SpaArt, artFor } from '../../components/brand'

export default function CustomerBook() {
  const { branches, branch, setBranchId, currency, settings, profile } = useAuth()
  const nav = useNavigate()
  const toast = useToast()
  const active = branches.filter((b) => b.is_active)
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)

  const [params] = useSearchParams()
  const [serviceId, setServiceId] = useState(params.get('service') ?? '')
  const [therapistId, setTherapistId] = useState('')
  const [date, setDate] = useState(today)
  const [slot, setSlot] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ when: string; therapist: string; service: string; branch: string } | null>(null)
  const stepRef = useRef<HTMLDivElement>(null)

  const services = useLoad(() => api.services(), [])
  const therapists = useLoad(() => (branch ? api.therapists(branch.id) : Promise.resolve([])), [branch?.id])
  const service = services.data?.find((s) => s.id === serviceId)
  const qualified = useMemo(() => (therapists.data ?? []).filter((t) => !service?.required_specialization || t.specializations.includes(service.required_specialization)), [therapists.data, service])
  const slots = useLoad(() => (branch && serviceId ? api.slots(branch.id, serviceId, date, therapistId || null) : Promise.resolve([])), [branch?.id, serviceId, date, therapistId])

  useEffect(() => { setSlot('') }, [branch?.id, serviceId, date, therapistId])
  useEffect(() => { if (therapistId && !qualified.some((t) => t.id === therapistId)) setTherapistId('') }, [qualified]) // eslint-disable-line
  useEffect(() => { if (serviceId) stepRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, [serviceId])

  const confirm = async () => {
    if (!branch || !service || !slot) return
    setBusy(true)
    try {
      const r = await api.book({ branchId: branch.id, customerId: null, serviceId: service.id, startsAt: slot, therapistId: therapistId || null, notes: notes || null })
      setDone({ when: prettyDateTime(r.starts_at, tz), therapist: r.therapist_name, service: service.name, branch: branch.name })
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } catch (e) { toast.error(e); void slots.reload(true) } finally { setBusy(false) }
  }

  if (done) {
    return (
      <div className="mx-auto max-w-md pt-6">
        <Card className="p-6 text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-full text-ok" style={{ background: 'rgb(var(--ok) / 0.14)' }}><Check className="h-7 w-7" /></div>
          <h1 className="text-3xl font-semibold">Booking confirmed</h1>
          <p className="mt-1 text-sm text-muted">We look forward to seeing you, {profile?.full_name.split(' ')[0]}.</p>
          <div className="hairline my-4" />
          <dl className="space-y-2 text-left text-sm">
            <div className="flex justify-between gap-3"><dt className="text-muted">Treatment</dt><dd className="text-right font-semibold">{done.service}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">When</dt><dd className="text-right font-semibold">{done.when}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Therapist</dt><dd className="text-right font-semibold">{done.therapist}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted">Where</dt><dd className="text-right font-semibold">{done.branch}</dd></div>
          </dl>
          <p className="mt-4 text-xs text-muted">You can change or cancel up to {Number(settings.cancellation_hours ?? 4)} hours before your appointment.</p>
          <div className="mt-5 grid gap-2">
            <Button variant="primary" icon={<CalendarCheck className="h-4 w-4" />} onClick={() => nav('/c/bookings')}>View my bookings</Button>
            <Button onClick={() => { setDone(null); setServiceId(''); setSlot(''); setNotes('') }}>Book another</Button>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <>
      <PageHeader title="Treatments" subtitle="Choose a treatment, then pick a time that suits you" />

      {active.length > 1 && (
        <div className="mb-4">
          <span className="label">Branch</span>
          <div className="flex flex-wrap gap-2">
            {active.map((b) => (
              <button key={b.id} onClick={() => setBranchId(b.id)} aria-pressed={branch?.id === b.id}
                className={cx('flex min-h-[44px] items-center gap-2 rounded-full border px-4 text-sm font-semibold transition', branch?.id === b.id ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>
                <MapPin className="h-4 w-4" />{b.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <Loadable state={services}>
        {(list) => list.length === 0 ? <Card><Empty title="No treatments available right now" /></Card> : (
          <div className="space-y-5">
            {[...new Set(list.map((s) => s.category))].map((cat) => (
              <section key={cat}>
                <h2 className="mb-2 text-2xl font-semibold">{cat}</h2>
                <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {list.filter((s) => s.category === cat).map((s) => (
                    <button key={s.id} onClick={() => setServiceId(s.id)} aria-pressed={serviceId === s.id}
                      className={cx('card flex flex-col overflow-hidden text-left transition hover:border-brand/70', serviceId === s.id && 'border-brand ring-2 ring-brand/30')}>
                      <SpaArt kind={artFor(s)} src={s.image_url} alt={s.name} className="aspect-[16/7] w-full" />
                      <div className="flex flex-1 flex-col p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="font-display text-[22px] font-medium leading-tight">{s.name.split(' · ')[0]}</div>
                        <div className="shrink-0 font-semibold text-brand">{money(s.price, currency)}</div>
                      </div>
                      <p className="mt-1 flex-1 text-sm text-muted">{s.description}</p>
                      <div className="mt-2.5 flex flex-wrap gap-1.5">
                        <Badge><Clock className="h-3 w-3" />{duration(s.duration_min)}</Badge>
                        {s.therapists_required === 2 && <Badge color="--info"><Users className="h-3 w-3" />For two</Badge>}
                      </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </Loadable>

      {service && branch && (
        <div ref={stepRef} className="mt-6 scroll-mt-20">
          <Card className="p-4 md:p-5">
            <div className="mb-4 flex items-center gap-2 text-brand"><Sparkles className="h-4 w-4" /><span className="text-sm font-semibold uppercase tracking-wider">{service.name}</span></div>

            <span className="label">Therapist</span>
            <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
              <button onClick={() => setTherapistId('')} aria-pressed={!therapistId}
                className={cx('flex min-h-[64px] w-[130px] shrink-0 flex-col items-center justify-center rounded-xl border px-2 text-center text-sm transition', !therapistId ? 'border-brand bg-brand/10' : 'border-line')}>
                <span className="font-semibold">No preference</span><span className="text-xs text-muted">First available</span>
              </button>
              {qualified.map((t) => (
                <button key={t.id} onClick={() => setTherapistId(t.id)} aria-pressed={therapistId === t.id}
                  className={cx('flex min-h-[64px] w-[150px] shrink-0 items-center gap-2 rounded-xl border px-2.5 text-left text-sm transition', therapistId === t.id ? 'border-brand bg-brand/10' : 'border-line')}>
                  <Avatar name={t.display_name} src={t.photo_url} size={36} />
                  <span className="min-w-0 leading-tight"><span className="block truncate font-semibold">{t.display_name}</span><span className="block truncate text-xs text-muted">{t.specializations.slice(0, 2).map(specLabel).join(', ')}</span></span>
                </button>
              ))}
            </div>

            <span className="label">Date</span>
            <div className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
              {Array.from({ length: 21 }, (_, i) => addDays(today, i)).map((d) => (
                <button key={d} onClick={() => setDate(d)} aria-pressed={date === d} aria-label={prettyDate(d, { long: true })}
                  className={cx('flex h-[62px] w-[54px] shrink-0 flex-col items-center justify-center rounded-xl border leading-tight transition', date === d ? 'border-brand bg-brand text-brand-ink' : 'border-line')}>
                  <span className="text-[11px] font-semibold uppercase">{d === today ? 'Today' : dayName(weekdayOf(d))}</span>
                  <span className="font-display text-2xl font-semibold">{Number(d.slice(8))}</span>
                </button>
              ))}
            </div>

            <span className="label">Time · {prettyDate(date, { long: true })}</span>
            {slots.error ? <ErrorNote error={slots.error} onRetry={() => void slots.reload()} />
              : slots.loading ? <Spinner label="Finding free times…" />
              : (slots.data ?? []).length === 0 ? (
                <div className="rounded-xl border border-line px-3 py-3 text-sm text-muted">
                  No free times that day{therapistId ? ' with this therapist' : ''}. Please try another date{therapistId ? ' or choose “No preference”' : ''}.
                  <div className="mt-2"><ActionButton size="sm" done="You are on the waiting list. I will tell you if a time opens up." onAction={() => api.joinWaitlist({ branchId: branch!.id, serviceId, date, therapistId: therapistId || null })}>Join the waiting list for this day</ActionButton></div>
                </div>
              )
              : (
                <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-8">
                  {slots.data!.map((s) => (
                    <button key={s.slot} onClick={() => setSlot(s.slot)} aria-pressed={slot === s.slot}
                      className={cx('tabular min-h-[44px] rounded-lg border text-sm font-semibold transition', slot === s.slot ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>{timeInTz(s.slot, tz)}</button>
                  ))}
                </div>
              )}

            {slot && (
              <div className="mt-4 animate-rise">
                <Field label="Anything we should know? (optional)"><textarea className="input" value={notes} maxLength={300} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. light pressure, focus on lower back" /></Field>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand/40 p-3.5" style={{ background: 'rgb(var(--brand) / 0.07)' }}>
                  <div className="text-sm leading-snug">
                    <div className="font-semibold">{service.name}</div>
                    <div className="text-muted">{prettyDate(date, { long: true })} at {timeInTz(slot, tz)} · {branch.name}</div>
                    <div className="text-muted">{therapistId ? qualified.find((t) => t.id === therapistId)?.display_name : 'First available therapist'} · <span className="font-semibold text-brand">{money(service.price, currency)}</span> · pay at the spa</div>
                  </div>
                  <Button variant="primary" busy={busy} onClick={() => void confirm()}>Confirm booking</Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}
    </>
  )
}
