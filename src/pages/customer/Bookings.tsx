import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, CalendarX } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import type { Appt } from '../../lib/types'
import { Button, Card, Empty, Loadable, PageHeader, Tabs } from '../../components/ui'
import { AppointmentModal, ApptRow } from '../../components/AppointmentModal'

export default function CustomerBookings() {
  const { settings } = useAuth()
  const nav = useNavigate()
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [selected, setSelected] = useState<Appt | null>(null)
  const appts = useLoad(() => api.appointments(new Date(Date.now() - 400 * 86400000).toISOString(), new Date(Date.now() + 400 * 86400000).toISOString()), [])
  useRealtime(['appointments'], () => void appts.reload(true))

  return (
    <>
      <PageHeader title="My Bookings" subtitle={`Change or cancel up to ${Number(settings.cancellation_hours ?? 4)} hours before your appointment`}
        actions={<Button variant="primary" icon={<CalendarPlus className="h-4 w-4" />} onClick={() => nav('/c/book')}>Book</Button>} />
      <Loadable state={appts}>
        {(all) => {
          const now = Date.now()
          const upcoming = all.filter((a) => ['confirmed', 'checked_in', 'in_progress'].includes(a.status) && new Date(a.ends_at).getTime() > now)
          const past = all.filter((a) => !upcoming.includes(a)).reverse()
          const list = tab === 'upcoming' ? upcoming : past
          return (
            <>
              <Tabs value={tab} onChange={setTab} tabs={[{ key: 'upcoming', label: 'Upcoming', count: upcoming.length }, { key: 'past', label: 'History' }]} />
              {list.length === 0 ? (
                <Card><Empty icon={<CalendarX className="h-8 w-8" />} title={tab === 'upcoming' ? 'No upcoming bookings' : 'No past bookings yet'}
                  action={tab === 'upcoming' ? <Button variant="primary" onClick={() => nav('/c/book')}>Book a treatment</Button> : undefined} /></Card>
              ) : <div className="space-y-2">{list.map((a) => <CustomerRow key={a.id} a={a} onPick={setSelected} />)}</div>}
            </>
          )
        }}
      </Loadable>
      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void appts.reload(true)} />
    </>
  )
}

// the shared row shows the customer's own name first; for customers the therapist and branch matter more
function CustomerRow({ a, onPick }: { a: Appt; onPick: (a: Appt) => void }) {
  return <ApptRow a={{ ...a, customer_name: a.service_name, service_name: `with ${a.therapist_name}`, therapist_name: a.branch_name }} tz={a.timezone} onPick={() => onPick(a)} showDate />
}
