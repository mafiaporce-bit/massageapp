// Customer home, following the Séréna design: greeting, "Book a massage" banner,
// treatment cards and the next appointment.
import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CalendarDays, Check, ChevronRight, Clock } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import { dateInTz, dayName, duration, timeInTz, weekdayOf } from '../../lib/format'
import type { Appt, Service } from '../../lib/types'
import { Avatar, Badge, Card, Empty } from '../../components/ui'
import { Lotus, SpaArt, Wordmark, artFor } from '../../components/brand'

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening' }
/** "Swedish Massage · 60 min" → "Swedish" */
const shortName = (n: string) => n.split(' · ')[0].replace(/ Massage$/, '')

export default function CustomerHome() {
  const { settings, profile } = useAuth()
  const nav = useNavigate()
  const name = typeof settings.business_name === 'string' ? settings.business_name : 'Séréna'
  const tagline = typeof settings.tagline === 'string' ? settings.tagline : 'Massage & Wellness'

  const services = useLoad(() => api.services(), [])
  const appts = useLoad(() => api.appointments(new Date(Date.now() - 3 * 3600_000).toISOString(), new Date(Date.now() + 365 * 86400_000).toISOString()), [profile?.id])
  useRealtime(['appointments'], () => void appts.reload(true))

  // one card per treatment (the shortest version), in menu order
  const treatments = useMemo(() => {
    const seen = new Map<string, Service>()
    for (const s of services.data ?? []) {
      const k = shortName(s.name)
      if (!seen.has(k) || s.duration_min < seen.get(k)!.duration_min) seen.set(k, s)
    }
    // favourites first, like the design
    const order = ['swedish', 'deep_tissue', 'aromatherapy', 'hot_stone', 'thai', 'reflexology', 'sports', 'signature', 'express', 'prenatal', 'couples']
    return [...seen.values()].sort((a, b) => order.indexOf(artFor(a)) - order.indexOf(artFor(b)))
  }, [services.data])
  const next = (appts.data ?? []).find((a) => ['confirmed', 'checked_in', 'in_progress'].includes(a.status) && new Date(a.ends_at).getTime() > Date.now())

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-5 flex flex-col items-center md:hidden">
        <Lotus size={46} />
        <Wordmark name={name} tagline={tagline} size="md" />
      </div>

      <div className="mb-4 flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[17px] text-muted">{greeting()}{profile?.full_name ? `, ${profile.full_name.split(' ')[0]}` : ''}</p>
          <h1 className="text-[34px] font-semibold leading-[1.05] md:text-[44px]">Make time for yourself.</h1>
        </div>
        <button onClick={() => nav('/c/bookings')} aria-label="My bookings"
          className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-raised text-brand transition hover:brightness-95">
          <CalendarDays className="h-6 w-6" />
        </button>
      </div>

      {/* hero */}
      <SpaArt kind="room" alt="A calm massage room" className="mb-7 aspect-[16/10] w-full rounded-3xl shadow-card md:aspect-[21/8]">
        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, rgb(20 30 22 / 0.55) 0%, rgb(20 30 22 / 0.15) 55%, transparent 80%)' }} />
        <div className="absolute inset-0 flex flex-col justify-center gap-5 p-6 md:p-10">
          <h2 className="max-w-[12ch] text-[34px] font-medium leading-[1.02] text-[#fbf7ef] md:text-[52px]" style={{ textShadow: '0 2px 16px rgb(0 0 0 / .25)' }}>Your moment of calm</h2>
          <button onClick={() => nav('/c/book')} className="btn w-fit !bg-[#2e4a3a] !px-6 !text-[#fbf7ef] shadow-lg hover:!brightness-110">
            Book a massage <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </SpaArt>

      {/* treatments */}
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-[28px] font-semibold">Explore treatments</h2>
        <button onClick={() => nav('/c/book')} className="flex items-center gap-1 text-sm font-semibold text-ink/80 hover:text-brand">View all <ChevronRight className="h-4 w-4" /></button>
      </div>
      <div className="-mx-3 mb-7 flex snap-x gap-3 overflow-x-auto px-3 pb-2 md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0 lg:grid-cols-4">
        {services.data === undefined ? Array.from({ length: 3 }, (_, i) => <div key={i} className="h-[230px] w-[44%] shrink-0 animate-pulse rounded-2xl bg-raised md:w-auto" />)
          : treatments.map((s) => (
            <button key={s.id} onClick={() => nav(`/c/book?service=${s.id}`)}
              className="w-[44%] min-w-[150px] shrink-0 snap-start overflow-hidden rounded-2xl bg-raised text-left transition hover:-translate-y-0.5 hover:shadow-card md:w-auto">
              <SpaArt kind={artFor(s)} src={s.image_url} alt={shortName(s.name)} className="aspect-[4/3] w-full" />
              <div className="px-3.5 pb-3.5 pt-3">
                <div className="truncate font-display text-[21px] font-medium leading-tight">{shortName(s.name)}</div>
                <div className="mt-1 flex items-center gap-1.5 text-sm text-muted"><Clock className="h-4 w-4" />{duration(s.duration_min)}</div>
              </div>
            </button>
          ))}
      </div>

      {/* next appointment */}
      {next ? <UpcomingCard a={next} onOpen={() => nav('/c/bookings')} /> : (
        <Card className="mb-6 p-0">
          <Empty title="No upcoming appointment" hint="Book your next moment of calm in a few taps." />
        </Card>
      )}
    </div>
  )
}

function UpcomingCard({ a, onOpen }: { a: Appt; onOpen: () => void }) {
  const d = dateInTz(a.starts_at, a.timezone)
  const [, m, day] = d.split('-').map(Number)
  const t = (iso: string) => {
    const [h, mm] = timeInTz(iso, a.timezone).split(':').map(Number)
    return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
  }
  const status = a.status === 'confirmed' ? 'Confirmed' : a.status === 'checked_in' ? 'Checked in' : 'In session'
  return (
    <button onClick={onOpen} className="panel-deep mb-6 block w-full rounded-3xl p-5 text-left shadow-card transition hover:brightness-105 md:p-6">
      <div className="mb-4 font-display text-[24px] font-medium">Upcoming appointment</div>
      <div className="flex items-center gap-4">
        <div className="flex h-[92px] w-[92px] shrink-0 flex-col items-center justify-center rounded-2xl bg-[#fbf7ef] text-[#1f2e25]">
          <span className="text-[12px] font-semibold uppercase tracking-[0.14em]">{dayName(weekdayOf(d))}</span>
          <span className="font-display text-[26px] font-medium leading-tight">{MON[m - 1]} {day}</span>
        </div>
        <div className="h-[84px] w-px shrink-0 bg-[rgb(var(--deep-ink)/0.25)]" />
        <div className="min-w-0 flex-1">
          <div className="truncate font-display text-[21px] font-medium leading-tight">{a.service_name.split(' · ')[0]}</div>
          <div className="mt-1 text-[14px] opacity-85">{t(a.starts_at)} – {t(a.ends_at)} ({duration(a.duration_min)})</div>
          <div className="mt-2 flex items-center gap-2 text-[14px]">
            <Avatar name={a.therapist_name} size={30} /><span className="truncate">with {a.therapist_name}</span>
          </div>
        </div>
        <Badge color="--deep-ink" className="hidden shrink-0 !bg-[rgb(255_255_255/0.16)] sm:inline-flex"><Check className="h-3.5 w-3.5" />{status}</Badge>
      </div>
      <div className="mt-3 sm:hidden"><Badge color="--deep-ink" className="!bg-[rgb(255_255_255/0.16)]"><Check className="h-3.5 w-3.5" />{status} · {a.branch_name}</Badge></div>
    </button>
  )
}
