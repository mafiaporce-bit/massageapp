import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CalendarPlus, CalendarX, Star } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import type { Appt } from '../../lib/types'
import { ActionButton, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Tabs } from '../../components/ui'
import { Stars } from '../../components/CustomerCare'
import { AppointmentModal, ApptRow } from '../../components/AppointmentModal'

export default function CustomerBookings() {
  const { settings } = useAuth()
  const nav = useNavigate()
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming')
  const [selected, setSelected] = useState<Appt | null>(null)
  const appts = useLoad(() => api.appointments(new Date(Date.now() - 400 * 86400000).toISOString(), new Date(Date.now() + 400 * 86400000).toISOString()), [])
  useRealtime(['appointments'], () => void appts.reload(true))
  const fb = useLoad(() => api.myFeedback(), [])
  const [rate, setRate] = useState<null | { a: Appt; rating: number; comment: string }>(null)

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
              ) : <div className="space-y-2">{list.map((a) => {
                const mine = fb.data?.find((x) => x.appointment_id === a.id)
                const canRate = a.status === 'completed' && !!a.completed_at && Date.now() - new Date(a.completed_at).getTime() < 30 * 86400000
                return (
                  <div key={a.id}>
                    <CustomerRow a={a} onPick={setSelected} />
                    {(mine || canRate) && (
                      <div className="flex items-center justify-end gap-2 px-2 pt-1 text-sm">
                        {mine ? <><Stars value={mine.rating} size={14} /><span className="text-xs text-muted">{mine.reply ? 'The spa replied: ' + mine.reply : 'Thank you for rating'}</span></>
                          : <Button size="sm" variant="ghost" icon={<Star className="h-4 w-4" />} onClick={() => setRate({ a, rating: 5, comment: '' })}>Rate this visit</Button>}
                      </div>
                    )}
                  </div>
                )
              })}</div>}
            </>
          )
        }}
      </Loadable>
      <Modal open={!!rate} onClose={() => setRate(null)} title="How was your visit?" subtitle={rate ? `${rate.a.service_name} with ${rate.a.therapist_name}` : ''}
        footer={<><Button variant="ghost" onClick={() => setRate(null)}>Later</Button>
          <ActionButton variant="primary" done="Thank you for your feedback!" onAction={async () => { await api.leaveFeedback(rate!.a.id, rate!.rating, rate!.comment.trim() || null); setRate(null); await fb.reload(true) }}>Send</ActionButton></>}>
        {rate && (
          <div className="space-y-3 text-center">
            <Stars value={rate.rating} size={34} onPick={(n) => setRate({ ...rate, rating: n })} />
            <Field label="Anything to tell us? (optional)"><textarea className="input text-left" maxLength={1000} value={rate.comment} onChange={(e) => setRate({ ...rate, comment: e.target.value })} /></Field>
          </div>
        )}
      </Modal>
      <AppointmentModal appt={selected} onClose={() => setSelected(null)} onChanged={() => void appts.reload(true)} />
    </>
  )
}

// the shared row shows the customer's own name first; for customers the therapist and branch matter more
function CustomerRow({ a, onPick }: { a: Appt; onPick: (a: Appt) => void }) {
  return <ApptRow a={{ ...a, customer_name: a.service_name, service_name: `with ${a.therapist_name}`, therapist_name: a.branch_name }} tz={a.timezone} onPick={() => onPick(a)} showDate />
}
