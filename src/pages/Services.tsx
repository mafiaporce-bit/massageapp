import { useState } from 'react'
import { Clock, Pencil, Plus, Sparkles, Trash2, Users } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { duration, money, qty } from '../lib/format'
import { ROOM_TYPES, SPECIALIZATIONS, roomTypeLabel, specLabel } from '../lib/constants'
import type { Service } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Spinner, cx, useToast } from '../components/ui'
import { SpaArt, artFor } from '../components/brand'

export default function Services() {
  const { profile, currency } = useAuth()
  const owner = profile?.role === 'owner'
  const [edit, setEdit] = useState<Partial<Service> | null>(null)
  const list = useLoad(() => api.services(true), [])

  return (
    <>
      <PageHeader title="Services" subtitle={owner ? 'Your treatment menu, prices and what each service needs' : 'Treatment menu and prices'}
        actions={owner && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ category: 'Massage', duration_min: 60, price: 0, buffer_min: 15, allowed_room_types: ['single'], therapists_required: 1, commission_type: 'percent', commission_value: 10, is_active: true })}>Add service</Button>} />
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<Sparkles className="h-8 w-8" />} title="No services yet" /></Card> : (
          <div className="space-y-6">
            {[...new Set(rows.map((s) => s.category))].map((cat) => (
              <section key={cat}>
                <h2 className="mb-2 text-2xl font-semibold">{cat}</h2>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {rows.filter((s) => s.category === cat).map((s) => (
                    <Card key={s.id} className={cx('flex flex-col overflow-hidden', !s.is_active && 'opacity-55')}>
                      <SpaArt kind={artFor(s)} src={s.image_url} alt={s.name} className="aspect-[16/6] w-full" />
                      <div className="flex flex-1 flex-col p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="font-display text-[22px] font-semibold leading-tight">{s.name}</div>
                        <div className="shrink-0 text-right"><div className="font-semibold text-brand">{money(s.price, currency)}</div>{!s.is_active && <Badge>Inactive</Badge>}</div>
                      </div>
                      <p className="mt-1 flex-1 text-sm text-muted">{s.description}</p>
                      <div className="mt-3 flex flex-wrap gap-1.5">
                        <Badge><Clock className="h-3 w-3" />{duration(s.duration_min)} + {s.buffer_min} min prep</Badge>
                        {s.required_specialization && <Badge color="--info">Needs {specLabel(s.required_specialization)}</Badge>}
                        {s.therapists_required === 2 && <Badge color="--info"><Users className="h-3 w-3" />2 therapists</Badge>}
                        <Badge>{s.allowed_room_types.map(roomTypeLabel).join(' / ')} room</Badge>
                        {owner && <Badge color="--brand">Commission {s.commission_type === 'percent' ? `${s.commission_value}%` : money(s.commission_value, currency)}</Badge>}
                      </div>
                      {owner && <div className="mt-3"><Button size="sm" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdit(s)}>Edit</Button></div>}
                      </div>
                    </Card>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </Loadable>
      {edit && <ServiceModal svc={edit} onClose={() => setEdit(null)} onDone={() => void list.reload(true)} />}
    </>
  )
}

function ServiceModal({ svc, onClose, onDone }: { svc: Partial<Service>; onClose: () => void; onDone: () => void }) {
  const { currency } = useAuth()
  const toast = useToast()
  const [f, setF] = useState<Partial<Service>>(svc)
  const [itemId, setItemId] = useState('')
  const [amount, setAmount] = useState('')
  const supplies = useLoad(() => (svc.id ? api.serviceSupplies(svc.id) : Promise.resolve([])), [svc.id])
  const items = useLoad(() => api.items(), [])
  const up = (p: Partial<Service>) => setF((x) => ({ ...x, ...p }))

  const save = async () => {
    if (!f.name?.trim()) throw new Error('Enter the service name')
    if (!f.duration_min || f.duration_min < 15) throw new Error('Duration must be at least 15 minutes')
    if (!f.allowed_room_types?.length) throw new Error('Choose at least one room type')
    await api.saveService(svc.id ?? null, {
      name: f.name.trim(), description: f.description?.trim() || null, category: f.category?.trim() || 'Massage',
      duration_min: Number(f.duration_min), price: Number(f.price) || 0, required_specialization: f.required_specialization || null,
      allowed_room_types: f.allowed_room_types, therapists_required: f.therapists_required ?? 1, buffer_min: Number(f.buffer_min) || 0,
      commission_type: f.commission_type ?? 'percent', commission_value: Number(f.commission_value) || 0, is_active: f.is_active ?? true,
      image_url: f.image_url?.trim() || null,
    })
    onDone(); onClose()
  }
  const addSupply = async () => {
    try {
      if (!itemId || !(Number(amount) > 0)) throw new Error('Choose an item and a quantity')
      await api.setServiceSupply(svc.id!, itemId, Number(amount)); setItemId(''); setAmount(''); await supplies.reload(true)
    } catch (e) { toast.error(e) }
  }

  return (
    <Modal open onClose={onClose} wide title={svc.id ? 'Edit service' : 'Add service'}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Service saved">Save</ActionButton></>}>
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Service name" className="md:col-span-2"><input className="input" value={f.name ?? ''} onChange={(e) => up({ name: e.target.value })} placeholder="Swedish Massage · 60 min" /></Field>
        <Field label="Description" className="md:col-span-2"><textarea className="input" value={f.description ?? ''} onChange={(e) => up({ description: e.target.value })} /></Field>
        <Field label="Photo link (optional)" className="md:col-span-2" hint="Paste the web address of a photo (https://…). Without one, a soft illustration is shown.">
          <input className="input" inputMode="url" value={f.image_url ?? ''} onChange={(e) => up({ image_url: e.target.value })} placeholder="https://…/swedish.jpg" />
        </Field>
        <Field label="Category"><input className="input" value={f.category ?? ''} onChange={(e) => up({ category: e.target.value })} /></Field>
        <Field label={`Price (${currency})`}><input className="input" type="number" min="0" step="any" value={f.price ?? 0} onChange={(e) => up({ price: Number(e.target.value) })} /></Field>
        <Field label="Duration (minutes)"><input className="input" type="number" min="15" step="5" value={f.duration_min ?? 60} onChange={(e) => up({ duration_min: Number(e.target.value) })} /></Field>
        <Field label="Preparation & cleaning (minutes)" hint="Blocked after each session for therapist and room"><input className="input" type="number" min="0" step="5" value={f.buffer_min ?? 15} onChange={(e) => up({ buffer_min: Number(e.target.value) })} /></Field>
        <Field label="Therapist qualification needed">
          <select className="input" value={f.required_specialization ?? ''} onChange={(e) => up({ required_specialization: e.target.value || null })}>
            <option value="">Any therapist</option>{SPECIALIZATIONS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </Field>
        <Field label="Therapists per booking">
          <select className="input" value={f.therapists_required ?? 1} onChange={(e) => up({ therapists_required: Number(e.target.value) })}>
            <option value={1}>1 (single guest)</option><option value={2}>2 (couples: two guests, one room)</option>
          </select>
        </Field>
        <div className="md:col-span-2">
          <span className="label">Room types it can use (first choice first)</span>
          <div className="flex flex-wrap gap-1.5">
            {ROOM_TYPES.map((r) => {
              const on = f.allowed_room_types?.includes(r.key)
              return <button key={r.key} aria-pressed={!!on} onClick={() => up({ allowed_room_types: on ? f.allowed_room_types!.filter((x) => x !== r.key) : [...(f.allowed_room_types ?? []), r.key] })}
                className={cx('chip min-h-[36px] border px-3', on ? 'border-brand bg-brand/15 text-brand' : 'border-line text-muted')}>{on ? `${f.allowed_room_types!.indexOf(r.key) + 1}. ` : ''}{r.label}</button>
            })}
          </div>
        </div>
        <Field label="Commission type">
          <select className="input" value={f.commission_type ?? 'percent'} onChange={(e) => up({ commission_type: e.target.value as Service['commission_type'] })}>
            <option value="percent">Percentage of price</option><option value="fixed">Fixed amount per massage</option>
          </select>
        </Field>
        <Field label={f.commission_type === 'fixed' ? `Commission (${currency})` : 'Commission (%)'} hint="Used by the commission statements in the next update">
          <input className="input" type="number" min="0" step="any" value={f.commission_value ?? 0} onChange={(e) => up({ commission_value: Number(e.target.value) })} />
        </Field>
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-line px-3 text-sm md:col-span-2">
          <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={f.is_active ?? true} onChange={(e) => up({ is_active: e.target.checked })} />
          Active (can be booked)
        </label>

        <div className="md:col-span-2">
          <span className="label">Supplies used per guest</span>
          {!svc.id ? <p className="text-sm text-muted">Save the service first, then open it again to add its supplies.</p>
            : supplies.data === undefined ? <Spinner /> : (
              <>
                {supplies.data.length === 0 ? <p className="mb-2 text-sm text-muted">No supplies set. Nothing will be deducted when this service is completed.</p> : (
                  <ul className="mb-2 divide-y divide-line/70 rounded-xl border border-line text-sm">
                    {supplies.data.map((s) => (
                      <li key={s.item_id} className="flex items-center gap-3 px-3 py-2">
                        <span className="min-w-0 flex-1 truncate">{s.item.name}{s.item.is_reusable && <span className="ml-2 text-xs text-muted">reusable, not deducted</span>}</span>
                        <span className="tabular shrink-0 font-semibold">{qty(s.quantity)} {s.item.unit}</span>
                        <button aria-label={`Remove ${s.item.name}`} className="btn btn-ghost btn-sm !px-2" onClick={() => void api.removeServiceSupply(svc.id!, s.item_id).then(() => supplies.reload(true)).catch((e) => toast.error(e))}><Trash2 className="h-4 w-4" /></button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex flex-wrap gap-2">
                  <select aria-label="Item" className="input min-w-[180px] flex-1" value={itemId} onChange={(e) => setItemId(e.target.value)}>
                    <option value="">Add an item…</option>{(items.data ?? []).map((i) => <option key={i.id} value={i.id}>{i.name} ({i.unit})</option>)}
                  </select>
                  <input aria-label="Quantity" className="input !w-[110px]" type="number" min="0" step="any" placeholder="Qty" value={amount} onChange={(e) => setAmount(e.target.value)} />
                  <Button onClick={() => void addSupply()}>Add</Button>
                </div>
              </>
            )}
        </div>
      </div>
    </Modal>
  )
}
