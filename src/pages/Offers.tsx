// Offers: membership plans, packages, gift vouchers, promo codes and loyalty points.
import { useEffect, useState } from 'react'
import { Crown, Gift, Package, Pencil, Plus, Star, Tag, XCircle } from 'lucide-react'
import { api } from '../lib/api'
import { isManager, useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { money, prettyDate, todayIn } from '../lib/format'
import type { MembershipPlan, PackageDef, PromoCode } from '../lib/types'
import { ActionButton, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Tabs, cx, useAsk, useToast } from '../components/ui'

type Tab = 'memberships' | 'packages' | 'vouchers' | 'promos' | 'loyalty'

export default function Offers() {
  const a = useAuth()
  const owner = a.profile?.role === 'owner'
  const mgr = isManager(a.profile?.role)
  const [tab, setTab] = useState<Tab>('memberships')
  return (
    <>
      <PageHeader title="Offers" subtitle="Memberships, packages, gift vouchers, promo codes and loyalty points" />
      <Tabs value={tab} onChange={setTab} tabs={[
        { key: 'memberships', label: 'Memberships' }, { key: 'packages', label: 'Packages' }, { key: 'vouchers', label: 'Gift vouchers' },
        { key: 'promos', label: 'Promo codes' }, { key: 'loyalty', label: 'Loyalty points' },
      ]} />
      {tab === 'memberships' && <Plans owner={owner} />}
      {tab === 'packages' && <Packages owner={owner} />}
      {tab === 'vouchers' && <Vouchers mgr={mgr} />}
      {tab === 'promos' && <Promos mgr={mgr} />}
      {tab === 'loyalty' && <Loyalty owner={owner} />}
    </>
  )
}

const onlyNum = (s: string) => s.replace(/[^0-9.]/g, '')

function Plans({ owner }: { owner: boolean }) {
  const { currency } = useAuth()
  const list = useLoad(() => api.plans(true), [])
  const [edit, setEdit] = useState<Partial<MembershipPlan> | null>(null)
  const save = async () => {
    const e = edit!
    if (!e.name?.trim()) throw new Error('Enter a name')
    if (!(Number(e.duration_days) > 0)) throw new Error('Enter how many days it lasts')
    await api.savePlan(e.id ?? null, {
      name: e.name.trim(), description: e.description?.trim() || null, price: Number(e.price ?? 0), duration_days: Number(e.duration_days),
      service_discount_percent: Number(e.service_discount_percent ?? 0), product_discount_percent: Number(e.product_discount_percent ?? 0), is_active: e.is_active ?? true,
    })
    setEdit(null); await list.reload(true)
  }
  return (
    <>
      {owner && <div className="mb-3 flex justify-end"><Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ duration_days: 365, is_active: true })}>New membership</Button></div>}
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<Crown className="h-8 w-8" />} title="No membership plans yet" /></Card> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {rows.map((p) => (
              <Card key={p.id} className={cx('relative overflow-hidden p-5', !p.is_active && 'opacity-60')}>
                <div className="absolute inset-x-0 top-0 h-1 bg-accent" />
                <div className="flex items-start justify-between gap-2">
                  <div><div className="flex items-center gap-2 font-display text-2xl font-semibold"><Crown className="h-5 w-5 text-accent" />{p.name}</div>
                    <div className="text-sm text-muted">{p.duration_days >= 365 && p.duration_days % 365 === 0 ? `${p.duration_days / 365} year${p.duration_days > 365 ? 's' : ''}` : `${p.duration_days} days`}</div></div>
                  <div className="tabular text-right font-display text-2xl font-semibold">{money(p.price, currency)}</div>
                </div>
                {p.description && <p className="mt-2 text-sm text-muted">{p.description}</p>}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Badge color="--ok">{p.service_discount_percent}% off treatments</Badge>
                  {p.product_discount_percent > 0 && <Badge color="--ok">{p.product_discount_percent}% off products</Badge>}
                  {!p.is_active && <Badge>Not on sale</Badge>}
                </div>
                {owner && <Button size="sm" variant="ghost" className="mt-2 -ml-2" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdit(p)}>Edit</Button>}
              </Card>
            ))}
          </div>
        )}
      </Loadable>
      <p className="mt-3 text-xs text-muted">Sell a membership from Billing → New sale → Membership. The discount is applied automatically on the member's invoices.</p>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit membership' : 'New membership'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Membership saved">Save</ActionButton></>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" className="col-span-2"><input className="input" value={edit?.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Description" className="col-span-2"><input className="input" value={edit?.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <Field label={`Price (${currency})`}><input className="input tabular" inputMode="decimal" value={edit?.price ?? ''} onChange={(e) => setEdit({ ...edit, price: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Lasts (days)"><input className="input tabular" inputMode="numeric" value={edit?.duration_days ?? ''} onChange={(e) => setEdit({ ...edit, duration_days: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Treatment discount %"><input className="input tabular" inputMode="decimal" value={edit?.service_discount_percent ?? ''} onChange={(e) => setEdit({ ...edit, service_discount_percent: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Product discount %"><input className="input tabular" inputMode="decimal" value={edit?.product_discount_percent ?? ''} onChange={(e) => setEdit({ ...edit, product_discount_percent: onlyNum(e.target.value) as unknown as number })} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={edit?.is_active ?? true} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />On sale</label>
        </div>
      </Modal>
    </>
  )
}

function Packages({ owner }: { owner: boolean }) {
  const { currency } = useAuth()
  const list = useLoad(async () => { const [p, s] = await Promise.all([api.packages(true), api.services(true)]); return { p, s } }, [])
  const [edit, setEdit] = useState<Partial<PackageDef> | null>(null)
  const save = async () => {
    const e = edit!
    if (!e.name?.trim()) throw new Error('Enter a name')
    if (!e.service_id) throw new Error('Choose the treatment')
    await api.savePackage(e.id ?? null, {
      name: e.name.trim(), description: e.description?.trim() || null, service_id: e.service_id, sessions: Number(e.sessions),
      price: Number(e.price ?? 0), valid_days: Number(e.valid_days ?? 365), is_active: e.is_active ?? true,
    })
    setEdit(null); await list.reload(true)
  }
  return (
    <>
      {owner && <div className="mb-3 flex justify-end"><Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ sessions: 5, valid_days: 180, is_active: true })}>New package</Button></div>}
      <Loadable state={list}>
        {({ p, s }) => p.length === 0 ? <Card><Empty icon={<Package className="h-8 w-8" />} title="No packages yet" /></Card> : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {p.map((k) => {
              const svc = s.find((x) => x.id === k.service_id)
              const full = (svc?.price ?? 0) * k.sessions
              return (
                <Card key={k.id} className={cx('p-5', !k.is_active && 'opacity-60')}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0"><div className="font-display text-xl font-semibold">{k.name}</div><div className="text-sm text-muted">{k.sessions} × {svc?.name ?? 'treatment'}</div></div>
                    <div className="tabular text-right"><div className="font-display text-2xl font-semibold">{money(k.price, currency)}</div>
                      {full > k.price && <div className="text-xs text-ok">Save {money(full - k.price, currency)}</div>}</div>
                  </div>
                  {k.description && <p className="mt-2 text-sm text-muted">{k.description}</p>}
                  <div className="mt-3 flex flex-wrap gap-1.5"><Badge>Valid {k.valid_days} days</Badge>{!k.is_active && <Badge>Not on sale</Badge>}</div>
                  {owner && <Button size="sm" variant="ghost" className="mt-2 -ml-2" icon={<Pencil className="h-3.5 w-3.5" />} onClick={() => setEdit(k)}>Edit</Button>}
                </Card>
              )
            })}
          </div>
        )}
      </Loadable>
      <p className="mt-3 text-xs text-muted">Sell a package from Billing. On a later visit, tap “Use package” on the treatment line and the session is covered.</p>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit package' : 'New package'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Package saved">Save</ActionButton></>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" className="col-span-2"><input className="input" value={edit?.name ?? ''} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></Field>
          <Field label="Treatment" className="col-span-2">
            <select className="input" value={edit?.service_id ?? ''} disabled={!!edit?.id} onChange={(e) => setEdit({ ...edit, service_id: e.target.value })}>
              <option value="">Choose…</option>{(list.data?.s ?? []).filter((x) => x.is_active).map((x) => <option key={x.id} value={x.id}>{x.name} · {money(x.price, currency)}</option>)}
            </select>
          </Field>
          <Field label="Sessions"><input className="input tabular" inputMode="numeric" value={edit?.sessions ?? ''} onChange={(e) => setEdit({ ...edit, sessions: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label={`Price (${currency})`}><input className="input tabular" inputMode="decimal" value={edit?.price ?? ''} onChange={(e) => setEdit({ ...edit, price: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Valid for (days)"><input className="input tabular" inputMode="numeric" value={edit?.valid_days ?? ''} onChange={(e) => setEdit({ ...edit, valid_days: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Description"><input className="input" value={edit?.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={edit?.is_active ?? true} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />On sale</label>
        </div>
      </Modal>
    </>
  )
}

function Vouchers({ mgr }: { mgr: boolean }) {
  const { currency, branch } = useAuth()
  const ask = useAsk()
  const toast = useToast()
  const today = todayIn(branch?.timezone ?? 'Asia/Dubai')
  const list = useLoad(() => api.vouchers(), [])
  const [issue, setIssue] = useState<null | { value: string; recipient: string; expires: string; note: string }>(null)
  const [q, setQ] = useState('')
  const state = (v: { status: string; balance: number; expires_on: string }) =>
    v.status === 'void' ? ['Cancelled', '--st-off_duty'] : v.balance <= 0 ? ['Used', '--muted'] : v.expires_on < today ? ['Expired', '--st-absent'] : ['Active', '--ok']
  const voidIt = async (id: string, code: string) => {
    const r = await ask({ title: `Cancel ${code}?`, danger: true, confirm: 'Cancel voucher', input: { label: 'Reason', required: true } })
    if (typeof r !== 'string') return
    try { await api.voidVoucher(id, r); toast.ok('Voucher cancelled'); await list.reload(true) } catch (e) { toast.error(e) }
  }
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <input className="input max-w-xs" placeholder="Find a code or name…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="flex-1" />
        {mgr && <Button variant="primary" icon={<Gift className="h-4 w-4" />} onClick={() => setIssue({ value: '200', recipient: '', expires: '', note: '' })}>Give a free voucher</Button>}
      </div>
      <Loadable state={list}>
        {(rows) => {
          const f = rows.filter((v) => !q.trim() || v.code.toLowerCase().includes(q.trim().toLowerCase()) || (v.recipient_name ?? '').toLowerCase().includes(q.trim().toLowerCase()))
          const open = rows.filter((v) => state(v)[0] === 'Active').reduce((s, v) => s + v.balance, 0)
          return (
            <>
              <p className="mb-2 text-sm text-muted">Open balance still to be used: <b className="tabular text-ink">{money(open, currency)}</b></p>
              <Card className="p-1">
                {f.length === 0 ? <Empty icon={<Gift className="h-8 w-8" />} title="No gift vouchers" hint="Sell one from Billing → New sale → Gift voucher." /> : (
                  <div className="table-wrap">
                    <table className="data">
                      <thead><tr><th>Code</th><th>For</th><th>Issued</th><th>Expires</th><th className="text-right">Value</th><th className="text-right">Balance</th><th>Status</th>{mgr && <th />}</tr></thead>
                      <tbody>{f.map((v) => {
                        const [label, color] = state(v)
                        return (
                          <tr key={v.id}>
                            <td className="font-mono font-semibold">{v.code}</td><td>{v.recipient_name ?? '—'}{v.note && <div className="max-w-[220px] truncate text-xs text-muted">{v.note}</div>}</td>
                            <td className="whitespace-nowrap text-muted">{prettyDate(v.created_at.slice(0, 10), { year: true })}</td>
                            <td className="whitespace-nowrap text-muted">{prettyDate(v.expires_on, { year: true })}</td>
                            <td className="tabular text-right">{money(v.initial_value, currency)}</td><td className="tabular text-right font-semibold">{money(v.balance, currency)}</td>
                            <td><Badge color={color}>{label}</Badge></td>
                            {mgr && <td>{v.status === 'active' && v.balance > 0 && <Button size="sm" variant="ghost" aria-label={`Cancel ${v.code}`} onClick={() => void voidIt(v.id, v.code)}><XCircle className="h-4 w-4" /></Button>}</td>}
                          </tr>
                        )
                      })}</tbody>
                    </table>
                  </div>
                )}
              </Card>
            </>
          )
        }}
      </Loadable>
      <Modal open={!!issue} onClose={() => setIssue(null)} title="Give a free voucher" subtitle="For a complaint, a competition or a thank-you. Paid vouchers are sold from Billing."
        footer={<><Button variant="ghost" onClick={() => setIssue(null)}>Cancel</Button>
          <ActionButton variant="primary" done="Voucher created" onAction={async () => {
            const v = await api.issueVoucher(Number(issue!.value), issue!.recipient.trim() || null, issue!.expires || null, issue!.note)
            toast.info(`Voucher code: ${v.code}`); setIssue(null); await list.reload(true)
          }}>Create voucher</ActionButton></>}>
        {issue && (
          <div className="grid grid-cols-2 gap-3">
            <Field label={`Value (${currency})`}><input className="input tabular" inputMode="decimal" value={issue.value} onChange={(e) => setIssue({ ...issue, value: onlyNum(e.target.value) })} /></Field>
            <Field label="Expires (optional)" hint="Default one year"><input type="date" className="input" min={today} value={issue.expires} onChange={(e) => setIssue({ ...issue, expires: e.target.value })} /></Field>
            <Field label="For" className="col-span-2"><input className="input" value={issue.recipient} onChange={(e) => setIssue({ ...issue, recipient: e.target.value })} /></Field>
            <Field label="Why (needed)" className="col-span-2"><input className="input" value={issue.note} onChange={(e) => setIssue({ ...issue, note: e.target.value })} placeholder="e.g. apology for a late start" /></Field>
          </div>
        )}
      </Modal>
    </>
  )
}

function Promos({ mgr }: { mgr: boolean }) {
  const { currency, branch } = useAuth()
  const today = todayIn(branch?.timezone ?? 'Asia/Dubai')
  const list = useLoad(() => api.promos(), [])
  const [edit, setEdit] = useState<Partial<PromoCode> | null>(null)
  const save = async () => {
    const e = edit!
    const code = (e.code ?? '').trim().toUpperCase()
    if (!e.id && !/^[A-Z0-9-]{3,20}$/.test(code)) throw new Error('Code: 3 to 20 letters, numbers or dashes')
    if (!(Number(e.value) > 0)) throw new Error('Enter the discount')
    if (e.kind === 'percent' && Number(e.value) > 100) throw new Error('A percent discount can be at most 100')
    await api.savePromo(e.id ?? null, {
      code, description: e.description?.trim() || null, kind: e.kind ?? 'percent', value: Number(e.value), min_spend: Number(e.min_spend || 0),
      valid_from: e.valid_from || null, valid_to: e.valid_to || null, max_uses: e.max_uses ? Number(e.max_uses) : null, is_active: e.is_active ?? true,
    })
    setEdit(null); await list.reload(true)
  }
  const state = (p: PromoCode) => !p.is_active ? ['Off', '--st-off_duty'] : p.valid_to && p.valid_to < today ? ['Ended', '--muted']
    : p.valid_from && p.valid_from > today ? ['Starts later', '--info'] : p.max_uses && p.used_count >= p.max_uses ? ['Used up', '--muted'] : ['Live', '--ok']
  return (
    <>
      {mgr && <div className="mb-3 flex justify-end"><Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setEdit({ kind: 'percent', is_active: true })}>New promo code</Button></div>}
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<Tag className="h-8 w-8" />} title="No promo codes yet" /></Card> : (
          <Card className="p-1">
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>Code</th><th>Discount</th><th>Minimum spend</th><th>Dates</th><th className="text-right">Used</th><th>Status</th>{mgr && <th />}</tr></thead>
                <tbody>{rows.map((p) => {
                  const [label, color] = state(p)
                  return (
                    <tr key={p.id}>
                      <td><span className="font-mono font-semibold">{p.code}</span>{p.description && <div className="text-xs text-muted">{p.description}</div>}</td>
                      <td className="tabular">{p.kind === 'percent' ? `${p.value}%` : money(p.value, currency)}</td>
                      <td className="tabular text-muted">{p.min_spend ? money(p.min_spend, currency) : '—'}</td>
                      <td className="whitespace-nowrap text-muted">{p.valid_from ? prettyDate(p.valid_from) : 'Any time'}{p.valid_to ? ` to ${prettyDate(p.valid_to, { year: true })}` : ''}</td>
                      <td className="tabular text-right">{p.used_count}{p.max_uses ? ` / ${p.max_uses}` : ''}</td>
                      <td><Badge color={color}>{label}</Badge></td>
                      {mgr && <td><Button size="sm" variant="ghost" aria-label={`Edit ${p.code}`} onClick={() => setEdit(p)}><Pencil className="h-3.5 w-3.5" /></Button></td>}
                    </tr>
                  )
                })}</tbody>
              </table>
            </div>
          </Card>
        )}
      </Loadable>
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? `Edit ${edit.code}` : 'New promo code'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Promo code saved">Save</ActionButton></>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Code" hint="Customers say or type this"><input className="input font-mono uppercase" disabled={!!edit?.id} value={edit?.code ?? ''} onChange={(e) => setEdit({ ...edit, code: e.target.value.toUpperCase() })} /></Field>
          <Field label="Description"><input className="input" value={edit?.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} /></Field>
          <Field label="Discount type">
            <select className="input" value={edit?.kind ?? 'percent'} onChange={(e) => setEdit({ ...edit, kind: e.target.value as 'percent' | 'fixed' })}>
              <option value="percent">Percent off</option><option value="fixed">Amount off ({currency})</option>
            </select>
          </Field>
          <Field label={edit?.kind === 'fixed' ? `Amount (${currency})` : 'Percent'}><input className="input tabular" inputMode="decimal" value={edit?.value ?? ''} onChange={(e) => setEdit({ ...edit, value: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label={`Minimum spend (${currency})`}><input className="input tabular" inputMode="decimal" value={edit?.min_spend ?? ''} onChange={(e) => setEdit({ ...edit, min_spend: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Most uses (blank = no limit)"><input className="input tabular" inputMode="numeric" value={edit?.max_uses ?? ''} onChange={(e) => setEdit({ ...edit, max_uses: onlyNum(e.target.value) as unknown as number })} /></Field>
          <Field label="Starts"><input type="date" className="input" value={edit?.valid_from ?? ''} onChange={(e) => setEdit({ ...edit, valid_from: e.target.value })} /></Field>
          <Field label="Ends"><input type="date" className="input" value={edit?.valid_to ?? ''} onChange={(e) => setEdit({ ...edit, valid_to: e.target.value })} /></Field>
          <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={edit?.is_active ?? true} onChange={(e) => setEdit({ ...edit, is_active: e.target.checked })} />Turned on</label>
        </div>
      </Modal>
    </>
  )
}

function Loyalty({ owner }: { owner: boolean }) {
  const a = useAuth()
  const [vals, setVals] = useState({ earn: '', value: '' })
  useEffect(() => { setVals({ earn: String(a.settings.loyalty_earn_per ?? 10), value: String(a.settings.loyalty_point_value ?? 0.1) }) }, [a.settings])
  const earn = Number(vals.earn), value = Number(vals.value)
  return (
    <Card className="max-w-2xl p-5">
      <div className="mb-3 flex items-center gap-2"><Star className="h-5 w-5 text-accent" /><h2 className="text-2xl font-semibold">How points work</h2></div>
      <p className="text-sm text-muted">Guests earn points on money they pay (not on tips, gift vouchers or points). Front desk can take points as payment.
        {earn > 0 && value > 0 && <> Right now a guest who spends <b className="text-ink">{money(earn * 100, a.currency)}</b> earns <b className="text-ink">100 points</b>, worth <b className="text-ink">{money(100 * value, a.currency)}</b> (a {((value / earn) * 100).toFixed(1)}% reward).</>}</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label={`1 point for every (${a.currency})`} hint="0 turns earning off"><input className="input tabular" disabled={!owner} inputMode="decimal" value={vals.earn} onChange={(e) => setVals({ ...vals, earn: onlyNum(e.target.value) })} /></Field>
        <Field label={`1 point is worth (${a.currency})`} hint="0 turns paying with points off"><input className="input tabular" disabled={!owner} inputMode="decimal" value={vals.value} onChange={(e) => setVals({ ...vals, value: onlyNum(e.target.value) })} /></Field>
      </div>
      {owner ? (
        <div className="mt-4"><ActionButton variant="primary" done="Loyalty settings saved" onAction={async () => {
          await Promise.all([api.setSetting('loyalty_earn_per', earn), api.setSetting('loyalty_point_value', value)]); await a.refresh()
        }}>Save</ActionButton></div>
      ) : <p className="mt-3 text-xs text-muted">Only the owner can change these.</p>}
      <p className="mt-4 text-xs text-muted">To add or remove points for one guest, open them under Customers → Wallet.</p>
    </Card>
  )
}
