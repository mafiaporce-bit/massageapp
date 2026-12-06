import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeftRight, Boxes, History, PackagePlus, Plus, Search, SlidersHorizontal } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useLoad, useRealtime } from '../lib/hooks'
import { money, prettyDate, qty, timeAgo, titleCase, todayIn } from '../lib/format'
import { daysToExpiry, stockLevel } from '../lib/derive'
import { INVENTORY_CATEGORIES, UNITS } from '../lib/constants'
import type { Branch, InventoryItem, StockRequest, StockRow } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Spinner, Tabs, cx, useAsk, useToast } from '../components/ui'
import { StockRequestModal } from '../components/StockRequestModal'
import { CountTab, ForecastTab, LaundryTab, OrdersTab } from '../components/StockExtras'
import { ScanButton } from '../components/ScanButton'

type Tab = 'stock' | 'requests' | 'activity' | 'laundry' | 'orders' | 'forecast' | 'count'
const MOVES = [
  { key: 'receive', label: 'Receive stock', hint: 'New delivery arrived' },
  { key: 'issue', label: 'Issue stock', hint: 'Hand out to a room or therapist' },
  { key: 'adjust', label: 'Stock count', hint: 'Set the quantity you physically counted' },
  { key: 'damaged', label: 'Damaged', hint: 'Broken or unusable' },
  { key: 'expired', label: 'Expired', hint: 'Past its expiry date' },
  { key: 'transfer', label: 'Transfer to another branch', hint: '' },
]
const TX_COLOR: Record<string, string> = {
  receive: '--ok', transfer_in: '--ok', issue: '--info', consumption: '--info', transfer_out: '--info',
  adjust: '--brand', damaged: '--danger', expired: '--danger', laundry_out: '--muted', laundry_in: '--ok',
}

export default function Inventory() {
  const { branch } = useAuth()
  if (!branch) return <Empty title="No branch selected" />
  return <Inner key={branch.id} branch={branch} />
}

function Inner({ branch }: { branch: Branch }) {
  const { profile, branches, currency } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const [params, setParams] = useSearchParams()
  const tab = (params.get('tab') as Tab) || 'stock'
  const filter = params.get('filter') || 'all'
  const canMove = isManager(profile?.role)
  const canRequest = profile?.role === 'manager' || profile?.role === 'receptionist'
  const today = todayIn(branch.timezone)

  const [search, setSearch] = useState('')
  const [category, setCategory] = useState('')
  const [move, setMove] = useState<StockRow | null>(null)
  const [history, setHistory] = useState<StockRow | null>(null)
  const [adding, setAdding] = useState(false)
  const [requesting, setRequesting] = useState(false)

  const stock = useLoad(() => api.stock(branch.id), [branch.id])
  const requests = useLoad(() => api.stockRequests(branch.id), [branch.id])
  const activity = useLoad(() => (tab === 'activity' ? api.stockTx(branch.id, null, 80) : Promise.resolve([])), [branch.id, tab])
  useRealtime(['inventory_stock', 'stock_requests'], () => { void stock.reload(true); void requests.reload(true); if (tab === 'activity') void activity.reload(true) })

  const rows = useMemo(() => (stock.data ?? []).filter((s) => {
    const t = search.trim().toLowerCase()
    if (t && !(s.item.name.toLowerCase().includes(t) || s.item.sku.toLowerCase().includes(t) || (s.item.barcode ?? '').includes(t))) return false
    if (category && s.item.category !== category) return false
    if (filter === 'low' && stockLevel(s) === 'ok') return false
    if (filter === 'expiring') { const d = daysToExpiry(s, today); if (d === null || d > 30) return false }
    return true
  }), [stock.data, search, category, filter, today])

  const lowN = (stock.data ?? []).filter((s) => stockLevel(s) !== 'ok').length
  const expN = (stock.data ?? []).filter((s) => { const d = daysToExpiry(s, today); return d !== null && d <= 30 }).length
  const pending = (requests.data ?? []).filter((r) => r.status === 'pending')
  const value = (stock.data ?? []).reduce((s, r) => s + r.quantity * r.item.cost_per_unit, 0)

  const decide = async (r: StockRequest, approve: boolean) => {
    let note: string | null = null
    if (!approve) {
      const x = await ask({ title: 'Reject this request?', confirm: 'Reject', danger: true, input: { label: 'Reason (shown to the requester)', placeholder: 'e.g. already restocked this morning' } })
      if (x === false) return
      note = typeof x === 'string' ? x : null
    }
    try {
      await api.decideStockRequest(r.id, approve, note)
      toast.ok(approve ? (r.kind === 'supply' ? 'Approved and stock issued' : 'Marked as handled') : 'Request rejected')
      void requests.reload(true); void stock.reload(true)
    } catch (e) { toast.error(e) }
  }

  return (
    <>
      <PageHeader title="Inventory" subtitle={`${branch.name} · stock value about ${money(Math.round(value), currency)}`}
        actions={<>
          {canRequest && <Button icon={<PackagePlus className="h-4 w-4" />} onClick={() => setRequesting(true)}>Request / report</Button>}
          {canMove && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Add item</Button>}
        </>} />

      <Tabs value={tab} onChange={(k) => setParams(k === 'stock' ? {} : { tab: k }, { replace: true })}
        tabs={[{ key: 'stock', label: 'Stock' }, { key: 'requests', label: 'Requests', count: pending.length }, { key: 'laundry', label: 'Laundry' },
          { key: 'orders', label: 'Orders' }, { key: 'forecast', label: 'Forecast' }, ...(canMove ? [{ key: 'count' as Tab, label: 'Count' }] : []), { key: 'activity', label: 'Activity' }]} />
      {tab === 'laundry' && <LaundryTab branch={branch} />}
      {tab === 'orders' && <OrdersTab branch={branch} stock={stock.data ?? []} />}
      {tab === 'forecast' && <ForecastTab branch={branch} />}
      {tab === 'count' && canMove && <CountTab branch={branch} stock={stock.data ?? []} onDone={() => void stock.reload(true)} />}

      {tab === 'stock' && (
        <>
          <div className="mb-3 flex flex-wrap gap-2">
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
              <input className="input !pl-9" placeholder="Search name, SKU or scan a barcode…" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <ScanButton onCode={(c) => { setSearch(c); if (!(stock.data ?? []).some((s) => s.item.barcode === c)) toast.info(`No item has barcode ${c}`) }} />
            <select aria-label="Category" className="input !w-auto" value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All categories</option>
              {INVENTORY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
            </select>
            <div className="flex rounded-xl border border-line p-1">
              {[['all', 'All'], ['low', `Low stock ${lowN || ''}`], ['expiring', `Expiring ${expN || ''}`]].map(([k, l]) => (
                <button key={k} onClick={() => setParams(k === 'all' ? {} : { filter: k }, { replace: true })} aria-pressed={filter === k}
                  className={cx('min-h-[34px] rounded-lg px-3 text-sm font-semibold', filter === k ? 'bg-brand text-brand-ink' : 'text-muted')}>{l}</button>
              ))}
            </div>
          </div>
          <Loadable state={stock}>
            {() => rows.length === 0 ? <Card><Empty icon={<Boxes className="h-8 w-8" />} title="Nothing matches" hint="Try another search or filter." /></Card> : (
              <Card className="overflow-hidden">
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>Item</th><th>In stock</th><th className="hidden sm:table-cell">Min / max</th><th>Status</th><th className="hidden lg:table-cell">Location</th><th className="hidden lg:table-cell">Batch · expiry</th><th /></tr></thead>
                    <tbody>
                      {rows.map((s) => {
                        const lvl = stockLevel(s)
                        const exp = daysToExpiry(s, today)
                        const pct = s.max_level ? Math.min(100, (s.quantity / s.max_level) * 100) : null
                        return (
                          <tr key={s.id}>
                            <td>
                              <div className="font-semibold">{s.item.name}</div>
                              <div className="text-xs text-muted">{s.item.sku} · {s.item.category}{s.item.is_reusable ? ' · reusable' : ''}</div>
                            </td>
                            <td className="whitespace-nowrap">
                              <span className="tabular text-[15px] font-semibold">{qty(s.quantity)}</span> <span className="text-muted">{s.item.unit}</span>
                              {pct !== null && <div className="mt-1 h-1.5 w-24 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: `rgb(var(${lvl === 'ok' ? '--ok' : lvl === 'low' ? '--warn' : '--danger'}))` }} /></div>}
                            </td>
                            <td className="tabular hidden whitespace-nowrap text-muted sm:table-cell">{qty(s.min_level)} / {s.max_level != null ? qty(s.max_level) : '—'}</td>
                            <td>
                              <div className="flex flex-wrap gap-1">
                                {lvl === 'out' ? <Badge color="--danger" dot>Out of stock</Badge> : lvl === 'low' ? <Badge color="--warn" dot>Low</Badge> : <Badge color="--ok" dot>OK</Badge>}
                                {exp !== null && exp < 0 && <Badge color="--danger">Expired</Badge>}
                                {exp !== null && exp >= 0 && exp <= 30 && <Badge color="--warn">Expires in {exp} d</Badge>}
                              </div>
                            </td>
                            <td className="hidden text-muted lg:table-cell">{s.storage_location ?? '—'}</td>
                            <td className="hidden whitespace-nowrap text-muted lg:table-cell">{s.batch_no ?? '—'}{s.expiry_date ? ` · ${prettyDate(s.expiry_date, { year: true })}` : ''}</td>
                            <td>
                              <div className="flex justify-end gap-1">
                                {canMove && <Button size="sm" icon={<SlidersHorizontal className="h-3.5 w-3.5" />} onClick={() => setMove(s)}>Update</Button>}
                                <Button size="sm" variant="ghost" aria-label={`History of ${s.item.name}`} onClick={() => setHistory(s)}><History className="h-4 w-4" /></Button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </Loadable>
        </>
      )}

      {tab === 'requests' && (
        <Loadable state={requests}>
          {(list) => list.length === 0 ? <Card><Empty icon={<PackagePlus className="h-8 w-8" />} title="No requests yet" hint="Supply requests and damage reports from the team appear here." /></Card> : (
            <div className="space-y-2">
              {list.map((r) => (
                <Card key={r.id} className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge color={r.kind === 'supply' ? '--info' : '--warn'}>{r.kind === 'supply' ? 'Supply request' : r.kind === 'damage' ? 'Damage report' : 'Missing supplies'}</Badge>
                      <Badge color={r.status === 'pending' ? '--brand' : r.status === 'approved' ? '--ok' : '--danger'} dot>{titleCase(r.status)}</Badge>
                      <span className="text-xs text-muted">{timeAgo(r.created_at)}</span>
                    </div>
                    <div className="mt-1.5 font-semibold">{r.quantity != null ? `${qty(r.quantity)} ${r.unit} of ` : ''}{r.item_name ?? 'Equipment'}</div>
                    <div className="text-sm text-muted">{r.requester_name}{r.note ? ` · “${r.note}”` : ''}</div>
                    {r.kind === 'supply' && r.status === 'pending' && r.in_stock != null && (
                      <div className={cx('mt-1 text-xs', r.in_stock < (r.quantity ?? 0) ? 'text-danger' : 'text-muted')}>In stock now: {qty(r.in_stock)} {r.unit}</div>
                    )}
                    {r.decision_note && <div className="mt-1 text-xs text-muted">Reply: {r.decision_note}</div>}
                  </div>
                  {r.status === 'pending' && canMove && (
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => void decide(r, false)}>Reject</Button>
                      <Button size="sm" variant="primary" onClick={() => void decide(r, true)}>{r.kind === 'supply' ? 'Approve & issue' : 'Mark handled'}</Button>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}
        </Loadable>
      )}

      {tab === 'activity' && (
        <Loadable state={activity}>
          {(list) => list.length === 0 ? <Card><Empty title="No stock movements yet" /></Card> : <Card className="overflow-hidden"><TxTable list={list} tz={branch.timezone} showItem /></Card>}
        </Loadable>
      )}

      {move && <MoveModal row={move} branch={branch} branches={branches.filter((b) => b.id !== branch.id && b.is_active)} onClose={() => setMove(null)} onDone={() => { void stock.reload(true) }} />}
      {history && <HistoryModal row={history} branch={branch} onClose={() => setHistory(null)} />}
      {adding && <AddItemModal branch={branch} onClose={() => setAdding(false)} onDone={() => void stock.reload(true)} />}
      <StockRequestModal open={requesting} onClose={() => setRequesting(false)} branchId={branch.id} onDone={() => void requests.reload(true)} />
    </>
  )
}

function TxTable({ list, tz, showItem }: { list: { id: string; type: string; quantity: number; balance_after: number; reason: string | null; created_at: string; item?: { name: string; unit: string } }[]; tz: string; showItem?: boolean }) {
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>When</th>{showItem && <th>Item</th>}<th>Movement</th><th className="text-right">Change</th><th className="text-right">Balance</th><th>Note</th></tr></thead>
        <tbody>
          {list.map((t) => (
            <tr key={t.id}>
              <td className="whitespace-nowrap text-muted">{new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(t.created_at))}</td>
              {showItem && <td className="font-medium">{t.item?.name}</td>}
              <td><Badge color={TX_COLOR[t.type] ?? '--muted'}>{titleCase(t.type)}</Badge></td>
              <td className={cx('tabular whitespace-nowrap text-right font-semibold', t.quantity < 0 ? 'text-danger' : 'text-ok')}>{t.quantity > 0 ? '+' : ''}{qty(t.quantity)}</td>
              <td className="tabular whitespace-nowrap text-right">{qty(t.balance_after)} <span className="text-muted">{t.item?.unit}</span></td>
              <td className="max-w-[280px] truncate text-muted">{t.reason ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function HistoryModal({ row, branch, onClose }: { row: StockRow; branch: Branch; onClose: () => void }) {
  const tx = useLoad(() => api.stockTx(branch.id, row.item_id, 100), [row.item_id])
  return (
    <Modal open onClose={onClose} title={row.item.name} subtitle="Every stock movement, newest first" wide>
      {tx.data === undefined ? <Spinner /> : tx.data.length === 0 ? <Empty title="No movements recorded" /> : <TxTable list={tx.data.map((t) => ({ ...t, item: { name: row.item.name, unit: row.item.unit } }))} tz={branch.timezone} />}
    </Modal>
  )
}

function MoveModal({ row, branch, branches, onClose, onDone }: { row: StockRow; branch: Branch; branches: Branch[]; onClose: () => void; onDone: () => void }) {
  const [type, setType] = useState('receive')
  const [amount, setAmount] = useState('')
  const [reason, setReason] = useState('')
  const [batch, setBatch] = useState('')
  const [expiry, setExpiry] = useState('')
  const [to, setTo] = useState(branches[0]?.id ?? '')
  const [min, setMin] = useState(String(row.min_level))
  const [max, setMax] = useState(row.max_level != null ? String(row.max_level) : '')
  const [loc, setLoc] = useState(row.storage_location ?? '')
  const [price, setPrice] = useState(row.item.sale_price != null ? String(row.item.sale_price) : '')
  const n = Number(amount)
  const needReason = ['adjust', 'damaged', 'expired'].includes(type)
  const after = type === 'adjust' ? n : type === 'receive' ? row.quantity + n : row.quantity - n

  const save = async () => {
    if (amount === '' || Number.isNaN(n) || n < 0 || (type !== 'adjust' && n === 0)) throw new Error('Enter a quantity above zero')
    if (needReason && !reason.trim()) throw new Error('Please give a reason')
    if (type === 'transfer') {
      if (!to) throw new Error('Choose the branch to send to')
      await api.transferStock(row.item_id, branch.id, to, n, reason.trim() || null)
    } else {
      await api.moveStock(row.item_id, branch.id, type, n, reason.trim() || null, batch || null, expiry || null)
    }
    onDone(); onClose()
  }
  const saveLevels = async () => {
    await api.saveStockMeta(row.id, { min_level: Number(min) || 0, max_level: max === '' ? null : Number(max), storage_location: loc.trim() || null })
    onDone()
  }

  return (
    <Modal open onClose={onClose} title={row.item.name} subtitle={`In stock: ${qty(row.quantity)} ${row.item.unit} · ${branch.name}`}
      footer={<><Button variant="ghost" onClick={onClose}>Close</Button><ActionButton variant="primary" onAction={save} done="Stock updated">Save movement</ActionButton></>}>
      <div className="space-y-3">
        <Field label="What happened?" hint={MOVES.find((m) => m.key === type)?.hint}>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            {MOVES.filter((m) => m.key !== 'transfer' || branches.length > 0).map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
          </select>
        </Field>
        {type === 'transfer' && (
          <Field label="Send to">
            <select className="input" value={to} onChange={(e) => setTo(e.target.value)}>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </Field>
        )}
        <Field label={type === 'adjust' ? `Counted quantity (${row.item.unit})` : `Quantity (${row.item.unit})`}
          hint={amount !== '' && !Number.isNaN(n) ? `Stock after: ${qty(after)} ${row.item.unit}${after < 0 ? ' (not enough in stock)' : ''}` : undefined}>
          <input className="input" type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={(e) => setAmount(e.target.value)} autoFocus />
        </Field>
        {type === 'receive' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Batch number (optional)"><input className="input" value={batch} onChange={(e) => setBatch(e.target.value)} /></Field>
            <Field label="Expiry date (optional)"><input className="input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></Field>
          </div>
        )}
        <Field label={needReason ? 'Reason' : 'Note (optional)'}><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={type === 'adjust' ? 'e.g. monthly stock count' : ''} /></Field>

        <details className="rounded-xl border border-line px-3 py-2">
          <summary className="cursor-pointer py-1 text-sm font-semibold text-muted">Alert levels and storage location</summary>
          <div className="grid grid-cols-2 gap-3 pb-2 pt-3">
            <Field label="Minimum (alert at)"><input className="input" type="number" min="0" step="any" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
            <Field label="Maximum"><input className="input" type="number" min="0" step="any" value={max} onChange={(e) => setMax(e.target.value)} /></Field>
            <Field label="Storage location" className="col-span-2"><input className="input" value={loc} onChange={(e) => setLoc(e.target.value)} /></Field>
            <div className="col-span-2"><ActionButton size="sm" onAction={saveLevels} done="Levels saved">Save levels</ActionButton></div>
          </div>
        </details>
        <details className="rounded-xl border border-line px-3 py-2">
          <summary className="cursor-pointer py-1 text-sm font-semibold text-muted">Retail price{row.item.sale_price != null ? ` · ${qty(row.item.sale_price)}` : ' · not for sale'}</summary>
          <div className="flex items-end gap-2 pb-2 pt-3">
            <Field label="Price to customers (blank = not sold)" className="flex-1"><input className="input" type="number" min="0" step="any" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>
            <ActionButton size="sm" done="Price saved" onAction={async () => { await api.saveItem(row.item_id, { sale_price: price === '' ? null : Number(price) }); onDone() }}>Save price</ActionButton>
          </div>
          <p className="pb-2 text-xs text-muted">Items with a price can be sold at Billing. Selling takes them out of stock. Changes apply to all branches.</p>
        </details>
        <p className="flex items-center gap-1.5 text-xs text-muted"><ArrowLeftRight className="h-3.5 w-3.5" /> Every movement is recorded with your name and cannot be edited later.</p>
      </div>
    </Modal>
  )
}

function AddItemModal({ branch, onClose, onDone }: { branch: Branch; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<Partial<InventoryItem>>({ category: INVENTORY_CATEGORIES[0], unit: 'piece', is_reusable: false, cost_per_unit: 0 })
  const [opening, setOpening] = useState('')
  const [min, setMin] = useState('')
  const save = async () => {
    if (!f.name?.trim() || !f.sku?.trim()) throw new Error('Enter the product name and SKU')
    const item = await api.saveItem(null, { ...f, name: f.name.trim(), sku: f.sku.trim().toUpperCase(), barcode: f.barcode?.trim() || null })
    await api.moveStock(item.id, branch.id, 'adjust', Number(opening) || 0, 'Opening stock')
    if (min !== '') {
      const row = (await api.stock(branch.id)).find((s) => s.item_id === item.id)
      if (row) await api.saveStockMeta(row.id, { min_level: Number(min) || 0 })
    }
    onDone(); onClose()
  }
  return (
    <Modal open onClose={onClose} title="Add inventory item" subtitle={branch.name}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Item added">Add item</ActionButton></>}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Product name" className="col-span-2"><input className="input" value={f.name ?? ''} onChange={(e) => setF({ ...f, name: e.target.value })} autoFocus /></Field>
        <Field label="SKU"><input className="input" value={f.sku ?? ''} onChange={(e) => setF({ ...f, sku: e.target.value })} placeholder="OIL-NEW" /></Field>
        <Field label="Barcode (optional)"><input className="input" value={f.barcode ?? ''} onChange={(e) => setF({ ...f, barcode: e.target.value })} /></Field>
        <Field label="Category"><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{INVENTORY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Unit"><select className="input" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</select></Field>
        <Field label="Cost per unit"><input className="input" type="number" min="0" step="any" value={f.cost_per_unit ?? 0} onChange={(e) => setF({ ...f, cost_per_unit: Number(e.target.value) })} /></Field>
        <Field label="Retail price (optional)" hint="Fill in to sell it at Billing"><input className="input" type="number" min="0" step="any" value={f.sale_price ?? ''} onChange={(e) => setF({ ...f, sale_price: e.target.value === '' ? null : Number(e.target.value) })} /></Field>
        <Field label="Opening stock"><input className="input" type="number" min="0" step="any" value={opening} onChange={(e) => setOpening(e.target.value)} /></Field>
        <Field label="Minimum level (alert)"><input className="input" type="number" min="0" step="any" value={min} onChange={(e) => setMin(e.target.value)} /></Field>
        <label className="col-span-2 flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-line px-3 text-sm">
          <input type="checkbox" checked={!!f.is_reusable} onChange={(e) => setF({ ...f, is_reusable: e.target.checked })} className="h-4 w-4 accent-[rgb(var(--brand))]" />
          Reusable (towels, tools, beds). Never deducted after a session.
        </label>
      </div>
    </Modal>
  )
}
