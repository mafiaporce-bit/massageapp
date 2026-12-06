import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from './lib/auth'
import { isConfigured } from './lib/supabase'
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
const CBook = lazy(() => import('./pages/customer/Book'))
const CBookings = lazy(() => import('./pages/customer/Bookings'))

function Center({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-5 p-6 text-center">{children}</div>
}

export default function App() {
  const a = useAuth()

  if (!isConfigured) {
    return (
      <Center>
        <Brand name="Spa Manager" />
        <div className="card max-w-md p-6 text-left text-sm">
          <p className="mb-2 font-semibold">One step left: connect the database</p>
          <p className="text-muted">Create a file named <code>.env</code> next to <code>package.json</code> with your Supabase project's
            URL and public key (see <code>.env.example</code>), then restart. On Netlify, add the same two values under
            Site configuration → Environment variables and redeploy.</p>
        </div>
      </Center>
    )
  }
  if (a.loading) return <Center><Brand name="Spa Manager" /><Spinner label="Opening…" /></Center>
  if (!a.session) return <Login />
  if (!a.profile) {
    return (
      <Center>
        <Brand name="Spa Manager" />
        <p className="max-w-sm text-sm text-muted">{a.error ?? 'We could not load your account.'}</p>
        <div className="flex gap-2">
          <Button onClick={() => void a.refresh()}>Try again</Button>
          <Button variant="ghost" onClick={() => void a.signOut()}>Sign out</Button>
        </div>
      </Center>
    )
  }

  const role = a.profile.role
  const home = role === 'therapist' ? '/t/home' : role === 'customer' ? '/c/book' : '/'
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
              <Route path="/t/leaves" element={<MyLeaves />} />
              <Route path="/t/profile" element={<MyProfile />} />
            </>
          )}
          {role === 'customer' && (
            <>
              <Route path="/c/book" element={<CBook />} />
              <Route path="/c/bookings" element={<CBookings />} />
              <Route path="/c/profile" element={<MyProfile />} />
            </>
          )}
          <Route path="/notifications" element={<Notifications />} />
          <Route path="*" element={<Navigate to={home} replace />} />
        </Routes>
      </Suspense>
    </Layout>
  )
}
