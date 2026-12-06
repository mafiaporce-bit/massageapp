import { useMemo, useState } from 'react'
import { Clock, DoorOpen, Radio } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useInterval, useLoad, useNow, useRealtime } from '../lib/hooks'
import { countdown, hours, timeInTz } from '../lib/format'
import { STATUS_ORDER, THERAPIST_STATUS, specLabel } from '../lib/constants'
import type { BoardRow, TherapistStatus } from '../lib/types'
import { Avatar, Badge, Card, Empty, Loadable, PageHeader, cx } from '../components/ui'

export function TherapistCard({ t, tz, now }: { t: BoardRow; tz: string; now: number }) {
  const st = THERAPIST_STATUS[t.status]
  const color = `rgb(var(${st.var}))`
  return (
    <Card className="relative overflow-hidden p-4">
      <div className="absolute inset-x-0 top-0 h-1" style={{ background: color }} />
      <div className="flex items-start gap-3">
        <Avatar name={t.display_name} src={t.photo_url} size={52} ring={st.var} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[17px] font-semibold leading-tight">{t.display_name}</div>
          <div className="text-xs text-muted">{t.employee_code}{t.shift_start ? ` · ${t.shift_start}–${t.shift_end}` : ' · day off'}</div>
          <div className="mt-1.5"><Badge color={st.var} dot>{st.label}</Badge>{(t.late_minutes ?? 0) > 0 && <Badge color="--warn" className="ml-1.5">{t.late_minutes} min late</Badge>}</div>
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1">
        {t.specializations.map((s) => <span key={s} className="chip bg-raised text-muted">{specLabel(s)}</span>)}
      </div>

      {t.current && (
        <div className="mt-3 rounded-xl p-3" style={{ background: `rgb(var(${st.var}) / 0.09)` }}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold">{t.current.customer_name}</div>
              <div className="truncate text-xs text-muted">{t.current.service_name}</div>
            </div>
            <div className="text-right leading-none">
              <div className="tabular font-display text-[28px] font-semibold" style={{ color }}>{countdown(t.current.expected_end, now)}</div>
              <div className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">remaining</div>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between text-xs text-muted">
            <span><Clock className="mr-1 inline h-3 w-3" />{timeInTz(t.current.started_at, tz)} – {timeInTz(t.current.expected_end, tz)}</span>
            <span><DoorOpen className="mr-1 inline h-3 w-3" />{t.current.room_name}</span>
          </div>
        </div>
      )}

      <dl className="mt-3 space-y-1.5 text-sm">
        <div className="flex justify-between gap-3"><dt className="shrink-0 whitespace-nowrap text-muted">Next appointment</dt>
          <dd className="truncate text-right font-medium">{t.next ? `${timeInTz(t.next.starts_at, tz)} · ${t.next.customer_name}` : 'None today'}</dd></div>
        <div className="flex justify-between gap-3"><dt className="shrink-0 whitespace-nowrap text-muted">Next available</dt>
          <dd className="font-medium">{t.next_available_at ? (new Date(t.next_available_at).getTime() <= now + 30_000 ? 'Now' : timeInTz(t.next_available_at, tz)) : '—'}</dd></div>
        {!t.current && t.next && <div className="flex justify-between gap-3"><dt className="shrink-0 whitespace-nowrap text-muted">Room</dt><dd className="font-medium">{t.next.room_name}</dd></div>}
      </dl>
      <div className="mt-3 grid grid-cols-2 gap-2 border-t border-line pt-3 text-center">
        <div><div className="tabular font-display text-2xl font-semibold">{t.completed_today}</div><div className="text-[11px] text-muted">massages today</div></div>
        <div><div className="tabular font-display text-2xl font-semibold">{hours(t.minutes_today)}</div><div className="text-[11px] text-muted">treatment hours</div></div>
      </div>
    </Card>
  )
}

export default function LiveStatus() {
  const { branch, profile } = useAuth()
  const now = useNow(1000)
  const [filter, setFilter] = useState<TherapistStatus | ''>('')
  const board = useLoad(() => api.board(branch?.id), [branch?.id])
  useRealtime(['appointments', 'attendance', 'leave_requests'], () => void board.reload(true))
  useInterval(() => void board.reload(true), 30_000)   // statuses also change simply because time passes

  const counts = useMemo(() => {
    const c = {} as Record<TherapistStatus, number>
    for (const t of board.data ?? []) c[t.status] = (c[t.status] ?? 0) + 1
    return c
  }, [board.data])
  const tz = branch?.timezone ?? 'Asia/Dubai'

  return (
    <>
      <PageHeader title="Live Therapist Status" subtitle={<span className="inline-flex items-center gap-1.5"><Radio className="h-3.5 w-3.5 text-ok" /> Updates by itself · {branch?.name}{profile?.role === 'owner' ? '' : ''}</span>} />
      <div className="mb-4 flex flex-wrap gap-1.5">
        <button onClick={() => setFilter('')} className={cx('chip min-h-[34px] border px-3', filter === '' ? 'border-brand text-brand' : 'border-line text-muted')}>All {board.data?.length ?? ''}</button>
        {STATUS_ORDER.map((s) => (
          <button key={s} onClick={() => setFilter(filter === s ? '' : s)} aria-pressed={filter === s}
            className={cx('chip min-h-[34px] border px-3 transition', filter === s ? '' : 'opacity-80')}
            style={{ color: `rgb(var(${THERAPIST_STATUS[s].var}))`, borderColor: filter === s ? `rgb(var(${THERAPIST_STATUS[s].var}))` : 'rgb(var(--line))', background: `rgb(var(${THERAPIST_STATUS[s].var}) / ${filter === s ? 0.16 : 0.07})` }}>
            <span className="h-2 w-2 rounded-full" style={{ background: `rgb(var(${THERAPIST_STATUS[s].var}))` }} />
            {THERAPIST_STATUS[s].label} <span className="tabular font-bold">{counts[s] ?? 0}</span>
          </button>
        ))}
      </div>
      <Loadable state={board}>
        {(rows) => {
          const shown = rows.filter((t) => !filter || t.status === filter)
          if (shown.length === 0) return <Card><Empty title={filter ? `Nobody is ${THERAPIST_STATUS[filter].label.toLowerCase()} right now` : 'No therapists at this branch yet'} /></Card>
          return <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{shown.map((t) => <TherapistCard key={t.id} t={t} tz={tz} now={now} />)}</div>
        }}
      </Loadable>
    </>
  )
}
