import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from './supabase'
import { api } from './api'
import type { Branch, Customer, Profile, Therapist } from './types'

interface AuthState {
  loading: boolean
  session: Session | null
  profile: Profile | null
  therapist: Therapist | null          // set when the user is a therapist
  customer: Customer | null            // set when the user is a customer
  branches: Branch[]
  /** branch the screens are showing (the owner can switch; everyone else is fixed) */
  branch: Branch | null
  setBranchId: (id: string) => void
  settings: Record<string, any>
  currency: string
  demo: boolean
  error: string | null
  signIn: (email: string, password: string) => Promise<void>
  signUp: (a: { email: string; password: string; fullName: string; phone: string }) => Promise<'signed_in' | 'confirm_email'>
  signOut: () => Promise<void>
  refresh: () => Promise<void>
}

const Ctx = createContext<AuthState | null>(null)
export const useAuth = () => {
  const c = useContext(Ctx)
  if (!c) throw new Error('useAuth outside AuthProvider')
  return c
}

// Staff are signed out automatically after this long without touching the app.
const IDLE_MINUTES = 60

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true)
  const [session, setSession] = useState<Session | null>(null)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [therapist, setTherapist] = useState<Therapist | null>(null)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [branches, setBranches] = useState<Branch[]>([])
  const [branchId, setBranchIdState] = useState<string | null>(null)
  const [settings, setSettings] = useState<Record<string, any>>({})
  const [error, setError] = useState<string | null>(null)
  const loadedFor = useRef<string | null>(null)

  const load = useCallback(async (s: Session | null) => {
    if (!s) {
      loadedFor.current = null
      setProfile(null); setTherapist(null); setCustomer(null); setBranches([]); setSettings({}); setLoading(false)
      return
    }
    try {
      setError(null)
      const { data: p, error: pe } = await supabase.from('profiles').select('*').eq('id', s.user.id).maybeSingle()
      if (pe) throw new Error(pe.message)
      if (!p) throw new Error('Your account has no profile yet. Please contact the spa.')
      if (!p.is_active) throw new Error('This account has been deactivated. Please contact your manager.')
      const [bs, st] = await Promise.all([api.branches(), api.settings()])
      let th: Therapist | null = null
      let cu: Customer | null = null
      if (p.role === 'therapist') {
        const { data } = await supabase.from('therapists').select('*').eq('profile_id', p.id).maybeSingle()
        th = data
      }
      if (p.role === 'customer') {
        const { data } = await supabase.from('customers').select('*').eq('profile_id', p.id).maybeSingle()
        cu = data
      }
      setProfile(p as Profile); setTherapist(th); setCustomer(cu); setBranches(bs); setSettings(st)

      const active = bs.filter((b) => b.is_active)
      let saved: string | null = null
      try { saved = localStorage.getItem('spa-branch') } catch { /* private mode */ }
      const pick = p.branch_id ?? (active.find((b) => b.id === saved)?.id) ?? cu?.home_branch_id ?? active[0]?.id ?? null
      setBranchIdState(pick)

      // keep the demo alive (today's bookings) — does nothing unless demo mode is on
      if (st.demo_mode === true && loadedFor.current !== s.user.id) void api.demoTouch().catch(() => undefined)
      loadedFor.current = s.user.id
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setProfile(null)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    let alive = true
    void supabase.auth.getSession().then(({ data }) => { if (alive) { setSession(data.session); void load(data.session) } })
    const { data: sub } = supabase.auth.onAuthStateChange((event, s) => {
      if (!alive) return
      setSession(s)
      if (event === 'SIGNED_OUT') void load(null)
      else if (event === 'SIGNED_IN' && s && loadedFor.current !== s.user.id) { setLoading(true); setTimeout(() => void load(s), 0) }
    })
    return () => { alive = false; sub.subscription.unsubscribe() }
  }, [load])

  const signOut = useCallback(async () => {
    await supabase.auth.signOut()
    loadedFor.current = null
  }, [])

  // automatic sign-out after inactivity (staff accounts only)
  useEffect(() => {
    if (!profile || profile.role === 'customer') return
    let timer: ReturnType<typeof setTimeout>
    const reset = () => { clearTimeout(timer); timer = setTimeout(() => void signOut(), IDLE_MINUTES * 60_000) }
    const evs = ['pointerdown', 'keydown', 'touchstart', 'visibilitychange']
    evs.forEach((e) => window.addEventListener(e, reset, { passive: true }))
    reset()
    return () => { clearTimeout(timer); evs.forEach((e) => window.removeEventListener(e, reset)) }
  }, [profile, signOut])

  const value = useMemo<AuthState>(() => ({
    loading, session, profile, therapist, customer, branches,
    branch: branches.find((b) => b.id === branchId) ?? null,
    setBranchId: (id: string) => {
      setBranchIdState(id)
      try { localStorage.setItem('spa-branch', id) } catch { /* ignore */ }
    },
    settings,
    currency: typeof settings.currency === 'string' ? settings.currency : 'AED',
    demo: settings.demo_mode === true,
    error,
    signIn: async (email, password) => {
      const { error: e } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
      if (e) throw new Error(/Invalid login/i.test(e.message) ? 'Wrong email or password.' : e.message)
    },
    signUp: async ({ email, password, fullName, phone }) => {
      const { data, error: e } = await supabase.auth.signUp({
        email: email.trim(), password, options: { data: { full_name: fullName.trim(), phone: phone.trim() } },
      })
      if (e) throw new Error(e.message)
      return data.session ? 'signed_in' : 'confirm_email'
    },
    signOut,
    refresh: async () => { loadedFor.current = null; await load(session) },
  }), [loading, session, profile, therapist, customer, branches, branchId, settings, error, signOut, load])

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** role helpers */
export const isStaff = (r?: string | null) => r === 'owner' || r === 'manager' || r === 'receptionist'
export const isManager = (r?: string | null) => r === 'owner' || r === 'manager'
