import { useState } from 'react'
import { DoorOpen, Pencil, Plus, Sparkles, Wrench } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useInterval, useLoad, useNow, useRealtime } from '../lib/hooks'
import { countdown, dayRange, timeInTz, todayIn } from '../lib/format'
import { roomState } from '../lib/derive'
import { ROOM_STATUS, ROOM_TYPES, roomTypeLabel } from '../lib/constants'
import type { Room } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, useAsk, useToast } from '../components/ui'

export default function Rooms() {
  const { branch, profile, settings } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const now = useNow(1000)
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const [edit, setEdit] = useState<Partial<Room> | null>(null)
  const [equip, setEquip] = useState('')
  const openEdit = (r: Partial<Room>) => { setEdit(r); setEquip((r.equipment ?? []).join(', ')) }
  const canEdit = isManager(profile?.role)
  const windowMin = Number(settings.reserved_window_minutes ?? 30)

  const data = useLoad(async () => {
    const [from, to] = dayRange(todayIn(tz), tz)
    const [rooms, appts] = await Promise.all([api.rooms(branch!.id), api.appointments(from, to, { branchId: branch!.id })])
    return { rooms, appts }
  }, [branch?.id])
  useRealtime(['rooms', 'appointments'], () => void data.reload(true))
  useInterval(() => void data.reload(true), 60_000)

  const setStatus = async (room: Room, status: string, label: string) => {
    if (status === 'maintenance' || status === 'out_of_service') {
      const ok = await ask({ title: `Mark ${room.name} as ${label}?`, body: 'It cannot be booked until it is put back in service. Existing bookings in this room stay as they are and will need another room.', confirm: 'Yes, mark it' })
      if (!ok) return
    }
    const r = await api.setRoomStatus(room.id, status)
    if (r.upcoming > 0) toast.info(`${r.upcoming} upcoming booking(s) in ${room.name} need another room. Managers have been notified.`)
    await data.reload(true)
  }

  const save = async () => {
    if (!edit?.name?.trim()) throw new Error('Enter a room name or number')
    const row = { name: edit.name.trim(), room_type: edit.room_type ?? 'single', equipment: equip.split(',').map((x) => x.trim()).filter(Boolean) }
    await api.saveRoom(edit.id ?? null, edit.id ? row : { ...row, branch_id: branch!.id })
    setEdit(null)
    await data.reload(true)
  }

  return (
    <>
      <PageHeader title="Rooms" subtitle={`Live room availability · ${branch?.name ?? ''}`}
        actions={canEdit && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => openEdit({ room_type: 'single', equipment: [] })}>Add room</Button>} />
      <Loadable state={data}>
        {({ rooms, appts }) => rooms.length === 0 ? <Card><Empty icon={<DoorOpen className="h-8 w-8" />} title="No rooms yet" hint="Add this branch's treatment rooms to start taking bookings." /></Card> : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {rooms.map((room) => {
              const { state, current, next } = roomState(room, appts, now, windowMin)
              const st = ROOM_STATUS[state]
              const cur = current[0]
              const end = cur?.started_at ? new Date(new Date(cur.started_at).getTime() + cur.duration_min * 60000).toISOString() : cur?.ends_at
              return (
                <Card key={room.id} className="relative flex flex-col overflow-hidden p-4">
                  <div className="absolute inset-x-0 top-0 h-1" style={{ background: `rgb(var(${st.var}))` }} />
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-display text-2xl font-semibold leading-tight">{room.name}</div>
                      <div className="text-xs text-muted">{roomTypeLabel(room.room_type)} room</div>
                    </div>
                    <Badge color={st.var} dot>{st.label}</Badge>
                  </div>

                  {cur && end ? (
                    <div className="mt-3 rounded-xl p-3" style={{ background: `rgb(var(${st.var}) / 0.09)` }}>
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold">{current.map((c) => c.customer_name).filter((v, i, a) => a.indexOf(v) === i).join(' & ')}</div>
                          <div className="truncate text-xs text-muted">{cur.service_name}</div>
                          <div className="truncate text-xs text-muted">{current.map((c) => c.therapist_name).join(' & ')}</div>
                        </div>
                        <div className="text-right leading-none">
                          <div className="tabular font-display text-[26px] font-semibold" style={{ color: `rgb(var(${st.var}))` }}>{countdown(end, now)}</div>
                          <div className="mt-0.5 text-[10px] uppercase tracking-wider text-muted">remaining</div>
                        </div>
                      </div>
                    </div>
                  ) : state === 'cleaning' ? (
                    <p className="mt-3 rounded-xl bg-raised px-3 py-2.5 text-sm text-muted">Waiting for cleaning to be confirmed before the next guest.</p>
                  ) : null}

                  <dl className="mt-3 space-y-1.5 text-sm">
                    <div className="flex justify-between gap-3"><dt className="shrink-0 whitespace-nowrap text-muted">Next booking</dt>
                      <dd className="truncate text-right font-medium">{next ? `${timeInTz(next.starts_at, tz)} · ${next.customer_name}` : 'None today'}</dd></div>
                    {next && <div className="flex justify-between gap-3"><dt className="shrink-0 whitespace-nowrap text-muted">Therapist</dt><dd className="truncate font-medium">{next.therapist_name}</dd></div>}
                    <div className="flex justify-between gap-3"><dt className="shrink-0 whitespace-nowrap text-muted">Cleaning</dt>
                      <dd className="font-medium">{room.status === 'cleaning' ? 'Needed' : state === 'occupied' ? 'After session' : 'Clean'}</dd></div>
                  </dl>
                  {room.equipment.length > 0 && <div className="mt-3 flex flex-wrap gap-1">{room.equipment.map((e) => <span key={e} className="chip bg-raised text-muted">{e}</span>)}</div>}

                  <div className="mt-auto flex flex-wrap gap-1.5 pt-4">
                    {room.status === 'cleaning' && <ActionButton size="sm" variant="primary" icon={<Sparkles className="h-3.5 w-3.5" />} onAction={() => setStatus(room, 'available', '')} done={`${room.name} is ready`}>Confirm cleaned</ActionButton>}
                    {room.status === 'available' && state !== 'occupied' && <ActionButton size="sm" onAction={() => setStatus(room, 'cleaning', '')}>Needs cleaning</ActionButton>}
                    {(room.status === 'maintenance' || room.status === 'out_of_service')
                      ? <ActionButton size="sm" variant="primary" onAction={() => setStatus(room, 'available', '')} done={`${room.name} is back in service`}>Back in service</ActionButton>
                      : state !== 'occupied' && (
                        <>
                          <ActionButton size="sm" icon={<Wrench className="h-3.5 w-3.5" />} onAction={() => setStatus(room, 'maintenance', 'under maintenance')}>Maintenance</ActionButton>
                          <ActionButton size="sm" onAction={() => setStatus(room, 'out_of_service', 'out of service')}>Out of service</ActionButton>
                        </>
                      )}
                    {canEdit && <Button size="sm" variant="ghost" aria-label={`Edit ${room.name}`} onClick={() => openEdit(room)}><Pencil className="h-3.5 w-3.5" /></Button>}
                  </div>
                </Card>
              )
            })}
          </div>
        )}
      </Loadable>

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit room' : 'Add room'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Room saved">Save</ActionButton></>}>
        <div className="space-y-3">
          <Field label="Room name or number"><input className="input" value={edit?.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} placeholder="Room 5" /></Field>
          <Field label="Room type" hint="Services only use rooms of a type they allow">
            <select className="input" value={edit?.room_type ?? 'single'} onChange={(e) => setEdit({ ...edit, room_type: e.target.value })}>
              {ROOM_TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
            </select>
          </Field>
          <Field label="Equipment" hint="Separate with commas">
            <input className="input" value={equip} onChange={(e) => setEquip(e.target.value)} placeholder="Massage bed, Towel warmer" />
          </Field>
        </div>
      </Modal>
    </>
  )
}
