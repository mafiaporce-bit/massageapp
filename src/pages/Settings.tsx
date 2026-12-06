import { useEffect, useState } from 'react'
import { Building2, ReceiptText, RefreshCw, ScrollText, ShieldCheck, SlidersHorizontal } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/hooks'
import { LOCAL_MODE, localFiles, supabase } from '../lib/supabase'
import { hhmm, titleCase } from '../lib/format'
import type { Branch } from '../lib/types'
import { ActionButton, Badge, Button, Card, Field, Loadable, Modal, PageHeader, Tabs, useAsk, useToast } from '../components/ui'

const NUMBERS: { key: string; label: string; hint: string; unit: string }[] = [
  { key: 'cancellation_hours', label: 'Customer cancellation notice', unit: 'hours', hint: 'Customers can cancel or reschedule online until this long before the start' },
  { key: 'online_lead_minutes', label: 'Earliest online booking', unit: 'minutes', hint: 'How far ahead an online booking must be' },
  { key: 'slot_interval_minutes', label: 'Booking time steps', unit: 'minutes', hint: 'Start times offered: every 15, 30 or 60 minutes' },
  { key: 'late_grace_minutes', label: 'Late check-in grace', unit: 'minutes', hint: 'After this, a therapist who has not checked in shows as Absent' },
  { key: 'reserved_window_minutes', label: '“Reserved” window', unit: 'minutes', hint: 'Therapist and room show Reserved this long before a booking' },
]

export default function SettingsPage() {
  const a = useAuth()
  const toast = useToast()
  const alertErr = (e: unknown) => toast.error(e)
  const ask = useAsk()
  const [tab, setTab] = useState<'policies' | 'billing' | 'branches' | 'audit' | 'security'>('policies')
  const [vals, setVals] = useState<Record<string, string>>({})
  const [branchEdit, setBranchEdit] = useState<Partial<Branch> | null>(null)
  useEffect(() => {
    setVals({ business_name: String(a.settings.business_name ?? ''), tagline: String(a.settings.tagline ?? ''), currency: String(a.settings.currency ?? 'AED'), ...Object.fromEntries(NUMBERS.map((n) => [n.key, String(a.settings[n.key] ?? '')])) })
  }, [a.settings])

  const audit = useLoad(() => (tab === 'audit' ? api.audit() : Promise.resolve([])), [tab])
  const staff = useLoad(() => (tab === 'audit' ? api.staff() : Promise.resolve([])), [tab])

  const savePolicies = async () => {
    if (!vals.business_name.trim()) throw new Error('Enter the business name')
    const jobs: Promise<void>[] = []
    if (vals.business_name.trim() !== a.settings.business_name) jobs.push(api.setSetting('business_name', vals.business_name.trim()))
    if ((vals.tagline ?? '').trim() !== (a.settings.tagline ?? '')) jobs.push(api.setSetting('tagline', (vals.tagline ?? '').trim()))
    if (vals.currency.trim().toUpperCase() !== a.settings.currency) jobs.push(api.setSetting('currency', vals.currency.trim().toUpperCase() || 'AED'))
    for (const n of NUMBERS) {
      const v = Number(vals[n.key])
      if (!Number.isInteger(v) || v < 0) throw new Error(`${n.label}: enter a whole number`)
      if (n.key === 'slot_interval_minutes' && ![15, 30, 60].includes(v)) throw new Error('Booking time steps must be 15, 30 or 60')
      if (v !== Number(a.settings[n.key])) jobs.push(api.setSetting(n.key, v))
    }
    await Promise.all(jobs)
    await a.refresh()
  }
  const saveBranch = async () => {
    const b = branchEdit!
    if (!b.name?.trim() || !b.code?.trim()) throw new Error('Enter the branch name and a short code')
    if ((b.close_time ?? '') <= (b.open_time ?? '')) throw new Error('Closing time must be after opening time')
    const row = { name: b.name.trim(), code: b.code.trim().toUpperCase(), address: b.address?.trim() || null, phone: b.phone?.trim() || null, open_time: b.open_time, close_time: b.close_time, timezone: b.timezone || 'Asia/Dubai', is_active: b.is_active ?? true }
    const { error } = b.id ? await supabase.from('branches').update(row).eq('id', b.id) : await supabase.from('branches').insert(row)
    if (error) throw new Error(error.message)
    setBranchEdit(null); await a.refresh()
  }

  return (
    <>
      <PageHeader title="Settings" subtitle="Business policies, branches and the audit trail" />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'policies', label: 'Policies' }, { key: 'billing', label: 'Billing & tax' }, { key: 'branches', label: 'Branches' }, { key: 'audit', label: 'Audit log' }, { key: 'security', label: 'Security & demo' }]} />

      {tab === 'policies' && (
        <Card className="max-w-2xl p-5">
          <div className="mb-4 flex items-center gap-2 text-brand"><SlidersHorizontal className="h-4 w-4" /><span className="text-sm font-semibold uppercase tracking-wider">Business policies</span></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Business name"><input className="input" value={vals.business_name ?? ''} onChange={(e) => setVals({ ...vals, business_name: e.target.value })} /></Field>
            <Field label="Tagline" hint="Small line under the name, e.g. Massage & Wellness"><input className="input" maxLength={40} value={vals.tagline ?? ''} onChange={(e) => setVals({ ...vals, tagline: e.target.value })} /></Field>
            <Field label="Currency" hint="Shown before all prices"><input className="input" maxLength={5} value={vals.currency ?? ''} onChange={(e) => setVals({ ...vals, currency: e.target.value })} /></Field>
            {NUMBERS.map((n) => (
              <Field key={n.key} label={`${n.label} (${n.unit})`} hint={n.hint}>
                <input className="input" type="number" min="0" step="1" value={vals[n.key] ?? ''} onChange={(e) => setVals({ ...vals, [n.key]: e.target.value })} />
              </Field>
            ))}
          </div>
          <label className="mt-4 flex items-start gap-2.5 rounded-xl border border-line p-3 text-sm">
            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[rgb(var(--brand))]" checked={a.settings.attendance_qr_required === true}
              onChange={async (e) => { try { await api.setSetting('attendance_qr_required', e.target.checked); await a.refresh() } catch (err) { alertErr(err) } }} />
            <span><b>Staff must scan the reception code to check in</b><span className="block text-xs text-muted">Stops check-ins from home. The code is under Team Schedule → Check-in code.</span></span>
          </label>
          <div className="mt-4"><ActionButton variant="primary" onAction={savePolicies} done="Policies saved">Save policies</ActionButton></div>
          <p className="mt-3 text-xs text-muted">Leave allowances are under Leave Management → Leave types. Every change here is written to the audit log.</p>
        </Card>
      )}

      {tab === 'billing' && <BillingSettings />}

      {tab === 'branches' && (
        <>
          <div className="mb-3 flex justify-end"><Button variant="primary" icon={<Building2 className="h-4 w-4" />} onClick={() => setBranchEdit({ open_time: '10:00', close_time: '22:00', timezone: 'Asia/Dubai', is_active: true })}>Add branch</Button></div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {a.branches.map((b) => (
              <Card key={b.id} className="p-4">
                <div className="flex items-start justify-between gap-2"><div className="font-display text-2xl font-semibold leading-tight">{b.name}</div>{!b.is_active && <Badge>Inactive</Badge>}</div>
                <div className="mt-1 text-sm text-muted">{b.address ?? 'No address'}{b.phone ? ` · ${b.phone}` : ''}</div>
                <div className="mt-2 flex flex-wrap gap-1.5"><Badge color="--brand">Open {hhmm(b.open_time)}–{hhmm(b.close_time)}</Badge><Badge>{b.code}</Badge><Badge>{b.timezone}</Badge></div>
                <div className="mt-3"><Button size="sm" onClick={() => setBranchEdit({ ...b, open_time: hhmm(b.open_time), close_time: hhmm(b.close_time) })}>Edit</Button></div>
              </Card>
            ))}
          </div>
        </>
      )}

      {tab === 'audit' && (
        <Loadable state={audit}>
          {(rows) => (
            <Card className="overflow-hidden">
              <div className="flex items-center gap-2 border-b border-line px-4 py-3 text-sm text-muted"><ScrollText className="h-4 w-4 text-brand" /> Latest {rows.length} recorded actions. Entries cannot be edited or deleted from the app.</div>
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>When</th><th>Who</th><th>Action</th><th>Branch</th><th>Details</th></tr></thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.id}>
                        <td className="whitespace-nowrap text-muted">{new Intl.DateTimeFormat('en-GB', { timeZone: a.branch?.timezone ?? 'Asia/Dubai', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(r.created_at))}</td>
                        <td className="whitespace-nowrap">{staff.data?.find((p) => p.id === r.actor_id)?.full_name ?? (r.actor_id ? 'Customer / other' : 'System')}</td>
                        <td><Badge color="--brand">{titleCase(r.action.replace('.', ': '))}</Badge></td>
                        <td className="whitespace-nowrap text-muted">{a.branches.find((b) => b.id === r.branch_id)?.name ?? '—'}</td>
                        <td className="max-w-[420px] truncate text-xs text-muted" title={JSON.stringify(r.details)}>{Object.entries(r.details).filter(([, v]) => v !== null && typeof v !== 'object').map(([k, v]) => `${k}: ${String(v)}`).join(' · ')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </Loadable>
      )}

      {tab === 'security' && (
        <div className="grid max-w-4xl gap-4 md:grid-cols-2">
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2 text-brand"><ShieldCheck className="h-4 w-4" /><span className="text-sm font-semibold uppercase tracking-wider">How your data is protected</span></div>
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-muted">
              <li>Every rule (who sees what, no double bookings, stock, leave) is enforced inside the database, not just on the screen.</li>
              <li>Therapists see only their own sessions; customers only their own bookings.</li>
              <li>Staff are signed out after 60 minutes without activity.</li>
              <li>All traffic is encrypted (HTTPS). Passwords are stored hashed by the sign-in service.</li>
              <li>Two-step sign-in and backups are configured in your Supabase project (see SECURITY.md).</li>
            </ul>
          </Card>
          <Card className="p-5">
            <div className="mb-3 flex items-center gap-2 text-brand"><RefreshCw className="h-4 w-4" /><span className="text-sm font-semibold uppercase tracking-wider">Demo mode</span></div>
            {a.demo ? (
              <>
                <p className="text-sm text-muted">Demo mode is <span className="font-semibold text-ink">on</span>. All sample people, bookings and stock are fictional and marked as demo records. Sample bookings for today and the coming week are topped up automatically at sign-in.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <ActionButton onAction={async () => { await api.demoTouch() }} done="Demo bookings refreshed">Refresh demo bookings now</ActionButton>
                </div>
                <p className="mt-3 text-xs text-muted">Before real use: follow “Removing demo data” in the README, then turn demo mode off.</p>
              </>
            ) : <p className="text-sm text-muted">Demo mode is off. This database holds real records only.</p>}
          </Card>
          {LOCAL_MODE && (
            <Card className="p-5 md:col-span-2">
              <div className="mb-3 flex items-center gap-2 text-brand"><ShieldCheck className="h-4 w-4" /><span className="text-sm font-semibold uppercase tracking-wider">On-device mode</span></div>
              <p className="text-sm text-muted">No online database is connected yet, so the app runs its own database <span className="font-semibold text-ink">inside this browser</span>. Everything works and is kept after refreshing, but each phone or computer has its own separate copy: a booking made here is not seen on another device.</p>
              <p className="mt-2 text-sm text-muted">To share one database between all staff and customers, connect Supabase (README → Install). The app switches over by itself.</p>
              <div className="mt-3">
                <ActionButton variant="danger" done="Fresh demo data loaded" onAction={async () => {
                  if (!(await ask({ title: 'Reset all data on this device?', body: 'Everything on this device goes back to the original demo data. This cannot be undone.', confirm: 'Reset', danger: true }))) return
                  await localFiles.reset()
                  await a.refresh()
                }}>Reset demo data on this device</ActionButton>
              </div>
            </Card>
          )}
        </div>
      )}

      <Modal open={!!branchEdit} onClose={() => setBranchEdit(null)} title={branchEdit?.id ? 'Edit branch' : 'Add branch'}
        footer={<><Button variant="ghost" onClick={() => setBranchEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={saveBranch} done="Branch saved">Save</ActionButton></>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Branch name" className="col-span-2"><input className="input" value={branchEdit?.name ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, name: e.target.value })} /></Field>
          <Field label="Short code"><input className="input" maxLength={6} value={branchEdit?.code ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, code: e.target.value })} placeholder="MAR" /></Field>
          <Field label="Phone"><input className="input" value={branchEdit?.phone ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, phone: e.target.value })} /></Field>
          <Field label="Address" className="col-span-2"><input className="input" value={branchEdit?.address ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, address: e.target.value })} /></Field>
          <Field label="Opens"><input className="input" type="time" value={branchEdit?.open_time ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, open_time: e.target.value })} /></Field>
          <Field label="Closes"><input className="input" type="time" value={branchEdit?.close_time ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, close_time: e.target.value })} /></Field>
          <Field label="Time zone" className="col-span-2" hint="e.g. Asia/Dubai"><input className="input" value={branchEdit?.timezone ?? ''} onChange={(e) => setBranchEdit({ ...branchEdit, timezone: e.target.value })} /></Field>
          <label className="col-span-2 flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl border border-line px-3 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-[rgb(var(--brand))]" checked={branchEdit?.is_active ?? true} onChange={(e) => setBranchEdit({ ...branchEdit, is_active: e.target.checked })} />Open for bookings
          </label>
        </div>
      </Modal>
    </>
  )
}

function BillingSettings() {
  const a = useAuth()
  const [v, setV] = useState({ tax_rate: '', tax_inclusive: true, tax_number: '', receipt_footer: '', max_staff_discount_percent: '', product_commission_percent: '' })
  useEffect(() => {
    setV({
      tax_rate: String(a.settings.tax_rate ?? 5), tax_inclusive: a.settings.tax_inclusive !== false, tax_number: String(a.settings.tax_number ?? ''),
      receipt_footer: String(a.settings.receipt_footer ?? ''), max_staff_discount_percent: String(a.settings.max_staff_discount_percent ?? 10),
      product_commission_percent: String(a.settings.product_commission_percent ?? 5),
    })
  }, [a.settings])
  const save = async () => {
    const nums = ['tax_rate', 'max_staff_discount_percent', 'product_commission_percent'] as const
    for (const k of nums) if (v[k] === '' || Number.isNaN(Number(v[k])) || Number(v[k]) < 0) throw new Error('Enter numbers of 0 or more')
    const jobs: Promise<void>[] = []
    for (const k of nums) if (Number(v[k]) !== Number(a.settings[k])) jobs.push(api.setSetting(k, Number(v[k])))
    if (v.tax_inclusive !== (a.settings.tax_inclusive !== false)) jobs.push(api.setSetting('tax_inclusive', v.tax_inclusive))
    if (v.tax_number.trim() !== (a.settings.tax_number ?? '')) jobs.push(api.setSetting('tax_number', v.tax_number.trim()))
    if (v.receipt_footer.trim() !== (a.settings.receipt_footer ?? '')) jobs.push(api.setSetting('receipt_footer', v.receipt_footer.trim()))
    await Promise.all(jobs)
    await a.refresh()
  }
  return (
    <Card className="max-w-2xl p-5">
      <div className="mb-4 flex items-center gap-2 text-brand"><ReceiptText className="h-4 w-4" /><span className="text-sm font-semibold uppercase tracking-wider">Billing and tax</span></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="VAT rate (%)" hint="UAE VAT is 5%"><input className="input" type="number" min="0" max="50" step="0.01" value={v.tax_rate} onChange={(e) => setV({ ...v, tax_rate: e.target.value })} /></Field>
        <Field label="Prices on the menu" hint="Changing this affects new invoices only">
          <select className="input" value={v.tax_inclusive ? 'in' : 'ex'} onChange={(e) => setV({ ...v, tax_inclusive: e.target.value === 'in' })}>
            <option value="in">Already include VAT</option><option value="ex">VAT is added on top</option>
          </select>
        </Field>
        <Field label="Tax registration number (TRN)" hint="Printed on receipts"><input className="input" maxLength={30} value={v.tax_number} onChange={(e) => setV({ ...v, tax_number: e.target.value })} /></Field>
        <Field label="Front desk discount limit (%)" hint="Managers and the owner can give more"><input className="input" type="number" min="0" max="100" value={v.max_staff_discount_percent} onChange={(e) => setV({ ...v, max_staff_discount_percent: e.target.value })} /></Field>
        <Field label="Retail commission (%)" hint="What a therapist earns on products they sell"><input className="input" type="number" min="0" max="100" value={v.product_commission_percent} onChange={(e) => setV({ ...v, product_commission_percent: e.target.value })} /></Field>
        <Field label="Receipt footer" className="sm:col-span-2"><input className="input" maxLength={160} value={v.receipt_footer} onChange={(e) => setV({ ...v, receipt_footer: e.target.value })} /></Field>
      </div>
      <div className="mt-4"><ActionButton variant="primary" onAction={save} done="Billing settings saved">Save billing settings</ActionButton></div>
      <p className="mt-3 text-xs text-muted">Treatment commission rates are set per service (Services) or per therapist (Commission → Pay). Loyalty points are under Offers.</p>
    </Card>
  )
}
