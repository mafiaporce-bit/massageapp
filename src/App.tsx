import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { LOCAL_MODE } from './lib/supabase'
import { useLocalStatus } from './local/status'
import { Layout, Brand } from './components/Layout'
import { Button, Spinner } from './components/ui'
import Login from './pages/Login'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const Appointments = lazy(() => import('./pages/Appointments'))
const LiveStatus = lazy(() => import('./pages/LiveStatus'))
const Employees = lazy(() => import('./pages/Employees'))
const Leave = lazy(() => import('./pages/Leave'))
const Rooms = lazy(() => import('./pages/Rooms'))
const Inventory = lazy(() => import('./pages/Inventory'))
const Customers = lazy(() => import('./pages/Customers'))
const Services = lazy(() => import('./pages/Services'))
const Notifications = lazy(() => import('./pages/Notifications'))
const SettingsPage = lazy(() => import('./pages/Settings'))
const THome = lazy(() => import('./pages/therapist/Home'))
const TSchedule = lazy(() => import('./pages/therapist/Schedule'))
const TSessions = lazy(() => import('./pages/therapist/Sessions'))
const MyLeaves = lazy(() => import('./pages/therapist/Leaves'))
const MyProfile = lazy(() => import('./pages/therapist/Profile'))
const CHome = lazy(() => import('./pages/customer/Home'))
const CBook = lazy(() => import('./pages/customer/Book'))
const CBookings = lazy(() => import('./pages/customer/Bookings'))
const CWallet = lazy(() => import('./pages/customer/Wallet'))
const Billing = lazy(() => import('./pages/Billing'))
const Offers = lazy(() => import('./pages/Offers'))
const Commission = lazy(() => import('./pages/Commission'))
const Revenue = lazy(() => import('./pages/Revenue'))
const Reports = lazy(() => import('./pages/Reports'))
const TEarnings = lazy(() => import('./pages/therapist/Earnings'))
const Team = lazy(() => import('./pages/Team'))
const Assistant = lazy(() => import('./pages/Assistant'))

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 p-6 text-center">{children}</div>
}

function LocalProgress() {
  const s = useLocalStatus()
  if (s.phase === 'error') return <p className="max-w-sm text-sm text-danger">{s.message}</p>
  return <Spinner label={s.phase === 'ready' ? 'Opening…' : s.message} />
}

export default function App() {
  const a = useAuth()

  if (a.loading) return <Center><Brand name="Séréna" tagline="Massage & Wellness" stacked />{LOCAL_MODE ? <LocalProgress /> : <Spinner label="Opening…" />}</Center>
  if (!a.session) return <Login />
  if (!a.profile) {
    return (
      <Center>
        <Brand name="Séréna" tagline="Massage & Wellness" stacked />
        <p className="max-w-sm text-sm text-muted">{a.error ?? 'We could not load your account.'}</p>
        <div className="flex gap-2">
          <Button onClick={() => void a.refresh()}>Try again</Button>
          <Button variant="ghost" onClick={() => void a.signOut()}>Sign out</Button>
        </div>
      </Center>
    )
  }

  const role = a.profile.role
  const home = role === 'therapist' ? '/t/home' : role === 'customer' ? '/c/home' : '/'
  const mgr = role === 'owner' || role === 'manager'

  return (
    <Layout>
      <Suspense fallback={<Spinner />}>
        <Routes>
          {(role === 'owner' || role === 'manager' || role === 'receptionist') && (
            <>
              <Route path="/" element={<Dashboard />} />
              <Route path="/appointments" element={<Appointments />} />
              <Route path="/live" element={<LiveStatus />} />
              <Route path="/rooms" element={<Rooms />} />
              <Route path="/inventory" element={<Inventory />} />
              <Route path="/customers" element={<Customers />} />
              <Route path="/services" element={<Services />} />
              <Route path="/billing" element={<Billing />} />
              <Route path="/offers" element={<Offers />} />
              <Route path="/team" element={<Team />} />
              {mgr && <Route path="/commission" element={<Commission />} />}
              {mgr && <Route path="/revenue" element={<Revenue />} />}
              {mgr && <Route path="/reports" element={<Reports />} />}
              {mgr && <Route path="/employees" element={<Employees />} />}
              {mgr && <Route path="/leave" element={<Leave />} />}
              {role !== 'owner' && <Route path="/my-leave" element={<MyLeaves />} />}
              {role === 'owner' && <Route path="/settings" element={<SettingsPage />} />}
            </>
          )}
          {role === 'therapist' && (
            <>
              <Route path="/t/home" element={<THome />} />
              <Route path="/t/schedule" element={<TSchedule />} />
              <Route path="/t/sessions" element={<TSessions />} />
              <Route path="/t/earnings" element={<TEarnings />} />
              <Route path="/t/leaves" element={<MyLeaves />} />
              <Route path="/t/profile" element={<MyProfile />} />
            </>
          )}
          {role === 'customer' && (
            <>
              <Route path="/c/home" element={<CHome />} />
              <Route path="/c/book" element={<CBook />} />
              <Route path="/c/bookings" element={<CBookings />} />
              <Route path="/c/wallet" element={<CWallet />} />
              <Route path="/c/profile" element={<MyProfile />} />
            </>
          )}
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/assistant" element={<Assistant />} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </Suspense>
    </Layout>
  )
}
