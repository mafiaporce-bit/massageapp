// Inventory extras: towel laundry, purchase orders, stock forecast and a full stock count.
import { useEffect, useMemo, useState } from 'react'
import { ClipboardCheck, FileText, PackageCheck, Plus, Send, Shirt, Trash2, TrendingDown, Truck, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useLoad, useRealtime } from '../lib/hooks'
import { money, prettyDate, qty, timeAgo, todayIn } from '../lib/format'
import { downloadPDF } from '../lib/export'
import { CREDIT_BY, CREDIT_TEXT } from '../lib/constants'
import type { Branch, PoLine, PurchaseOrder, StockRow } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, cx, useAsk, useToast } from './ui'

// =========================== LAUNDRY ===========================
export function LaundryTab({ branch }: { branch: Branch }) {
  const toast = useToast()
  const sum = useLoad(() => api.laundry(branch.id), [branch.id])
  const batches = useLoad(() => api.laundryBatches(branch.id), [branch.id])
  useRealtime(['inventory_stock'], () => { void sum.reload(true); void batches.reload(true) })
  const [send, setSend] = useState<null | { item: string; name: string; qty: string; note: string }>(null)
  const [back, setBack] = useState<null | { id: string; name: string; sent: number; ret: string; dam: string; note: string }>(null)
  const names = useMemo(() => Object.fromEntries((sum.data ?? []).map((r) => [r.item_id, r.name])), [sum.data])
  const reload = async () => { await sum.reload(true); await batches.reload(true) }
  return (
    <div className="space-y-4">
      <Loadable state={sum}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<Shirt className="h-8 w-8" />} title="No reusable linen items" hint="Mark towels and sheets as reusable in the item list." /></Card> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((r) => (
              <Card key={r.item_id} className="p-4">
                <div className="flex items-start justify-between gap-2"><div className="font-semibold">{r.name}</div>{r.on_shelf <= r.min_level && <Badge color="--warn">low on shelf</Badge>}</div>
                <div className="mt-2 grid grid-cols-3 gap-2 text-center text-sm">
                  <div className="rounded-xl bg-raised p-2"><div className="text-xs text-muted">Clean</div><div className="tabular font-display text-2xl font-semibold">{qty(r.on_shelf)}</div></div>
                  <div className="rounded-xl bg-raised p-2"><div className="text-xs text-muted">At laundry</div><div className="tabular font-display text-2xl font-semibold">{qty(r.at_laundry)}</div></div>
                  <div className="rounded-xl bg-raised p-2"><div className="text-xs text-muted">Used since</div><div className="tabular font-display text-2xl font-semibold">{qty(r.used_since_last)}</div></div>
                </div>
                <div className="mt-2 text-xs text-muted">{r.last_sent_at ? `Last pick-up ${timeAgo(r.last_sent_at)}` : 'No pick-up yet'} · “used since” counts finished treatments.</div>
                <Button size="sm" className="mt-3" icon={<Send className="h-4 w-4" />} onClick={() => setSend({ item: r.item_id, name: r.name, qty: String(Math.max(1, Math.round(r.used_since_last))), note: '' })}>Send to laundry</Button>
              </Card>
            ))}
          </div>
        )}
      </Loadable>
      <Card className="p-4">
        <h2 className="mb-3 text-2xl font-semibold">Laundry batches</h2>
        <Loadable state={batches}>
          {(rows) => rows.length === 0 ? <p className="text-sm text-muted">Nothing sent yet.</p> : (
            <ul className="divide-y divide-line/70 text-sm">
              {rows.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div><span className="font-medium">{qty(b.sent_qty)} × {names[b.item_id] ?? 'linen'}</span><span className="block text-xs text-muted">sent {timeAgo(b.sent_at)}{b.note ? ` · ${b.note}` : ''}</span></div>
                  {b.status === 'at_laundry'
                    ? <Button size="sm" variant="primary" icon={<PackageCheck className="h-4 w-4" />} onClick={() => setBack({ id: b.id, name: names[b.item_id] ?? 'linen', sent: b.sent_qty, ret: String(b.sent_qty), dam: '0', note: '' })}>Came back</Button>
                    : <span className="text-xs text-muted">back: {qty(b.returned_qty)} clean{b.damaged_qty ? `, ${qty(b.damaged_qty)} damaged` : ''}{(b.returned_qty ?? 0) + (b.damaged_qty ?? 0) < b.sent_qty ? `, ${qty(b.sent_qty - (b.returned_qty ?? 0) - (b.damaged_qty ?? 0))} missing` : ''}</span>}
                </li>
              ))}
            </ul>
          )}
        </Loadable>
      </Card>
      <Modal open={!!send} onClose={() => setSend(null)} title={`Send ${send?.name ?? ''} to the laundry`}
        footer={<><Button variant="ghost" onClick={() => setSend(null)}>Cancel</Button><ActionButton variant="primary" done="Sent to laundry" onAction={async () => { await api.sendLaundry(branch.id, send!.item, Number(send!.qty), send!.note || null); setSend(null); await reload() }}>Send</ActionButton></>}>
        {send && <div className="grid grid-cols-2 gap-3">
          <Field label="How many"><input className="input tabular" inputMode="numeric" value={send.qty} onChange={(e) => setSend({ ...send, qty: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Note"><input className="input" value={send.note} onChange={(e) => setSend({ ...send, note: e.target.value })} placeholder="e.g. Linen House pick-up" /></Field>
        </div>}
      </Modal>
      <Modal open={!!back} onClose={() => setBack(null)} title={`${back?.name ?? ''} came back`} subtitle={back ? `${qty(back.sent)} were sent` : ''}
        footer={<><Button variant="ghost" onClick={() => setBack(null)}>Cancel</Button><ActionButton variant="primary" onAction={async () => {
          const r = await api.receiveLaundry(back!.id, Number(back!.ret || 0), Number(back!.dam || 0), back!.note || null)
          toast.ok(r.missing || r.damaged ? 'Saved. The manager was told about the damaged or missing ones.' : 'All back and on the shelf'); setBack(null); await reload()
        }}>Save</ActionButton></>}>
        {back && <div className="grid grid-cols-2 gap-3">
          <Field label="Clean, back on the shelf"><input className="input tabular" inputMode="numeric" value={back.ret} onChange={(e) => setBack({ ...back, ret: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Damaged"><input className="input tabular" inputMode="numeric" value={back.dam} onChange={(e) => setBack({ ...back, dam: e.target.value.replace(/\D/g, '') })} /></Field>
          <Field label="Note (needed if any are damaged or missing)" className="col-span-2"><input className="input" value={back.note} onChange={(e) => setBack({ ...back, note: e.target.value })} /></Field>
          <p className="col-span-2 text-sm text-muted">Missing: {qty(Math.max(0, back.sent - Number(back.ret || 0) - Number(back.dam || 0)))}</p>
        </div>}
      </Modal>
    </div>
  )
}

// =========================== PURCHASE ORDERS ===========================
const PO_STATUS: Record<string, string> = { draft: '--muted', sent: '--info', partial: '--warn', received: '--ok', cancelled: '--st-off_duty' }

export function OrdersTab({ branch, stock }: { branch: Branch; stock: StockRow[] }) {
  const a = useAuth()
  const ask = useAsk()
  const toast = useToast()
  const mgr = isManager(a.profile?.role)
  const list = useLoad(() => api.purchaseOrders(branch.id), [branch.id])
  const [edit, setEdit] = useState<null | { id: string | null; supplier: string; expected: string; note: string; lines: { item_id: string; qty: string; unit_cost: string }[] }>(null)
  const [recv, setRecv] = useState<null | { po: PurchaseOrder; lines: Record<string, { qty: string; batch: string; expiry: string }> }>(null)
  const suppliers = useLoad(() => (mgr ? api.suppliers() : Promise.resolve([])), [mgr])
  const itemName = (id: string) => stock.find((s) => s.item_id === id)?.item.name ?? 'Item'

  const fromSuggestions = async () => {
    try {
      const s = await api.poSuggestions(branch.id)
      const todo = s.filter((x) => x.suggested > 0)
      if (!todo.length) { toast.info('Nothing needs ordering right now'); return }
      const sup = todo[0].supplier_id
      const lines = todo.filter((x) => x.supplier_id === sup).map((x) => ({ item_id: x.item_id, qty: String(Math.ceil(x.suggested)), unit_cost: String(x.unit_cost) }))
      setEdit({ id: null, supplier: sup ?? '', expected: '', note: `Low stock${todo[0].supplier_name ? ` · ${todo[0].supplier_name}` : ''}`, lines })
      if (todo.some((x) => x.supplier_id !== sup)) toast.info('Started with one supplier. Make another order for the others.')
    } catch (e) { toast.error(e) }
  }
  const pdf = async (po: PurchaseOrder) => {
    await downloadPDF({
      title: `Purchase order ${po.po_no}`, business: String(a.settings.business_name ?? ''), footer: CREDIT_TEXT + CREDIT_BY,
      subtitle: `${branch.name}${branch.address ? ` · ${branch.address}` : ''} · To: ${po.supplier_name ?? 'supplier'}${po.expected_on ? ` · needed by ${prettyDate(po.expected_on, { year: true })}` : ''}`,
      fileName: `${po.po_no}`, currency: a.currency,
      columns: [{ key: 'sku', label: 'SKU', type: 'text' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'unit', label: 'Unit', type: 'text' },
        { key: 'qty', label: 'Quantity', type: 'number' }, { key: 'unit_cost', label: 'Unit cost', type: 'money' }, { key: 'line', label: 'Line total', type: 'money' }],
      rows: po.lines.map((l: PoLine) => ({ ...l, line: Math.round(l.qty * l.unit_cost * 100) / 100 })),
    })
  }
  const setStatus = async (po: PurchaseOrder, s: 'sent' | 'cancelled') => {
    if (s === 'cancelled' && !(await ask({ title: `Cancel ${po.po_no}?`, danger: true, confirm: 'Cancel order' }))) return
    try { await api.setPoStatus(po.id, s); toast.ok(s === 'sent' ? 'Marked as sent' : 'Order cancelled'); await list.reload(true) } catch (e) { toast.error(e) }
  }

  return (
    <>
      {mgr && <div className="mb-3 flex flex-wrap justify-end gap-2">
        <Button icon={<TrendingDown className="h-4 w-4" />} onClick={() => void fromSuggestions()}>Order what is low</Button>
        <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ id: null, supplier: '', expected: '', note: '', lines: [] })}>New order</Button>
      </div>}
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<Truck className="h-8 w-8" />} title="No purchase orders yet" /></Card> : (
          <div className="grid gap-3 lg:grid-cols-2">
            {rows.map((po) => (
              <Card key={po.id} className="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div><div className="font-semibold">{po.po_no}</div><div className="text-sm text-muted">{po.supplier_name ?? 'No supplier'} · {money(po.total, a.currency)}</div></div>
                  <Badge color={PO_STATUS[po.status]}>{po.status}</Badge>
                </div>
                <ul className="mt-2 text-sm">{po.lines.map((l) => <li key={l.id} className="flex justify-between gap-2"><span className="truncate">{l.name}</span><span className="tabular shrink-0 text-muted">{qty(l.received_qty)} / {qty(l.qty)} {l.unit}</span></li>)}</ul>
                <div className="mt-1 text-xs text-muted">Made {timeAgo(po.created_at)}{po.created_by_name ? ` by ${po.created_by_name}` : ''}{po.expected_on ? ` · needed by ${prettyDate(po.expected_on)}` : ''}{po.note ? ` · ${po.note}` : ''}</div>
                <div className="mt-3 flex flex-wrap justify-end gap-1.5">
                  <Button size="sm" variant="ghost" icon={<FileText className="h-4 w-4" />} onClick={() => void pdf(po)}>PDF</Button>
                  {mgr && po.status === 'draft' && <Button size="sm" onClick={() => setEdit({ id: po.id, supplier: po.supplier_id ?? '', expected: po.expected_on ?? '', note: po.note ?? '', lines: po.lines.map((l) => ({ item_id: l.item_id, qty: String(l.qty), unit_cost: String(l.unit_cost) })) })}>Edit</Button>}
                  {mgr && po.status === 'draft' && <Button size="sm" icon={<Send className="h-4 w-4" />} onClick={() => void setStatus(po, 'sent')}>Mark sent</Button>}
                  {mgr && ['draft', 'sent'].includes(po.status) && <Button size="sm" variant="ghost" icon={<XCircle className="h-4 w-4" />} onClick={() => void setStatus(po, 'cancelled')}>Cancel</Button>}
                  {mgr && ['sent', 'partial', 'draft'].includes(po.status) && <Button size="sm" variant="primary" icon={<PackageCheck className="h-4 w-4" />}
                    onClick={() => setRecv({ po, lines: Object.fromEntries(po.lines.map((l) => [l.id, { qty: String(Math.max(0, l.qty - l.received_qty)), batch: '', expiry: '' }])) })}>Receive</Button>}
                </div>
              </Card>
            ))}
          </div>
        )}
      </Loadable>

      <Modal open={!!edit} onClose={() => setEdit(null)} wide title={edit?.id ? 'Edit order' : 'New purchase order'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" done="Order saved as draft" disabled={!edit?.lines.length} onAction={async () => {
          await api.savePo(edit!.id, branch.id, edit!.supplier || null, edit!.expected || null, edit!.note || null,
            edit!.lines.map((l) => ({ item_id: l.item_id, qty: Number(l.qty), unit_cost: Number(l.unit_cost || 0) })))
          setEdit(null); await list.reload(true)
        }}>Save draft</ActionButton></>}>
        {edit && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Supplier"><select className="input" value={edit.supplier} onChange={(e) => setEdit({ ...edit, supplier: e.target.value })}>
                <option value="">Choose…</option>{(suppliers.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
              <Field label="Needed by"><input type="date" className="input" min={todayIn(branch.timezone)} value={edit.expected} onChange={(e) => setEdit({ ...edit, expected: e.target.value })} /></Field>
              <Field label="Note"><input className="input" value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
            </div>
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Item</th><th>Quantity</th><th>Unit cost</th><th /></tr></thead>
                <tbody>
                  {edit.lines.map((l, i) => (
                    <tr key={l.item_id}>
                      <td>{itemName(l.item_id)}</td>
                      <td><input className="input !min-h-[38px] w-24 tabular" inputMode="decimal" value={l.qty} onChange={(e) => setEdit({ ...edit, lines: edit.lines.map((x, j) => j === i ? { ...x, qty: e.target.value.replace(/[^0-9.]/g, '') } : x) })} /></td>
                      <td><input className="input !min-h-[38px] w-24 tabular" inputMode="decimal" value={l.unit_cost} onChange={(e) => setEdit({ ...edit, lines: edit.lines.map((x, j) => j === i ? { ...x, unit_cost: e.target.value.replace(/[^0-9.]/g, '') } : x) })} /></td>
                      <td><button className="btn btn-ghost btn-sm !px-2" aria-label="Remove" onClick={() => setEdit({ ...edit, lines: edit.lines.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <select className="input" value="" onChange={(e) => {
              const s = stock.find((x) => x.item_id === e.target.value)
              if (s && !edit.lines.some((l) => l.item_id === s.item_id)) setEdit({ ...edit, lines: [...edit.lines, { item_id: s.item_id, qty: '1', unit_cost: String(s.item.cost_per_unit) }] })
            }}>
              <option value="">+ Add an item…</option>
              {stock.map((s) => <option key={s.item_id} value={s.item_id}>{s.item.name} ({qty(s.quantity)} {s.item.unit} in stock)</option>)}
            </select>
            <p className="text-right text-sm">Total <b className="tabular">{money(edit.lines.reduce((t, l) => t + Number(l.qty || 0) * Number(l.unit_cost || 0), 0), a.currency)}</b></p>
          </div>
        )}
      </Modal>

      <Modal open={!!recv} onClose={() => setRecv(null)} wide title={`Receive ${recv?.po.po_no ?? ''}`} subtitle="Enter what actually arrived. Stock goes up straight away."
        footer={<><Button variant="ghost" onClick={() => setRecv(null)}>Cancel</Button><ActionButton variant="primary" onAction={async () => {
          const r = await api.receivePo(recv!.po.id, Object.entries(recv!.lines).map(([id, v]) => ({ line_id: id, qty: Number(v.qty || 0), batch_no: v.batch || null, expiry_date: v.expiry || null })))
          toast.ok(r.status === 'received' ? 'Order received in full' : 'Part of the order received'); setRecv(null); await list.reload(true)
        }}>Add to stock</ActionButton></>}>
        {recv && (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>Item</th><th>Still due</th><th>Arrived</th><th>Batch</th><th>Expiry</th></tr></thead>
              <tbody>{recv.po.lines.map((l) => {
                const v = recv.lines[l.id]
                const set = (k: 'qty' | 'batch' | 'expiry', val: string) => setRecv({ ...recv, lines: { ...recv.lines, [l.id]: { ...v, [k]: val } } })
                return (
                  <tr key={l.id}>
                    <td>{l.name}</td><td className="tabular">{qty(l.qty - l.received_qty)} {l.unit}</td>
                    <td><input className="input !min-h-[38px] w-24 tabular" inputMode="decimal" value={v.qty} onChange={(e) => set('qty', e.target.value.replace(/[^0-9.]/g, ''))} /></td>
                    <td><input className="input !min-h-[38px] w-28" value={v.batch} onChange={(e) => set('batch', e.target.value)} /></td>
                    <td><input type="date" className="input !min-h-[38px] w-40" value={v.expiry} onChange={(e) => set('expiry', e.target.value)} /></td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        )}
      </Modal>
    </>
  )
}

// =========================== FORECAST ===========================
export function ForecastTab({ branch }: { branch: Branch }) {
  const today = todayIn(branch.timezone)
  const data = useLoad(() => api.forecast(branch.id), [branch.id])
  return (
    <Loadable state={data}>
      {(rows) => {
        const used = rows.filter((r) => r.per_day > 0)
        return used.length === 0 ? <Card><Empty icon={<TrendingDown className="h-8 w-8" />} title="Not enough use yet to forecast" /></Card> : (
          <Card className="p-1">
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Item</th><th className="text-right">In stock</th><th className="text-right">Used a day</th><th className="text-right">Lasts</th><th>Runs out</th><th>Order by</th></tr></thead>
                <tbody>{used.map((r) => {
                  const soon = r.reorder_by !== null && r.reorder_by <= today
                  return (
                    <tr key={r.item_id}>
                      <td><div className="font-medium">{r.name}</div><div className="text-xs text-muted">{r.category}</div></td>
                      <td className="tabular text-right">{qty(r.quantity)} {r.unit}</td>
                      <td className="tabular text-right">{qty(r.per_day)}</td>
                      <td className={cx('tabular text-right', (r.days_left ?? 99) < 7 && 'font-semibold text-danger')}>{r.days_left !== null ? `${Math.floor(r.days_left)} days` : '—'}</td>
                      <td className="whitespace-nowrap">{r.runs_out_on ? prettyDate(r.runs_out_on) : '—'}</td>
                      <td>{r.reorder_by ? <Badge color={soon ? '--danger' : '--muted'}>{soon ? 'Order now' : prettyDate(r.reorder_by)}</Badge> : '—'}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
            <p className="px-3 py-2 text-xs text-muted">Based on the last 4 weeks of treatments and issues. “Order by” keeps stock above the minimum level.</p>
          </Card>
        )
      }}
    </Loadable>
  )
}

// =========================== STOCK COUNT ===========================
export function CountTab({ branch, stock, onDone }: { branch: Branch; stock: StockRow[]; onDone: () => void }) {
  const a = useAuth()
  const toast = useToast()
  const [counts, setCounts] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [cat, setCat] = useState('')
  useEffect(() => setCounts({}), [branch.id])
  const cats = [...new Set(stock.map((s) => s.item.category))]
  const list = stock.filter((s) => !cat || s.item.category === cat)
  const changed = Object.entries(counts).filter(([id, v]) => v !== '' && Number(v) !== stock.find((s) => s.item_id === id)?.quantity)
  const sheet = async () => {
    await downloadPDF({
      title: 'Stock count sheet', business: String(a.settings.business_name ?? ''), footer: CREDIT_TEXT + CREDIT_BY,
      subtitle: `${branch.name} · ${prettyDate(todayIn(branch.timezone), { year: true })} · counted by: ____________________`,
      fileName: `Count sheet ${branch.code} ${todayIn(branch.timezone)}`,
      columns: [{ key: 'category', label: 'Category', type: 'text' }, { key: 'name', label: 'Item', type: 'text' }, { key: 'location', label: 'Location', type: 'text' },
        { key: 'unit', label: 'Unit', type: 'text' }, { key: 'system', label: 'System', type: 'text' }, { key: 'counted', label: 'Counted', type: 'text' }],
      rows: list.map((s) => ({ category: s.item.category, name: s.item.name, location: s.storage_location ?? '', unit: s.item.unit, system: qty(s.quantity), counted: '' })),
    })
  }
  return (
    <>
      <Card className="mb-3 flex flex-wrap items-center gap-2 p-3">
        <select className="input !min-h-[38px] !w-auto" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Category">
          <option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}
        </select>
        <Button size="sm" icon={<FileText className="h-4 w-4" />} onClick={() => void sheet()}>Print count sheet (PDF)</Button>
        <div className="flex-1" />
        <input className="input !min-h-[38px] max-w-[220px]" placeholder="Note (e.g. month-end)" value={note} onChange={(e) => setNote(e.target.value)} />
        <ActionButton variant="primary" icon={<ClipboardCheck className="h-4 w-4" />} disabled={!changed.length} onAction={async () => {
          const r = await api.stockCount(branch.id, changed.map(([id, v]) => ({ item_id: id, counted: Number(v) })), note || null)
          toast.ok(`${r.changed} item${r.changed === 1 ? '' : 's'} corrected (value change ${money(r.value_change, a.currency)})`); setCounts({}); onDone()
        }}>Save count ({changed.length})</ActionButton>
      </Card>
      <Card className="p-1">
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Item</th><th className="hidden sm:table-cell">Location</th><th className="text-right">System</th><th>Counted</th><th className="text-right">Difference</th></tr></thead>
            <tbody>{list.map((s) => {
              const v = counts[s.item_id] ?? ''
              const d = v === '' ? null : Number(v) - s.quantity
              return (
                <tr key={s.item_id}>
                  <td><div className="font-medium">{s.item.name}</div><div className="text-xs text-muted">{s.item.unit}</div></td>
                  <td className="hidden text-muted sm:table-cell">{s.storage_location ?? '—'}</td>
                  <td className="tabular text-right">{qty(s.quantity)}</td>
                  <td><input className="input !min-h-[38px] w-24 tabular" inputMode="decimal" value={v} onChange={(e) => setCounts({ ...counts, [s.item_id]: e.target.value.replace(/[^0-9.]/g, '') })} /></td>
                  <td className={cx('tabular text-right', d !== null && d < 0 && 'text-danger', d !== null && d > 0 && 'text-ok')}>{d === null || d === 0 ? '—' : `${d > 0 ? '+' : ''}${qty(d)}`}</td>
                </tr>
              )
            })}</tbody>
          </table>
        </div>
      </Card>
      <p className="mt-2 text-xs text-muted">Leave a box empty to skip that item. Only items that differ are changed, each with a record in Activity.</p>
    </>
  )
}
