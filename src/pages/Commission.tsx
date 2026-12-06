// Commission & salary: monthly statements (review, adjust, lock, export), therapist pay and bonus tiers.
import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, FileSpreadsheet, FileText, Lock, LockOpen, Percent, Plus, RefreshCw, Trash2, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { addMonths, hours, money, monthLabel, monthStart, todayIn } from '../lib/format'
import { downloadCSV, downloadPDF, downloadXLSX, type ExportTable } from '../lib/export'
import { CREDIT_BY, CREDIT_TEXT } from '../lib/constants'
import type { Statement } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Stat, Tabs, cx, useAsk, useToast } from '../components/ui'

const COLS: ExportTable['columns'] = [
  { key: 'display_name', label: 'Therapist', type: 'text' }, { key: 'sessions', label: 'Sessions', type: 'number' },
  { key: 'service_revenue', label: 'Treatment sales', type: 'money' }, { key: 'commission', label: 'Commission', type: 'money' },
  { key: 'tier_bonus', label: 'Bonus', type: 'money' }, { key: 'tips', label: 'Tips', type: 'money' },
  { key: 'refund_deduction', label: 'Refund deduction', type: 'money' }, { key: 'base_salary', label: 'Salary', type: 'money' },
  { key: 'adjustment', label: 'Adjustment', type: 'money' }, { key: 'total', label: 'Total', type: 'money' },
  { key: 'status', label: 'Status', type: 'text' },
]

export default function Commission() {
  const a = useAuth()
  const toast = useToast()
  const ask = useAsk()
  const owner = a.profile?.role === 'owner'
  const tz = a.branch?.timezone ?? 'Asia/Dubai'
  const thisMonth = monthStart(todayIn(tz))
  const [tab, setTab] = useState<'statements' | 'pay'>('statements')
  const [month, setMonth] = useState(addMonths(thisMonth, -1))
  const [sel, setSel] = useState<Statement | null>(null)
  const [adj, setAdj] = useState({ amount: '', note: '' })
  const [busy, setBusy] = useState<string | null>(null)
  const cur = a.currency
  const branchId = a.branch!.id

  const list = useLoad(async () => {
    if (tab !== 'statements') return undefined
    await api.buildStatements(branchId, month) // keeps drafts up to date; locked ones never change
    return api.statements(branchId, month)
  }, [tab, branchId, month])
  useEffect(() => { setAdj({ amount: sel ? String(sel.adjustment || '') : '', note: sel?.adjustment_note ?? '' }) }, [sel?.id]) // eslint-disable-line

  const rows = list.data ?? []
  const locked = rows.length > 0 && rows.every((r) => r.status === 'locked')
  const totals = useMemo(() => ({
    total: rows.reduce((s, r) => s + r.total, 0),
    commission: rows.reduce((s, r) => s + r.service_commission + r.product_commission + r.tier_bonus, 0),
    salary: rows.reduce((s, r) => s + r.base_salary, 0), tips: rows.reduce((s, r) => s + r.tips, 0),
  }), [rows])

  const table = (): ExportTable => ({
    title: `Commission and salary · ${monthLabel(month)}`,
    subtitle: `${a.branch?.name ?? ''} · ${locked ? 'locked' : 'draft figures'} · amounts in ${cur}`,
    columns: COLS, currency: cur,
    rows: rows.map((r) => ({ ...r, commission: Math.round((r.service_commission + r.product_commission) * 100) / 100, status: r.status === 'locked' ? 'Locked' : 'Draft' })),
    fileName: `Commission ${a.branch?.code ?? ''} ${month.slice(0, 7)}`,
  })
  const exp = async (k: 'csv' | 'xlsx' | 'pdf') => {
    setBusy(k)
    try {
      if (k === 'csv') downloadCSV(table()); else if (k === 'xlsx') downloadXLSX(table())
      else await downloadPDF({ ...table(), business: String(a.settings.business_name ?? 'Séréna'), footer: CREDIT_TEXT + CREDIT_BY })
    } catch (e) { toast.error(e) } finally { setBusy(null) }
  }
  const lockAll = async () => {
    const ok = await ask({ title: `Lock ${monthLabel(month)}?`, confirm: 'Lock statements',
      body: 'Figures are refreshed one last time, then frozen. Therapists are told their statement is ready. Only the owner can unlock.' })
    if (!ok) return
    setBusy('lock')
    try { await api.lockStatements(branchId, month); toast.ok('Statements locked'); await list.reload(true) } catch (e) { toast.error(e) } finally { setBusy(null) }
  }

  return (
    <>
      <PageHeader title="Commission & salary" subtitle={`Monthly earnings statements · ${a.branch?.name ?? ''}`} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'statements', label: 'Statements' }, { key: 'pay', label: 'Pay & bonus tiers' }]} />

      {tab === 'statements' && (
        <>
          <Card className="mb-3 flex flex-wrap items-center gap-2 p-3">
            <Button size="sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
            <span className="min-w-[140px] text-center font-display text-xl font-semibold">{monthLabel(month)}</span>
            <Button size="sm" variant="ghost" aria-label="Next month" disabled={month >= thisMonth} onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
            {rows.length > 0 && <Badge color={locked ? '--ok' : '--warn'}>{locked ? 'Locked' : month === thisMonth ? 'Month in progress' : 'Draft'}</Badge>}
            <div className="flex-1" />
            <Button size="sm" variant="ghost" icon={<RefreshCw className="h-4 w-4" />} onClick={() => void list.reload()}>Refresh</Button>
            <Button size="sm" icon={<Download className="h-4 w-4" />} busy={busy === 'csv'} disabled={!rows.length} onClick={() => void exp('csv')}>CSV</Button>
            <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} busy={busy === 'xlsx'} disabled={!rows.length} onClick={() => void exp('xlsx')}>Excel</Button>
            <Button size="sm" icon={<FileText className="h-4 w-4" />} busy={busy === 'pdf'} disabled={!rows.length} onClick={() => void exp('pdf')}>PDF</Button>
            {!locked && rows.length > 0 && month < thisMonth && <Button size="sm" variant="primary" icon={<Lock className="h-4 w-4" />} busy={busy === 'lock'} onClick={() => void lockAll()}>Lock month</Button>}
          </Card>
          <Loadable state={list}>
            {(r) => !r || r.length === 0 ? <Card><Empty icon={<Wallet className="h-8 w-8" />} title="No statements for this month" /></Card> : (
              <>
                <div className="mb-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Stat label="Total to pay" value={money(Math.round(totals.total), cur)} />
                  <Stat label="Commission + bonus" value={money(Math.round(totals.commission), cur)} />
                  <Stat label="Salaries" value={money(Math.round(totals.salary), cur)} />
                  <Stat label="Tips" value={money(Math.round(totals.tips), cur)} hint="paid in full to therapists" />
                </div>
                <Card className="p-1">
                  <div className="table-wrap">
                    <table className="data">
                      <thead><tr><th>Therapist</th><th className="text-right">Sessions</th><th className="text-right">Treatment sales</th><th className="text-right">Commission</th>
                        <th className="text-right">Bonus</th><th className="text-right">Tips</th><th className="text-right">Salary</th><th className="text-right">Other</th><th className="text-right">Total</th><th /></tr></thead>
                      <tbody>
                        {r.map((s) => (
                          <tr key={s.id} className="cursor-pointer hover:bg-raised/60" onClick={() => setSel(s)}>
                            <td className="font-medium">{s.display_name}<div className="text-xs text-muted">{hours(s.minutes)} h</div></td>
                            <td className="tabular text-right">{s.sessions}</td>
                            <td className="tabular text-right">{money(s.service_revenue, cur)}</td>
                            <td className="tabular text-right">{money(s.service_commission + s.product_commission, cur)}</td>
                            <td className="tabular text-right">{s.tier_bonus ? <>{money(s.tier_bonus, cur)} <span className="text-xs text-muted">({s.tier_percent}%)</span></> : '—'}</td>
                            <td className="tabular text-right">{money(s.tips, cur)}</td>
                            <td className="tabular text-right">{money(s.base_salary, cur)}</td>
                            <td className={cx('tabular text-right', s.adjustment - s.refund_deduction < 0 && 'text-danger')}>{s.adjustment || s.refund_deduction ? money(s.adjustment - s.refund_deduction, cur) : '—'}</td>
                            <td className="tabular text-right font-semibold">{money(s.total, cur)}</td>
                            <td>{s.status === 'locked' ? <Lock className="h-4 w-4 text-ok" aria-label="Locked" /> : null}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
                <p className="mt-2 text-xs text-muted">Commission is earned when an invoice is paid, on the price before VAT. Refunds in the month take back their share. Tap a row to add an adjustment.</p>
              </>
            )}
          </Loadable>
        </>
      )}

      {tab === 'pay' && <PaySettings owner={owner} />}

      <Modal open={!!sel} onClose={() => setSel(null)} title={sel?.display_name ?? ''} subtitle={sel ? `${monthLabel(sel.month)} · ${sel.status === 'locked' ? 'Locked' : 'Draft'}` : ''}
        footer={sel && (
          <>
            {sel.status === 'locked' && owner && <ActionButton icon={<LockOpen className="h-4 w-4" />} done="Statement unlocked"
              onAction={async () => { await api.unlockStatement(sel.id); setSel(null); await list.reload(true) }}>Unlock</ActionButton>}
            {sel.status === 'draft' && <ActionButton variant="primary" done="Adjustment saved"
              onAction={async () => { await api.adjustStatement(sel.id, Number(adj.amount || 0), adj.note.trim() || null); setSel(null); await list.reload(true) }}>Save adjustment</ActionButton>}
            <Button variant="ghost" onClick={() => setSel(null)}>Close</Button>
          </>
        )}>
        {sel && (
          <>
            <dl className="tabular space-y-1.5 text-sm">
              {([['Sessions', `${sel.sessions} · ${hours(sel.minutes)} h`], ['Treatment sales (before VAT)', money(sel.service_revenue, cur)],
                ['Treatment commission', money(sel.service_commission, cur)], ['Retail commission', money(sel.product_commission, cur)],
                [`Bonus tier (${sel.tier_percent}%)`, money(sel.tier_bonus, cur)], ['Tips', money(sel.tips, cur)],
                ['Refund deduction', `−${money(sel.refund_deduction, cur)}`], ['Base salary', money(sel.base_salary, cur)],
                ['Adjustment', money(sel.adjustment, cur)]] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>
              ))}
              <div className="flex justify-between gap-3 border-t border-line pt-2 text-base font-semibold"><dt>Total</dt><dd>{money(sel.total, cur)}</dd></div>
            </dl>
            {sel.adjustment_note && <p className="mt-2 text-sm text-muted">Note: {sel.adjustment_note}</p>}
            {sel.locked_at && <p className="mt-2 text-xs text-muted">Locked by {sel.locked_by_name ?? 'manager'}.</p>}
            {sel.status === 'draft' && (
              <div className="mt-4 grid grid-cols-2 gap-3">
                <Field label={`Adjustment (${cur})`} hint="Use a minus for deductions"><input className="input tabular" inputMode="decimal" value={adj.amount} onChange={(e) => setAdj({ ...adj, amount: e.target.value.replace(/[^0-9.-]/g, '') })} /></Field>
                <Field label="Note"><input className="input" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} placeholder="e.g. extra shift" /></Field>
              </div>
            )}
          </>
        )}
      </Modal>
    </>
  )
}

function PaySettings({ owner }: { owner: boolean }) {
  const a = useAuth()
  const cur = a.currency
  const data = useLoad(async () => {
    const [ther, pay, tiers] = await Promise.all([api.therapists(a.branch!.id), api.therapistPay(), api.tiers()])
    return { ther, pay, tiers }
  }, [a.branch?.id])
  const [edits, setEdits] = useState<Record<string, { salary: string; pct: string }>>({})
  const [tier, setTier] = useState({ min: '', pct: '' })
  useEffect(() => {
    if (!data.data) return
    setEdits(Object.fromEntries(data.data.ther.map((t) => {
      const p = data.data!.pay.find((x) => x.therapist_id === t.id)
      return [t.id, { salary: String(p?.base_salary ?? 0), pct: p?.commission_percent != null ? String(p.commission_percent) : '' }]
    })))
  }, [data.data])

  return (
    <Loadable state={data}>
      {(d) => (
        <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
          <Card className="p-4">
            <h2 className="mb-1 text-2xl font-semibold">Therapist pay</h2>
            <p className="mb-3 text-sm text-muted">Monthly base salary, and an optional commission rate that replaces each treatment's own rate.{!owner && ' Only the owner can change pay.'}</p>
            {d.ther.length === 0 ? <Empty title="No therapists at this branch" /> : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>Therapist</th><th>Salary ({cur})</th><th>Commission %</th>{owner && <th />}</tr></thead>
                  <tbody>
                    {d.ther.map((t) => (
                      <tr key={t.id}>
                        <td className="font-medium">{t.display_name}<div className="text-xs text-muted">{t.employee_code}</div></td>
                        <td><input className="input !min-h-[38px] w-28 tabular" disabled={!owner} inputMode="decimal" value={edits[t.id]?.salary ?? ''}
                          onChange={(e) => setEdits({ ...edits, [t.id]: { ...edits[t.id], salary: e.target.value.replace(/[^0-9.]/g, '') } })} /></td>
                        <td><input className="input !min-h-[38px] w-24 tabular" disabled={!owner} inputMode="decimal" placeholder="Service rate" value={edits[t.id]?.pct ?? ''}
                          onChange={(e) => setEdits({ ...edits, [t.id]: { ...edits[t.id], pct: e.target.value.replace(/[^0-9.]/g, '') } })} /></td>
                        {owner && <td><ActionButton size="sm" done="Pay saved" onAction={() => api.setTherapistPay(t.id, Number(edits[t.id]?.salary || 0), edits[t.id]?.pct === '' ? null : Number(edits[t.id]?.pct))}>Save</ActionButton></td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card className="p-4">
            <div className="mb-1 flex items-center gap-2"><Percent className="h-5 w-5 text-brand" /><h2 className="text-2xl font-semibold">Bonus tiers</h2></div>
            <p className="mb-3 text-sm text-muted">When a therapist's treatment sales in a month (before VAT) reach a level, they get this extra percent on all of it. The highest level reached counts.</p>
            {d.tiers.length === 0 ? <p className="text-sm text-muted">No tiers yet.</p> : (
              <ul className="mb-3 divide-y divide-line/70">
                {d.tiers.map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                    <span>From <b className="tabular">{money(t.min_revenue, cur)}</b></span>
                    <span className="flex items-center gap-2"><Badge color="--brand">+{t.bonus_percent}%</Badge>
                      {owner && <ActionButton size="sm" variant="ghost" aria-label="Delete tier" done="Tier removed" onAction={async () => { await api.deleteTier(t.id); await data.reload(true) }}><Trash2 className="h-4 w-4" /></ActionButton>}</span>
                  </li>
                ))}
              </ul>
            )}
            {owner && (
              <div className="flex items-end gap-2">
                <Field label={`Sales from (${cur})`} className="flex-1"><input className="input tabular" inputMode="decimal" value={tier.min} onChange={(e) => setTier({ ...tier, min: e.target.value.replace(/[^0-9.]/g, '') })} /></Field>
                <Field label="Bonus %" className="w-24"><input className="input tabular" inputMode="decimal" value={tier.pct} onChange={(e) => setTier({ ...tier, pct: e.target.value.replace(/[^0-9.]/g, '') })} /></Field>
                <ActionButton icon={<Plus className="h-4 w-4" />} disabled={!Number(tier.min) || tier.pct === ''} done="Tier added"
                  onAction={async () => { await api.saveTier(null, { min_revenue: Number(tier.min), bonus_percent: Number(tier.pct) }); setTier({ min: '', pct: '' }); await data.reload(true) }}>Add</ActionButton>
              </div>
            )}
          </Card>
        </div>
      )}
    </Loadable>
  )
}
