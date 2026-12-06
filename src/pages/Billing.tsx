// Billing & point of sale: what is ready to bill, open invoices, history and the end-of-day cash count.
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Banknote, CalendarRange, CheckCircle2, Coins, Plus, ReceiptText, Search, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useDebounced, useLoad, useRealtime } from '../lib/hooks'
import { addDays, money, prettyDate, prettyDateTime, timeInTz, todayIn } from '../lib/format'
import { APPT_STATUS } from '../lib/constants'
import type { InvoiceRow } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, PageHeader, Stat, Tabs, cx, useToast } from '../components/ui'
import { InvoiceModal, InvoiceStatusBadge, METHOD_LABEL } from '../components/InvoiceModal'

type Tab = 'till' | 'invoices' | 'cash'

function InvoiceList({ rows, onPick, showBranch }: { rows: InvoiceRow[]; onPick: (id: string) => void; showBranch?: boolean }) {
  const { currency } = useAuth()
  if (!rows.length) return <Empty icon={<ReceiptText className="h-8 w-8" />} title="No invoices here" />
  return (
    <>
      <div className="hidden md:block">
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>Invoice</th><th>Date</th>{showBranch && <th>Branch</th>}<th>Customer</th><th>Items</th><th>Status</th><th className="text-right">Total</th><th className="text-right">Balance</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="cursor-pointer hover:bg-raised/60" onClick={() => onPick(r.id)}>
                  <td className="font-semibold">{r.invoice_no}</td>
                  <td className="whitespace-nowrap text-muted">{prettyDateTime(r.created_at, r.timezone)}</td>
                  {showBranch && <td className="text-muted">{r.branch_name}</td>}
                  <td>{r.customer_name}</td>
                  <td className="max-w-[260px] truncate text-muted">{r.items ?? '—'}</td>
                  <td><InvoiceStatusBadge status={r.status} /></td>
                  <td className="tabular text-right font-semibold">{money(r.total, currency)}</td>
                  <td className={cx('tabular text-right', r.status === 'open' && r.balance > 0 ? 'font-semibold text-warn' : 'text-muted')}>{r.status === 'open' ? money(r.balance, currency) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <div className="space-y-2 md:hidden">
        {rows.map((r) => (
          <button key={r.id} className="card flex w-full items-center gap-3 p-3 text-left" onClick={() => onPick(r.id)}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2"><span className="font-semibold">{r.invoice_no}</span><InvoiceStatusBadge status={r.status} /></div>
              <div className="truncate text-sm">{r.customer_name}</div>
              <div className="truncate text-xs text-muted">{prettyDateTime(r.created_at, r.timezone)} · {r.items ?? 'No items'}</div>
            </div>
            <div className="tabular shrink-0 text-right">
              <div className="font-semibold">{money(r.total, currency)}</div>
              {r.status === 'open' && r.balance > 0 && <div className="text-xs text-warn">{money(r.balance, currency)} due</div>}
            </div>
          </button>
        ))}
      </div>
    </>
  )
}

export default function Billing() {
  const { branch, profile, currency, branches } = useAuth()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const tz = branch?.timezone ?? 'Asia/Dubai'
  const today = todayIn(tz)
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'till')
  const [openId, setOpenId] = useState<string | null>(params.get('invoice'))
  const owner = profile?.role === 'owner'

  // till
  const till = useLoad(async () => {
    if (tab !== 'till' || !branch) return null
    const [unbilled, open, cash] = await Promise.all([
      api.unbilled(branch.id, today), api.invoices({ branchId: branch.id, status: 'open' }), api.cashSummary(branch.id, today),
    ])
    return { unbilled, open, cash }
  }, [tab, branch?.id, today])
  useRealtime(['appointments', 'invoices', 'payments'], () => void till.reload(true))

  // history
  const [from, setFrom] = useState(params.get('from') ?? addDays(today, -6))
  const [to, setTo] = useState(params.get('to') ?? today)
  const [status, setStatus] = useState('')
  const [allBranches, setAllBranches] = useState(params.get('all') === '1')
  const [q, setQ] = useState('')
  useEffect(() => {
    const id = params.get('invoice'); if (id) setOpenId(id)
    const t = params.get('tab') as Tab | null; if (t) setTab(t)
    const f = params.get('from'), to2 = params.get('to'); if (f) setFrom(f); if (to2) setTo(to2)
    if (params.get('all') === '1') setAllBranches(true)
  }, [params]) // eslint-disable-line
  const term = useDebounced(q, 300)
  const hist = useLoad(() => (tab === 'invoices'
    ? api.invoices({ branchId: owner && allBranches ? null : branch?.id, from, to, status: status || null, search: term || null })
    : Promise.resolve(undefined)), [tab, branch?.id, from, to, status, term, allBranches])

  // cash count
  const [cashDate, setCashDate] = useState(today)
  const cash = useLoad(() => (tab === 'cash' && branch ? api.cashSummary(branch.id, cashDate) : Promise.resolve(undefined)), [tab, branch?.id, cashDate])
  const [count, setCount] = useState({ float: '500', counted: '', note: '' })
  useEffect(() => {
    const c = cash.data?.count
    setCount(c ? { float: String(c.opening_float), counted: String(c.counted), note: c.note ?? '' } : { float: '500', counted: '', note: '' })
  }, [cash.data?.count, cashDate]) // eslint-disable-line

  const close = () => { setOpenId(null); if (params.get('invoice')) { params.delete('invoice'); setParams(params, { replace: true }) } }
  const reloadAll = () => { void till.reload(true); void hist.reload(true); void cash.reload(true) }

  const billAppt = async (id: string) => {
    try { setOpenId(await api.createInvoice({ appointmentId: id })) } catch (e) { toast.error(e) }
  }
  const newSale = async () => {
    try { setOpenId(await api.createInvoice({ branchId: branch!.id })) } catch (e) { toast.error(e) }
  }
  const expected = Number(count.float || 0) + (cash.data?.cash_net ?? 0)
  const diff = count.counted === '' ? null : Math.round((Number(count.counted) - expected) * 100) / 100

  return (
    <>
      <PageHeader title="Billing" subtitle={`Till, invoices and cash count · ${branch?.name ?? ''}`}
        actions={<Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => void newSale()}>New sale</Button>} />
      <Tabs value={tab} onChange={(t) => setTab(t)} tabs={[
        { key: 'till', label: 'Till', count: (till.data?.unbilled.length ?? 0) + (till.data?.open.length ?? 0) },
        { key: 'invoices', label: 'Invoices' }, { key: 'cash', label: 'Cash count' },
      ]} />

      {tab === 'till' && (
        <Loadable state={till}>
          {(t) => t && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <Stat label="Sales today" value={money(t.cash.sales, currency)} icon={<Coins className="h-4 w-4" />} hint={`${t.cash.invoices_paid} paid invoice${t.cash.invoices_paid === 1 ? '' : 's'}`} />
                <Stat label="Ready to bill" value={t.unbilled.length} color={t.unbilled.length ? '--warn' : undefined} hint="treatments not on an invoice" />
                <Stat label="Open invoices" value={t.open.length} hint={money(t.open.reduce((s, i) => s + i.balance, 0), currency) + ' to collect'} />
                <Stat label="Cash in the till" value={money(t.cash.cash_net, currency)} icon={<Banknote className="h-4 w-4" />} onClick={() => setTab('cash')} hint={`plus float · tips ${money(t.cash.tips, currency)}`} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <Card className="p-4">
                  <h2 className="mb-3 text-2xl font-semibold">Ready to bill</h2>
                  {t.unbilled.length === 0 ? <Empty icon={<CheckCircle2 className="h-8 w-8" />} title="Everything is billed" hint="Treatments appear here once the customer is checked in." /> : (
                    <ul className="space-y-2">
                      {t.unbilled.filter((u, i, all) => !u.group_id || all.findIndex((x) => x.group_id === u.group_id) === i).map((u) => (
                        <li key={u.id} className="flex items-center gap-3 rounded-xl border border-line p-3">
                          <div className="tabular w-12 shrink-0 text-center font-display text-lg font-semibold">{timeInTz(u.starts_at, tz)}</div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate font-semibold">{u.customer_name}</div>
                            <div className="truncate text-xs text-muted">{u.service_name} · {u.therapist_name}{u.group_id ? ' · couples' : ''}</div>
                          </div>
                          <Badge color={APPT_STATUS[u.status as keyof typeof APPT_STATUS]?.var ?? '--muted'}>{APPT_STATUS[u.status as keyof typeof APPT_STATUS]?.label ?? u.status}</Badge>
                          <Button size="sm" variant="primary" onClick={() => void billAppt(u.id)}>Bill</Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
                <Card className="p-4">
                  <h2 className="mb-3 text-2xl font-semibold">Open invoices</h2>
                  {t.open.length === 0 ? <Empty title="No open invoices" hint="Part-paid invoices (deposits) wait here until they are paid." /> : (
                    <ul className="space-y-2">
                      {t.open.map((r) => (
                        <li key={r.id}><button className="flex w-full items-center gap-3 rounded-xl border border-line p-3 text-left hover:border-brand/60" onClick={() => setOpenId(r.id)}>
                          <div className="min-w-0 flex-1"><div className="font-semibold">{r.invoice_no} · {r.customer_name}</div>
                            <div className="truncate text-xs text-muted">{r.items ?? 'No items yet'}</div></div>
                          <div className="tabular text-right text-sm"><div className="font-semibold">{money(r.total, currency)}</div>
                            {r.paid_total > 0 && <div className="text-xs text-warn">{money(r.balance, currency)} due</div>}</div>
                        </button></li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
            </div>
          )}
        </Loadable>
      )}

      {tab === 'invoices' && (
        <>
          <Card className="mb-3 p-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_auto_auto_auto_auto]">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                <input className="input !pl-9" placeholder="Invoice number, customer or phone…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <input type="date" className="input" aria-label="From" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
              <input type="date" className="input" aria-label="To" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
              <select className="input" aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All statuses</option><option value="open">Open</option><option value="paid">Paid</option><option value="refunded">Refunded</option><option value="void">Cancelled</option>
              </select>
              {owner && branches.length > 1 && (
                <label className="flex items-center gap-2 px-1 text-sm"><input type="checkbox" checked={allBranches} onChange={(e) => setAllBranches(e.target.checked)} />All branches</label>
              )}
            </div>
          </Card>
          <Card className="p-2 md:p-1"><Loadable state={hist}>{(rows) => rows && <InvoiceList rows={rows} onPick={setOpenId} showBranch={owner && allBranches} />}</Loadable></Card>
          {hist.data && hist.data.length >= 300 && <p className="mt-2 text-center text-xs text-muted">Showing the latest 300. Narrow the dates to see more.</p>}
        </>
      )}

      {tab === 'cash' && (
        <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
          <Card className="p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-2xl font-semibold">Takings {cashDate === today ? 'today' : prettyDate(cashDate)}</h2>
              <div className="flex items-center gap-2"><CalendarRange className="h-4 w-4 text-muted" />
                <input type="date" className="input !min-h-[38px] !w-auto" max={today} value={cashDate} onChange={(e) => setCashDate(e.target.value)} /></div>
            </div>
            <Loadable state={cash}>
              {(c) => c && (
                <>
                  <table className="data">
                    <thead><tr><th>Method</th><th className="text-right">Received</th><th className="text-right">Refunded</th><th className="text-right">Net</th></tr></thead>
                    <tbody>
                      {c.methods.map((m) => (
                        <tr key={m.method} className={m.count ? '' : 'text-muted'}>
                          <td>{METHOD_LABEL[m.method]}</td>
                          <td className="tabular text-right">{money(m.received, currency)}</td>
                          <td className="tabular text-right">{m.refunded ? money(m.refunded, currency) : '—'}</td>
                          <td className="tabular text-right font-semibold">{money(m.net, currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
                    <div className="rounded-xl bg-raised p-2.5"><div className="text-xs text-muted">Paid invoices</div><div className="tabular font-semibold">{c.invoices_paid}</div></div>
                    <div className="rounded-xl bg-raised p-2.5"><div className="text-xs text-muted">Sales</div><div className="tabular font-semibold">{money(c.sales, currency)}</div></div>
                    <div className="rounded-xl bg-raised p-2.5"><div className="text-xs text-muted">Tips</div><div className="tabular font-semibold">{money(c.tips, currency)}</div></div>
                  </div>
                  {c.open_invoices > 0 && <p className="mt-3 text-sm text-warn">{c.open_invoices} invoice{c.open_invoices > 1 ? 's are' : ' is'} still open. Close or cancel them before counting.</p>}
                </>
              )}
            </Loadable>
          </Card>
          <Card className="p-4">
            <div className="mb-3 flex items-center gap-2"><Wallet className="h-5 w-5 text-brand" /><h2 className="text-2xl font-semibold">Count the cash</h2></div>
            {cash.data?.count && (
              <div className={cx('mb-3 rounded-xl px-3 py-2.5 text-sm', cash.data.count.difference === 0 ? 'bg-ok/10 text-ok' : 'bg-warn/10 text-warn')}>
                Counted {money(cash.data.count.counted, currency)} by {cash.data.count.by ?? 'staff'} ·{' '}
                {cash.data.count.difference === 0 ? 'matches' : `${cash.data.count.difference > 0 ? 'over' : 'short'} by ${money(Math.abs(cash.data.count.difference), currency)}`}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <Field label="Opening float"><input className="input tabular" inputMode="decimal" value={count.float} onChange={(e) => setCount({ ...count, float: e.target.value.replace(/[^0-9.]/g, '') })} /></Field>
              <Field label="Cash counted"><input className="input tabular" inputMode="decimal" value={count.counted} onChange={(e) => setCount({ ...count, counted: e.target.value.replace(/[^0-9.]/g, '') })} autoFocus /></Field>
            </div>
            <dl className="tabular mt-3 space-y-1 rounded-xl bg-raised p-3 text-sm">
              <div className="flex justify-between"><dt>Float</dt><dd>{money(Number(count.float || 0), currency)}</dd></div>
              <div className="flex justify-between"><dt>+ Cash taken (net)</dt><dd>{money(cash.data?.cash_net ?? 0, currency)}</dd></div>
              <div className="flex justify-between font-semibold"><dt>Should be in the till</dt><dd>{money(expected, currency)}</dd></div>
              {diff !== null && <div className={cx('flex justify-between font-semibold', diff === 0 ? 'text-ok' : 'text-danger')}><dt>Difference</dt><dd>{diff > 0 ? '+' : ''}{money(diff, currency)}</dd></div>}
            </dl>
            {diff !== null && diff !== 0 && (
              <Field label="Note (needed when it does not match)" className="mt-3"><input className="input" value={count.note} onChange={(e) => setCount({ ...count, note: e.target.value })} /></Field>
            )}
            <div className="mt-3 flex justify-end">
              <ActionButton variant="primary" disabled={count.counted === '' || (!!cash.data?.count && !isManager(profile?.role))} done="Cash count saved"
                onAction={async () => { await api.saveCashCount(branch!.id, cashDate, Number(count.float || 0), Number(count.counted), count.note.trim() || null); await cash.reload(true) }}>
                {cash.data?.count ? 'Update count' : 'Save count'}
              </ActionButton>
            </div>
            {cash.data?.count && !isManager(profile?.role) && <p className="mt-2 text-xs text-muted">Already counted. A manager can change it.</p>}
          </Card>
        </div>
      )}

      <InvoiceModal invoiceId={openId} onClose={close} onChanged={reloadAll} />
    </>
  )
}
