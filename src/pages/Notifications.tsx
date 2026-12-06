import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, CheckCheck } from 'lucide-react'
import { api } from '../lib/api'
import { useLoad, useRealtime } from '../lib/hooks'
import { timeAgo } from '../lib/format'
import { ActionButton, Card, Empty, Loadable, PageHeader, cx } from '../components/ui'

const KIND_COLOR: Record<string, string> = {
  low_stock: '--warn', reassign_needed: '--warn', maintenance: '--warn', leave_request: '--brand', leave_decision: '--brand',
  appointment_cancelled: '--danger', booking_cancelled: '--danger', customer_arrived: '--ok', booking_confirmed: '--ok',
}

export default function Notifications() {
  const nav = useNavigate()
  const list = useLoad(() => api.notifications(), [])
  useRealtime(['notifications'], () => void list.reload(true))
  const unread = (list.data ?? []).filter((n) => !n.read_at).length

  return (
    <>
      <PageHeader title="Notifications" subtitle={unread ? `${unread} unread` : 'You are all caught up'}
        actions={unread > 0 && <ActionButton icon={<CheckCheck className="h-4 w-4" />} onAction={async () => { await api.markAllRead(); await list.reload(true) }}>Mark all as read</ActionButton>} />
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
