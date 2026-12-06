// My Earnings: this month's figures from paid invoices, the bonus ladder and past statements.
import { useState } from 'react'
import { ChevronLeft, ChevronRight, Lock, Sparkles, TrendingUp } from 'lucide-react'
import { api } from '../../lib/api'
import { useAuth } from '../../lib/auth'
import { useLoad, useRealtime } from '../../lib/hooks'
import { addMonths, dateInTz, hours, money, monthLabel, monthStart, prettyDate, todayIn } from '../../lib/format'
import { Badge, Button, Card, Empty, Loadable, PageHeader, Stat, cx } from '../../components/ui'

export default function Earnings() {
  const { branch, currency } = useAuth()
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const thisMonth = monthStart(todayIn(tz))
  const [month, setMonth] = useState(thisMonth)
  const data = useLoad(() => api.myEarnings(month), [month])
  useRealtime(['appointments'], () => void data.reload(true))
  const m = (n: number) => money(n, currency)

  return (
    <>
      <PageHeader title="My Earnings" subtitle="From paid invoices. Final figures come in your locked monthly statement." />
      <div className="mb-3 flex items-center justify-center gap-2">
        <Button size="sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
        <span className="min-w-[150px] text-center font-display text-xl font-semibold">{monthLabel(month)}</span>
        <Button size="sm" variant="ghost" aria-label="Next month" disabled={month >= thisMonth} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <Loadable state={data}>
        {(e) => {
          const s = e.statement
          const f = s ?? e.live
          const nt = e.live.next_tier
          const prevMin = [...e.tiers].reverse().find((t) => t.min_revenue <= e.live.service_revenue)?.min_revenue ?? 0
          const pct = nt ? Math.min(100, ((e.live.service_revenue - prevMin) / Math.max(1, nt.min_revenue - prevMin)) * 100) : 100
          return (
            <div className="space-y-4">
              <div className="rounded-3xl panel-deep p-5 shadow-card">
                <div className="flex items-center justify-between gap-2 text-sm opacity-85">
                  <span>{s ? 'Final statement' : month === thisMonth ? 'Earned so far this month' : 'Estimated for the month'}</span>
                  {s && <Badge color="--accent"><Lock className="h-3 w-3" />Locked</Badge>}
                </div>
                <div className="tabular mt-1 font-display text-5xl font-semibold">{m(f.total)}</div>
                <div className="mt-1 text-sm opacity-80">{f.sessions} treatments · {hours(f.minutes)} hours</div>
              </div>

              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Treatment commission" value={m(f.service_commission)} />
                <Stat label="Tips" value={m(f.tips)} hint="100% yours" />
                <Stat label="Bonus" value={m(f.tier_bonus)} hint={f.tier_percent ? `${f.tier_percent}% tier reached` : 'no tier yet'} />
                <Stat label="Base salary" value={m(f.base_salary)} />
              </div>

              <div className="grid gap-4 lg:grid-cols-2">
                <Card className="p-4">
                  <h2 className="mb-3 text-2xl font-semibold">Breakdown</h2>
                  <dl className="tabular space-y-1.5 text-sm">
                    {([['Base salary', f.base_salary], ['Treatment commission', f.service_commission], ['Retail commission', f.product_commission],
                      [`Bonus (${f.tier_percent}%)`, f.tier_bonus], ['Tips', f.tips], ['Refunds taken back', -f.refund_deduction],
                      ...(s ? [[`Adjustment${s.adjustment_note ? ` · ${s.adjustment_note}` : ''}`, s.adjustment]] : [])] as [string, number][]).map(([k, v]) => (
                      <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd className={cx(v < 0 && 'text-danger')}>{m(v)}</dd></div>
                    ))}
                    <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold"><dt>Total</dt><dd>{m(f.total)}</dd></div>
                  </dl>
                  {s && Math.abs(s.total - e.live.total - (s.adjustment ?? 0)) > 1 && (
                    <p className="mt-2 text-xs text-muted">Live figures now show {m(e.live.total)} (for example after a late refund). Your statement is what will be paid.</p>
                  )}
                </Card>

                <Card className="p-4">
                  <div className="mb-1 flex items-center gap-2"><TrendingUp className="h-5 w-5 text-brand" /><h2 className="text-2xl font-semibold">Bonus ladder</h2></div>
                  <p className="mb-3 text-sm text-muted">Your treatment sales this month (before VAT): <b className="tabular text-ink">{m(e.live.service_revenue)}</b></p>
                  {e.tiers.length === 0 ? <p className="text-sm text-muted">There are no bonus tiers at the moment.</p> : (
                    <>
                      {nt ? (
                        <>
                          <div className="h-3 overflow-hidden rounded-full bg-raised"><div className="h-full rounded-full bg-brand" style={{ width: `${pct}%` }} /></div>
                          <p className="mt-2 text-sm"><b className="tabular">{m(Math.max(0, nt.min_revenue - e.live.service_revenue))}</b> more to reach <b>+{nt.bonus_percent}%</b> on all your treatment sales.</p>
                        </>
                      ) : <p className="flex items-center gap-2 text-sm font-semibold text-ok"><Sparkles className="h-4 w-4" />Top tier reached. Well done!</p>}
                      <ul className="mt-3 space-y-1 text-sm">
                        {e.tiers.map((t) => (
                          <li key={t.min_revenue} className={cx('flex justify-between', e.live.service_revenue >= t.min_revenue ? 'font-semibold text-ok' : 'text-muted')}>
                            <span>From {m(t.min_revenue)}</span><span>+{t.bonus_percent}%</span></li>
                        ))}
                      </ul>
                    </>
                  )}
                </Card>
              </div>

              <Card className="p-4">
                <h2 className="mb-3 text-2xl font-semibold">Paid items</h2>
                {e.lines.length === 0 ? <Empty title="Nothing paid yet this month" hint="Commission appears once the customer's invoice is paid." /> : (
                  <ul className="divide-y divide-line/70">
                    {e.lines.slice(0, 60).map((l, i) => (
                      <li key={i} className="flex items-center gap-3 py-2 text-sm">
                        <div className="w-16 shrink-0 text-xs text-muted">{prettyDate(dateInTz(l.closed_at, tz)).split(' ').slice(1).join(' ')}</div>
                        <div className="min-w-0 flex-1"><div className="truncate font-medium">{l.kind === 'tip' ? 'Tip' : l.description}</div>
                          {l.customer_name && <div className="truncate text-xs text-muted">{l.customer_name}</div>}</div>
                        <div className="tabular shrink-0 font-semibold">{m(l.kind === 'tip' ? l.tip : l.commission_amount)}</div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>

              {e.statements.length > 0 && (
                <Card className="p-4">
                  <h2 className="mb-3 text-2xl font-semibold">Past statements</h2>
                  <ul className="divide-y divide-line/70">
                    {e.statements.map((st) => (
                      <li key={st.month}><button className="flex w-full items-center justify-between gap-3 py-2.5 text-left text-sm" onClick={() => setMonth(st.month)}>
                        <span className="font-medium">{monthLabel(st.month)}</span><span className="text-muted">{st.sessions} treatments</span>
                        <span className="tabular font-semibold">{m(st.total)}</span></button></li>
                    ))}
                  </ul>
                </Card>
              )}
            </div>
          )
        }}
      </Loadable>
    </>
  )
}
