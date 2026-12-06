// Team schedule & attendance: week calendar with day changes, shift requests,
// timesheets with overtime, holidays and the rotating QR check-in code.
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import QRCode from 'qrcode'
import { AlertTriangle, CalendarDays, Check, ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, Plus, QrCode, Trash2, X } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useInterval, useLoad, useRealtime } from '../lib/hooks'
import { addDays, dayName, hhmm, prettyDate, prettyDateTime, timeInTz, todayIn, weekStart, weekdayOf } from '../lib/format'
import { downloadCSV, downloadPDF, downloadXLSX, type ExportTable } from '../lib/export'
import { CREDIT_BY, CREDIT_TEXT } from '../lib/constants'
import type { Clash, ShiftRequest, TeamDay } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Tabs, cx, useAsk, useToast } from '../components/ui'

type Tab = 'schedule' | 'requests' | 'attendance' | 'holidays' | 'checkin'
const SOURCE: Record<TeamDay['source'], { label: string; var: string }> = {
  weekly: { label: 'Usual', var: '--muted' }, changed: { label: 'Changed', var: '--brand' }, off: { label: 'Off', var: '--st-off_duty' },
  leave: { label: 'Leave', var: '--st-on_leave' }, holiday: { label: 'Closed', var: '--accent' },
}
const KIND: Record<ShiftRequest['kind'], string> = { change: 'Different hours', off: 'Day off', swap: 'Swap shifts' }
const mins = (m: number | null) => (m == null ? '—' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}`)

export function ClashList({ list, tz }: { list: Clash[]; tz: string }) {
  if (!list.length) return null
  return (
    <div className="rounded-xl border border-warn/40 bg-warn/10 p-3 text-sm text-warn">
      <div className="mb-1 flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />{list.length} booking{list.length > 1 ? 's' : ''} outside the new hours</div>
      <ul className="space-y-0.5">{list.map((c) => <li key={c.id}>{timeInTz(c.starts_at, tz)} · {c.customer_name} · {c.service_name}</li>)}</ul>
      <p className="mt-1 text-xs">They are kept. Move them under Appointments.</p>
    </div>
  )
}

export default function Team() {
  const a = useAuth()
  const [params] = useSearchParams()
  const mgr = isManager(a.profile?.role)
  const owner = a.profile?.role === 'owner'
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'schedule')
  useEffect(() => { const t = params.get('tab') as Tab | null; if (t) setTab(t) }, [params])
  const tabs = [
    { key: 'schedule' as Tab, label: 'Schedule' },
    ...(mgr ? [{ key: 'requests' as Tab, label: 'Requests' }, { key: 'attendance' as Tab, label: 'Attendance' }] : []),
    { key: 'holidays' as Tab, label: 'Holidays' },
    { key: 'checkin' as Tab, label: 'Check-in code' },
  ]
  return (
    <>
      <PageHeader title="Team schedule" subtitle={`Shifts, requests, attendance and holidays · ${a.branch?.name ?? ''}`} />
      <Tabs value={tab} onChange={setTab} tabs={tabs} />
      {tab === 'schedule' && <Schedule mgr={mgr} />}
      {tab === 'requests' && mgr && <Requests />}
      {tab === 'attendance' && mgr && <Attendance />}
      {tab === 'holidays' && <Holidays owner={owner} />}
      {tab === 'checkin' && <CheckinCode />}
    </>
  )
}

function Schedule({ mgr }: { mgr: boolean }) {
  const a = useAuth()
  const toast = useToast()
  const tz = a.branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const [start, setStart] = useState(weekStart(today))
  const days = Array.from({ length: 7 }, (_, i) => addDays(start, i))
  const data = useLoad(() => api.teamSchedule(a.branch!.id, start, addDays(start, 6)), [a.branch?.id, start])
  useRealtime(['appointments', 'leave_requests', 'shift_requests'], () => void data.reload(true))
  const [edit, setEdit] = useState<TeamDay | null>(null)
  const [form, setForm] = useState({ mode: 'custom' as 'usual' | 'custom' | 'off', start: '', end: '', bs: '', be: '', note: '' })
  const [clash, setClash] = useState<Clash[]>([])
  useEffect(() => {
    if (!edit) return
    setClash([])
    setForm({ mode: edit.source === 'off' ? 'off' : 'custom', start: hhmm(edit.start_time) || '10:00', end: hhmm(edit.end_time) || '19:00',
      bs: hhmm(edit.break_start), be: hhmm(edit.break_end), note: edit.source === 'changed' || edit.source === 'off' ? edit.note ?? '' : '' })
  }, [edit])

  const byT = useMemo(() => {
    const m = new Map<string, { name: string; days: Record<string, TeamDay> }>()
    for (const d of data.data ?? []) {
      if (!m.has(d.therapist_id)) m.set(d.therapist_id, { name: d.display_name, days: {} })
      m.get(d.therapist_id)!.days[d.work_date] = d
    }
    return [...m.entries()]
  }, [data.data])

  const save = async () => {
    const e = edit!
    const r = await api.setShift({
      therapistId: e.therapist_id, date: e.work_date, clear: form.mode === 'usual', off: form.mode === 'off',
      start: form.start || null, end: form.end || null, breakStart: form.bs || null, breakEnd: form.be || null, note: form.note.trim() || null,
    })
    await data.reload(true)
    if (r.outside.length) { setClash(r.outside); toast.info('Saved. Some bookings are now outside the hours.') } else { setEdit(null); toast.ok('Shift saved, therapist notified') }
  }

  return (
    <>
      <Card className="mb-3 flex flex-wrap items-center gap-2 p-3">
        <Button size="sm" aria-label="Previous week" onClick={() => setStart(addDays(start, -7))}><ChevronLeft className="h-4 w-4" /></Button>
        <Button size="sm" onClick={() => setStart(weekStart(today))}>This week</Button>
        <Button size="sm" aria-label="Next week" onClick={() => setStart(addDays(start, 7))}><ChevronRight className="h-4 w-4" /></Button>
        <span className="font-display text-xl font-semibold">{prettyDate(start)} – {prettyDate(addDays(start, 6), { year: true })}</span>
        <div className="flex-1" />
        <div className="flex flex-wrap gap-1.5 text-xs">{Object.entries(SOURCE).map(([k, v]) => <Badge key={k} color={v.var}>{v.label}</Badge>)}</div>
      </Card>
      <Loadable state={data}>
        {() => byT.length === 0 ? <Card><Empty icon={<CalendarDays className="h-8 w-8" />} title="No therapists at this branch" /></Card> : (
          <Card className="p-1">
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Therapist</th>{days.map((d) => <th key={d} className={cx(d === today && 'text-brand')}>{dayName(weekdayOf(d))} {d.slice(8)}</th>)}<th className="text-right">Hours</th></tr></thead>
                <tbody>
                  {byT.map(([id, t]) => {
                    const total = days.reduce((s, d) => {
                      const x = t.days[d]
                      if (!x?.start_time || x.source === 'leave') return s
                      const [sh, sm] = x.start_time.split(':').map(Number), [eh, em] = x.end_time!.split(':').map(Number)
                      const br = x.break_start ? (Number(x.break_end!.slice(0, 2)) * 60 + Number(x.break_end!.slice(3, 5))) - (Number(x.break_start.slice(0, 2)) * 60 + Number(x.break_start.slice(3, 5))) : 0
                      return s + (eh * 60 + em) - (sh * 60 + sm) - br
                    }, 0)
                    return (
                      <tr key={id}>
                        <td className="whitespace-nowrap font-medium">{t.name}</td>
                        {days.map((d) => {
                          const x = t.days[d]
                          if (!x) return <td key={d} />
                          const s = SOURCE[x.source]
                          const off = x.source === 'off' || x.source === 'leave' || x.source === 'holiday' || !x.start_time
                          const body = (
                            <div className={cx('min-w-[92px] rounded-lg border px-2 py-1.5 text-left text-xs', x.source === 'changed' ? 'border-brand/60 bg-brand/5' : 'border-line', off && 'bg-raised/60')}>
                              {off ? <div className="font-semibold" style={{ color: `rgb(var(${s.var}))` }}>{x.source === 'holiday' ? 'Closed' : x.source === 'leave' ? 'On leave' : 'Off'}</div>
                                : <div className="tabular font-semibold">{hhmm(x.start_time)}–{hhmm(x.end_time)}</div>}
                              {!off && x.break_start && <div className="tabular text-muted">break {hhmm(x.break_start)}</div>}
                              {x.bookings > 0 && <div className={cx('text-muted', off && 'font-semibold text-warn')}>{x.bookings} booking{x.bookings > 1 ? 's' : ''}</div>}
                              {(x.holiday || (x.source !== 'weekly' && x.note)) && <div className="truncate text-muted" title={x.holiday ?? x.note ?? ''}>{x.holiday ?? x.note}</div>}
                            </div>
                          )
                          return <td key={d} className="!px-1.5 !py-1.5">{mgr && d >= today && x.source !== 'holiday' && x.source !== 'leave'
                            ? <button className="block w-full transition hover:opacity-80" onClick={() => setEdit(x)} aria-label={`Change ${t.name} on ${d}`}>{body}</button> : body}</td>
                        })}
                        <td className="tabular text-right text-muted">{mins(total)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}
      </Loadable>
      <p className="mt-2 text-xs text-muted">{mgr ? 'Tap a day to change it for that day only (split shift = a longer break). Weekly hours are under Employees.' : 'Only managers can change shifts.'}</p>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.display_name ?? ''} subtitle={edit ? prettyDate(edit.work_date, { long: true, year: true }) : ''}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>{clash.length ? 'Done' : 'Cancel'}</Button>{!clash.length && <ActionButton variant="primary" onAction={save}>Save</ActionButton>}</>}>
        {clash.length ? <ClashList list={clash} tz={tz} /> : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1.5" role="radiogroup">
              {([['usual', 'Usual hours'], ['custom', 'Different hours'], ['off', 'Day off']] as const).map(([k, l]) => (
                <button key={k} role="radio" aria-checked={form.mode === k} onClick={() => setForm({ ...form, mode: k })}
                  className={cx('min-h-[44px] rounded-xl border text-sm font-semibold', form.mode === k ? 'border-brand bg-brand text-brand-ink' : 'border-line')}>{l}</button>
              ))}
            </div>
            {form.mode === 'custom' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label="Start"><input type="time" className="input" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></Field>
                <Field label="End"><input type="time" className="input" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></Field>
                <Field label="Break from (optional)"><input type="time" className="input" value={form.bs} onChange={(e) => setForm({ ...form, bs: e.target.value })} /></Field>
                <Field label="Break until"><input type="time" className="input" value={form.be} onChange={(e) => setForm({ ...form, be: e.target.value })} /></Field>
              </div>
            )}
            {form.mode !== 'usual' && <Field label="Note (shown to the therapist)"><input className="input" value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder="e.g. covering for Maria" /></Field>}
            {edit && edit.bookings > 0 && <p className="text-xs text-muted">{edit.bookings} booking{edit.bookings > 1 ? 's' : ''} that day. Bookings are never cancelled by a shift change.</p>}
          </div>
        )}
      </Modal>
    </>
  )
}

function Requests() {
  const a = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const tz = a.branch?.timezone ?? 'Asia/Dubai'
  const list = useLoad(() => api.shiftRequests(a.profile?.role === 'owner' ? a.branch?.id : null), [a.branch?.id])
  useRealtime(['shift_requests'], () => void list.reload(true))
  const decide = async (r: ShiftRequest, approve: boolean) => {
    let note: string | null = null
    if (!approve) {
      const x = await ask({ title: 'Say no to this request?', confirm: 'Decline', danger: true, input: { label: 'Reason (sent to the therapist)', required: true } })
      if (typeof x !== 'string') return
      note = x
    }
    try {
      const res = await api.decideShift(r.id, approve, note)
      toast.ok(approve ? `Approved.${res.outside.length ? ` ${res.outside.length} booking(s) now need another therapist.` : ''}` : 'Declined')
      await list.reload(true)
    } catch (e) { toast.error(e) }
  }
  return (
    <Loadable state={list}>
      {(rows) => rows.length === 0 ? <Card><Empty title="No shift requests" hint="Therapists ask for different hours, a day off or a swap from My Schedule." /></Card> : (
        <div className="grid gap-3 lg:grid-cols-2">
          {rows.map((r) => (
            <Card key={r.id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div><div className="font-semibold">{r.therapist_name}</div><div className="text-sm text-muted">{prettyDate(r.work_date, { long: true })}</div></div>
                <Badge color={r.status === 'pending' ? '--warn' : r.status === 'approved' ? '--ok' : '--st-off_duty'}>{r.status}</Badge>
              </div>
              <div className="mt-2 text-sm">
                <b>{KIND[r.kind]}</b>
                {r.kind === 'change' && <> · {hhmm(r.start_time)}–{hhmm(r.end_time)}</>}
                {r.kind === 'swap' && <> with {r.swap_name}</>}
                <span className="text-muted"> (now: {r.current_shift})</span>
              </div>
              <p className="mt-1 text-sm text-muted">“{r.reason}”</p>
              {r.decision_note && <p className="mt-1 text-xs text-muted">Note: {r.decision_note}</p>}
              {r.status === 'pending' && (
                <>
                  {r.outside.length > 0 && <div className="mt-2"><ClashList list={r.outside} tz={tz} /></div>}
                  <div className="mt-3 flex justify-end gap-2">
                    <Button size="sm" variant="danger" icon={<X className="h-4 w-4" />} onClick={() => void decide(r, false)}>Decline</Button>
                    <Button size="sm" variant="primary" icon={<Check className="h-4 w-4" />} onClick={() => void decide(r, true)}>Approve</Button>
                  </div>
                </>
              )}
            </Card>
          ))}
        </div>
      )}
    </Loadable>
  )
}

function Attendance() {
  const a = useAuth()
  const toast = useToast()
  const tz = a.branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const [from, setFrom] = useState(addDays(today, -13))
  const [to, setTo] = useState(today)
  const data = useLoad(() => api.attendanceHistory({ branchId: a.branch?.id, from, to }), [a.branch?.id, from, to])
  const summary = useMemo(() => {
    const m = new Map<string, { name: string; days: number; late: number; worked: number; overtime: number }>()
    for (const r of data.data ?? []) {
      const x = m.get(r.profile_id) ?? { name: r.full_name, days: 0, late: 0, worked: 0, overtime: 0 }
      x.days += 1; x.late += r.late_minutes > 0 ? 1 : 0; x.worked += r.worked_minutes ?? 0; x.overtime += r.overtime_minutes
      m.set(r.profile_id, x)
    }
    return [...m.values()].sort((p, q) => p.name.localeCompare(q.name))
  }, [data.data])
  const table = (): ExportTable => ({
    title: 'Timesheet', subtitle: `${prettyDate(from, { year: true })} to ${prettyDate(to, { year: true })} · ${a.branch?.name ?? ''}`,
    fileName: `Timesheet ${a.branch?.code ?? ''} ${from} to ${to}`,
    columns: [{ key: 'work_date', label: 'Date', type: 'date' }, { key: 'full_name', label: 'Name', type: 'text' }, { key: 'role', label: 'Role', type: 'text' },
      { key: 'in', label: 'In', type: 'text' }, { key: 'out', label: 'Out', type: 'text' }, { key: 'late_minutes', label: 'Late (min)', type: 'number' },
      { key: 'break_minutes', label: 'Break (min)', type: 'number' }, { key: 'worked_h', label: 'Worked (h)', type: 'number' },
      { key: 'scheduled_h', label: 'Scheduled (h)', type: 'number' }, { key: 'overtime_h', label: 'Overtime (h)', type: 'number' }],
    rows: (data.data ?? []).map((r) => ({ ...r, in: r.check_in_at ? timeInTz(r.check_in_at, r.timezone) : '', out: r.check_out_at ? timeInTz(r.check_out_at, r.timezone) : '',
      worked_h: r.worked_minutes == null ? null : Math.round(r.worked_minutes / 6) / 10, scheduled_h: Math.round(r.scheduled_minutes / 6) / 10, overtime_h: Math.round(r.overtime_minutes / 6) / 10 })),
  })
  const exp = async (k: string) => {
    try { if (k === 'csv') downloadCSV(table()); else if (k === 'xlsx') downloadXLSX(table()); else await downloadPDF({ ...table(), business: String(a.settings.business_name ?? ''), footer: CREDIT_TEXT + CREDIT_BY }) }
    catch (e) { toast.error(e) }
  }
  return (
    <>
      <Card className="mb-3 flex flex-wrap items-center gap-2 p-3">
        <input type="date" className="input !min-h-[38px] !w-auto" aria-label="From" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
        <span className="text-sm text-muted">to</span>
        <input type="date" className="input !min-h-[38px] !w-auto" aria-label="To" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} />
        <div className="flex-1" />
        <Button size="sm" icon={<Download className="h-4 w-4" />} disabled={!data.data?.length} onClick={() => void exp('csv')}>CSV</Button>
        <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} disabled={!data.data?.length} onClick={() => void exp('xlsx')}>Excel</Button>
        <Button size="sm" icon={<FileText className="h-4 w-4" />} disabled={!data.data?.length} onClick={() => void exp('pdf')}>PDF</Button>
      </Card>
      <Loadable state={data}>
        {(rows) => rows.length === 0 ? <Card><Empty title="No attendance in this period" /></Card> : (
          <div className="space-y-4">
            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
              {summary.map((s) => (
                <Card key={s.name} className="p-3">
                  <div className="font-semibold">{s.name}</div>
                  <div className="tabular mt-1 text-sm text-muted">{s.days} days · {mins(s.worked)} worked</div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">{s.late > 0 && <Badge color="--warn">late {s.late}×</Badge>}{s.overtime > 0 && <Badge color="--info">overtime {mins(s.overtime)}</Badge>}</div>
                </Card>
              ))}
            </div>
            <Card className="p-1">
              <div className="table-wrap max-h-[60vh] overflow-y-auto">
                <table className="data">
                  <thead className="sticky top-0 bg-surface"><tr><th>Date</th><th>Name</th><th>In</th><th>Out</th><th className="text-right">Late</th><th className="text-right">Break</th><th className="text-right">Worked</th><th className="text-right">Overtime</th></tr></thead>
                  <tbody>{rows.map((r) => (
                    <tr key={r.profile_id + r.work_date}>
                      <td className="whitespace-nowrap">{prettyDate(r.work_date)}</td><td>{r.full_name}<span className="ml-1 text-xs capitalize text-muted">{r.role}</span></td>
                      <td className="tabular">{r.check_in_at ? timeInTz(r.check_in_at, r.timezone) : '—'}</td>
                      <td className="tabular">{r.check_out_at ? timeInTz(r.check_out_at, r.timezone) : <span className="text-muted">—</span>}</td>
                      <td className={cx('tabular text-right', r.late_minutes > 0 && 'text-warn')}>{r.late_minutes ? `${r.late_minutes} min` : '—'}</td>
                      <td className="tabular text-right">{r.break_minutes ? `${r.break_minutes} min` : '—'}</td>
                      <td className="tabular text-right">{mins(r.worked_minutes)}</td>
                      <td className={cx('tabular text-right', r.overtime_minutes > 0 && 'font-semibold text-info')}>{r.overtime_minutes ? mins(r.overtime_minutes) : '—'}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Card>
            <p className="text-xs text-muted">Overtime = worked time beyond the scheduled shift, counted from 15 minutes.</p>
          </div>
        )}
      </Loadable>
    </>
  )
}

function Holidays({ owner }: { owner: boolean }) {
  const a = useAuth()
  const list = useLoad(() => api.holidays(), [])
  const [f, setF] = useState({ date: '', name: '', all: true, closed: true })
  const branchName = (id: string | null) => (id ? a.branches.find((b) => b.id === id)?.name ?? 'One branch' : 'All branches')
  return (
    <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
      <Card className="p-4">
        <h2 className="mb-3 text-2xl font-semibold">Holidays</h2>
        <Loadable state={list}>
          {(rows) => rows.length === 0 ? <Empty title="No holidays added" /> : (
            <ul className="divide-y divide-line/70">
              {rows.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div><div className="font-medium">{h.name}</div><div className="text-xs text-muted">{prettyDate(h.holiday_date, { long: true, year: true })} · {branchName(h.branch_id)}</div></div>
                  <span className="flex items-center gap-2"><Badge color={h.closed ? '--accent' : '--ok'}>{h.closed ? 'Closed' : 'Open'}</Badge>
                    {owner && <ActionButton size="sm" variant="ghost" aria-label="Remove" done="Removed" onAction={async () => { await api.deleteHoliday(h.id); await list.reload(true) }}><Trash2 className="h-4 w-4" /></ActionButton>}</span>
                </li>
              ))}
            </ul>
          )}
        </Loadable>
      </Card>
      {owner && (
        <Card className="p-4">
          <h2 className="mb-3 text-2xl font-semibold">Add a holiday</h2>
          <div className="space-y-3">
            <Field label="Date"><input type="date" className="input" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Eid Al Adha" /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.all} onChange={(e) => setF({ ...f, all: e.target.checked })} />All branches (otherwise {a.branch?.name})</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.closed} onChange={(e) => setF({ ...f, closed: e.target.checked })} />Closed (no bookings that day)</label>
            <ActionButton variant="primary" icon={<Plus className="h-4 w-4" />} disabled={!f.date || !f.name.trim()} done="Holiday added"
              onAction={async () => { await api.saveHoliday({ holiday_date: f.date, name: f.name.trim(), branch_id: f.all ? null : a.branch!.id, closed: f.closed }); setF({ ...f, date: '', name: '' }); await list.reload(true) }}>Add holiday</ActionButton>
            <p className="text-xs text-muted">Existing bookings on a closed day are kept. Move or cancel them under Appointments.</p>
          </div>
        </Card>
      )}
    </div>
  )
}

function CheckinCode() {
  const a = useAuth()
  const [img, setImg] = useState('')
  const code = useLoad(() => api.attendanceQr(a.branch!.id), [a.branch?.id])
  useInterval(() => void code.reload(true), 5000)
  const link = code.data ? `${window.location.origin}/t/home?checkin=${code.data.code}` : ''
  useEffect(() => {
    if (!link) return
    void QRCode.toDataURL(link, { margin: 1, width: 560, color: { dark: '#1f2e25', light: '#ffffff' } }).then(setImg).catch(() => setImg(''))
  }, [link])
  return (
    <Card className="mx-auto max-w-md p-6 text-center">
      <div className="mb-1 flex items-center justify-center gap-2 text-brand"><QrCode className="h-5 w-5" /><span className="text-sm font-semibold uppercase tracking-wider">Staff check-in</span></div>
      <h2 className="text-2xl font-semibold">{a.branch?.name}</h2>
      <p className="mb-4 text-sm text-muted">Staff scan this with their phone camera, or type the code on their Home screen.</p>
      <Loadable state={code}>
        {(c) => (
          <>
            {img ? <img src={img} alt={`Check-in code ${c.code}`} className="mx-auto aspect-square w-full max-w-[300px] rounded-2xl border border-line bg-white p-2" />
              : <div className="mx-auto aspect-square w-full max-w-[300px] rounded-2xl bg-raised" />}
            <div className="tabular mt-4 font-display text-5xl font-semibold tracking-[0.2em]">{c.code}</div>
            <div className="mt-1 text-xs text-muted">Changes every 30 seconds · now {prettyDateTime(new Date().toISOString(), a.branch?.timezone ?? 'Asia/Dubai')}</div>
          </>
        )}
      </Loadable>
      <p className="mt-4 text-xs text-muted">Leave this open on the reception screen or tablet. The owner can make the code required under Settings → Policies.</p>
    </Card>
  )
}
