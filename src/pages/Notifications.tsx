import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, CheckCheck, Settings2 } from 'lucide-react'
import { api } from '../lib/api'
import { useLoad, useRealtime } from '../lib/hooks'
import { timeAgo } from '../lib/format'
import { ActionButton, Button, Card, Empty, Loadable, Modal, PageHeader, cx } from '../components/ui'
import { useAuth } from '../lib/auth'
import type { Role } from '../lib/types'

const KIND_COLOR: Record<string, string> = {
  low_stock: '--warn', reassign_needed: '--warn', maintenance: '--warn', leave_request: '--brand', leave_decision: '--brand',
  appointment_cancelled: '--danger', booking_cancelled: '--danger', customer_arrived: '--ok', booking_confirmed: '--ok',
}

// which kinds each role can receive, in plain words
const KINDS: { key: string; label: string; roles: Role[] }[] = [
  { key: 'appointment_new', label: 'New appointments for me', roles: ['therapist'] },
  { key: 'customer_arrived', label: 'My customer has arrived', roles: ['therapist'] },
  { key: 'appointment_cancelled', label: 'Cancelled appointments', roles: ['therapist', 'owner', 'manager'] },
  { key: 'appointment_changed', label: 'Moved appointments', roles: ['therapist'] },
  { key: 'schedule', label: 'Shift changes', roles: ['therapist'] },
  { key: 'statement', label: 'Earnings statement ready', roles: ['therapist'] },
  { key: 'feedback', label: 'New guest ratings', roles: ['therapist'] },
  { key: 'booking_confirmed', label: 'Booking confirmed', roles: ['customer'] },
  { key: 'booking_changed', label: 'Booking changed', roles: ['customer'] },
  { key: 'booking_cancelled', label: 'Booking cancelled', roles: ['customer'] },
  { key: 'waitlist_open', label: 'A time opened up (waiting list)', roles: ['customer', 'owner', 'manager', 'receptionist'] },
  { key: 'feedback_reply', label: 'Replies to my feedback', roles: ['customer'] },
  { key: 'leave_request', label: 'Leave requests', roles: ['owner', 'manager'] },
  { key: 'leave_decision', label: 'Leave decisions', roles: ['therapist', 'manager', 'receptionist'] },
  { key: 'shift_request', label: 'Shift requests', roles: ['owner', 'manager', 'therapist'] },
  { key: 'reassign_needed', label: 'Bookings that need a new therapist', roles: ['owner', 'manager', 'receptionist'] },
  { key: 'low_stock', label: 'Low stock', roles: ['owner', 'manager'] },
  { key: 'stock_request', label: 'Supply requests', roles: ['owner', 'manager'] },
  { key: 'laundry', label: 'Laundry short', roles: ['owner', 'manager'] },
  { key: 'refund', label: 'Refunds given', roles: ['owner', 'manager'] },
  { key: 'cash_difference', label: 'Cash count differences', roles: ['owner', 'manager'] },
  { key: 'feedback_low', label: 'Low guest ratings', roles: ['owner', 'manager'] },
  { key: 'waitlist', label: 'New waiting list entries', roles: ['owner', 'manager', 'receptionist'] },
  { key: 'maintenance', label: 'Room maintenance', roles: ['owner', 'manager', 'receptionist'] },
]

function PrefsModal({ onClose }: { onClose: () => void }) {
  const { profile } = useAuth()
  const prefs = useLoad(() => api.notificationPrefs(), [])
  const [muted, setMuted] = useState<string[]>([])
  useEffect(() => { if (prefs.data) setMuted(prefs.data.muted) }, [prefs.data])
  const mine = KINDS.filter((k) => k.roles.includes(profile!.role))
  return (
    <Modal open onClose={onClose} title="Notification settings" subtitle="Turn off what you do not need. Important safety and booking messages for your customers still go out."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><ActionButton variant="primary" done="Settings saved" onAction={async () => { await api.saveNotificationPrefs({ ...(prefs.data ?? { email: false, sms: false, whatsapp: false, muted: [] }), muted }); onClose() }}>Save</ActionButton></>}>
      <ul className="divide-y divide-line/70">
        {mine.map((k) => (
          <li key={k.key}><label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 py-1.5 text-sm">
            <span>{k.label}</span>
            <input type="checkbox" className="h-5 w-5 accent-[rgb(var(--brand))]" checked={!muted.includes(k.key)}
              onChange={(e) => setMuted(e.target.checked ? muted.filter((m) => m !== k.key) : [...muted, k.key])} />
          </label></li>
        ))}
      </ul>
      <p className="mt-3 rounded-xl bg-raised px-3 py-2.5 text-xs text-muted">Notifications arrive here in the app. Email, SMS and WhatsApp need a paid sending service. They can be added once the spa connects one.</p>
    </Modal>
  )
}

export default function Notifications() {
  const [prefs, setPrefs] = useState(false)
  const nav = useNavigate()
  const list = useLoad(() => api.notifications(), [])
  useRealtime(['notifications'], () => void list.reload(true))
  const unread = (list.data ?? []).filter((n) => !n.read_at).length

  return (
    <>
      <PageHeader title="Notifications" subtitle={unread ? `${unread} unread` : 'You are all caught up'}
        actions={<>
          <Button icon={<Settings2 className="h-4 w-4" />} onClick={() => setPrefs(true)}>Settings</Button>
          {unread > 0 && <ActionButton icon={<CheckCheck className="h-4 w-4" />} onAction={async () => { await api.markAllRead(); await list.reload(true) }}>Mark all as read</ActionButton>}
        </>} />
      {prefs && <PrefsModal onClose={() => setPrefs(false)} />}
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<BellOff className="h-8 w-8" />} title="No notifications yet" hint="New bookings, changes, leave decisions and stock alerts appear here." /></Card> : (
          <div className="space-y-2">
            {rows.map((n) => (
              <button key={n.id} className={cx('card flex w-full items-start gap-3 p-3.5 text-left transition hover:border-brand/60', n.read_at && 'opacity-65')}
                onClick={async () => { if (!n.read_at) { await api.markRead(n.id).catch(() => undefined); void list.reload(true) } if (n.link) nav(n.link) }}>
                <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full" style={{ color: `rgb(var(${KIND_COLOR[n.kind] ?? '--info'}))`, background: `rgb(var(${KIND_COLOR[n.kind] ?? '--info'}) / 0.13)` }}><Bell className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2"><span className="font-semibold">{n.title}</span>{!n.read_at && <span className="h-2 w-2 rounded-full bg-brand" aria-label="unread" />}</span>
                  {n.body && <span className="block text-sm text-muted">{n.body}</span>}
                  <span className="block text-xs text-muted/80">{timeAgo(n.created_at)}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </Loadable>
    </>
  )
}
