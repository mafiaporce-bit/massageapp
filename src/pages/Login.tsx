import { useState, type FormEvent } from 'react'
import { Crown, HandHeart, Headset, Moon, ShieldCheck, Sun, UserRound, Users } from 'lucide-react'
import { Lotus, Wordmark } from '../components/brand'
import { useAuth } from '../lib/auth'
import { DEMO_DOMAIN, DEMO_MODE, LOCAL_MODE, demoPassword } from '../lib/supabase'
import { useLocalStatus } from '../local/status'
import { Button, Credit, Field, useToast } from '../components/ui'
import { useTheme } from '../components/Layout'

const DEMO = [
  { key: 'owner', label: 'Owner', hint: 'All branches', icon: <Crown className="h-4 w-4" /> },
  { key: 'manager1', label: 'Manager', hint: 'Marina branch', icon: <ShieldCheck className="h-4 w-4" /> },
  { key: 'receptionist1', label: 'Receptionist', hint: 'Front desk', icon: <Headset className="h-4 w-4" /> },
  { key: 'therapist1', label: 'Therapist', hint: 'Maria Santos', icon: <HandHeart className="h-4 w-4" /> },
  { key: 'customer', label: 'Customer', hint: 'Online booking', icon: <UserRound className="h-4 w-4" /> },
]

export default function Login() {
  const a = useAuth()
  const toast = useToast()
  const { dark, toggle } = useTheme()
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const local = useLocalStatus()
  const localBusy = LOCAL_MODE && local.phase !== 'ready'
  const businessName = 'Séréna'   // settings are only readable after sign-in

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setErr(null); setInfo(null)
    if (mode === 'up') {
      if (fullName.trim().length < 2) return setErr('Please enter your full name.')
      if (password.length < 8) return setErr('Choose a password with at least 8 characters.')
    }
    setBusy('form')
    try {
      if (mode === 'in') await a.signIn(email, password)
      else {
        const r = await a.signUp({ email, password, fullName, phone })
        if (r === 'confirm_email') { setInfo('Almost done. Open the link we sent to your email, then sign in here.'); setMode('in') }
      }
    } catch (ex) { setErr(ex instanceof Error ? ex.message : String(ex)) } finally { setBusy(null) }
  }

  const demo = async (key: string) => {
    setErr(null); setBusy(key)
    try { await a.signIn(key + DEMO_DOMAIN, await demoPassword()) } catch (ex) { toast.error(ex) } finally { setBusy(null) }
  }

  return (
    <div className="grid min-h-[100dvh] md:grid-cols-[1.05fr_1fr]">
      {/* brand panel: the calm room, deep green veil, gold lotus */}
      <div className="relative hidden overflow-hidden md:block" style={{ background: 'radial-gradient(120% 80% at 80% 100%, #3d5c47 0%, #2b4535 45%, #1d3026 100%)' }}>
        <Lotus size={620} className="pointer-events-none absolute -bottom-16 -right-40 !text-[#d8b878] opacity-[0.09]" />
        <svg viewBox="0 0 200 400" className="pointer-events-none absolute -left-6 top-0 h-full opacity-30" fill="none" stroke="#d8b878" strokeWidth="0.8" aria-hidden>
          <path d="M20 0c30 80 40 200 10 400" />
          {[40, 90, 140, 190, 240, 290].map((y, i) => <path key={y} d={`M${24 + i * 1.5} ${y}c18-4 30 4 36 20-18 4-30-4-36-20z`} />)}
          {[65, 115, 165, 215, 265, 315].map((y, i) => <path key={y} d={`M${26 + i * 1.5} ${y}c-14-2-22 6-24 20 14 2 22-6 24-20z`} />)}
        </svg>
        <div className="relative flex h-full flex-col justify-between p-12 text-[#f4efe6]">
          <div className="flex items-center gap-3">
            <Lotus size={40} className="!text-[#d8b878]" />
            <span className="text-[11px] font-semibold uppercase tracking-[0.3em] text-[#d8b878]">{businessName}</span>
          </div>
          <div>
            <h1 className="max-w-md text-[52px] font-medium leading-[1.03]">Every room, every therapist, every booking. <span className="italic text-[#d8b878]">Calm.</span></h1>
            <div className="my-7 h-px w-40 bg-gradient-to-r from-[#d8b878] to-transparent" />
            <ul className="space-y-2.5 text-[15px] text-[#e3ddcf]">
              <li>No double bookings — the system itself refuses them</li>
              <li>Live therapist and room status</li>
              <li>Leave requests that protect confirmed appointments</li>
              <li>Stock that counts itself down after every session</li>
            </ul>
          </div>
          <Credit className="text-[11px] text-[#cfc7b5]" />
        </div>
      </div>

      {/* form */}
      <div className="flex flex-col">
        <div className="flex justify-end p-3">
          <button className="btn btn-ghost btn-sm !px-2" onClick={toggle} aria-label="Toggle light / dark mode">
            {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>
        </div>
        <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col justify-center px-5 pb-10">
          <div className="mb-8 flex flex-col items-center">
            <Lotus size={56} />
            <Wordmark name={businessName} tagline="Massage & Wellness" size="md" />
          </div>
          <h2 className="text-center text-[34px] font-semibold md:text-left">{mode === 'in' ? 'Welcome back' : 'Create your account'}</h2>
          <p className="mb-6 mt-1 text-center text-sm text-muted md:text-left">{mode === 'in' ? 'Sign in to continue.' : 'Book and manage your spa visits online.'}</p>

          <form onSubmit={submit} className="space-y-3.5" noValidate>
            {mode === 'up' && (
              <>
                <Field label="Full name"><input className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} autoComplete="name" required /></Field>
                <Field label="Mobile number (optional)"><input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" inputMode="tel" /></Field>
              </>
            )}
            <Field label="Email"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" inputMode="email" required /></Field>
            <Field label="Password" hint={mode === 'up' ? 'At least 8 characters' : undefined}>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'in' ? 'current-password' : 'new-password'} required />
            </Field>
            {err && <p role="alert" className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{err}</p>}
            {info && <p className="rounded-lg border border-ok/30 bg-ok/10 px-3 py-2 text-sm text-ok">{info}</p>}
            <Button type="submit" variant="primary" className="w-full" busy={busy === 'form'} disabled={!email || !password || localBusy}>
              {mode === 'in' ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          <button className="mt-4 text-sm font-semibold text-brand hover:underline" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setErr(null) }}>
            {mode === 'in' ? 'New customer? Create an account' : 'Already have an account? Sign in'}
          </button>
          <p className="mt-1 text-xs text-muted">Staff accounts are set up by the spa owner.</p>

          {DEMO_MODE && (
            <div className="mt-8">
              <div className="mb-3 flex items-center gap-3 text-xs font-semibold uppercase tracking-[0.16em] text-muted">
                <span className="h-px flex-1 bg-line" /><Users className="h-3.5 w-3.5" /> Demo logins <span className="h-px flex-1 bg-line" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {DEMO.map((d) => (
                  <button key={d.key} disabled={!!busy || localBusy} onClick={() => void demo(d.key)}
                    className="card flex min-h-[56px] items-center gap-2.5 px-3 py-2 text-left transition hover:border-brand/60 disabled:opacity-50 last:col-span-2">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand">{d.icon}</span>
                    <span className="min-w-0 leading-tight">
                      <span className="block text-sm font-semibold">{busy === d.key ? 'Signing in…' : d.label}</span>
                      <span className="block truncate text-xs text-muted">{d.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
              {LOCAL_MODE && local.phase !== 'ready' && (
                <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-center text-xs ${local.phase === 'error' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-brand/30 text-brand'}`}>{local.message}</p>
              )}
              <p className="mt-3 text-center text-xs text-muted">Demo mode: all people and figures are fictional sample data.{LOCAL_MODE ? ' Data is saved on this device only.' : ''}</p>
            </div>
          )}
          <Credit className="mt-8 text-center text-[11px] text-muted/80 md:hidden" />
        </div>
      </div>
    </div>
  )
}
