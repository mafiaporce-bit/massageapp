// A customer's points, membership, packages, gift vouchers and invoices.
// Used by the front desk (Customers → Wallet) and by the customer (Wallet page).
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Crown, Gift, Package, ReceiptText, Star } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { money, prettyDate, timeAgo } from '../lib/format'
import type { Wallet } from '../lib/types'
import { ActionButton, Badge, Button, Card, Field, cx, useAsk, useToast } from './ui'
import { InvoiceStatusBadge } from './InvoiceModal'

const STATE: Record<string, string> = { active: '--ok', upcoming: '--info', expired: '--muted', cancelled: '--st-off_duty', used: '--muted' }

export function WalletView({ w, staff, onChanged }: { w: Wallet; staff?: boolean; onChanged?: () => void }) {
  const { currency, profile } = useAuth()
  const nav = useNavigate()
  const ask = useAsk()
  const toast = useToast()
  const mgr = staff && isManager(profile?.role)
  const [adj, setAdj] = useState<null | { points: string; reason: string }>(null)
  const cancel = async (kind: 'membership' | 'package', id: string, name: string) => {
    const r = await ask({ title: `Cancel ${name}?`, danger: true, confirm: 'Cancel it', input: { label: 'Reason', required: true }, body: 'Any refund is given separately from the invoice.' })
    if (typeof r !== 'string') return
    try { await (kind === 'membership' ? api.cancelMembership(id, r) : api.cancelCustomerPackage(id, r)); toast.ok('Cancelled'); onChanged?.() } catch (e) { toast.error(e) }
  }
  const active = w.memberships.find((m) => m.status === 'active')
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-3xl panel-deep p-5">
          <div className="flex items-center gap-2 text-sm opacity-85"><Star className="h-4 w-4 text-accent" />Loyalty points</div>
          <div className="tabular mt-1 font-display text-5xl font-semibold">{w.points.toLocaleString('en')}</div>
          <div className="mt-1 text-sm opacity-80">Worth {money(w.points * w.point_value, currency)}{w.earn_per > 0 ? ` · 1 point for every ${money(w.earn_per, currency)}` : ''}</div>
        </div>
        <div className={cx('rounded-3xl border p-5', active ? 'border-accent/60' : 'border-line')}>
          <div className="flex items-center gap-2 text-sm text-muted"><Crown className="h-4 w-4 text-accent" />Membership</div>
          {active ? (
            <>
              <div className="mt-1 font-display text-3xl font-semibold">{active.name}</div>
              <div className="text-sm text-muted">{active.service_discount_percent}% off treatments{active.product_discount_percent ? ` · ${active.product_discount_percent}% off products` : ''}</div>
              <div className="text-sm text-muted">Until {prettyDate(active.ends_on, { year: true })}</div>
            </>
          ) : <div className="mt-2 text-sm text-muted">{staff ? 'Not a member. Sell one from Billing.' : 'Not a member yet. Ask at the front desk about our memberships.'}</div>}
        </div>
      </div>

      {mgr && (adj ? (
        <Card className="p-3">
          <div className="grid gap-2 sm:grid-cols-[120px_1fr_auto] sm:items-end">
            <Field label="Points (+/−)"><input className="input tabular" inputMode="numeric" value={adj.points} onChange={(e) => setAdj({ ...adj, points: e.target.value.replace(/[^0-9-]/g, '') })} /></Field>
            <Field label="Reason"><input className="input" value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} /></Field>
            <div className="flex gap-2"><Button variant="ghost" onClick={() => setAdj(null)}>Back</Button>
              <ActionButton variant="primary" disabled={!Number(adj.points) || !adj.reason.trim()} done="Points updated"
                onAction={async () => { await api.adjustPoints(w.customer_id, Number(adj.points), adj.reason); setAdj(null); onChanged?.() }}>Save</ActionButton></div>
          </div>
        </Card>
      ) : <Button size="sm" onClick={() => setAdj({ points: '', reason: '' })}>Add or remove points</Button>)}

      <section>
        <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Package className="h-4 w-4 text-brand" />Packages</h3>
        {w.packages.length === 0 ? <p className="text-sm text-muted">No packages.</p> : (
          <div className="grid gap-2 sm:grid-cols-2">
            {w.packages.map((p) => (
              <Card key={p.id} className="p-3.5">
                <div className="flex items-start justify-between gap-2"><div className="min-w-0"><div className="truncate font-semibold">{p.name}</div><div className="truncate text-xs text-muted">{p.service_name}</div></div>
                  <Badge color={STATE[p.status] ?? '--muted'}>{p.status}</Badge></div>
                <div className="mt-2 flex gap-1">{Array.from({ length: p.sessions_total }, (_, i) => (
                  <span key={i} className={cx('h-2 flex-1 rounded-full', i < p.sessions_used ? 'bg-raised' : 'bg-brand')} />
                ))}</div>
                <div className="mt-1.5 flex justify-between text-xs text-muted"><span>{p.sessions_total - p.sessions_used} of {p.sessions_total} left</span><span>Until {prettyDate(p.expires_on, { year: true })}</span></div>
                {mgr && p.status === 'active' && <button className="mt-1 text-xs font-semibold text-danger" onClick={() => void cancel('package', p.id, p.name)}>Cancel package</button>}
              </Card>
            ))}
          </div>
        )}
      </section>

      {w.memberships.length > 0 && (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Crown className="h-4 w-4 text-accent" />Membership history</h3>
          <ul className="divide-y divide-line/70 text-sm">
            {w.memberships.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-2 py-2">
                <span className="font-medium">{m.name}</span>
                <span className="text-muted">{prettyDate(m.starts_on)} – {prettyDate(m.ends_on, { year: true })}</span>
                <span className="flex items-center gap-2"><Badge color={STATE[m.status] ?? '--muted'}>{m.status}</Badge>
                  {mgr && (m.status === 'active' || m.status === 'upcoming') && <button className="text-xs font-semibold text-danger" onClick={() => void cancel('membership', m.id, `${m.name} membership`)}>Cancel</button>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {w.vouchers.length > 0 && (
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Gift className="h-4 w-4 text-accent" />Gift vouchers bought</h3>
          <ul className="divide-y divide-line/70 text-sm">
            {w.vouchers.map((v) => (
              <li key={v.id} className="flex items-center justify-between gap-2 py-2">
                <span><span className="font-mono font-semibold">{v.code}</span>{v.recipient_name && <span className="text-muted"> · for {v.recipient_name}</span>}</span>
                <span className="tabular">{money(v.balance, currency)} <span className="text-muted">of {money(v.initial_value, currency)}</span></span>
                <Badge color={STATE[v.status] ?? '--muted'}>{v.status}</Badge>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><ReceiptText className="h-4 w-4 text-brand" />Invoices</h3>
          {w.invoices.length === 0 ? <p className="text-sm text-muted">No invoices yet.</p> : (
            <ul className="divide-y divide-line/70 text-sm">
              {w.invoices.map((i) => (
                <li key={i.id}>
                  <button disabled={!staff} className="flex w-full items-center justify-between gap-2 py-2 text-left disabled:cursor-default" onClick={() => staff && nav(`/billing?invoice=${i.id}`)}>
                    <span className="min-w-0"><span className="font-medium">{i.invoice_no}</span><span className="block truncate text-xs text-muted">{prettyDate(i.created_at.slice(0, 10), { year: true })} · {i.branch_name}</span></span>
                    <span className="flex items-center gap-2"><span className="tabular font-semibold">{money(i.total, currency)}</span><InvoiceStatusBadge status={i.status} /></span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          <h3 className="mb-2 flex items-center gap-2 text-lg font-semibold"><Star className="h-4 w-4 text-accent" />Points history</h3>
          {w.points_history.length === 0 ? <p className="text-sm text-muted">No points yet.</p> : (
            <ul className="divide-y divide-line/70 text-sm">
              {w.points_history.map((p, i) => (
                <li key={i} className="flex items-center justify-between gap-2 py-2">
                  <span className="min-w-0 truncate">{p.reason}<span className="block text-xs text-muted">{timeAgo(p.created_at)}</span></span>
                  <span className={cx('tabular shrink-0 font-semibold', p.points < 0 ? 'text-danger' : 'text-ok')}>{p.points > 0 ? '+' : ''}{p.points}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}
