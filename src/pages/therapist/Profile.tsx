// Profile for therapists and customers (and the place to sign out on a phone).
import { useEffect, useState } from 'react'
import { LogOut, Moon, Sun } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { ROLE_LABEL, specLabel } from '../../lib/constants'
import { prettyDate } from '../../lib/format'
import { ActionButton, Avatar, Badge, Button, Card, Field, PageHeader } from '../../components/ui'
import { CareNoteEditor, Stars } from '../../components/CustomerCare'
import { useLoad } from '../../lib/hooks'
import { useTheme } from '../../components/Layout'

export default function MyProfile() {
  const a = useAuth()
  const { dark, toggle } = useTheme()
  const p = a.profile!
  const [name, setName] = useState(p.full_name)
  const [phone, setPhone] = useState(p.phone ?? '')
  const [bio, setBio] = useState(a.therapist?.bio ?? '')
  useEffect(() => { setName(p.full_name); setPhone(p.phone ?? ''); setBio(a.therapist?.bio ?? '') }, [p.full_name, p.phone, a.therapist?.bio])
  const rating = useLoad(async () => (a.therapist ? (await api.ratings())[0] ?? null : null), [a.therapist?.id])
  const feedback = useLoad(async () => (a.therapist ? (await api.feedback()).slice(0, 6) : []), [a.therapist?.id])

  return (
    <>
      <PageHeader title="Profile" />
      <div className="grid gap-4 lg:grid-cols-[1fr_1.2fr]">
        <Card className="p-5 text-center">
          <div className="flex justify-center"><Avatar name={p.full_name} src={a.therapist?.photo_url} size={84} /></div>
          <div className="mt-3 font-display text-3xl font-semibold">{p.full_name}</div>
          <div className="text-sm text-muted">{ROLE_LABEL[p.role]}{a.branch && p.role !== 'customer' ? ` · ${a.branch.name}` : ''}</div>
          {a.therapist && (
            <>
              <div className="mt-1 text-xs text-muted">Employee ID {a.therapist.employee_code}{a.therapist.hire_date ? ` · joined ${prettyDate(a.therapist.hire_date, { year: true })}` : ''}</div>
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">{a.therapist.specializations.map((s) => <Badge key={s} color="--brand">{specLabel(s)}</Badge>)}</div>
              <p className="mt-2 text-xs text-muted">Specializations are set by your manager.</p>
              {rating.data && rating.data.ratings > 0 && (
                <div className="mt-4 rounded-xl border border-accent/50 p-3">
                  <div className="text-xs font-semibold uppercase tracking-wider text-muted">Guest rating</div>
                  <div className="mt-1 flex items-center justify-center gap-2"><Stars value={Math.round(rating.data.average ?? 0)} size={18} /><span className="tabular font-display text-2xl font-semibold">{rating.data.average?.toFixed(1)}</span></div>
                  <div className="text-xs text-muted">{rating.data.ratings} ratings</div>
                </div>
              )}
            </>
          )}
          {a.customer && (
            <div className="mt-4 rounded-xl border border-brand/40 p-3" style={{ background: 'rgb(var(--brand) / 0.07)' }}>
              <div className="text-xs font-semibold uppercase tracking-wider text-muted">Loyalty points</div>
              <div className="tabular font-display text-4xl font-semibold text-brand">{a.customer.loyalty_points}</div>
            </div>
          )}
          <div className="mt-5 grid gap-2">
            <Button icon={dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />} onClick={toggle}>{dark ? 'Switch to light mode' : 'Switch to dark mode'}</Button>
            <Button variant="danger" icon={<LogOut className="h-4 w-4" />} onClick={() => void a.signOut()}>Sign out</Button>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="mb-3 text-2xl font-semibold">My details</h2>
          <div className="space-y-3">
            <Field label="Full name"><input className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" /></Field>
            <Field label="Mobile number"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" autoComplete="tel" /></Field>
            <Field label="Email" hint="Your sign-in email cannot be changed here."><input className="input opacity-70" value={p.email ?? ''} readOnly /></Field>
            {a.therapist && <Field label="About me (shown to customers)"><textarea className="input" value={bio} maxLength={400} onChange={(e) => setBio(e.target.value)} /></Field>}
            <ActionButton variant="primary" done="Profile saved" onAction={async () => { await api.updateMyProfile(name, phone || null, bio || null); await a.refresh() }}>Save changes</ActionButton>
          </div>
          {a.customer && <div className="mt-5"><CareNoteEditor customerId={a.customer.id} self /></div>}
          {a.therapist && (feedback.data ?? []).length > 0 && (
            <div className="mt-5">
              <h3 className="mb-2 text-lg font-semibold">Recent guest feedback</h3>
              <ul className="space-y-2">
                {feedback.data!.map((f) => (
                  <li key={f.id} className="rounded-xl border border-line p-2.5 text-sm">
                    <div className="flex items-center justify-between gap-2"><Stars value={f.rating} size={13} /><span className="text-xs text-muted">{f.customer_name} · {f.service_name}</span></div>
                    {f.comment && <p className="mt-1">“{f.comment}”</p>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Card>
      </div>
    </>
  )
}
