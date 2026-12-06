import { useState, type FormEvent } from 'react'
import { Crown, Flower2, HandHeart, Headset, Moon, ShieldCheck, Sun, UserRound, Users } from 'lucide-react'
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
      {/* brand panel */}
      <div className="relative hidden overflow-hidden md:block" style={{ background: 'radial-gradient(120% 90% at 15% 10%, #2a241a 0%, #12110f 55%, #0b0a09 100%)' }}>
        <div className="absolute inset-0 opacity-[0.07]" style={{ backgroundImage: 'repeating-linear-gradient(115deg, #c9a96a 0 1px, transparent 1px 46px)' }} />
        <div className="relative flex h-full flex-col justify-between p-12 text-[#f3ede2]">
          <div className="flex items-center gap-3 text-[#c9a96a]">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#c9a96a]/40"><Flower2 className="h-5 w-5" /></div>
            <span className="text-[11px] uppercase tracking-[0.3em]">Spa Manager</span>
          </div>
          <div>
            <h1 className="max-w-md text-[54px] font-medium leading-[1.02]">Every room, every therapist, every booking. <span className="text-[#c9a96a]">Calm.</span></h1>
            <div className="my-7 h-px w-40 bg-gradient-to-r from-[#c9a96a] to-transparent" />
            <ul className="space-y-2.5 text-[15px] text-[#cfc6b6]">
              <li>No double bookings — the database itself refuses them</li>
              <li>Live therapist and room status</li>
              <li>Leave requests that protect confirmed appointments</li>
              <li>Stock that counts itself down after every session</li>
            </ul>
          </div>
          <Credit className="text-[11px] text-[#8d8474]" />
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
          <div className="mb-7 md:hidden">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-gold/40 text-gold" style={{ background: 'rgb(var(--gold) / 0.1)' }}><Flower2 className="h-6 w-6" /></div>
            <div className="text-[11px] uppercase tracking-[0.3em] text-muted">Spa Manager</div>
          </div>
          <h2 className="text-4xl font-semibold">{mode === 'in' ? 'Welcome back' : 'Create your account'}</h2>
          <p className="mb-6 mt-1 text-sm text-muted">{mode === 'in' ? 'Sign in to continue.' : 'Book and manage your spa visits online.'}</p>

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

          <button className="mt-4 text-sm font-semibold text-gold hover:underline" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setErr(null) }}>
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
                    className="card flex min-h-[56px] items-center gap-2.5 px-3 py-2 text-left transition hover:border-gold/60 disabled:opacity-50 last:col-span-2">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-gold" style={{ background: 'rgb(var(--gold) / 0.12)' }}>{d.icon}</span>
                    <span className="min-w-0 leading-tight">
                      <span className="block text-sm font-semibold">{busy === d.key ? 'Signing in…' : d.label}</span>
                      <span className="block truncate text-xs text-muted">{d.hint}</span>
                    </span>
                  </button>
                ))}
              </div>
              {LOCAL_MODE && local.phase !== 'ready' && (
                <p role="status" className={`mt-3 rounded-lg border px-3 py-2 text-center text-xs ${local.phase === 'error' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-gold/30 text-gold'}`}>{local.message}</p>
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
