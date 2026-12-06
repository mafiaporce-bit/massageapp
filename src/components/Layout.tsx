import { useEffect, useState, type ReactNode } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, Boxes, CalendarDays, CalendarOff, ClipboardList, DoorOpen, Flower2, History, Home, LayoutDashboard, LogOut,
  Menu, Moon, Radio, Settings, Sparkles, Sun, User, Users, UserCog, CalendarCheck,
  ReceiptText, Gift, Percent, TrendingUp, FileChartColumn, Coins, Wallet, CalendarClock, Bot,
} from 'lucide-react'
import { BrandLockup, Lotus, Wordmark } from './brand'
import { useAuth } from '../lib/auth'
import { LOCAL_MODE } from '../lib/supabase'
import { api } from '../lib/api'
import { useLoad, useRealtime } from '../lib/hooks'
import { ROLE_LABEL } from '../lib/constants'
import type { Role } from '../lib/types'
import { Avatar, Credit, Modal, cx } from './ui'

interface NavItem { to: string; label: string; icon: ReactNode; roles: Role[]; end?: boolean }
const I = 'h-[18px] w-[18px]'
const ALL_STAFF: Role[] = ['owner', 'manager', 'receptionist']

export const NAV: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: <LayoutDashboard className={I} />, roles: ALL_STAFF, end: true },
  { to: '/appointments', label: 'Appointments', icon: <CalendarDays className={I} />, roles: ALL_STAFF },
  { to: '/live', label: 'Live Therapist Status', icon: <Radio className={I} />, roles: ALL_STAFF },
  { to: '/billing', label: 'Billing', icon: <ReceiptText className={I} />, roles: ALL_STAFF },
  { to: '/employees', label: 'Employees', icon: <UserCog className={I} />, roles: ['owner', 'manager'] },
  { to: '/team', label: 'Team Schedule', icon: <CalendarClock className={I} />, roles: ALL_STAFF },
  { to: '/leave', label: 'Leave Management', icon: <CalendarOff className={I} />, roles: ['owner', 'manager'] },
  { to: '/my-leave', label: 'My Leave', icon: <CalendarOff className={I} />, roles: ['manager', 'receptionist'] },
  { to: '/rooms', label: 'Rooms', icon: <DoorOpen className={I} />, roles: ALL_STAFF },
  { to: '/inventory', label: 'Inventory', icon: <Boxes className={I} />, roles: ALL_STAFF },
  { to: '/customers', label: 'Customers', icon: <Users className={I} />, roles: ALL_STAFF },
  { to: '/services', label: 'Services', icon: <Sparkles className={I} />, roles: ALL_STAFF },
  { to: '/offers', label: 'Offers', icon: <Gift className={I} />, roles: ALL_STAFF },
  { to: '/commission', label: 'Commission', icon: <Percent className={I} />, roles: ['owner', 'manager'] },
  { to: '/revenue', label: 'Revenue', icon: <TrendingUp className={I} />, roles: ['owner', 'manager'] },
  { to: '/reports', label: 'Reports', icon: <FileChartColumn className={I} />, roles: ['owner', 'manager'] },
  { to: '/assistant', label: 'Assistant', icon: <Bot className={I} />, roles: ALL_STAFF },
  { to: '/notifications', label: 'Notifications', icon: <Bell className={I} />, roles: ALL_STAFF },
  { to: '/settings', label: 'Settings', icon: <Settings className={I} />, roles: ['owner'] },
  // therapist (phone-first)
  { to: '/t/home', label: 'Home', icon: <Home className={I} />, roles: ['therapist'] },
  { to: '/t/schedule', label: 'My Schedule', icon: <CalendarDays className={I} />, roles: ['therapist'] },
  { to: '/t/sessions', label: 'My Sessions', icon: <ClipboardList className={I} />, roles: ['therapist'] },
  { to: '/t/earnings', label: 'My Earnings', icon: <Coins className={I} />, roles: ['therapist'] },
  { to: '/t/leaves', label: 'My Leaves', icon: <CalendarOff className={I} />, roles: ['therapist'] },
  { to: '/t/profile', label: 'Profile', icon: <User className={I} />, roles: ['therapist'] },
  // customer
  { to: '/c/home', label: 'Home', icon: <Home className={I} />, roles: ['customer'] },
  { to: '/c/book', label: 'Treatments', icon: <Flower2 className={I} />, roles: ['customer'] },
  { to: '/c/bookings', label: 'Bookings', icon: <CalendarCheck className={I} />, roles: ['customer'] },
  { to: '/c/wallet', label: 'Wallet', icon: <Wallet className={I} />, roles: ['customer'] },
  { to: '/c/profile', label: 'Profile', icon: <User className={I} />, roles: ['customer'] },
]
const MOBILE_STAFF = ['/', '/appointments', '/live', '/billing']

export function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  const toggle = () => {
    const next = !dark
    document.documentElement.classList.toggle('dark', next)
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', next ? '#0e1813' : '#f4efe6')
    try { localStorage.setItem('spa-theme', next ? 'dark' : 'light') } catch { /* private mode */ }
    setDark(next)
  }
  return { dark, toggle }
}

/** Logo + business name. `stacked` = big centred wordmark (sign-in, loading). */
export function Brand({ name, tagline, small, stacked }: { name: string; tagline?: string; small?: boolean; stacked?: boolean }) {
  if (stacked) return <div className="flex flex-col items-center gap-1"><Lotus size={small ? 40 : 54} /><Wordmark name={name} tagline={tagline} size={small ? 'sm' : 'md'} /></div>
  return <BrandLockup name={name} tagline={tagline} compact={small} />
}

export function Layout({ children }: { children: ReactNode }) {
  const a = useAuth()
  const nav = useNavigate()
  const loc = useLocation()
  const { dark, toggle } = useTheme()
  const [more, setMore] = useState(false)
  const [menu, setMenu] = useState(false)
  const role = a.profile!.role
  const items = NAV.filter((n) => n.roles.includes(role))
  const staff = role === 'owner' || role === 'manager' || role === 'receptionist'
  const bottom = staff ? items.filter((n) => MOBILE_STAFF.includes(n.to)) : items
  const businessName = typeof a.settings.business_name === 'string' ? a.settings.business_name : 'Séréna'
  const tagline = typeof a.settings.tagline === 'string' ? a.settings.tagline : 'Massage & Wellness'

  const unread = useLoad(() => api.unreadCount(), [a.profile!.id])
  useRealtime(['notifications'], () => void unread.reload(true))
  useEffect(() => { setMore(false); setMenu(false) }, [loc.pathname])
  useEffect(() => { if (loc.pathname === '/notifications') void unread.reload(true) }, [loc.pathname]) // eslint-disable-line

  const link = (n: NavItem, onClick?: () => void) => (
    <NavLink key={n.to} to={n.to} end={n.end} onClick={onClick} className={({ isActive }) => cx('nav-link', isActive && 'active')}>
      {n.icon}<span className="truncate">{n.label}</span>
      {n.to === '/notifications' && (unread.data ?? 0) > 0 && (
        <span className="ml-auto rounded-full bg-brand px-1.5 text-[11px] font-bold text-brand-ink">{unread.data}</span>
      )}
    </NavLink>
  )

  return (
    <div className="flex min-h-[100dvh]">
      {/* desktop sidebar */}
      <aside className="no-print sticky top-0 hidden h-[100dvh] w-[248px] shrink-0 flex-col border-r border-line bg-surface md:flex">
        <div className="px-4 pb-4 pt-6"><Brand name={businessName} tagline={tagline} /></div>
        <div className="hairline mx-4" />
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">{items.map((n) => link(n))}</nav>
        <div className="border-t border-line p-3">
          <div className="flex items-center gap-3 rounded-xl px-2 py-2">
            <Avatar name={a.profile!.full_name} size={36} />
            <div className="min-w-0 flex-1 leading-tight">
              <div className="truncate text-sm font-semibold">{a.profile!.full_name}</div>
              <div className="truncate text-xs text-muted">{ROLE_LABEL[role]}</div>
            </div>
            <button className="btn btn-ghost btn-sm !px-2" onClick={() => void a.signOut()} aria-label="Sign out" title="Sign out"><LogOut className="h-4 w-4" /></button>
          </div>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* top bar */}
        <header className="no-print pt-safe sticky top-0 z-30 border-b border-line bg-bg/85 backdrop-blur">
          <div className="flex h-14 items-center gap-2 px-3 md:px-6">
            <div className={cx('min-w-0 md:hidden', loc.pathname === '/c/home' && 'invisible')}><Brand name={businessName} small /></div>
            <div className="hidden min-w-0 items-center gap-2 md:flex">
              {role === 'owner' && a.branches.length > 1 ? (
                <select aria-label="Branch" className="input !min-h-[38px] !w-auto !py-0 text-sm" value={a.branch?.id ?? ''} onChange={(e) => a.setBranchId(e.target.value)}>
                  {a.branches.filter((b) => b.is_active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </select>
              ) : a.branch && staff || role === 'therapist' ? <span className="text-sm font-semibold text-muted">{a.branch?.name}</span> : null}
            </div>
            <div className="flex-1" />
            {a.demo && <span className="chip shrink-0 whitespace-nowrap border border-accent/50 text-accent" title={LOCAL_MODE ? 'Fictional sample data, saved on this device only' : 'Fictional sample data'}><span className="sm:hidden">DEMO</span><span className="hidden sm:inline">DEMO DATA</span></span>}
            <button className="btn btn-ghost btn-sm !px-2" onClick={toggle} aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}>
              {dark ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
            </button>
            {!staff && <button className="btn btn-ghost btn-sm !px-2" onClick={() => nav('/assistant')} aria-label="Ask the Spa Assistant" title="Spa Assistant"><Bot className="h-[18px] w-[18px]" /></button>}
            <button className="btn btn-ghost btn-sm relative !px-2" onClick={() => nav('/notifications')} aria-label={`Notifications, ${unread.data ?? 0} unread`}>
              <Bell className="h-[18px] w-[18px]" />
              {(unread.data ?? 0) > 0 && <span className="absolute right-0.5 top-0.5 min-w-[16px] rounded-full bg-brand px-1 text-[10px] font-bold leading-4 text-brand-ink">{unread.data! > 99 ? '99+' : unread.data}</span>}
            </button>
            <button className="md:hidden" onClick={() => setMenu(true)} aria-label="Account"><Avatar name={a.profile!.full_name} size={32} /></button>
          </div>
          {role === 'owner' && a.branches.length > 1 && (
            <div className="px-3 pb-2 md:hidden">
              <select aria-label="Branch" className="input !min-h-[40px] text-sm" value={a.branch?.id ?? ''} onChange={(e) => a.setBranchId(e.target.value)}>
                {a.branches.filter((b) => b.is_active).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1400px] flex-1 px-3 pb-28 pt-4 md:px-6 md:pb-10 md:pt-6">
          <div key={loc.pathname} className="animate-rise">{children}</div>
          <footer className="mt-10"><Credit className="text-center text-[11px] leading-relaxed text-muted/80" /></footer>
        </main>

        {/* phone bottom navigation */}
        <nav className="no-print pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur md:hidden">
          <div className="mx-auto flex max-w-lg items-stretch justify-around px-1 pt-1">
            {bottom.map((n) => (
              <NavLink key={n.to} to={n.to} end={n.end}
                className={({ isActive }) => cx('relative flex min-h-[56px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[11px] font-semibold', isActive ? 'text-brand' : 'text-muted')}>
                {({ isActive }) => (
                  <>
                    <span className={cx('[&>svg]:h-[21px] [&>svg]:w-[21px]', isActive && '[&>svg]:stroke-[2.4]')}>{n.icon}</span>
                    <span className="max-w-full truncate">{n.label.replace('Live Therapist Status', 'Live').replace('My ', '')}</span>
                    {isActive && <span className="absolute bottom-0.5 h-[3px] w-9 rounded-full bg-brand" />}
                  </>
                )}
              </NavLink>
            ))}
            {staff && (
              <button onClick={() => setMore(true)} className="flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-lg px-1 text-[10.5px] font-semibold text-muted">
                <Menu className={I} /><span>More</span>
              </button>
            )}
          </div>
        </nav>
      </div>

      <Modal open={more} onClose={() => setMore(false)} title="Menu">
        <div className="grid grid-cols-2 gap-1.5">{items.map((n) => link(n, () => setMore(false)))}</div>
      </Modal>
      <Modal open={menu} onClose={() => setMenu(false)} title={a.profile!.full_name} subtitle={`${ROLE_LABEL[role]}${a.branch && role !== 'customer' && role !== 'owner' ? ' · ' + a.branch.name : ''}`}>
        <div className="space-y-2">
          {role !== 'therapist' && role !== 'customer' && (
            <button className="nav-link w-full" onClick={() => { setMenu(false); nav('/notifications') }}><History className={I} />Notifications</button>
          )}
          <button className="nav-link w-full" onClick={toggle}>{dark ? <Sun className={I} /> : <Moon className={I} />}{dark ? 'Light mode' : 'Dark mode'}</button>
          <button className="nav-link w-full !text-danger" onClick={() => void a.signOut()}><LogOut className={I} />Sign out</button>
        </div>
      </Modal>
    </div>
  )
}
