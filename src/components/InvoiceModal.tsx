// The till: one invoice with its items, discounts, payments, refunds and receipt.
// Every amount is worked out by the database; this screen only shows it and asks.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  Banknote, CheckCircle2, CreditCard, Gift, HandCoins, Landmark, Minus, Package, Plus, Printer, ReceiptText,
  Search, Sparkles, Star, Tag, Trash2, Undo2, UserRound, X, XCircle, ShoppingBag, Crown,
} from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useDebounced, useLoad } from '../lib/hooks'
import { money, prettyDateTime } from '../lib/format'
import type { InvoiceDetail, InvoiceLine, LineKind, PayMethod } from '../lib/types'
import { Avatar, Badge, Button, ErrorNote, Field, Modal, Spinner, cx, useAsk, useToast } from './ui'

export const INVOICE_STATUS: Record<string, { label: string; var: string }> = {
  open: { label: 'Open', var: '--warn' },
  paid: { label: 'Paid', var: '--ok' },
  void: { label: 'Cancelled', var: '--st-off_duty' },
  refunded: { label: 'Refunded', var: '--st-absent' },
}
export const METHOD_LABEL: Record<string, string> = { cash: 'Cash', card: 'Card', transfer: 'Bank transfer', voucher: 'Gift voucher', points: 'Points' }
const KIND_LABEL: Record<LineKind, string> = { service: 'Treatment', product: 'Product', package: 'Package', membership: 'Membership', voucher: 'Gift voucher', tip: 'Tip' }

export function InvoiceStatusBadge({ status }: { status: string }) {
  const s = INVOICE_STATUS[status] ?? INVOICE_STATUS.open
  return <Badge color={s.var} dot>{s.label}</Badge>
}

/** Search a customer by name / phone */
export function CustomerPicker({ onPick, onCancel, allowNone }: { onPick: (c: { id: string; full_name: string } | null) => void; onCancel?: () => void; allowNone?: boolean }) {
  const [q, setQ] = useState('')
  const term = useDebounced(q, 250)
  const list = useLoad(() => (term.trim().length >= 2 ? api.customers(term, 8) : Promise.resolve([])), [term])
  return (
    <div className="rounded-xl border border-line bg-raised/40 p-2.5">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input className="input !pl-9" autoFocus placeholder="Name or phone (2+ letters)…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      <div className="mt-2 space-y-1">
        {(list.data ?? []).map((c) => (
          <button key={c.id} className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-sm hover:bg-raised" onClick={() => onPick(c)}>
            <Avatar name={c.full_name} size={28} /><span className="min-w-0 flex-1 truncate font-medium">{c.full_name}</span>
            <span className="shrink-0 text-xs text-muted">{c.phone}</span>
          </button>
        ))}
        {term.trim().length >= 2 && list.data?.length === 0 && <p className="px-2 py-1 text-sm text-muted">No customer found. Register them under Customers.</p>}
      </div>
      <div className="mt-1 flex justify-end gap-2">
        {allowNone && <Button size="sm" variant="ghost" onClick={() => onPick(null)}>Walk-in (no customer)</Button>}
        {onCancel && <Button size="sm" variant="ghost" onClick={onCancel}>Back</Button>}
      </div>
    </div>
  )
}

type AddKind = 'service' | 'product' | 'package' | 'membership' | 'voucher' | 'tip'
const ADD_BUTTONS: { kind: AddKind; label: string; icon: ReactNode }[] = [
  { kind: 'service', label: 'Treatment', icon: <Sparkles className="h-4 w-4" /> },
  { kind: 'product', label: 'Product', icon: <ShoppingBag className="h-4 w-4" /> },
  { kind: 'package', label: 'Package', icon: <Package className="h-4 w-4" /> },
  { kind: 'membership', label: 'Membership', icon: <Crown className="h-4 w-4" /> },
  { kind: 'voucher', label: 'Gift voucher', icon: <Gift className="h-4 w-4" /> },
  { kind: 'tip', label: 'Tip', icon: <HandCoins className="h-4 w-4" /> },
]
const METHODS: { key: PayMethod; label: string; icon: ReactNode }[] = [
  { key: 'card', label: 'Card', icon: <CreditCard className="h-4 w-4" /> },
  { key: 'cash', label: 'Cash', icon: <Banknote className="h-4 w-4" /> },
  { key: 'transfer', label: 'Transfer', icon: <Landmark className="h-4 w-4" /> },
  { key: 'voucher', label: 'Voucher', icon: <Gift className="h-4 w-4" /> },
  { key: 'points', label: 'Points', icon: <Star className="h-4 w-4" /> },
]

function AddItem({ kind, d, onDone, onCancel }: { kind: AddKind; d: InvoiceDetail; onDone: () => void; onCancel: () => void }) {
  const { currency } = useAuth()
  const toast = useToast()
  const inv = d.invoice
  const options = useLoad(async () => {
    if (kind === 'service') return (await api.services()).map((s) => ({ id: s.id, label: `${s.name} · ${money(s.price, currency)}` }))
    if (kind === 'product') return (await api.items()).filter((i) => i.sale_price != null).map((i) => ({ id: i.id, label: `${i.name} · ${money(i.sale_price, currency)}` }))
    if (kind === 'package') return (await api.packages()).map((p) => ({ id: p.id, label: `${p.name} · ${money(p.price, currency)}` }))
    if (kind === 'membership') return (await api.plans()).map((p) => ({ id: p.id, label: `${p.name} · ${p.duration_days} days · ${money(p.price, currency)}` }))
    return []
  }, [kind])
  const therapists = useLoad(() => api.therapists(inv.branch_id), [inv.branch_id])
  const lineTherapist = d.lines.find((l) => l.kind === 'service' && l.therapist_id)?.therapist_id ?? ''
  const [ref, setRef] = useState('')
  const [qty, setQty] = useState(1)
  const [amount, setAmount] = useState(kind === 'tip' ? '20' : kind === 'voucher' ? '300' : '')
  const [ther, setTher] = useState(kind === 'tip' ? lineTherapist : '')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const needsCustomer = (kind === 'package' || kind === 'membership') && !d.customer

  const add = async () => {
    setBusy(true)
    try {
      await api.addLine(inv.id, kind, {
        refId: ref || null, qty, amount: amount ? Number(amount) : null, therapistId: ther || null, note: note.trim() || null,
      })
      onDone()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  return (
    <div className="rounded-xl border border-brand/40 bg-brand/5 p-3">
      <div className="mb-2 flex items-center justify-between"><span className="text-sm font-semibold">Add {KIND_LABEL[kind].toLowerCase()}</span>
        <button className="btn btn-ghost btn-sm !px-2" onClick={onCancel} aria-label="Close"><X className="h-4 w-4" /></button></div>
      {needsCustomer ? <p className="text-sm text-warn">Choose the customer first: a {KIND_LABEL[kind].toLowerCase()} belongs to a customer.</p> : (
        <div className="grid gap-2.5 sm:grid-cols-2">
          {['service', 'product', 'package', 'membership'].includes(kind) && (
            <Field label={KIND_LABEL[kind]} className={kind === 'product' ? '' : 'sm:col-span-2'}>
              <select className="input" value={ref} onChange={(e) => setRef(e.target.value)}>
                <option value="">Choose…</option>
                {(options.data ?? []).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            </Field>
          )}
          {(kind === 'product' || kind === 'package') && (
            <Field label="Quantity">
              <div className="flex items-center gap-2">
                <Button size="sm" variant="outline" aria-label="Less" onClick={() => setQty(Math.max(1, qty - 1))}><Minus className="h-4 w-4" /></Button>
                <span className="tabular w-8 text-center font-semibold">{qty}</span>
                <Button size="sm" variant="outline" aria-label="More" onClick={() => setQty(Math.min(99, qty + 1))}><Plus className="h-4 w-4" /></Button>
              </div>
            </Field>
          )}
          {(kind === 'voucher' || kind === 'tip') && (
            <Field label={kind === 'tip' ? `Tip (${currency})` : `Voucher value (${currency})`}>
              <input className="input" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {(kind === 'tip' ? [10, 20, 30, 50] : [200, 300, 500, 1000]).map((v) => (
                  <button key={v} className={cx('chip border', Number(amount) === v ? 'border-brand bg-brand text-brand-ink' : 'border-line')} onClick={() => setAmount(String(v))}>{v}</button>
                ))}
              </div>
            </Field>
          )}
          {kind === 'voucher' && <Field label="For (name on the voucher)"><input className="input" value={note} maxLength={60} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Sara" /></Field>}
          {(kind === 'service' || kind === 'product' || kind === 'tip') && (
            <Field label={kind === 'tip' ? 'Therapist' : kind === 'product' ? 'Sold by (optional)' : 'Therapist (optional)'} hint={kind === 'product' ? 'Earns retail commission' : undefined}>
              <select className="input" value={ther} onChange={(e) => setTher(e.target.value)}>
                <option value="">{kind === 'tip' ? 'Choose…' : 'Nobody'}</option>
                {(therapists.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}
              </select>
            </Field>
          )}
        </div>
      )}
      <div className="mt-3 flex justify-end">
        <Button variant="primary" size="sm" busy={busy} disabled={needsCustomer || (['service', 'product', 'package', 'membership'].includes(kind) && !ref) || ((kind === 'tip' || kind === 'voucher') && !Number(amount)) || (kind === 'tip' && !ther)}
          icon={<Plus className="h-4 w-4" />} onClick={() => void add()}>Add</Button>
      </div>
    </div>
  )
}

function LineRow({ l, d, open, onChanged }: { l: InvoiceLine; d: InvoiceDetail; open: boolean; onChanged: () => void }) {
  const { currency } = useAuth()
  const toast = useToast()
  const [busy, setBusy] = useState<string | null>(null)
  const run = async (k: string, fn: () => Promise<unknown>) => { setBusy(k); try { await fn(); onChanged() } catch (e) { toast.error(e) } finally { setBusy(null) } }
  const pkgs = l.kind === 'service' ? (d.customer?.packages ?? []).filter((p) => p.service_id === l.service_id) : []
  const gross = Math.round(l.qty * l.unit_price * 100) / 100
  return (
    <div className="flex items-start gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="font-medium">{l.description}</span>
          {l.kind !== 'service' && <span className="text-[11px] font-semibold uppercase tracking-wide text-muted">{KIND_LABEL[l.kind]}</span>}
        </div>
        <div className="text-xs text-muted">
          {l.qty !== 1 && <>{l.qty} × {money(l.unit_price, currency)} · </>}
          {l.therapist_name && <>{l.kind === 'product' ? 'Sold by ' : l.kind === 'tip' ? '' : 'With '}{l.kind !== 'tip' && l.therapist_name}</>}
          {l.discount_note && <span className="text-ok"> · {l.discount_note}</span>}
        </div>
        {open && l.kind === 'service' && (l.customer_package_id
          ? <button className="mt-1 text-xs font-semibold text-brand" disabled={!!busy} onClick={() => void run('pkg', () => api.usePackage(l.id, null))}><Undo2 className="mr-1 inline h-3 w-3" />Charge normally</button>
          : pkgs.length > 0 && pkgs.map((p) => (
            <button key={p.id} className="mr-2 mt-1 text-xs font-semibold text-brand" disabled={!!busy} onClick={() => void run('pkg', () => api.usePackage(l.id, p.id))}>
              <Package className="mr-1 inline h-3 w-3" />Use package ({p.left} left)
            </button>)))}
      </div>
      <div className="tabular shrink-0 text-right">
        {l.line_discount > 0 && <div className="text-xs text-muted line-through">{money(gross, currency)}</div>}
        <div className="font-semibold">{money(l.line_total, currency)}</div>
      </div>
      {open && (
        <button className="btn btn-ghost btn-sm -mr-2 !px-2 text-muted" aria-label={`Remove ${l.description}`} disabled={!!busy}
          onClick={() => void run('rm', () => api.removeLine(l.id))}><Trash2 className="h-4 w-4" /></button>
      )}
    </div>
  )
}

function PayPanel({ d, onPaid }: { d: InvoiceDetail; onPaid: () => void }) {
  const { currency } = useAuth()
  const toast = useToast()
  const inv = d.invoice
  const [method, setMethod] = useState<PayMethod>('card')
  const [amount, setAmount] = useState(String(inv.balance))
  const [ref, setRef] = useState('')
  const [code, setCode] = useState('')
  const [points, setPoints] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => { setAmount(String(Math.round(inv.balance * 100) / 100)) }, [inv.balance])
  const pv = d.settings.point_value
  const maxPoints = d.customer ? Math.min(d.customer.loyalty_points, pv > 0 ? Math.floor(inv.balance / pv) : 0) : 0

  const pay = async () => {
    setBusy(true)
    try {
      const r = await api.pay(inv.id, method, {
        amount: method === 'points' ? null : method === 'voucher' ? (Number(amount) || null) : Number(amount),
        reference: ref.trim() || null, voucherCode: code.trim() || null, points: method === 'points' ? Number(points) : null,
      })
      if (r.change > 0) toast.info(`Give change: ${money(r.change, currency)}`)
      toast.ok(r.status === 'paid' ? 'Paid in full' : `Payment taken. ${money(r.balance, currency)} still to pay.`)
      setRef(''); setCode(''); setPoints('')
      onPaid()
    } catch (e) { toast.error(e) } finally { setBusy(false) }
  }

  return (
    <div className="rounded-2xl border border-line p-3.5">
      <div className="mb-2 flex items-baseline justify-between"><span className="text-sm font-semibold">Take payment</span>
        <span className="tabular text-sm text-muted">Balance <b className="text-ink">{money(inv.balance, currency)}</b></span></div>
      <div className="mb-3 grid grid-cols-5 gap-1.5" role="radiogroup" aria-label="Payment method">
        {METHODS.map((m) => (
          <button key={m.key} role="radio" aria-checked={method === m.key} disabled={m.key === 'points' && !d.customer}
            onClick={() => setMethod(m.key)}
            className={cx('flex min-h-[52px] flex-col items-center justify-center gap-1 rounded-xl border text-[12px] font-semibold transition disabled:opacity-40',
              method === m.key ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>
            {m.icon}{m.label}
          </button>
        ))}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {method !== 'points' && (
          <Field label={method === 'cash' ? 'Amount received' : method === 'voucher' ? 'Amount (blank = as much as the voucher covers)' : 'Amount'}>
            <input className="input tabular" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
            {method === 'cash' && (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {[50, 100, 200, 500].filter((v) => v > inv.balance).slice(0, 3).map((v) => (
                  <button key={v} className="chip border border-line" onClick={() => setAmount(String(v))}>{v}</button>
                ))}
                <button className="chip border border-line" onClick={() => setAmount(String(inv.balance))}>Exact</button>
              </div>
            )}
          </Field>
        )}
        {(method === 'card' || method === 'transfer') && (
          <Field label={method === 'card' ? 'Card / slip reference (optional)' : 'Transfer reference (optional)'}>
            <input className="input" value={ref} maxLength={40} onChange={(e) => setRef(e.target.value)} placeholder={method === 'card' ? 'Last 4 digits or slip no.' : ''} />
          </Field>
        )}
        {method === 'voucher' && (
          <Field label="Voucher code"><input className="input uppercase" value={code} onChange={(e) => setCode(e.target.value)} placeholder="GV-XXXX-XXXX" /></Field>
        )}
        {method === 'points' && d.customer && (
          <Field label={`Points to use (has ${d.customer.loyalty_points}; 1 point = ${money(pv, currency)})`} hint={`Up to ${maxPoints} points on this balance`}>
            <input className="input tabular" inputMode="numeric" value={points} onChange={(e) => setPoints(e.target.value.replace(/\D/g, ''))} />
            <button className="mt-1.5 chip border border-line" onClick={() => setPoints(String(maxPoints))}>Use {maxPoints}</button>
          </Field>
        )}
      </div>
      <div className="mt-3 flex justify-end">
        <Button variant="primary" busy={busy} icon={<CheckCircle2 className="h-4 w-4" />}
          disabled={method === 'points' ? !Number(points) : method === 'voucher' ? !code.trim() : !Number(amount)}
          onClick={() => void pay()}>
          {method === 'points' ? `Pay ${money(Number(points || 0) * pv, currency)} with points`
            : `Pay ${method === 'voucher' && !Number(amount) ? 'by voucher' : money(Number(amount || 0), currency)}`}
        </Button>
      </div>
    </div>
  )
}

/** Printable receipt (only visible while printing) */
function Receipt({ d }: { d: InvoiceDetail }) {
  const { currency, settings } = useAuth()
  const inv = d.invoice
  const lines = d.lines.filter((l) => l.kind !== 'tip')
  const tips = d.lines.filter((l) => l.kind === 'tip')
  return createPortal(
    <div className="receipt-root" style={{ fontFamily: 'Manrope Variable, system-ui, sans-serif', color: '#111', maxWidth: 360, margin: '0 auto', fontSize: 12 }}>
      <div style={{ textAlign: 'center', marginBottom: 10 }}>
        <div style={{ fontFamily: 'Cormorant Garamond, Georgia, serif', fontSize: 26, letterSpacing: 4, fontWeight: 600 }}>{String(settings.business_name ?? 'Séréna').toUpperCase()}</div>
        <div style={{ fontSize: 10, letterSpacing: 2, color: '#666' }}>{String(settings.tagline ?? '').toUpperCase()}</div>
        <div style={{ marginTop: 6 }}>{inv.branch_name}{inv.branch_address ? ` · ${inv.branch_address}` : ''}</div>
        {inv.branch_phone && <div>{inv.branch_phone}</div>}
        {settings.tax_number && <div>TRN {String(settings.tax_number)}</div>}
      </div>
      <div style={{ borderTop: '1px dashed #999', borderBottom: '1px dashed #999', padding: '6px 0', marginBottom: 6 }}>
        <div><b>{inv.status === 'paid' || inv.status === 'refunded' ? 'Tax invoice' : 'Bill'} {inv.invoice_no}</b></div>
        <div>{prettyDateTime(inv.closed_at ?? inv.created_at, inv.timezone)}{inv.created_by_name ? ` · ${inv.created_by_name}` : ''}</div>
        {d.customer && <div>Customer: {d.customer.full_name}</div>}
      </div>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <tbody>
          {lines.map((l) => (
            <tr key={l.id}><td style={{ padding: '2px 0' }}>{l.qty !== 1 ? `${l.qty} × ` : ''}{l.description}{l.discount_note ? <div style={{ fontSize: 10, color: '#666' }}>{l.discount_note}</div> : null}</td>
              <td style={{ textAlign: 'right', verticalAlign: 'top' }}>{money(l.line_total, currency)}</td></tr>
          ))}
        </tbody>
      </table>
      <div style={{ borderTop: '1px dashed #999', marginTop: 6, paddingTop: 6 }}>
        {[['Subtotal', inv.subtotal], ...(inv.discount_total > 0 ? [[`Discount${inv.promo_code ? ` (${inv.promo_code})` : ''}`, -inv.discount_total]] : []),
          ...(tips.length ? [['Tips', inv.tip_total]] : [])].map(([k, v]) => (
          <div key={String(k)} style={{ display: 'flex', justifyContent: 'space-between' }}><span>{k}</span><span>{money(v as number, currency)}</span></div>
        ))}
        <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700, fontSize: 15, marginTop: 4 }}><span>Total</span><span>{money(inv.total, currency)}</span></div>
        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#555' }}>
          <span>{d.settings.tax_inclusive ? `Includes VAT ${d.settings.tax_rate}%` : `VAT ${d.settings.tax_rate}%`}</span><span>{money(inv.tax_total, currency)}</span></div>
      </div>
      <div style={{ borderTop: '1px dashed #999', marginTop: 6, paddingTop: 6 }}>
        {d.payments.map((p) => (
          <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span>{p.kind === 'refund' ? 'Refund · ' : ''}{METHOD_LABEL[p.method]}{p.voucher_code ? ` ${p.voucher_code}` : ''}{p.points ? ` (${p.points} pts)` : ''}</span><span>{money(p.amount, currency)}</span></div>
        ))}
        {inv.balance > 0.004 && inv.status === 'open' && <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}><span>Balance due</span><span>{money(inv.balance, currency)}</span></div>}
        {inv.points_earned > 0 && <div style={{ marginTop: 4 }}>Points earned: {inv.points_earned}{d.customer ? ` · balance ${d.customer.loyalty_points}` : ''}</div>}
        {d.vouchers.map((v) => <div key={v.code} style={{ marginTop: 4 }}>Gift voucher <b>{v.code}</b> · {money(v.value, currency)}{v.recipient ? ` for ${v.recipient}` : ''} · valid until {v.expires_on}</div>)}
      </div>
      <div style={{ textAlign: 'center', marginTop: 12, color: '#555' }}>{String(settings.receipt_footer ?? '')}</div>
    </div>,
    document.body,
  )
}

export function printReceipt() {
  document.body.classList.add('printing-receipt')
  const done = () => { document.body.classList.remove('printing-receipt'); window.removeEventListener('afterprint', done) }
  window.addEventListener('afterprint', done)
  window.print()
  setTimeout(done, 1500)
}

export function InvoiceModal({ invoiceId, onClose, onChanged }: { invoiceId: string | null; onClose: () => void; onChanged?: () => void }) {
  const { profile, currency } = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const mgr = isManager(profile?.role)
  const det = useLoad(() => (invoiceId ? api.invoice(invoiceId) : Promise.resolve(undefined)), [invoiceId])
  const [adding, setAdding] = useState<AddKind | null>(null)
  const [picking, setPicking] = useState(false)
  const [promo, setPromo] = useState('')
  const [disc, setDisc] = useState<null | { kind: 'percent' | 'fixed'; value: string; reason: string }>(null)
  const [refund, setRefund] = useState<null | { amount: string; method: string; reason: string }>(null)
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { setAdding(null); setPicking(false); setDisc(null); setRefund(null); setPromo('') }, [invoiceId])

  const changed = async () => { await det.reload(true); onChanged?.() }
  const run = async (k: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(k)
    try { await fn(); if (done) toast.ok(done); await changed() } catch (e) { toast.error(e) } finally { setBusy(null) }
  }
  const d = det.data
  const inv = d?.invoice
  const open = inv?.status === 'open'
  const sums = useMemo(() => d ? {
    lines: d.lines.filter((l) => l.kind !== 'tip'), tips: d.lines.filter((l) => l.kind === 'tip'),
  } : null, [d])

  if (!invoiceId) return null

  const voidIt = async () => {
    const r = await ask({ title: `Cancel ${inv!.invoice_no}?`, danger: true, confirm: 'Cancel invoice', body: 'Nothing has been paid on it. Bookings on it can be billed again later.',
      input: { label: 'Reason', required: true, placeholder: 'e.g. opened by mistake' } })
    if (typeof r === 'string') await run('void', () => api.voidInvoice(inv!.id, r), 'Invoice cancelled')
  }

  return (
    <Modal open onClose={onClose} wide title={inv ? inv.invoice_no : 'Invoice'}
      subtitle={inv && <span className="flex flex-wrap items-center gap-2"><InvoiceStatusBadge status={inv.status} />{prettyDateTime(inv.created_at, inv.timezone)} · {inv.branch_name}</span>}
      footer={d && inv && (
        <>
          <Button icon={<Printer className="h-4 w-4" />} disabled={!d.lines.length} onClick={printReceipt}>{inv.status === 'open' ? 'Print bill' : 'Print receipt'}</Button>
          {open && Math.abs(inv.paid_total) < 0.005 && <Button variant="danger" busy={busy === 'void'} icon={<XCircle className="h-4 w-4" />} onClick={() => void voidIt()}>Cancel invoice</Button>}
          {mgr && inv.paid_total > 0.004 && (inv.status === 'paid' || inv.status === 'open') && !refund &&
            <Button icon={<Undo2 className="h-4 w-4" />} onClick={() => setRefund({ amount: String(inv.paid_total), method: d.payments.find((p) => p.kind === 'payment')?.method === 'points' ? 'points' : (d.payments.find((p) => p.kind === 'payment')?.method === 'card' ? 'card' : 'cash'), reason: '' })}>Refund</Button>}
          <Button variant="ghost" onClick={onClose}>Done</Button>
        </>
      )}>
      {det.error && !d ? <ErrorNote error={det.error} onRetry={() => void det.reload()} /> : !d || !inv || !sums ? <Spinner /> : (
        <div className="grid gap-4 md:grid-cols-[1.25fr_1fr]">
          {/* left: customer + items */}
          <div className="min-w-0 space-y-3">
            {picking ? (
              <CustomerPicker allowNone onCancel={() => setPicking(false)}
                onPick={(c) => { setPicking(false); void run('cust', () => api.setInvoiceCustomer(inv.id, c?.id ?? null)) }} />
            ) : (
              <div className="flex items-center gap-3 rounded-2xl border border-line p-3">
                {d.customer ? <Avatar name={d.customer.full_name} size={40} /> : <div className="flex h-10 w-10 items-center justify-center rounded-full bg-raised text-muted"><UserRound className="h-5 w-5" /></div>}
                <div className="min-w-0 flex-1">
                  <div className="truncate font-semibold">{d.customer?.full_name ?? 'Walk-in guest'}</div>
                  <div className="flex flex-wrap gap-1.5 pt-0.5 text-xs">
                    {d.customer && <Badge color="--brand"><Star className="h-3 w-3" />{d.customer.loyalty_points} points</Badge>}
                    {d.customer?.membership && <Badge color="--accent"><Crown className="h-3 w-3" />{d.customer.membership.name} member</Badge>}
                    {d.customer && d.customer.packages.length > 0 && <Badge color="--info"><Package className="h-3 w-3" />{d.customer.packages.length} package{d.customer.packages.length > 1 ? 's' : ''}</Badge>}
                  </div>
                </div>
                {open && <Button size="sm" variant="ghost" onClick={() => setPicking(true)}>{d.customer ? 'Change' : 'Add customer'}</Button>}
              </div>
            )}

            <div className="rounded-2xl border border-line px-3.5">
              {d.lines.length === 0 ? <p className="py-6 text-center text-sm text-muted">No items yet. Add a treatment, product, package, membership, gift voucher or tip.</p>
                : <div className="divide-y divide-line/70">{d.lines.map((l) => <LineRow key={l.id} l={l} d={d} open={open} onChanged={() => void changed()} />)}</div>}
            </div>

            {open && (adding ? <AddItem kind={adding} d={d} onCancel={() => setAdding(null)} onDone={() => { setAdding(null); void changed() }} /> : (
              <div className="flex flex-wrap gap-1.5">
                {ADD_BUTTONS.map((b) => <Button key={b.kind} size="sm" icon={b.icon} onClick={() => setAdding(b.kind)}>{b.label}</Button>)}
              </div>
            ))}

            {open && d.lines.some((l) => l.kind === 'service' || l.kind === 'product') && (
              <div className="rounded-2xl border border-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Tag className="h-4 w-4 text-brand" />
                  {inv.promo_code ? (
                    <span className="flex items-center gap-2 text-sm"><Badge color="--ok">{inv.promo_code}</Badge>
                      <button className="text-xs font-semibold text-muted hover:text-ink" onClick={() => void run('promo', () => api.applyPromo(inv.id, null), 'Promo code removed')}>Remove</button></span>
                  ) : (
                    <form className="flex min-w-0 flex-1 gap-1.5" onSubmit={(e) => { e.preventDefault(); if (promo.trim()) void run('promo', () => api.applyPromo(inv.id, promo), 'Promo code applied').then(() => setPromo('')) }}>
                      <input className="input !min-h-[38px] min-w-0 flex-1 uppercase" placeholder="Promo code" value={promo} onChange={(e) => setPromo(e.target.value)} />
                      <Button size="sm" type="submit" busy={busy === 'promo'} disabled={!promo.trim()}>Apply</Button>
                    </form>
                  )}
                  <div className="flex-1" />
                  {inv.discount_kind ? (
                    <span className="flex items-center gap-2 text-sm">
                      <Badge color="--ok">{inv.discount_kind === 'percent' ? `${inv.discount_value}% off` : `${money(inv.discount_value, currency)} off`}</Badge>
                      <button className="text-xs font-semibold text-muted hover:text-ink" onClick={() => void run('disc', () => api.setDiscount(inv.id, null, null, null), 'Discount removed')}>Remove</button>
                    </span>
                  ) : !disc && <Button size="sm" variant="ghost" onClick={() => setDisc({ kind: 'percent', value: '', reason: '' })}>Add discount</Button>}
                </div>
                {inv.discount_reason && <p className="mt-1.5 text-xs text-muted">Reason: {inv.discount_reason}</p>}
                {disc && (
                  <div className="mt-3 grid gap-2 sm:grid-cols-[auto_1fr]">
                    <div className="flex gap-1">
                      {(['percent', 'fixed'] as const).map((k) => (
                        <button key={k} className={cx('chip border !py-2', disc.kind === k ? 'border-brand bg-brand text-brand-ink' : 'border-line')} onClick={() => setDisc({ ...disc, kind: k })}>{k === 'percent' ? '%' : currency}</button>
                      ))}
                      <input className="input !min-h-[38px] w-24 tabular" inputMode="decimal" placeholder={disc.kind === 'percent' ? '10' : '50'} value={disc.value}
                        onChange={(e) => setDisc({ ...disc, value: e.target.value.replace(/[^0-9.]/g, '') })} />
                    </div>
                    <input className="input !min-h-[38px]" placeholder="Reason (needed)" value={disc.reason} onChange={(e) => setDisc({ ...disc, reason: e.target.value })} />
                    <p className="text-xs text-muted sm:col-span-2">{mgr ? 'Managers can give any discount.' : `Front desk can give up to ${d.settings.max_staff_discount_percent}% off.`}</p>
                    <div className="flex justify-end gap-2 sm:col-span-2">
                      <Button size="sm" variant="ghost" onClick={() => setDisc(null)}>Back</Button>
                      <Button size="sm" variant="primary" busy={busy === 'disc'} disabled={!Number(disc.value) || !disc.reason.trim()}
                        onClick={() => void run('disc', () => api.setDiscount(inv.id, disc.kind, Number(disc.value), disc.reason), 'Discount added').then(() => setDisc(null))}>Apply discount</Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* right: totals + payments */}
          <div className="min-w-0 space-y-3">
            <div className="rounded-2xl panel-deep p-4">
              <dl className="tabular space-y-1 text-sm">
                <div className="flex justify-between opacity-85"><dt>Subtotal</dt><dd>{money(inv.subtotal, currency)}</dd></div>
                {inv.discount_total > 0 && <div className="flex justify-between opacity-85"><dt>Discount{inv.promo_code ? ` (${inv.promo_code})` : ''}</dt><dd>−{money(inv.discount_total, currency)}</dd></div>}
                {!d.settings.tax_inclusive && <div className="flex justify-between opacity-85"><dt>VAT {d.settings.tax_rate}%</dt><dd>{money(inv.tax_total, currency)}</dd></div>}
                {inv.tip_total > 0 && <div className="flex justify-between opacity-85"><dt>Tips</dt><dd>{money(inv.tip_total, currency)}</dd></div>}
                <div className="my-2 h-px bg-current opacity-20" />
                <div className="flex items-baseline justify-between"><dt className="font-semibold">Total</dt><dd className="font-display text-3xl font-semibold">{money(inv.total, currency)}</dd></div>
                {d.settings.tax_inclusive && <div className="flex justify-between text-xs opacity-75"><dt>Includes VAT {d.settings.tax_rate}%</dt><dd>{money(inv.tax_total, currency)}</dd></div>}
                {inv.paid_total !== 0 && <div className="flex justify-between pt-1 opacity-85"><dt>Paid</dt><dd>{money(inv.paid_total, currency)}</dd></div>}
                {inv.refunded_total > 0 && <div className="flex justify-between opacity-85"><dt>Refunded</dt><dd>{money(inv.refunded_total, currency)}</dd></div>}
                {open && <div className="flex justify-between font-semibold"><dt>Balance</dt><dd>{money(inv.balance, currency)}</dd></div>}
              </dl>
            </div>

            {open && d.lines.length > 0 && (inv.balance > 0.004
              ? <PayPanel d={d} onPaid={() => void changed()} />
              : <Button variant="primary" className="w-full" busy={busy === 'close'} icon={<CheckCircle2 className="h-4 w-4" />}
                  onClick={() => void run('close', () => api.closeInvoice(inv.id), 'Invoice closed')}>Close invoice (nothing to pay)</Button>)}

            {inv.status === 'paid' && (
              <div className="flex items-center gap-2 rounded-xl bg-ok/10 px-3 py-2.5 text-sm text-ok"><CheckCircle2 className="h-4 w-4" />
                Paid{inv.closed_at ? ` · ${prettyDateTime(inv.closed_at, inv.timezone)}` : ''}{inv.points_earned > 0 ? ` · ${inv.points_earned} points earned` : ''}</div>
            )}
            {inv.status === 'void' && <p className="rounded-xl bg-raised px-3 py-2.5 text-sm">Cancelled: {inv.void_reason}</p>}

            {refund && (
              <div className="space-y-2.5 rounded-2xl border border-danger/40 p-3">
                <div className="text-sm font-semibold">Refund</div>
                <div className="grid grid-cols-2 gap-2">
                  <Field label={`Amount (up to ${money(inv.paid_total, currency)})`}><input className="input tabular" inputMode="decimal" value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value.replace(/[^0-9.]/g, '') })} /></Field>
                  <Field label="Give back by">
                    <select className="input" value={refund.method} onChange={(e) => setRefund({ ...refund, method: e.target.value })}>
                      <option value="cash">Cash</option><option value="card">Card</option><option value="transfer">Bank transfer</option>
                      {d.payments.some((p) => p.method === 'points') && <option value="points">Points</option>}
                    </select>
                  </Field>
                </div>
                <Field label="Reason"><input className="input" value={refund.reason} onChange={(e) => setRefund({ ...refund, reason: e.target.value })} placeholder="e.g. session cut short" /></Field>
                <div className="flex justify-end gap-2">
                  <Button size="sm" variant="ghost" onClick={() => setRefund(null)}>Back</Button>
                  <Button size="sm" variant="danger" busy={busy === 'refund'} disabled={!Number(refund.amount) || !refund.reason.trim()}
                    onClick={() => void run('refund', () => api.refund(inv.id, Number(refund.amount), refund.method, refund.reason), 'Refund recorded').then(() => setRefund(null))}>Refund {money(Number(refund.amount || 0), currency)}</Button>
                </div>
              </div>
            )}

            {d.payments.length > 0 && (
              <div className="rounded-2xl border border-line p-3">
                <div className="mb-1.5 flex items-center gap-2 text-sm font-semibold"><ReceiptText className="h-4 w-4 text-brand" />Payments</div>
                <ul className="divide-y divide-line/70 text-sm">
                  {d.payments.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-2 py-1.5">
                      <div className="min-w-0"><div className={cx('font-medium', p.kind === 'refund' && 'text-danger')}>{p.kind === 'refund' ? 'Refund · ' : ''}{METHOD_LABEL[p.method]}{p.points ? ` · ${p.points} pts` : ''}</div>
                        <div className="truncate text-xs text-muted">{prettyDateTime(p.created_at, inv.timezone)}{p.by ? ` · ${p.by}` : ''}{p.voucher_code ? ` · ${p.voucher_code}` : ''}{p.reference ? ` · ${p.reference}` : ''}</div></div>
                      <span className={cx('tabular shrink-0 font-semibold', p.amount < 0 && 'text-danger')}>{money(p.amount, currency)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {d.vouchers.length > 0 && (
              <div className="rounded-2xl border border-accent/50 p-3">
                <div className="mb-1 flex items-center gap-2 text-sm font-semibold"><Gift className="h-4 w-4 text-accent" />Gift vouchers issued</div>
                {d.vouchers.map((v) => (
                  <div key={v.code} className="flex justify-between gap-2 text-sm"><span className="font-mono font-semibold">{v.code}</span>
                    <span className="text-muted">{money(v.value, currency)}{v.recipient ? ` · ${v.recipient}` : ''}</span></div>
                ))}
                <p className="mt-1 text-xs text-muted">Valid for one year. The code is printed on the receipt.</p>
              </div>
            )}
          </div>
          <Receipt d={d} />
        </div>
      )}
    </Modal>
  )
}
