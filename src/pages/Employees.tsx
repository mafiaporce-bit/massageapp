import { useState } from 'react'
import { Pencil, UserPlus } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { dayName, hhmm } from '../lib/format'
import { ROLE_LABEL, SPECIALIZATIONS, specLabel } from '../lib/constants'
import type { Profile, Schedule, Therapist } from '../lib/types'
import { ActionButton, Avatar, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, cx, useAsk, useToast } from '../components/ui'

type Day = { on: boolean; start: string; end: string; brk: boolean; bs: string; be: string }
const blank: Day = { on: false, start: '10:00', end: '19:00', brk: true, bs: '14:00', be: '15:00' }

export default function Employees() {
  const { branch, profile, branches } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const owner = profile?.role === 'owner'
  const [edit, setEdit] = useState<Therapist | null>(null)
  const [adding, setAdding] = useState(false)
  const [roleEdit, setRoleEdit] = useState<Profile | null>(null)

  const data = useLoad(async () => {
    const [staff, therapists] = await Promise.all([api.staff(branch?.id), api.therapists(branch?.id, true)])
    const schedules = await api.schedules(therapists.map((t) => t.id))
    return { staff, therapists, schedules }
  }, [branch?.id])

  const toggleActive = async (p: Profile) => {
    if (p.is_active && !(await ask({ title: `Deactivate ${p.full_name}?`, body: 'They will no longer be able to sign in or be booked. Their records are kept. You can reactivate them at any time.', confirm: 'Deactivate', danger: true }))) return
    try { await api.setActive(p.id, !p.is_active); toast.ok(p.is_active ? 'Account deactivated' : 'Account reactivated'); void data.reload(true) } catch (e) { toast.error(e) }
  }

  return (
    <>
      <PageHeader title="Employees" subtitle={branch?.name}
        actions={owner && <Button variant="primary" icon={<UserPlus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add staff member</Button>} />
      <Loadable state={data}>
        {({ staff, therapists, schedules }) => (
          <div className="space-y-6">
            {(['therapist', 'receptionist', 'manager', 'owner'] as const).map((role) => {
              const people = staff.filter((p) => p.role === role)
              if (people.length === 0) return null
              return (
                <section key={role}>
                  <h2 className="mb-2 text-2xl font-semibold">{ROLE_LABEL[role]}s <span className="font-sans text-sm font-medium text-muted">{people.length}</span></h2>
                  <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                    {people.map((p) => {
                      const t = therapists.find((x) => x.profile_id === p.id)
                      const days = t ? schedules.filter((s) => s.therapist_id === t.id) : []
                      const canToggle = p.id !== profile?.id && (owner || (role !== 'manager' && role !== 'owner'))
                      return (
                        <Card key={p.id} className={cx('p-4', !p.is_active && 'opacity-60')}>
                          <div className="flex items-start gap-3">
                            <Avatar name={p.full_name} src={t?.photo_url} size={46} />
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold">{p.full_name}</div>
                              <div className="truncate text-xs text-muted">{t ? `${t.employee_code} · ` : ''}{p.email}</div>
                              {p.phone && <div className="text-xs text-muted">{p.phone}</div>}
                            </div>
                            {!p.is_active && <Badge color="--danger">Inactive</Badge>}
                          </div>
                          {t && (
                            <>
                              <div className="mt-3 flex flex-wrap gap-1">{t.specializations.map((s) => <span key={s} className="chip bg-raised text-muted">{specLabel(s)}</span>)}</div>
                              <div className="mt-3 grid grid-cols-7 gap-1 text-center">
                                {[1, 2, 3, 4, 5, 6, 0].map((wd) => {
                                  const s = days.find((x) => x.weekday === wd)
                                  return (
                                    <div key={wd} title={s ? `${hhmm(s.start_time)}–${hhmm(s.end_time)}` : 'Day off'} className={cx('rounded-md py-1 text-[10px] leading-tight', s ? 'bg-brand/15 text-brand' : 'bg-raised text-muted')}>
                                      <div className="font-bold">{dayName(wd)}</div><div className="tabular">{s ? hhmm(s.start_time) : 'off'}</div>
                                    </div>
                                  )
                                })}
                              </div>
                            </>
                          )}
                          <div className="mt-3 flex flex-wrap gap-1.5">
                            {t && <Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdit(t)}>Skills &amp; hours</Button>}
                            {owner && p.id !== profile?.id && <Button size="sm" onClick={() => setRoleEdit(p)}>Role / branch</Button>}
                            {canToggle && <Button size="sm" variant="ghost" onClick={() => void toggleActive(p)}>{p.is_active ? 'Deactivate' : 'Reactivate'}</Button>}
                          </div>
                        </Card>
                      )
                    })}
                  </div>
                </section>
              )
            })}
            {staff.length === 0 && <Card><Empty title="No staff at this branch yet" /></Card>}
          </div>
        )}
      </Loadable>

      {edit && <TherapistModal t={edit} schedules={(data.data?.schedules ?? []).filter((s) => s.therapist_id === edit.id)} onClose={() => setEdit(null)} onDone={() => void data.reload(true)} />}
      {(adding || roleEdit) && <RoleModal person={roleEdit} branches={branches.filter((b) => b.is_active)} defaultBranch={branch?.id ?? ''} onClose={() => { setAdding(false); setRoleEdit(null) }} onDone={() => void data.reload(true)} />}
    </>
  )
}

function TherapistModal({ t, schedules, onClose, onDone }: { t: Therapist; schedules: Schedule[]; onClose: () => void; onDone: () => void }) {
  const [specs, setSpecs] = useState<string[]>(t.specializations)
  const [days, setDays] = useState<Day[]>(() => Array.from({ length: 7 }, (_, wd) => {
    const s = schedules.find((x) => x.weekday === wd)
    return s ? { on: true, start: hhmm(s.start_time), end: hhmm(s.end_time), brk: !!s.break_start, bs: hhmm(s.break_start) || '14:00', be: hhmm(s.break_end) || '15:00' } : { ...blank }
  }))
  const set = (wd: number, p: Partial<Day>) => setDays((d) => d.map((x, i) => (i === wd ? { ...x, ...p } : x)))

  const save = async () => {
    for (let wd = 0; wd < 7; wd++) {
      const d = days[wd]
      if (!d.on) continue
      if (d.end <= d.start) throw new Error(`${dayName(wd, true)}: the end time must be after the start time`)
      if (d.brk && (d.be <= d.bs || d.bs < d.start || d.be > d.end)) throw new Error(`${dayName(wd, true)}: the break must be inside working hours`)
    }
    await api.saveTherapist(t.id, { specializations: specs })
    await api.saveSchedule(t.id, days.map((d) => (d.on ? { weekday: 0, start_time: d.start, end_time: d.end, break_start: d.brk ? d.bs : null, break_end: d.brk ? d.be : null } : null)))
    onDone(); onClose()
  }

  return (
    <Modal open onClose={onClose} wide title={t.display_name} subtitle={`${t.employee_code} · skills and weekly working hours`}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Saved. Booking availability is updated.">Save</ActionButton></>}>
      <span className="label">Qualified for</span>
      <div className="mb-5 flex flex-wrap gap-1.5">
        {SPECIALIZATIONS.map((s) => {
          const on = specs.includes(s.key)
          return <button key={s.key} aria-pressed={on} onClick={() => setSpecs(on ? specs.filter((x) => x !== s.key) : [...specs, s.key])}
            className={cx('chip min-h-[36px] border px-3', on ? 'border-brand bg-brand/15 text-brand' : 'border-line text-muted')}>{s.label}</button>
        })}
      </div>
      <span className="label">Weekly hours</span>
      <div className="space-y-1.5">
        {[1, 2, 3, 4, 5, 6, 0].map((wd) => {
          const d = days[wd]
          return (
            <div key={wd} className="flex flex-wrap items-center gap-2 rounded-xl border border-line px-3 py-2">
              <label className="flex w-[104px] cursor-pointer items-center gap-2 text-sm font-semibold">
                <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={d.on} onChange={(e) => set(wd, { on: e.target.checked })} />{dayName(wd, true).slice(0, 3)}
              </label>
              {d.on ? (
                <>
                  <input type="time" aria-label="Start" className="input !min-h-[38px] !w-[112px] !py-0" value={d.start} onChange={(e) => set(wd, { start: e.target.value })} />
                  <span className="text-muted">to</span>
                  <input type="time" aria-label="End" className="input !min-h-[38px] !w-[112px] !py-0" value={d.end} onChange={(e) => set(wd, { end: e.target.value })} />
                  <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-xs text-muted">
                    <input type="checkbox" className="accent-[rgb(var(--brand))]" checked={d.brk} onChange={(e) => set(wd, { brk: e.target.checked })} />Break
                  </label>
                  {d.brk && (
                    <>
                      <input type="time" aria-label="Break start" className="input !min-h-[38px] !w-[104px] !py-0" value={d.bs} onChange={(e) => set(wd, { bs: e.target.value })} />
                      <input type="time" aria-label="Break end" className="input !min-h-[38px] !w-[104px] !py-0" value={d.be} onChange={(e) => set(wd, { be: e.target.value })} />
                    </>
                  )}
                </>
              ) : <span className="text-sm text-muted">Day off</span>}
            </div>
          )
        })}
      </div>
      <p className="mt-3 text-xs text-muted">Bookings are only offered inside these hours and never during the break. Existing bookings are not moved.</p>
    </Modal>
  )
}

function RoleModal({ person, branches, defaultBranch, onClose, onDone }: { person: Profile | null; branches: { id: string; name: string }[]; defaultBranch: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast()
  const [email, setEmail] = useState('')
  const [found, setFound] = useState<Pick<Profile, 'id' | 'full_name' | 'email' | 'role' | 'branch_id'> | null>(person)
  const [role, setRole] = useState<Profile['role']>(person && person.role !== 'customer' ? person.role : 'therapist')
  const [branchId, setBranchId] = useState(person?.branch_id ?? defaultBranch)
  const [busy, setBusy] = useState(false)

  const lookup = async () => {
    setBusy(true)
    try {
      const r = await api.findProfile(email)
      if (r.length === 0) toast.error('No account with that email. Ask them to create an account on the sign-in page first.')
      else setFound(r[0])
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }
  const save = async () => {
    await api.setRole(found!.id, role, role === 'owner' || role === 'customer' ? null : branchId)
    onDone(); onClose()
  }

  return (
    <Modal open onClose={onClose} title={person ? 'Change role or branch' : 'Add staff member'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button>{found && <ActionButton variant="primary" onAction={save} done="Saved. They see their new screens the next time they sign in.">Save</ActionButton>}</>}>
      {!found ? (
        <div className="space-y-3">
          <p className="text-sm text-muted">1. The new team member creates an account on the sign-in page (“New customer? Create an account”).<br />2. Enter their email here and choose their role.</p>
          <Field label="Their email"><input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoFocus /></Field>
          <Button variant="primary" busy={busy} disabled={!email.includes('@')} onClick={() => void lookup()}>Find account</Button>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="rounded-xl border border-line px-3 py-2.5"><div className="font-semibold">{found.full_name}</div><div className="text-xs text-muted">{found.email} · currently {ROLE_LABEL[found.role]}</div></div>
          <Field label="Role">
            <select className="input" value={role} onChange={(e) => setRole(e.target.value as Profile['role'])}>
              {(['therapist', 'receptionist', 'manager', 'owner', 'customer'] as const).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          </Field>
          {role !== 'owner' && role !== 'customer' && (
            <Field label="Branch"><select className="input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          )}
          {role === 'therapist' && found.role !== 'therapist' && <p className="text-xs text-muted">A therapist record is created with default hours (Mon–Sat 10:00–19:00). Adjust skills and hours afterwards.</p>}
          {role === 'owner' && <p className="text-xs text-warn">Owners can see and change everything in every branch.</p>}
        </div>
      )}
    </Modal>
  )
}
