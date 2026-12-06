// Part 2B: shifts and holidays, shift requests, QR check-in, timesheets, care notes,
// duplicates, feedback, waiting list, group bookings, laundry, purchase orders,
// stock count, notification preferences and the Spa Assistant.
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, as, call, expectFail, makeFixture, mkUser, rows, setupDb, type Fixture } from './helpers/db'

let f: Fixture
beforeAll(async () => {
  await setupDb(true)
  f = await makeFixture()
}, 180_000)

const day = async (n: number) => (await admin<{ d: string }>(`select ((now() at time zone $1)::date + $2::int)::text d`, [f.tz, n]))[0].d
const book = (uid: string, over: Record<string, unknown>) =>
  call<any>(uid, 'book_appointment', { p_branch_id: f.branch, p_customer_id: f.walkIn, p_service_id: f.swedish, p_source: 'reception', ...over })

// ---------------------------------------------------------------------------
describe('shifts, holidays and requests', () => {
  it('a day off set by the manager blocks bookings; custom hours limit them; clearing restores', async () => {
    const d = await day(20)
    await expectFail(call(f.receptionist, 'set_shift_override', { p_therapist_id: f.therapistA, p_date: d, p_off: true }), /manager/)
    await call(f.manager, 'set_shift_override', { p_therapist_id: f.therapistA, p_date: d, p_off: true, p_note: 'Training' })
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(20, '10:00'), p_therapist_id: f.therapistA }), /day off/)
    await call(f.manager, 'set_shift_override', { p_therapist_id: f.therapistA, p_date: d, p_start: '12:00', p_end: '18:00' })
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(20, '10:00'), p_therapist_id: f.therapistA }), /works 12:00 to 18:00/)
    await book(f.receptionist, { p_starts_at: await f.at(20, '13:00'), p_therapist_id: f.therapistA })
    // the therapist is told
    const n = await as(f.therapistAUser, `select title from notifications where kind = 'schedule'`)
    expect(n.length).toBeGreaterThanOrEqual(2)
    // moving the hours again reports the booking that no longer fits
    const r = await call<any>(f.manager, 'set_shift_override', { p_therapist_id: f.therapistA, p_date: d, p_start: '15:00', p_end: '19:00' })
    expect(r.outside).toHaveLength(1)
    await call(f.manager, 'set_shift_override', { p_therapist_id: f.therapistA, p_date: d, p_clear: true })
    const sched = await rows<any>(f.manager, 'team_schedule', { p_branch_id: f.branch, p_from: d, p_to: d })
    expect(sched.find((x) => x.therapist_id === f.therapistA).source).toBe('weekly')
  })

  it('a closed holiday stops bookings for the branch', async () => {
    const d = await day(21)
    await expectFail(as(f.manager, `insert into holidays(branch_id, holiday_date, name) values ($1, $2, 'X')`, [f.branch, d]), /row-level security/)
    await as(f.owner, `insert into holidays(branch_id, holiday_date, name) values ($1, $2, 'Test Holiday')`, [f.branch, d])
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(21, '10:00') }), /closed on .*Test Holiday/)
    const sched = await rows<any>(f.receptionist, 'team_schedule', { p_branch_id: f.branch, p_from: d, p_to: d })
    expect(sched.every((x) => x.source === 'holiday')).toBe(true)
  })

  it('therapist asks for a day off; manager sees clashing bookings and approves', async () => {
    const d = await day(22)
    await book(f.receptionist, { p_starts_at: await f.at(22, '09:00'), p_therapist_id: f.therapistB })
    await expectFail(call(f.therapistBUser, 'request_shift_change', { p_kind: 'off', p_date: d, p_reason: '' }), /reason/)
    const id = await call<string>(f.therapistBUser, 'request_shift_change', { p_kind: 'off', p_date: d, p_reason: 'Family visit' })
    await expectFail(call(f.therapistBUser, 'request_shift_change', { p_kind: 'off', p_date: d, p_reason: 'again' }), /already have a request/)
    const list = await rows<any>(f.manager, 'list_shift_requests', {})
    const r = list.find((x) => x.id === id)
    expect(r.outside).toHaveLength(1)
    await expectFail(call(f.therapistBUser, 'decide_shift_request', { p_id: id, p_approve: true }), /manager/)
    const res = await call<any>(f.manager, 'decide_shift_request', { p_id: id, p_approve: true })
    expect(res.outside).toHaveLength(1) // the booking is kept and listed, never cancelled
    const [o] = await admin(`select is_off from shift_overrides where therapist_id = $1 and work_date = $2`, [f.therapistB, d])
    expect(o.is_off).toBe(true)
    const [{ n }] = await admin(`select count(*)::int n from appointments where therapist_id = $1 and status = 'confirmed'
                                 and (starts_at at time zone $2)::date = $3`, [f.therapistB, f.tz, d])
    expect(n).toBe(1)
  })

  it('a swap gives each therapist the other one\'s hours', async () => {
    const d = await day(23)
    await call(f.manager, 'set_shift_override', { p_therapist_id: f.therapistB, p_date: d, p_start: '14:00', p_end: '20:00' })
    const id = await call<string>(f.therapistAUser, 'request_shift_change', { p_kind: 'swap', p_date: d, p_swap_with: f.therapistB, p_reason: 'Swap please' })
    await call(f.manager, 'decide_shift_request', { p_id: id, p_approve: true })
    const s = await rows<any>(f.manager, 'team_schedule', { p_branch_id: f.branch, p_from: d, p_to: d })
    expect(s.find((x) => x.therapist_id === f.therapistA).start_time).toBe('14:00:00')
    expect(s.find((x) => x.therapist_id === f.therapistB).start_time).toBe('07:00:00')
  })
})

// ---------------------------------------------------------------------------
describe('QR check-in and timesheets', () => {
  it('the reception code checks a therapist in; a wrong code is refused; it can be required', async () => {
    const qr = await call<any>(f.receptionist, 'attendance_qr', { p_branch_id: f.branch })
    expect(qr.code).toMatch(/^\d{6}$/)
    await expectFail(call(f.therapistAUser, 'attendance_qr', { p_branch_id: f.branch }), /Front-desk/)
    await expectFail(call(f.therapistAUser, 'attendance_check_in', { p_code: '000000' === qr.code ? '111111' : '000000' }), /not valid/)
    await expectFail(call(f.manager, 'set_setting', { p_key: 'attendance_qr_required', p_value: true }), /Only the owner/)
    await call(f.owner, 'set_setting', { p_key: 'attendance_qr_required', p_value: true })
    await expectFail(call(f.therapistBUser, 'attendance_check_in', {}), /Scan the check-in code/)
    await admin(`update settings set value = 'false' where key = 'attendance_qr_required'`)
    const r = await call<any>(f.therapistAUser, 'attendance_check_in', { p_code: qr.code })
    expect(r.qr).toBe(true)
  })

  it('timesheet shows worked time and overtime; staff see only their own', async () => {
    const [{ d }] = await admin(`select ((now() at time zone $1)::date - 3)::text d`, [f.tz])
    await admin(`insert into attendance(profile_id, branch_id, work_date, check_in_at, check_out_at, break_minutes)
                 values ($1, $2, $3::date, ($3::date + time '07:00') at time zone $4, ($3::date + time '21:00') at time zone $4, 60)`,
      [f.therapistBUser, f.branch, d, f.tz])
    const all = await rows<any>(f.manager, 'attendance_history', { p_from: d, p_to: d })
    const b = all.find((x) => x.profile_id === f.therapistBUser)
    expect(b.worked_minutes).toBe(13 * 60)        // 14 h minus 1 h break
    expect(b.scheduled_minutes).toBe(12 * 60)     // 07–20 minus 1 h break
    expect(b.overtime_minutes).toBe(60)
    const mine = await rows<any>(f.therapistAUser, 'attendance_history', { p_from: d, p_to: d, p_profile_id: f.therapistBUser })
    expect(mine.every((x) => x.profile_id === f.therapistAUser)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('customer care', () => {
  it('care notes need consent; therapists see them only for their own session, and only if shared', async () => {
    await expectFail(call(f.receptionist, 'save_care_note', { p_customer_id: f.walkIn, p_note: 'Bad knee', p_consent: false }), /consent/)
    await call(f.receptionist, 'save_care_note', { p_customer_id: f.walkIn, p_note: 'Bad left knee', p_consent: true })
    const a = await book(f.receptionist, { p_starts_at: await f.at(24, '09:00'), p_therapist_id: f.therapistA })
    expect(await as(f.therapistAUser, `select * from customer_care_notes`)).toHaveLength(0)
    const n = await call<any>(f.therapistAUser, 'appointment_care_note', { p_appointment_id: a.id })
    expect(n.note).toBe('Bad left knee')
    await expectFail(call(f.therapistBUser, 'appointment_care_note', { p_appointment_id: a.id }), /Not allowed/)
    await call(f.receptionist, 'save_care_note', { p_customer_id: f.walkIn, p_note: 'Bad left knee', p_consent: true, p_share: false })
    expect(await call(f.therapistAUser, 'appointment_care_note', { p_appointment_id: a.id })).toBeNull()
    const [aud] = await admin(`select count(*)::int n from audit_logs where action = 'care_note.view'`)
    expect(aud.n).toBe(1)
  })

  it('finds duplicate customers and merges them into one', async () => {
    const [{ id: x }] = await admin(`insert into customers(full_name, phone, loyalty_points) values ('Dup Person', '+971 50 123 4567', 10) returning id`)
    const [{ id: y }] = await admin(`insert into customers(full_name, phone, email, loyalty_points) values ('Dupe Person', '050 123 4567', 'dupe@x.test', 5) returning id`)
    await book(f.receptionist, { p_starts_at: await f.at(25, '09:00'), p_customer_id: y })
    await expectFail(rows(f.receptionist, 'customer_duplicates', {}), /manager/)
    const d = await rows<any>(f.manager, 'customer_duplicates', {})
    const pair = d.find((p) => [p.a_id, p.b_id].includes(x) && [p.a_id, p.b_id].includes(y))
    expect(pair.reason).toMatch(/same phone/)
    await call(f.manager, 'merge_customers', { p_keep: x, p_remove: y })
    const [k] = await admin(`select loyalty_points, email from customers where id = $1`, [x])
    expect(k.loyalty_points).toBe(15)
    expect(k.email).toBe('dupe@x.test')
    const [{ n }] = await admin(`select count(*)::int n from appointments where customer_id = $1`, [x])
    expect(n).toBe(1)
    expect(await admin(`select id from customers where id = $1`, [y])).toHaveLength(0)
  })

  it('a customer rates a finished visit; a low rating alerts the manager, who can reply', async () => {
    const [{ id: appt }] = await admin(
      `insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until, status, price, completed_at)
       values ($1, $2, $3, $4, $5, now() - interval '3 hours', now() - interval '2 hours', now() - interval '2 hours', 'completed', 200, now() - interval '2 hours')
       returning id`, [f.branch, f.customer, f.swedish, f.therapistA, f.room1])
    await expectFail(call(f.receptionist, 'leave_feedback', { p_appointment_id: appt, p_rating: 5 }), /not found/)
    await expectFail(call(f.customerUser, 'leave_feedback', { p_appointment_id: appt, p_rating: 7 }), /1 to 5/)
    await call(f.customerUser, 'leave_feedback', { p_appointment_id: appt, p_rating: 2, p_comment: 'Too cold' })
    const n = await as(f.manager, `select title from notifications where kind = 'feedback_low'`)
    expect(n.length).toBeGreaterThan(0)
    const [fb] = await rows<any>(f.manager, 'list_feedback', {})
    expect(fb.rating).toBe(2)
    await call(f.manager, 'reply_feedback', { p_id: fb.id, p_reply: 'Sorry, fixed the heating.' })
    const s = await rows<any>(f.therapistAUser, 'rating_summary', {})
    expect(s).toHaveLength(1)
    expect(Number(s[0].average)).toBe(2)
  })

  it('waiting list: when a booking that day is cancelled, the waiting guest is told', async () => {
    const d = await day(26)
    const a = await book(f.receptionist, { p_starts_at: await f.at(26, '10:00'), p_therapist_id: f.therapistA })
    const w = await call<string>(f.customerUser, 'join_waitlist', { p_branch_id: f.branch, p_service_id: f.swedish, p_date: d, p_from: '09:00', p_to: '12:00' })
    await expectFail(call(f.customerUser, 'join_waitlist', { p_branch_id: f.branch, p_service_id: f.swedish, p_date: d }), /Already/)
    await call(f.receptionist, 'cancel_appointment', { p_id: a.id, p_reason: 'Customer sick' })
    const [row] = await admin(`select status from waitlist where id = $1`, [w])
    expect(row.status).toBe('offered')
    const n = await as(f.customerUser, `select title from notifications where kind = 'waitlist_open'`)
    expect(n).toHaveLength(1)
  })

  it('group booking: everyone or nobody, all on one group (one invoice)', async () => {
    const [{ id: g1 }] = await admin(`insert into customers(full_name) values ('Group One') returning id`)
    const [{ id: g2 }] = await admin(`insert into customers(full_name) values ('Group Two') returning id`)
    const [{ id: g3 }] = await admin(`insert into customers(full_name) values ('Group Three') returning id`)
    const t = await f.at(27, '11:00')
    await expectFail(call(f.receptionist, 'book_group', { p_branch_id: f.branch, p_service_id: f.swedish, p_starts_at: t, p_customer_ids: [g1, g2, g3] }), /Guest 3 of 3.*Nobody was booked/)
    const [{ n }] = await admin(`select count(*)::int n from appointments where customer_id = any($1::uuid[])`, [[g1, g2, g3]])
    expect(n).toBe(0)
    const r = await call<any>(f.receptionist, 'book_group', { p_branch_id: f.branch, p_service_id: f.swedish, p_starts_at: t, p_customer_ids: [g1, g2] })
    expect(r.bookings).toHaveLength(2)
    const appts = await admin(`select group_id, therapist_id from appointments where customer_id = any($1::uuid[])`, [[g1, g2]])
    expect(new Set(appts.map((x) => x.group_id)).size).toBe(1)
    expect(new Set(appts.map((x) => x.therapist_id)).size).toBe(2)
  })
})

// ---------------------------------------------------------------------------
describe('laundry, purchase orders and counts', () => {
  const qty = async (item: string) => Number((await admin(`select quantity from inventory_stock where item_id = $1 and branch_id = $2`, [item, f.branch]))[0].quantity)

  it('towels go to the laundry and come back; damaged and missing ones are reported', async () => {
    const before = await qty(f.towel)
    await expectFail(call(f.receptionist, 'send_to_laundry', { p_branch_id: f.branch, p_item_id: f.oil, p_qty: 1 }), /reusable/)
    const id = await call<string>(f.receptionist, 'send_to_laundry', { p_branch_id: f.branch, p_item_id: f.towel, p_qty: 6 })
    expect(await qty(f.towel)).toBe(before - 6)
    await expectFail(call(f.receptionist, 'receive_laundry', { p_batch_id: id, p_returned: 5, p_damaged: 2 }), /at most 6/)
    await expectFail(call(f.receptionist, 'receive_laundry', { p_batch_id: id, p_returned: 4, p_damaged: 1 }), /add a note/)
    const r = await call<any>(f.receptionist, 'receive_laundry', { p_batch_id: id, p_returned: 4, p_damaged: 1, p_note: 'one stained' })
    expect(Number(r.missing)).toBe(1)
    expect(await qty(f.towel)).toBe(before - 2)
    const n = await as(f.manager, `select title from notifications where kind = 'laundry'`)
    expect(n.length).toBeGreaterThan(0)
  })

  it('purchase order: suggestion, draft, send, receive in two deliveries', async () => {
    await admin(`update inventory_stock set quantity = 40, min_level = 50, max_level = 200 where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
    const sug = await rows<any>(f.manager, 'po_suggestions', { p_branch_id: f.branch })
    const s = sug.find((x) => x.item_id === f.oil)
    expect(Number(s.suggested)).toBe(160)
    await expectFail(rows(f.receptionist, 'po_suggestions', { p_branch_id: f.branch }), /manager/)
    const id = await call<string>(f.manager, 'save_purchase_order', {
      p_id: null, p_branch_id: f.branch, p_supplier_id: null, p_expected_on: null, p_note: 'Test order', p_lines: JSON.stringify([{ item_id: f.oil, qty: 160, unit_cost: 0.1 }]),
    })
    await call(f.manager, 'set_purchase_order_status', { p_id: id, p_status: 'sent' })
    const [po] = await rows<any>(f.manager, 'list_purchase_orders', { p_branch_id: f.branch })
    expect(po.status).toBe('sent')
    expect(Number(po.total)).toBe(16)
    const line = po.lines[0].id
    let r = await call<any>(f.manager, 'receive_purchase_order', { p_id: id, p_lines: JSON.stringify([{ line_id: line, qty: 100, batch_no: 'B-7' }]) })
    expect(r.status).toBe('partial')
    r = await call<any>(f.manager, 'receive_purchase_order', { p_id: id, p_lines: JSON.stringify([{ line_id: line, qty: 60 }]) })
    expect(r.status).toBe('received')
    expect(await qty(f.oil)).toBe(200)
  })

  it('forecast and a full stock count', async () => {
    const fc = await rows<any>(f.receptionist, 'stock_forecast', { p_branch_id: f.branch })
    expect(fc.some((x) => x.item_id === f.oil)).toBe(true)
    await expectFail(call(f.receptionist, 'stock_count', { p_branch_id: f.branch, p_counts: '[]' }), /manager/)
    const r = await call<any>(f.manager, 'stock_count', { p_branch_id: f.branch, p_counts: JSON.stringify([{ item_id: f.oil, counted: 190 }, { item_id: f.towel, counted: '' }]) })
    expect(r.changed).toBe(1)
    expect(await qty(f.oil)).toBe(190)
  })
})

// ---------------------------------------------------------------------------
describe('notification preferences and the Spa Assistant', () => {
  it('muted kinds are not delivered', async () => {
    await call(f.manager, 'save_notification_prefs', { p_muted: ['low_stock'] })
    const [{ c0 }] = await admin(`select count(*)::int c0 from notifications where user_id = $1 and kind = 'low_stock'`, [f.manager])
    await admin(`update inventory_stock set quantity = 60, min_level = 50 where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
    await call(f.manager, 'inventory_move', { p_item_id: f.oil, p_branch_id: f.branch, p_type: 'issue', p_quantity: 20 })
    const [{ c1 }] = await admin(`select count(*)::int c1 from notifications where user_id = $1 and kind = 'low_stock'`, [f.manager])
    expect(c1).toBe(c0)
    const [{ o }] = await admin(`select count(*)::int o from notifications where user_id = $1 and kind = 'low_stock'`, [f.owner])
    expect(o).toBeGreaterThan(0)
  })

  it('answers from the records, and only what the person may see', async () => {
    const own = await call<any>(f.owner, 'assistant_answer', { p_question: 'Sales this month?' })
    expect(own.answer).toMatch(/Net sales this month/)
    const free = await call<any>(f.receptionist, 'assistant_answer', { p_question: 'Who is free now?' })
    expect(free.items.length).toBeGreaterThan(0)
    const th = await call<any>(f.therapistAUser, 'assistant_answer', { p_question: 'How much have I earned this month?' })
    expect(th.answer).toMatch(/This month so far/)
    const cu = await call<any>(f.customerUser, 'assistant_answer', { p_question: 'How many points do I have?' })
    expect(cu.answer).toMatch(/points/)
    const leak = await call<any>(f.customerUser, 'assistant_answer', { p_question: 'sales today' })
    expect(leak.answer).not.toMatch(/Net sales|invoices/)
    const low = await call<any>(f.receptionist, 'assistant_answer', { p_question: 'what is running low?' })
    expect(low.answer).toMatch(/need attention|Nothing is low/)
    const help = await call<any>(f.receptionist, 'assistant_answer', { p_question: 'blah' })
    expect(help.suggestions.length).toBeGreaterThan(0)
  })

  it('every suggested question gets a real answer for each demo role', async () => {
    for (const email of ['owner', 'manager1', 'receptionist1', 'therapist1', 'customer']) {
      const [{ id }] = await admin(`select id from profiles where email = $1`, [`${email}@spa-demo.test`])
      const help = await call<any>(id, 'assistant_answer', { p_question: 'zzz' })
      for (const q of help.suggestions as string[]) {
        const r = await call<any>(id, 'assistant_answer', { p_question: q })
        expect(r.answer, `${email}: ${q}`).not.toMatch(/did not understand/)
      }
    }
  })

  it('demo data includes the Part 2B examples', async () => {
    const [c] = await admin(`select (select count(*)::int from feedback where is_demo) fb, (select count(*)::int from shift_requests where status = 'pending') sr,
      (select count(*)::int from waitlist where is_demo) wl, (select count(*)::int from purchase_orders where is_demo) po`)
    expect(c.fb).toBeGreaterThan(50)
    expect(c.sr).toBeGreaterThanOrEqual(3)
    expect(c.wl).toBe(3)
    expect(c.po).toBe(2)
  })
})

// a new sign-up still cannot use any of this
it('a fresh customer cannot read staff tables', async () => {
  const u = await mkUser('fresh@test.local', 'Fresh')
  expect(await as(u, `select * from shift_overrides`)).toHaveLength(0)
  expect(await as(u, `select * from laundry_batches`)).toHaveLength(0)
  expect(await as(u, `select * from purchase_orders`)).toHaveLength(0)
  await expectFail(call(u, 'customer_duplicates', {}), /manager/)
})
