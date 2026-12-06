// Owner / manager revenue dashboard: sales, profit estimate, trends, branch
// comparison and what sells. Tap a day to see its invoices; tap a branch to focus on it.
import { useMemo, useState, type ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Building2, Coins, HandCoins, PiggyBank, ReceiptText, Sparkles, TrendingUp, Undo2 } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { addDays, addMonths, money, monthStart, prettyDate, todayIn } from '../lib/format'
import { sourceLabel } from '../lib/constants'
import type { RevenueTotals } from '../lib/types'
import { Card, Empty, Loadable, PageHeader, Stat, cx } from '../components/ui'
import { BarChart, Delta, HBars, compact } from '../components/charts'
import { METHOD_LABEL } from '../components/InvoiceModal'

type Preset = 'today' | '7d' | 'month' | 'last_month' | '90d' | 'year' | 'custom'
const PRESETS: { key: Preset; label: string }[] = [
  { key: 'today', label: 'Today' }, { key: '7d', label: 'Last 7 days' }, { key: 'month', label: 'This month' },
  { key: 'last_month', label: 'Last month' }, { key: '90d', label: 'Last 90 days' }, { key: 'year', label: 'This year' }, { key: 'custom', label: 'Custom' },
]
const KIND: Record<string, string> = { service: 'Treatments', product: 'Retail products', package: 'Packages', membership: 'Memberships', voucher: 'Gift vouchers', tip: 'Tips' }

function range(p: Preset, today: string): [string, string] {
  switch (p) {
    case 'today': return [today, today]
    case '7d': return [addDays(today, -6), today]
    case 'month': return [monthStart(today), today]
    case 'last_month': { const s = addMonths(monthStart(today), -1); return [s, addDays(monthStart(today), -1)] }
    case '90d': return [addDays(today, -89), today]
    case 'year': return [today.slice(0, 4) + '-01-01', today]
    default: return [addDays(today, -29), today]
  }
}

export default function Revenue() {
  const a = useAuth()
  const nav = useNavigate()
  const [params] = useSearchParams()
  const owner = a.profile?.role === 'owner'
  const tz = a.branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const [preset, setPreset] = useState<Preset>((params.get('p') as Preset) || 'month')
  const [custom, setCustom] = useState<[string, string]>(() => range('month', today))
  const [from, to] = preset === 'custom' ? custom : range(preset, today)
  const [branchId, setBranchId] = useState<string>(owner ? '' : a.branch?.id ?? '')
  const [measure, setMeasure] = useState<'sales' | 'sessions'>('sales')

  const data = useLoad(() => api.revenue(from, to, owner ? branchId || null : null), [from, to, branchId, owner])
  const cur = a.currency
  const m = (n: number) => money(Math.round(n), cur)

  const series = useMemo(() => (data.data?.series ?? []).map((s) => ({
    key: s.d,
    label: data.data!.bucket === 'month' ? new Date(s.d + 'T12:00:00Z').toLocaleString('en', { month: 'short' }) : prettyDate(s.d).split(' ').slice(1).join(' '),
    value: measure === 'sales' ? s.sales : s.sessions,
    tip: measure === 'sales' ? `${money(s.sales, cur)} · ${s.sessions} treatments` : `${s.sessions} treatments · ${money(s.sales, cur)}`,
  })), [data.data, measure, cur])

  const drill = (d: string) => {
    if (data.data?.bucket === 'month') { setPreset('custom'); setCustom([d, addDays(addMonths(d, 1), -1) > today ? today : addDays(addMonths(d, 1), -1)]); return }
    if (owner && branchId && branchId !== a.branch?.id) a.setBranchId(branchId)
    nav(`/billing?tab=invoices&from=${d}&to=${d}${owner && !branchId ? '&all=1' : ''}`)
  }

  const kpi = (label: string, key: keyof RevenueTotals, icon: ReactNode, hint?: string, goodWhenUp = true) => {
    const t = data.data!.totals, p = data.data!.previous
    return <Stat label={label} value={key === 'invoices' || key === 'sessions' ? t[key].toLocaleString('en') : m(t[key])} icon={icon}
      hint={<span className="flex flex-col gap-0.5">{hint && <span>{hint}</span>}<Delta now={t[key]} before={p[key]} goodWhenUp={goodWhenUp} /></span>} />
  }

  return (
    <>
      <PageHeader title="Revenue" subtitle={`${prettyDate(from, { year: true })}${from !== to ? ` to ${prettyDate(to, { year: true })}` : ''} · compared with the same length of time before`} />
      <Card className="mb-4 p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {PRESETS.map((p) => (
            <button key={p.key} onClick={() => setPreset(p.key)} aria-pressed={preset === p.key}
              className={cx('chip min-h-[36px] border px-3.5 text-[13px]', preset === p.key ? 'border-brand bg-brand text-brand-ink' : 'border-line hover:border-brand')}>{p.label}</button>
          ))}
          {preset === 'custom' && (
            <span className="flex items-center gap-1.5">
              <input type="date" className="input !min-h-[36px] !w-auto" aria-label="From" value={custom[0]} max={custom[1]} onChange={(e) => setCustom([e.target.value, custom[1]])} />
              <input type="date" className="input !min-h-[36px] !w-auto" aria-label="To" value={custom[1]} min={custom[0]} max={today} onChange={(e) => setCustom([custom[0], e.target.value])} />
            </span>
          )}
          <div className="flex-1" />
          {owner && a.branches.length > 1 && (
            <select className="input !min-h-[36px] !w-auto text-sm" aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">All branches</option>
              {a.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
        </div>
      </Card>

      <Loadable state={data}>
        {(d) => (
          <div className={cx('space-y-4 transition-opacity', data.loading && 'opacity-60')}>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {kpi('Net sales', 'sales', <Coins className="h-4 w-4" />, 'after discounts, incl. VAT, no tips')}
              {kpi('Revenue before VAT', 'revenue', <TrendingUp className="h-4 w-4" />, 'minus refunds')}
              {kpi('Gross profit (estimate)', 'profit', <PiggyBank className="h-4 w-4" />, 'before rent and salaries')}
              {kpi('Invoices', 'invoices', <ReceiptText className="h-4 w-4" />, `average ${m(d.totals.avg_ticket)}`)}
              {kpi('Treatments done', 'sessions', <Sparkles className="h-4 w-4" />)}
              {kpi('Tips for therapists', 'tips', <HandCoins className="h-4 w-4" />)}
              {kpi('Refunds', 'refunds', <Undo2 className="h-4 w-4" />, undefined, false)}
              {kpi('Discounts given', 'discounts', <Coins className="h-4 w-4" />, 'member, package and promo', false)}
            </div>

            <Card className="p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-2xl font-semibold">{measure === 'sales' ? 'Net sales' : 'Treatments done'} by {d.bucket}</h2>
                  <p className="text-xs text-muted">{d.bucket === 'day' ? 'Tap a day to see its invoices.' : 'Tap a month to see it day by day.'}</p>
                </div>
                <div className="flex rounded-full border border-line p-0.5 text-sm" role="tablist">
                  {(['sales', 'sessions'] as const).map((k) => (
                    <button key={k} role="tab" aria-selected={measure === k} onClick={() => setMeasure(k)}
                      className={cx('min-h-[34px] rounded-full px-3.5 font-semibold', measure === k ? 'bg-brand text-brand-ink' : 'text-muted')}>{k === 'sales' ? 'Sales' : 'Treatments'}</button>
                  ))}
                </div>
              </div>
              {series.every((s) => s.value === 0) ? <Empty title="No sales in this period" /> : (
                <BarChart data={series} height={240} ariaLabel={`${measure} per ${d.bucket}`} format={measure === 'sales' ? compact : (n) => String(Math.round(n))}
                  onPick={(x) => drill(x.key)} />
              )}
            </Card>

            <div className="grid gap-4 lg:grid-cols-2">
              {owner && !branchId && d.by_branch.length > 1 ? (
                <Card className="p-4">
                  <div className="mb-3 flex items-center justify-between"><h2 className="text-2xl font-semibold">Branches</h2><Building2 className="h-4 w-4 text-brand/80" /></div>
                  <HBars format={(n) => m(n)} onPick={(id) => setBranchId(id)}
                    items={d.by_branch.map((b) => ({ key: b.id, label: b.name, value: b.sales, hint: `${b.invoices} invoices · ${b.sessions} treatments · average ${m(b.invoices ? b.sales / b.invoices : 0)}` }))} />
                  <p className="mt-3 text-xs text-muted">Tap a branch to see only its figures.</p>
                </Card>
              ) : (
                <Card className="p-4">
                  <h2 className="mb-3 text-2xl font-semibold">Profit estimate</h2>
                  <ProfitTable t={d.totals} m={m} />
                </Card>
              )}
              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">What sold</h2>
                {d.by_kind.length === 0 ? <Empty title="Nothing yet" /> : (
                  <HBars format={(n) => m(n)} items={d.by_kind.map((k) => ({ key: k.kind, label: KIND[k.kind] ?? k.kind, value: k.sales, hint: `${Math.round(k.count)} sold` }))} />
                )}
              </Card>
            </div>

            {owner && !branchId && d.by_branch.length > 1 && (
              <Card className="p-4"><h2 className="mb-3 text-2xl font-semibold">Profit estimate</h2><ProfitTable t={d.totals} m={m} /></Card>
            )}

            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">Top treatments</h2>
                {d.by_service.length === 0 ? <Empty title="No treatments sold" /> : (
                  <HBars format={(n) => m(n)} items={d.by_service.map((s) => ({ key: s.name, label: s.name, value: s.sales, hint: `${s.n} sold` }))} />
                )}
              </Card>
              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">Therapists</h2>
                {d.by_therapist.length === 0 ? <Empty title="No sales yet" /> : (
                  <div className="table-wrap">
                    <table className="data">
                      <thead><tr><th>Therapist</th><th className="text-right">Treatments</th><th className="text-right">Sales</th><th className="text-right">Commission</th><th className="text-right">Tips</th></tr></thead>
                      <tbody>{d.by_therapist.map((t) => (
                        <tr key={t.id}><td className="font-medium">{t.name}</td><td className="tabular text-right">{t.services}</td>
                          <td className="tabular text-right font-semibold">{m(t.sales)}</td><td className="tabular text-right">{m(t.commission)}</td><td className="tabular text-right text-muted">{m(t.tips)}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                )}
              </Card>
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">Money taken</h2>
                {d.by_method.length === 0 ? <Empty title="No payments" /> : (
                  <HBars format={(n) => m(n)} items={d.by_method.map((x) => ({ key: x.method, label: METHOD_LABEL[x.method] ?? x.method, value: x.amount }))} />
                )}
                <p className="mt-3 text-xs text-muted">Payments minus refunds. Cash, card and transfer together: {m(d.totals.collected)}.</p>
              </Card>
              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">How guests booked</h2>
                {d.by_source.length === 0 ? <Empty title="No treatments" /> : (
                  <HBars format={(n) => `${n}`} items={d.by_source.map((x) => ({ key: x.source, label: sourceLabel(x.source), value: x.count }))} />
                )}
              </Card>
              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">Bookings</h2>
                <dl className="tabular space-y-2 text-sm">
                  <div className="flex justify-between"><dt>Completed</dt><dd className="font-semibold">{d.appointments.completed}</dd></div>
                  <div className="flex justify-between"><dt>Cancelled</dt><dd className="font-semibold">{d.appointments.cancelled}</dd></div>
                  <div className="flex justify-between"><dt>No-show</dt><dd className="font-semibold">{d.appointments.no_show}</dd></div>
                  <div className="flex justify-between"><dt>Still to come</dt><dd className="font-semibold">{d.appointments.upcoming}</dd></div>
                  <div className="flex justify-between border-t border-line pt-2"><dt>No-show rate</dt>
                    <dd className="font-semibold">{(() => { const t = d.appointments.completed + d.appointments.no_show; return t ? `${((d.appointments.no_show / t) * 100).toFixed(1)}%` : '—' })()}</dd></div>
                </dl>
              </Card>
            </div>
          </div>
        )}
      </Loadable>
    </>
  )
}

function ProfitTable({ t, m }: { t: RevenueTotals; m: (n: number) => string }) {
  const rows: [string, number, boolean?][] = [
    ['Revenue before VAT (after refunds)', t.revenue],
    ['− Therapist commission', -t.commission],
    ['− Supplies used in treatments', -t.supplies_cost],
    ['− Cost of retail products sold', -t.product_cost],
  ]
  return (
    <>
      <dl className="tabular space-y-2 text-sm">
        {rows.map(([k, v]) => <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd>{m(v)}</dd></div>)}
        <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold"><dt>Gross profit</dt><dd className={t.profit < 0 ? 'text-danger' : 'text-ok'}>{m(t.profit)}</dd></div>
      </dl>
      <p className="mt-3 text-xs text-muted">An estimate. Rent, salaries, utilities and other running costs are not included. VAT collected: {m(t.tax)}.</p>
    </>
  )
}
