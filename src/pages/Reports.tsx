// Reports: pick one, choose dates (and branch), preview, then download as CSV, Excel or PDF.
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  Banknote, Boxes, CalendarCheck, CalendarOff, ChevronLeft, ClipboardList, Coins, Download, FileSpreadsheet, FileText,
  Gift, Package, ReceiptText, ShoppingBag, Sparkles, Users, Percent, UserCog,
} from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { addDays, money, monthStart, prettyDate, todayIn } from '../lib/format'
import { cellText, downloadCSV, downloadPDF, downloadXLSX, totalsRow, type ExportTable } from '../lib/export'
import type { Report } from '../lib/types'
import { Button, Card, Empty, Loadable, PageHeader, cx, useToast } from '../components/ui'
import { CREDIT_BY, CREDIT_TEXT } from '../lib/constants'

const REPORTS: { group: string; items: { key: string; title: string; about: string; icon: ReactNode; noDates?: boolean }[] }[] = [
  { group: 'Sales', items: [
    { key: 'sales_daily', title: 'Sales by day', about: 'Gross, discounts, net sales, VAT and tips per day', icon: <Coins className="h-5 w-5" /> },
    { key: 'invoices', title: 'Invoices', about: 'Every invoice with its items and status', icon: <ReceiptText className="h-5 w-5" /> },
    { key: 'payments', title: 'Payments and refunds', about: 'Every payment by method, with who took it', icon: <Banknote className="h-5 w-5" /> },
    { key: 'services', title: 'Sales by treatment', about: 'How many of each treatment and for how much', icon: <Sparkles className="h-5 w-5" /> },
    { key: 'products', title: 'Retail product sales', about: 'Products sold, cost and margin', icon: <ShoppingBag className="h-5 w-5" /> },
  ] },
  { group: 'Team', items: [
    { key: 'therapists', title: 'Therapist performance', about: 'Treatments, hours, sales, commission and tips', icon: <UserCog className="h-5 w-5" /> },
    { key: 'commission', title: 'Commission and salary', about: 'Monthly statements, draft and locked', icon: <Percent className="h-5 w-5" /> },
    { key: 'leave', title: 'Leave', about: 'Leave requests in the period', icon: <CalendarOff className="h-5 w-5" /> },
  ] },
  { group: 'Customers', items: [
    { key: 'customers', title: 'Customers', about: 'Visits, spend, last visit, points and membership', icon: <Users className="h-5 w-5" /> },
    { key: 'vouchers', title: 'Gift vouchers', about: 'Values and open balances (what is still owed)', icon: <Gift className="h-5 w-5" /> },
    { key: 'packages', title: 'Customer packages', about: 'Sessions left and their value', icon: <Package className="h-5 w-5" /> },
  ] },
  { group: 'Operations', items: [
    { key: 'appointments', title: 'Appointments by day', about: 'Booked, completed, cancelled, no-shows and channel', icon: <CalendarCheck className="h-5 w-5" /> },
    { key: 'inventory', title: 'Stock on hand', about: 'Quantity and value per item and branch (today)', icon: <Boxes className="h-5 w-5" />, noDates: true },
    { key: 'stock_usage', title: 'Stock movements', about: 'Received, used, sold, lost and its cost', icon: <ClipboardList className="h-5 w-5" /> },
    { key: 'cash', title: 'Cash counts', about: 'Expected vs counted cash per day', icon: <Banknote className="h-5 w-5" /> },
  ] },
]
const ALL = REPORTS.flatMap((g) => g.items)

export default function Reports() {
  const a = useAuth()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const owner = a.profile?.role === 'owner'
  const today = todayIn(a.branch?.timezone ?? 'Asia/Dubai')
  const key = params.get('r')
  const def = ALL.find((r) => r.key === key)
  const [from, setFrom] = useState(monthStart(today))
  const [to, setTo] = useState(today)
  const [branchId, setBranchId] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => { window.scrollTo({ top: 0 }) }, [key])

  const data = useLoad(() => (key ? api.report(key, from, to, owner ? branchId || null : null) : Promise.resolve(undefined)), [key, from, to, branchId, owner])
  const businessName = typeof a.settings.business_name === 'string' ? a.settings.business_name : 'Séréna'
  const branchLabel = (r: Report) => r.branch ?? (owner ? 'All branches' : a.branch?.name ?? '')

  const table = (r: Report): ExportTable => ({
    title: r.title,
    subtitle: `${def?.noDates ? `As of ${prettyDate(today, { year: true })}` : `${prettyDate(r.from, { year: true })} to ${prettyDate(r.to, { year: true })}`} · ${branchLabel(r)} · ${r.rows.length} rows · amounts in ${a.currency}`,
    columns: r.columns, rows: r.rows, currency: a.currency,
    fileName: `${businessName} ${r.title} ${def?.noDates ? today : `${r.from} to ${r.to}`}`,
  })
  const exp = async (kind: 'csv' | 'xlsx' | 'pdf') => {
    if (!data.data) return
    setBusy(kind)
    try {
      const t = table(data.data)
      if (kind === 'csv') downloadCSV(t)
      else if (kind === 'xlsx') downloadXLSX(t)
      else await downloadPDF({ ...t, business: businessName, footer: `${CREDIT_TEXT}${CREDIT_BY}` })
    } catch (e) { toast.error(e) } finally { setBusy(null) }
  }
  const tot = useMemo(() => (data.data ? totalsRow(data.data) : null), [data.data])

  if (!def) {
    return (
      <>
        <PageHeader title="Reports" subtitle="Choose a report. You can preview it, then download it as CSV, Excel or PDF." />
        <div className="space-y-5">
          {REPORTS.map((g) => (
            <section key={g.group}>
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wider text-muted">{g.group}</h2>
              <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                {g.items.map((r) => (
                  <button key={r.key} onClick={() => setParams({ r: r.key })} className="card flex items-start gap-3 p-4 text-left transition hover:border-brand/60">
                    <span className="mt-0.5 text-brand">{r.icon}</span>
                    <span className="min-w-0"><span className="block font-semibold">{r.title}</span><span className="block text-sm text-muted">{r.about}</span></span>
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </>
    )
  }

  return (
    <>
      <button className="mb-2 flex items-center gap-1 text-sm font-semibold text-muted hover:text-ink" onClick={() => setParams({})}><ChevronLeft className="h-4 w-4" />All reports</button>
      <PageHeader title={def.title} subtitle={def.about} actions={
        <>
          <Button size="sm" icon={<Download className="h-4 w-4" />} busy={busy === 'csv'} disabled={!data.data?.rows.length} onClick={() => void exp('csv')}>CSV</Button>
          <Button size="sm" icon={<FileSpreadsheet className="h-4 w-4" />} busy={busy === 'xlsx'} disabled={!data.data?.rows.length} onClick={() => void exp('xlsx')}>Excel</Button>
          <Button size="sm" variant="primary" icon={<FileText className="h-4 w-4" />} busy={busy === 'pdf'} disabled={!data.data?.rows.length} onClick={() => void exp('pdf')}>PDF</Button>
        </>
      } />
      <Card className="mb-3 p-3">
        <div className="flex flex-wrap items-center gap-2">
          {!def.noDates && (
            <>
              <input type="date" className="input !min-h-[38px] !w-auto" aria-label="From" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <span className="text-sm text-muted">to</span>
              <input type="date" className="input !min-h-[38px] !w-auto" aria-label="To" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
              {[['This month', monthStart(today), today], ['Last 7 days', addDays(today, -6), today], ['Last 30 days', addDays(today, -29), today]].map(([l, f, t]) => (
                <button key={l} className={cx('chip min-h-[34px] border', from === f && to === t ? 'border-brand bg-brand text-brand-ink' : 'border-line')} onClick={() => { setFrom(f); setTo(t) }}>{l}</button>
              ))}
            </>
          )}
          <div className="flex-1" />
          {owner && a.branches.length > 1 && (
            <select className="input !min-h-[38px] !w-auto text-sm" aria-label="Branch" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">All branches</option>{a.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          )}
        </div>
      </Card>
      <Card className="p-1">
        <Loadable state={data}>
          {(r) => !r ? null : r.rows.length === 0 ? <Empty title="Nothing in this period" hint="Try a wider date range." /> : (
            <div className={cx('transition-opacity', data.loading && 'opacity-60')}>
              <div className="table-wrap max-h-[65vh] overflow-y-auto">
                <table className="data">
                  <thead className="sticky top-0 z-[1] bg-surface"><tr>{r.columns.map((c) => <th key={c.key} className={['money', 'number', 'percent'].includes(c.type) ? 'text-right' : ''}>{c.label}</th>)}</tr></thead>
                  <tbody>
                    {r.rows.slice(0, 300).map((row, i) => (
                      <tr key={i}>{r.columns.map((c) => (
                        <td key={c.key} className={cx(['money', 'number', 'percent'].includes(c.type) && 'tabular text-right', c.type === 'text' && 'max-w-[280px] truncate')}>
                          {c.type === 'money' ? money(row[c.key], a.currency) : c.type === 'date' && row[c.key] ? prettyDate(String(row[c.key]).slice(0, 10), { year: true }) : cellText(row[c.key], c.type)}
                        </td>
                      ))}</tr>
                    ))}
                  </tbody>
                  {tot && (
                    <tfoot><tr className="bg-raised/70 font-semibold">{r.columns.map((c, i) => (
                      <td key={c.key} className={cx(['money', 'number'].includes(c.type) && 'tabular text-right')}>
                        {i === 0 ? 'Total' : tot[c.key] === undefined ? '' : c.type === 'money' ? money(Number(tot[c.key]), a.currency) : cellText(tot[c.key], c.type)}
                      </td>))}</tr></tfoot>
                  )}
                </table>
              </div>
              <p className="px-3 py-2 text-xs text-muted">{r.rows.length > 300 ? `Showing 300 of ${r.rows.length} rows. Downloads include every row.` : `${r.rows.length} row${r.rows.length === 1 ? '' : 's'}.`}</p>
            </div>
          )}
        </Loadable>
      </Card>
    </>
  )
}
