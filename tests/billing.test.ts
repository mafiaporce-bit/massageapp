// Billing, offers, commission, revenue and reports (Part 2A). Real migrations
// + seed in an in-memory Postgres, acting as real signed-in users.
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, as, call, expectFail, makeFixture, rows, setupDb, type Fixture } from './helpers/db'

let f: Fixture
let slot = 0

beforeAll(async () => {
  await setupDb(true)
  f = await makeFixture()
}, 180_000)

/** A finished treatment (inserted directly; the booking rules are tested elsewhere). */
async function doneAppt(opts: { therapist?: string; customer?: string; price?: number; service?: string } = {}) {
  slot += 1
  const start = await f.at(-1 - Math.floor(slot / 10), `${String(7 + (slot % 10)).padStart(2, '0')}:00`)
  const [{ id }] = await admin(
    `insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until,
                              status, price, checked_in_at, started_at, completed_at, actual_minutes)
     values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '60 min', $6::timestamptz + interval '75 min',
             'completed', $7, $6::timestamptz, $6::timestamptz, $6::timestamptz + interval '60 min', 60) returning id`,
    [f.branch, opts.customer ?? f.walkIn, opts.service ?? f.swedish, opts.therapist ?? f.therapistA, f.room1, start, opts.price ?? 200])
  return id as string
}
const inv = async (id: string) => (await admin(`select * from invoices where id = $1`, [id]))[0]
const n = (v: unknown) => Number(v)
const bill = (apptId: string, uid = f.receptionist) => call<string>(uid, 'create_invoice', { p_appointment_id: apptId })
const pay = (uid: string, id: string, method: string, amount: number | null, extra: Record<string, unknown> = {}) =>
  call<any>(uid, 'add_payment', { p_invoice_id: id, p_method: method, p_amount: amount, ...extra })

// ---------------------------------------------------------------------------
describe('billing a treatment', () => {
  let appt: string, id: string

  it('bills a finished booking once, with tax worked out (prices include 5% VAT)', async () => {
    appt = await doneAppt({ customer: f.customer })
    id = await bill(appt)
    const i = await inv(id)
    expect(i.status).toBe('open')
    expect(i.invoice_no).toMatch(/^TST-\d{6}$/)
    expect(n(i.total)).toBe(200)
    expect(n(i.tax_total)).toBe(9.52)
    // the same booking always comes back to the same invoice
    expect(await bill(appt)).toBe(id)
    const [l] = await admin(`select * from invoice_lines where invoice_id = $1`, [id])
    expect(l.therapist_id).toBe(f.therapistA)
    expect(n(l.commission_amount)).toBe(19.05) // 10% of 190.48
  })

  it('takes a split payment: card deposit, then cash with change', async () => {
    const r1 = await pay(f.receptionist, id, 'card', 100, { p_reference: '1234' })
    expect(r1.status).toBe('open')
    expect(n(r1.balance)).toBe(100)
    await expectFail(pay(f.receptionist, id, 'card', 150), /more than the balance/)
    const r2 = await pay(f.receptionist, id, 'cash', 150)
    expect(n(r2.change)).toBe(50)
    expect(r2.status).toBe('paid')
    const i = await inv(id)
    expect(n(i.paid_total)).toBe(200)
    expect(i.points_earned).toBe(20) // 1 point per 10 paid
    await expectFail(pay(f.receptionist, id, 'cash', 10), /already paid/)
  })

  it('lists treatments that are ready to bill, and drops them once billed', async () => {
    const [{ d }] = await admin(`select (now() at time zone $1)::date::text d`, [f.tz])
    const [{ id: a }] = await admin(
      `insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until, status, price, checked_in_at)
       values ($1, $2, $3, $4, $5, now() - interval '5 min', now() + interval '55 min', now() + interval '70 min', 'checked_in', 200, now()) returning id`,
      [f.branch, f.walkIn, f.swedish, f.therapistB, f.room2])
    const before = await rows<any>(f.receptionist, 'unbilled_appointments', { p_branch_id: f.branch, p_date: d })
    expect(before.map((x) => x.id)).toContain(a)
    await bill(a)
    const after = await rows<any>(f.receptionist, 'unbilled_appointments', { p_branch_id: f.branch, p_date: d })
    expect(after.map((x) => x.id)).not.toContain(a)
    await expectFail(rows(f.otherReceptionist, 'unbilled_appointments', { p_branch_id: f.branch, p_date: d }), /this branch/)
  })

  it('lists invoices by status and search for the front desk', async () => {
    const open = await rows<any>(f.receptionist, 'list_invoices', { p_branch_id: f.branch, p_status: 'open' })
    expect(open.every((r) => r.status === 'open' && r.branch_id === f.branch)).toBe(true)
    const found = await rows<any>(f.receptionist, 'list_invoices', { p_search: 'TST-' })
    expect(found.length).toBeGreaterThan(0)
    await expectFail(rows(f.therapistAUser, 'list_invoices', {}), /Staff only/)
  })

  it('therapists, customers and other branches cannot bill', async () => {
    const a = await doneAppt()
    await expectFail(bill(a, f.therapistAUser), /front-desk staff/)
    await expectFail(bill(a, f.customerUser), /front-desk staff/)
    await expectFail(bill(a, f.otherReceptionist), /front-desk staff/)
    await expectFail(call(null as any, 'create_invoice', { p_appointment_id: a }), /permission denied/)
  })

  it('cancelled bookings cannot be billed', async () => {
    const a = await doneAppt()
    await admin(`update appointments set status = 'cancelled' where id = $1`, [a])
    await expectFail(bill(a), /cancelled and cannot be billed/)
  })

  it('a customer sees their own invoice but not other people\'s', async () => {
    const mine = await as(f.customerUser, `select id from invoices`)
    expect(mine.map((x: any) => x.id)).toEqual([id])
    const d = await call<any>(f.customerUser, 'invoice_detail', { p_invoice_id: id })
    expect(d.lines).toHaveLength(1)
    const other = await bill(await doneAppt())
    await expectFail(call(f.customerUser, 'invoice_detail', { p_invoice_id: other }), /cannot see/)
  })
})

// ---------------------------------------------------------------------------
describe('discounts and promo codes', () => {
  it('front desk is limited to 10%, managers can give more; a reason is needed', async () => {
    const id = await bill(await doneAppt())
    await expectFail(call(f.receptionist, 'invoice_set_discount', { p_invoice_id: id, p_kind: 'percent', p_value: 15, p_reason: 'x' }), /up to 10%/)
    await expectFail(call(f.receptionist, 'invoice_set_discount', { p_invoice_id: id, p_kind: 'percent', p_value: 10, p_reason: '' }), /reason/)
    await call(f.receptionist, 'invoice_set_discount', { p_invoice_id: id, p_kind: 'percent', p_value: 10, p_reason: 'Regular guest' })
    expect(n((await inv(id)).total)).toBe(180)
    await call(f.manager, 'invoice_set_discount', { p_invoice_id: id, p_kind: 'fixed', p_value: 80, p_reason: 'Complaint' })
    const i = await inv(id)
    expect(n(i.total)).toBe(120)
    expect(n(i.discount_total)).toBe(80)
    // commission follows the discounted price
    const [l] = await admin(`select commission_amount from invoice_lines where invoice_id = $1`, [id])
    expect(n(l.commission_amount)).toBe(11.43)
  })

  it('applies a valid promo code, refuses expired / too-small ones, and counts its use', async () => {
    await as(f.manager, `insert into promo_codes(code, kind, value, min_spend) values ('TEST20', 'percent', 20, 150), ('BIG', 'fixed', 30, 500)`)
    await as(f.manager, `insert into promo_codes(code, kind, value, valid_to) values ('OLD', 'percent', 5, current_date - 10)`)
    await expectFail(as(f.receptionist, `insert into promo_codes(code, kind, value) values ('MINE', 'percent', 50)`), /row-level security|permission/)
    const id = await bill(await doneAppt())
    await expectFail(call(f.receptionist, 'invoice_apply_promo', { p_invoice_id: id, p_code: 'old' }), /expired/)
    await expectFail(call(f.receptionist, 'invoice_apply_promo', { p_invoice_id: id, p_code: 'BIG' }), /at least 500/)
    await expectFail(call(f.receptionist, 'invoice_apply_promo', { p_invoice_id: id, p_code: 'NOPE' }), /not valid/)
    const r = await call<any>(f.receptionist, 'invoice_apply_promo', { p_invoice_id: id, p_code: ' test20 ' })
    expect(n(r.total)).toBe(160)
    await pay(f.receptionist, id, 'card', 160)
    const [p] = await admin(`select used_count from promo_codes where code = 'TEST20'`)
    expect(p.used_count).toBe(1)
  })
})

// ---------------------------------------------------------------------------
describe('retail, packages, memberships, vouchers and points', () => {
  it('sells a retail product: stock goes down once, never below what is there', async () => {
    await as(f.owner, `update inventory_items set sale_price = 40 where id = $1`, [f.oil])
    const [{ id }] = await admin(`select $1::uuid id`, [await call<string>(f.receptionist, 'create_invoice', { p_branch_id: f.branch })])
    const before = n((await admin(`select quantity from inventory_stock where item_id = $1 and branch_id = $2`, [f.oil, f.branch]))[0].quantity)
    await expectFail(call(f.receptionist, 'invoice_add_line', { p_invoice_id: id, p_kind: 'product', p_ref_id: f.oil, p_qty: before + 1 }), /available/)
    await expectFail(call(f.receptionist, 'invoice_add_line', { p_invoice_id: id, p_kind: 'product', p_ref_id: f.towel }), /not for sale/)
    await call(f.receptionist, 'invoice_add_line', { p_invoice_id: id, p_kind: 'product', p_ref_id: f.oil, p_qty: 2, p_therapist_id: f.therapistB })
    expect(n((await inv(id)).total)).toBe(80)
    await pay(f.receptionist, id, 'cash', 80)
    const after = n((await admin(`select quantity from inventory_stock where item_id = $1 and branch_id = $2`, [f.oil, f.branch]))[0].quantity)
    expect(after).toBe(before - 2)
    const [l] = await admin(`select commission_amount from invoice_lines where invoice_id = $1`, [id])
    expect(n(l.commission_amount)).toBe(3.81) // 5% of 76.19
  })

  it('sells a package, then a treatment paid by one package session (nothing to pay)', async () => {
    const [{ id: pkg }] = await as(f.owner,
      `insert into packages(name, service_id, sessions, price, valid_days) values ('Test 3 x Swedish', $1, 3, 450, 90) returning id`, [f.swedish])
    const sale = await call<string>(f.receptionist, 'create_invoice', { p_branch_id: f.branch, p_customer_id: f.walkIn })
    await call(f.receptionist, 'invoice_add_line', { p_invoice_id: sale, p_kind: 'package', p_ref_id: pkg })
    await pay(f.receptionist, sale, 'card', 450)
    const [cp] = await admin(`select * from customer_packages where customer_id = $1 and package_id = $2`, [f.walkIn, pkg])
    expect(cp.sessions_total).toBe(3)

    const id = await bill(await doneAppt({ therapist: f.therapistB }))
    const [line] = await admin(`select id from invoice_lines where invoice_id = $1`, [id])
    await call(f.receptionist, 'invoice_use_package', { p_line_id: line.id, p_customer_package_id: cp.id })
    const i = await inv(id)
    expect(n(i.total)).toBe(0)
    await expectFail(pay(f.receptionist, id, 'cash', 10), /Nothing left to pay/)
    await call(f.receptionist, 'close_invoice', { p_invoice_id: id })
    expect((await inv(id)).status).toBe('paid')
    const [cp2] = await admin(`select sessions_used from customer_packages where id = $1`, [cp.id])
    expect(cp2.sessions_used).toBe(1)
    // the therapist still earns commission on the session's value (150 before tax = 142.86)
    const [l] = await admin(`select commission_amount from invoice_lines where invoice_id = $1`, [id])
    expect(n(l.commission_amount)).toBe(14.29)
  })

  it('a membership gives its discount automatically on the next visit', async () => {
    const [{ id: plan }] = await as(f.owner,
      `insert into membership_plans(name, price, duration_days, service_discount_percent) values ('Test Gold', 500, 365, 15) returning id`)
    const sale = await call<string>(f.receptionist, 'create_invoice', { p_branch_id: f.branch, p_customer_id: f.customer })
    await call(f.receptionist, 'invoice_add_line', { p_invoice_id: sale, p_kind: 'membership', p_ref_id: plan })
    await pay(f.receptionist, sale, 'card', 500)
    const id = await bill(await doneAppt({ customer: f.customer }))
    expect(n((await inv(id)).total)).toBe(170)
    const d = await call<any>(f.receptionist, 'invoice_detail', { p_invoice_id: id })
    expect(d.customer.membership.name).toBe('Test Gold')
    expect(d.lines[0].discount_note).toBe('Member 15% off')
  })

  it('sells a gift voucher and takes it as payment until it runs out', async () => {
    const sale = await call<string>(f.receptionist, 'create_invoice', { p_branch_id: f.branch })
    await call(f.receptionist, 'invoice_add_line', { p_invoice_id: sale, p_kind: 'voucher', p_amount: 300, p_note: 'Sara' })
    expect(n((await inv(sale)).tax_total)).toBe(0) // not taxed when sold
    await pay(f.receptionist, sale, 'card', 300)
    const [v] = await admin(`select v.* from vouchers v join invoice_lines l on l.id = v.invoice_line_id where l.invoice_id = $1`, [sale])
    expect(v.code).toMatch(/^GV-[A-Z0-9]{4}-[A-Z0-9]{4}$/)
    expect(v.recipient_name).toBe('Sara')

    const a = await bill(await doneAppt())
    const r = await pay(f.receptionist, a, 'voucher', null, { p_voucher_code: v.code.toLowerCase() })
    expect(n(r.paid)).toBe(200)
    const b = await bill(await doneAppt())
    const r2 = await pay(f.receptionist, b, 'voucher', null, { p_voucher_code: v.code })
    expect(n(r2.paid)).toBe(100)
    expect(r2.status).toBe('open')
    await expectFail(pay(f.receptionist, b, 'voucher', null, { p_voucher_code: v.code }), /fully used/)
    await pay(f.receptionist, b, 'card', 100)
  })

  it('pays with loyalty points (1 point = 0.10)', async () => {
    await admin(`update customers set loyalty_points = 2000 where id = $1`, [f.customer])
    const [c] = await admin(`select loyalty_points from customers where id = $1`, [f.customer])
    const id = await bill(await doneAppt({ customer: f.customer, price: 100 }))
    const total = n((await inv(id)).total) // 85 after the member discount
    await expectFail(pay(f.receptionist, id, 'points', null, { p_points: c.loyalty_points + 1 }), /has only/)
    await expectFail(pay(f.receptionist, id, 'points', null, { p_points: total * 10 + 10 }), /Use up to/)
    await pay(f.receptionist, id, 'points', null, { p_points: 50 })
    const [c2] = await admin(`select loyalty_points from customers where id = $1`, [f.customer])
    expect(c2.loyalty_points).toBe(c.loyalty_points - 50)
    expect(n((await inv(id)).paid_total)).toBe(5)
  })
})

// ---------------------------------------------------------------------------
describe('refunds, voids and the cash count', () => {
  it('only managers refund; a full refund marks the invoice refunded and takes back points', async () => {
    const id = await bill(await doneAppt({ customer: f.customer }))
    await pay(f.receptionist, id, 'cash', n((await inv(id)).total))
    const earned = (await inv(id)).points_earned
    expect(earned).toBeGreaterThan(0)
    const [c] = await admin(`select loyalty_points from customers where id = $1`, [f.customer])
    await expectFail(call(f.receptionist, 'refund_invoice', { p_invoice_id: id, p_amount: 10, p_method: 'cash', p_reason: 'x' }), /manager/)
    await expectFail(call(f.manager, 'refund_invoice', { p_invoice_id: id, p_amount: 999, p_method: 'cash', p_reason: 'x' }), /up to/)
    await expectFail(call(f.manager, 'refund_invoice', { p_invoice_id: id, p_amount: 10, p_method: 'cash', p_reason: ' ' }), /reason/)
    await call(f.manager, 'refund_invoice', { p_invoice_id: id, p_amount: n((await inv(id)).total), p_method: 'cash', p_reason: 'Unhappy with session' })
    const i = await inv(id)
    expect(i.status).toBe('refunded')
    expect(n(i.paid_total)).toBe(0)
    const [c2] = await admin(`select loyalty_points from customers where id = $1`, [f.customer])
    expect(c2.loyalty_points).toBe(c.loyalty_points - earned)
    const notes = await as(f.manager, `select title from notifications where kind = 'refund'`)
    expect(notes.length).toBeGreaterThan(0)
  })

  it('an unpaid invoice can be voided, and the booking can then be billed again', async () => {
    const appt = await doneAppt()
    const id = await bill(appt)
    await pay(f.receptionist, id, 'card', 50)
    await expectFail(call(f.receptionist, 'void_invoice', { p_invoice_id: id, p_reason: 'Wrong customer' }), /Refund it first/)
    await call(f.manager, 'refund_invoice', { p_invoice_id: id, p_amount: 50, p_method: 'card', p_reason: 'Deposit back' })
    await call(f.receptionist, 'void_invoice', { p_invoice_id: id, p_reason: 'Wrong customer' })
    expect((await inv(id)).status).toBe('void')
    const again = await bill(appt)
    expect(again).not.toBe(id)
  })

  it('cash summary expects float + cash taken; a difference needs a note and alerts the manager', async () => {
    const [{ d }] = await admin(`select ((now() at time zone $1)::date)::text d`, [f.tz])
    const s = await call<any>(f.receptionist, 'cash_summary', { p_branch_id: f.branch, p_date: d })
    const cash = s.methods.find((m: any) => m.method === 'cash')
    expect(n(s.cash_net)).toBe(n(cash.net))
    await expectFail(call(f.receptionist, 'save_cash_count', { p_branch_id: f.branch, p_date: d, p_opening_float: 500, p_counted: 500 + n(cash.net) - 5 }), /add a note/)
    const r = await call<any>(f.receptionist, 'save_cash_count', { p_branch_id: f.branch, p_date: d, p_opening_float: 500, p_counted: 500 + n(cash.net) - 5, p_note: 'Short 5' })
    expect(n(r.difference)).toBe(-5)
    await expectFail(call(f.receptionist, 'save_cash_count', { p_branch_id: f.branch, p_date: d, p_opening_float: 500, p_counted: 500 + n(cash.net) }), /already counted/)
    await call(f.manager, 'save_cash_count', { p_branch_id: f.branch, p_date: d, p_opening_float: 500, p_counted: 500 + n(cash.net) })
    await expectFail(call(f.otherReceptionist, 'cash_summary', { p_branch_id: f.branch, p_date: d }), /this branch/)
  })
})

// ---------------------------------------------------------------------------
describe('commission, salary and My Earnings', () => {
  it('only the owner sets pay; therapists cannot see each other\'s pay', async () => {
    await expectFail(call(f.manager, 'set_therapist_pay', { p_therapist_id: f.therapistA, p_base_salary: 3000 }), /Only the owner/)
    await call(f.owner, 'set_therapist_pay', { p_therapist_id: f.therapistA, p_base_salary: 3000 })
    await call(f.owner, 'set_therapist_pay', { p_therapist_id: f.therapistB, p_base_salary: 2800 })
    expect(await as(f.therapistBUser, `select * from therapist_pay`)).toHaveLength(1)
    expect(await as(f.customerUser, `select * from therapist_pay`)).toHaveLength(0)
  })

  it('builds the month\'s statements from paid invoices, then locks them', async () => {
    const [{ m }] = await admin(`select date_trunc('month', (now() at time zone $1)::date)::date::text m`, [f.tz])
    await expectFail(call(f.receptionist, 'build_commission_statements', { p_branch_id: f.branch, p_month: m }), /manager/)
    await call(f.manager, 'build_commission_statements', { p_branch_id: f.branch, p_month: m })
    const list = await rows<any>(f.manager, 'list_commission_statements', { p_branch_id: f.branch, p_month: m })
    const a = list.find((x) => x.therapist_id === f.therapistA)
    const [{ c }] = await admin(
      `select coalesce(sum(l.commission_amount), 0) c from invoice_lines l join invoices i on i.id = l.invoice_id
       where l.therapist_id = $1 and not l.voided and i.status in ('paid','refunded') and l.kind in ('service','product')`, [f.therapistA])
    expect(n(a.service_commission) + n(a.product_commission)).toBeCloseTo(n(c), 2)
    expect(n(a.base_salary)).toBe(3000)
    expect(n(a.refund_deduction)).toBeGreaterThan(0) // the refund given above

    await call(f.manager, 'set_statement_adjustment', { p_id: a.id, p_amount: 100, p_note: 'Extra shift' })
    await call(f.manager, 'lock_commission_statements', { p_branch_id: f.branch, p_month: m })
    await expectFail(call(f.manager, 'set_statement_adjustment', { p_id: a.id, p_amount: 5, p_note: 'x' }), /locked/)
    const [locked] = await admin(`select status, total, adjustment from commission_statements where id = $1`, [a.id])
    expect(locked.status).toBe('locked')
    expect(n(locked.adjustment)).toBe(100)
    // a rebuild never changes a locked statement
    await call(f.manager, 'build_commission_statements', { p_branch_id: f.branch, p_month: m })
    const [same] = await admin(`select total from commission_statements where id = $1`, [a.id])
    expect(same.total).toBe(locked.total)
    await expectFail(call(f.manager, 'unlock_commission_statement', { p_id: a.id }), /Only the owner/)
    await call(f.owner, 'unlock_commission_statement', { p_id: a.id })
    const notes = await as(f.therapistAUser, `select title from notifications where kind = 'statement'`)
    expect(notes.length).toBe(1)
  })

  it('a therapist sees only their own earnings', async () => {
    const e = await call<any>(f.therapistAUser, 'my_earnings', {})
    expect(e.live.display_name).toBe('Therapist A')
    expect(e.lines.length).toBeGreaterThan(0)
    expect(await as(f.therapistBUser, `select * from commission_statements where therapist_id = $1`, [f.therapistA])).toHaveLength(0)
    await expectFail(call(f.receptionist, 'my_earnings', {}), /Therapist account/)
    await expectFail(rows(f.therapistAUser, 'list_commission_statements', { p_branch_id: f.branch, p_month: '2026-01-01' }), /manager/)
  })
})

// ---------------------------------------------------------------------------
describe('revenue dashboard and reports', () => {
  it('owner sees all branches, a manager only theirs, front desk none', async () => {
    const [{ from, to }] = await admin(`select (current_date - 40)::text "from", (current_date + 1)::text "to"`)
    const all = await call<any>(f.owner, 'revenue_overview', { p_from: from, p_to: to })
    expect(n(all.totals.sales)).toBeGreaterThan(100000)
    expect(all.by_branch.length).toBeGreaterThanOrEqual(3)
    expect(all.series.length).toBe(42)
    const mine = await call<any>(f.manager, 'revenue_overview', { p_from: from, p_to: to, p_branch_id: null })
    expect(mine.branch_id).toBe(f.branch)
    expect(mine.by_branch).toHaveLength(1)
    await expectFail(call(f.receptionist, 'revenue_overview', { p_from: from, p_to: to }), /manager or the owner/)
    // the figures add up
    const [{ s }] = await admin(
      `select sum(l.net) s from invoice_lines l join invoices i on i.id = l.invoice_id join branches b on b.id = i.branch_id
       where not l.voided and l.kind <> 'tip' and i.status in ('paid','refunded')
         and (i.closed_at at time zone b.timezone)::date between $1 and $2`, [from, to])
    expect(n(all.totals.sales)).toBeCloseTo(n(s), 2)
  })

  it('every report runs and returns its columns', async () => {
    const [{ from, to }] = await admin(`select (current_date - 40)::text "from", (current_date + 1)::text "to"`)
    for (const key of ['sales_daily', 'invoices', 'payments', 'services', 'therapists', 'customers', 'products', 'inventory',
                       'stock_usage', 'appointments', 'leave', 'cash', 'vouchers', 'packages', 'commission']) {
      const r = await call<any>(f.owner, 'run_report', { p_report: key, p_from: from, p_to: to })
      expect(r.columns.length, key).toBeGreaterThan(2)
      expect(Array.isArray(r.rows), key).toBe(true)
      if (!['cash'].includes(key)) expect(r.rows.length, key).toBeGreaterThan(0)
    }
    await expectFail(call(f.therapistAUser, 'run_report', { p_report: 'invoices', p_from: from, p_to: to }), /manager or the owner/)
  })
})

// ---------------------------------------------------------------------------
describe('demo billing history', () => {
  it('has paid invoices for finished demo treatments, each billed exactly once', async () => {
    const [c] = await admin(`select
      (select count(*)::int from invoices where is_demo and status = 'paid') paid,
      (select count(*)::int from (select appointment_id from invoice_lines where appointment_id is not null and not voided
                                  group by 1 having count(*) > 1) x) dupes,
      (select count(*)::int from invoices i where is_demo and abs(i.total - i.paid_total) > 0.004) unbalanced,
      (select count(*)::int from commission_statements where status = 'locked') locked`)
    expect(c.paid).toBeGreaterThan(500)
    expect(c.dupes).toBe(0)
    expect(c.unbalanced).toBe(0)
    expect(c.locked).toBeGreaterThan(0)
  })

  it('the demo customer has points, a membership and a package in their wallet', async () => {
    const [{ id: uid }] = await admin(`select id from profiles where email = 'customer@spa-demo.test'`)
    const w = await call<any>(uid, 'customer_wallet', {})
    expect(w.points).toBeGreaterThan(0)
    expect(w.memberships[0].status).toBe('active')
    expect(w.packages.length).toBeGreaterThan(0)
  })
})
