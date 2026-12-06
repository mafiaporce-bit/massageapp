import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CalendarPlus, History, Pencil, Search, UserPlus, Users, Wallet } from 'lucide-react'
import { api } from '../lib/api'
import { useAuth } from '../lib/auth'
import { useDebounced, useLoad } from '../lib/hooks'
import { money, prettyDate } from '../lib/format'
import type { Appt, Customer } from '../lib/types'
import { ActionButton, Avatar, Badge, Button, Card, Empty, Field, Loadable, Modal, PageHeader, Spinner, Tabs } from '../components/ui'
import { CareNoteEditor, DuplicatesPanel, FeedbackPanel, WaitlistPanel } from '../components/CustomerCare'
import { isManager } from '../lib/auth'
import { AppointmentModal, ApptRow } from '../components/AppointmentModal'
import { BookingModal } from '../components/BookingModal'
import { WalletView } from '../components/WalletView'

type Tab = 'list' | 'feedback' | 'waitlist' | 'duplicates'

export default function Customers() {
  const { branch, branches, currency, profile } = useAuth()
  const [params] = useSearchParams()
  const [tab, setTab] = useState<Tab>((params.get('tab') as Tab) || 'list')
  useEffect(() => { const t = params.get('tab') as Tab | null; if (t) setTab(t) }, [params])
  const [search, setSearch] = useState('')
  const term = useDebounced(search, 250)
  const [edit, setEdit] = useState<Partial<Customer> | null>(null)
  const [history, setHistory] = useState<Customer | null>(null)
  const [book, setBook] = useState<Customer | null>(null)
  const [appt, setAppt] = useState<Appt | null>(null)
  const [walletFor, setWalletFor] = useState<Customer | null>(null)
  const wallet = useLoad(() => (walletFor ? api.wallet(walletFor.id) : Promise.resolve(undefined)), [walletFor?.id])

  const list = useLoad(() => api.customers(term, 60), [term])
  const therapists = useLoad(() => api.therapists(null), [])
  const visits = useLoad(() => (history ? api.appointments('2000-01-01T00:00:00Z', '2100-01-01T00:00:00Z', { customerId: history.id }) : Promise.resolve([])), [history?.id])

  const save = async () => {
    if (!edit?.full_name?.trim()) throw new Error('Enter the customer\'s name')
    await api.saveCustomer(edit.id ?? null, {
      full_name: edit.full_name.trim(), phone: edit.phone?.trim() || null, email: edit.email?.trim() || null,
      home_branch_id: edit.home_branch_id || null, preferred_therapist_id: edit.preferred_therapist_id || null, notes: edit.notes?.trim() || null,
    })
    setEdit(null); await list.reload(true)
  }

  return (
    <>
      <PageHeader title="Customers" subtitle="Search, register and review visit history"
        actions={<Button variant="primary" icon={<UserPlus className="h-4 w-4" />} onClick={() => setEdit({ home_branch_id: branch?.id })}>Register customer</Button>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ key: 'list', label: 'Customers' }, { key: 'feedback', label: 'Feedback' }, { key: 'waitlist', label: 'Waiting list' },
        ...(isManager(profile?.role) ? [{ key: 'duplicates' as Tab, label: 'Duplicates' }] : [])]} />
      {tab === 'feedback' && <FeedbackPanel />}
      {tab === 'waitlist' && <WaitlistPanel />}
      {tab === 'duplicates' && <DuplicatesPanel onMerged={() => void list.reload(true)} />}
      {tab === 'list' && <>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
        <input className="input !pl-9" placeholder="Search by name, phone or email…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <Loadable state={list}>
        {(rows) => rows.length === 0 ? <Card><Empty icon={<Users className="h-8 w-8" />} title={term ? 'No customer matches that search' : 'No customers yet'} /></Card> : (
          <>
            <div className="grid gap-2.5 md:grid-cols-2 xl:grid-cols-3">
              {rows.map((c) => (
                <Card key={c.id} className="p-3.5">
                  <div className="flex items-center gap-3">
                    <Avatar name={c.full_name} size={42} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-semibold">{c.full_name}</div>
                      <div className="truncate text-xs text-muted">{c.phone ?? 'No phone'}{c.email ? ` · ${c.email}` : ''}</div>
                    </div>
                    {c.profile_id && <Badge color="--info">Online account</Badge>}
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <Badge color="--brand">{c.loyalty_points} points</Badge>
                    {c.preferred_therapist_id && <Badge>Prefers {therapists.data?.find((t) => t.id === c.preferred_therapist_id)?.display_name ?? 'a therapist'}</Badge>}
                    <div className="flex-1" />
                    <Button size="sm" variant="ghost" aria-label="Edit" onClick={() => setEdit(c)}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="sm" variant="ghost" aria-label="Visit history" onClick={() => setHistory(c)}><History className="h-4 w-4" /></Button>
                    <Button size="sm" variant="ghost" aria-label="Wallet" onClick={() => setWalletFor(c)}><Wallet className="h-4 w-4" /></Button>
                    <Button size="sm" icon={<CalendarPlus className="h-3.5 w-3.5" />} onClick={() => setBook(c)}>Book</Button>
                  </div>
                </Card>
              ))}
            </div>
            {rows.length >= 60 && <p className="mt-3 text-center text-xs text-muted">Showing the first 60. Search to narrow down.</p>}
          </>
        )}
      </Loadable>
      </>}

      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit customer' : 'Register customer'}
        footer={<><Button variant="ghost" onClick={() => setEdit(null)}>Cancel</Button><ActionButton variant="primary" onAction={save} done="Customer saved">Save</ActionButton></>}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Full name" className="col-span-2"><input className="input" value={edit?.full_name ?? ''} onChange={(e) => setEdit({ ...edit, full_name: e.target.value })} autoFocus /></Field>
          <Field label="Mobile number"><input className="input" inputMode="tel" value={edit?.phone ?? ''} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></Field>
          <Field label="Email"><input className="input" type="email" value={edit?.email ?? ''} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></Field>
          <Field label="Usual branch">
            <select className="input" value={edit?.home_branch_id ?? ''} onChange={(e) => setEdit({ ...edit, home_branch_id: e.target.value })}>
              <option value="">Not set</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
          <Field label="Preferred therapist">
            <select className="input" value={edit?.preferred_therapist_id ?? ''} onChange={(e) => setEdit({ ...edit, preferred_therapist_id: e.target.value })}>
              <option value="">No preference</option>{(therapists.data ?? []).map((t) => <option key={t.id} value={t.id}>{t.display_name}</option>)}
            </select>
          </Field>
          <Field label="Service preferences / notes" className="col-span-2" hint="Front desk only. Therapists do not see this.">
            <textarea className="input" value={edit?.notes ?? ''} maxLength={500} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
          </Field>
          {edit?.id && <div className="col-span-2"><CareNoteEditor customerId={edit.id} /></div>}
        </div>
      </Modal>

      <Modal open={!!history} onClose={() => setHistory(null)} wide title={history?.full_name ?? ''} subtitle="Booking history, newest first">
        {visits.data === undefined ? <Spinner /> : visits.data.length === 0 ? <Empty title="No bookings yet" /> : (
          <>
            <div className="mb-3 flex flex-wrap gap-1.5 text-xs">
              <Badge color="--ok">{visits.data.filter((a) => a.status === 'completed').length} completed</Badge>
              <Badge>{visits.data.filter((a) => a.status === 'cancelled').length} cancelled</Badge>
              <Badge color="--st-absent">{visits.data.filter((a) => a.status === 'no_show').length} no-show</Badge>
              <Badge color="--brand">Spent about {money(visits.data.filter((a) => a.status === 'completed').reduce((s, a) => s + a.price, 0), currency)}</Badge>
              <Badge>Since {prettyDate(history!.created_at.slice(0, 10), { year: true })}</Badge>
            </div>
            <div className="space-y-2">{[...visits.data].reverse().map((a) => <ApptRow key={a.id} a={a} tz={a.timezone} onPick={setAppt} showDate />)}</div>
          </>
        )}
      </Modal>
      <Modal open={!!walletFor} onClose={() => { setWalletFor(null); void list.reload(true) }} wide title={walletFor?.full_name ?? ''} subtitle="Wallet: points, membership, packages and invoices">
        {wallet.data === undefined ? <Spinner /> : <WalletView w={wallet.data} staff onChanged={() => void wallet.reload(true)} />}
      </Modal>
      <AppointmentModal appt={appt} onClose={() => setAppt(null)} onChanged={() => void visits.reload(true)} />
      {branch && <BookingModal open={!!book} branch={branch} initial={{ customer: book }} onClose={() => setBook(null)} onBooked={() => undefined} />}
    </>
  )
}
