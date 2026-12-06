// Critical workflow tests. They run the real database code (migrations + seed)
// and act as real signed-in users, so they prove the rules the app depends on.
import { beforeAll, describe, expect, it } from 'vitest'
import { admin, as, call, expectFail, makeFixture, rows, setupDb, type Fixture } from './helpers/db'

let f: Fixture

beforeAll(async () => {
  await setupDb(true)
  f = await makeFixture()
}, 120_000)

const book = (uid: string, over: Record<string, unknown>) =>
  call<any>(uid, 'book_appointment', {
    p_branch_id: f.branch, p_customer_id: f.walkIn, p_service_id: f.swedish, p_source: 'reception', ...over,
  })

// ---------------------------------------------------------------------------
describe('demo data', () => {
  it('has the promised amounts', async () => {
    const [c] = await admin(`select
      (select count(*)::int from branches where is_demo) branches,
      (select count(*)::int from therapists where is_demo) therapists,
      (select count(*)::int from profiles where is_demo and role = 'receptionist') receptionists,
      (select count(*)::int from profiles where is_demo and role = 'manager') managers,
      (select count(*)::int from rooms where is_demo) rooms,
      (select count(*)::int from customers where is_demo) customers,
      (select count(*)::int from services where is_demo) services,
      (select count(*)::int from inventory_items where is_demo) items`)
    expect(c).toEqual({ branches: 3, therapists: 15, receptionists: 5, managers: 3, rooms: 12, customers: 100, services: 20, items: 50 })
  })

  it('contains completed and upcoming bookings, leave and low-stock examples', async () => {
    const [c] = await admin(`select
      (select count(*)::int from appointments where status = 'completed') completed,
      (select count(*)::int from appointments where status = 'confirmed' and starts_at > now()) upcoming,
      (select count(*)::int from leave_requests where status = 'pending') pending_leave,
      (select count(*)::int from leave_requests where status = 'approved') approved_leave,
      (select count(*)::int from inventory_stock where quantity <= min_level) low_stock`)
    expect(c.completed).toBeGreaterThan(500)
    expect(c.upcoming).toBeGreaterThan(50)
    expect(c.pending_leave).toBeGreaterThanOrEqual(2)
    expect(c.approved_leave).toBeGreaterThanOrEqual(2)
    expect(c.low_stock).toBeGreaterThanOrEqual(3)
  })

  it('has no double-booked therapist or room anywhere', async () => {
    const [c] = await admin(`select count(*)::int n from appointments a join appointments b
      on a.id < b.id and a.status in ('confirmed','checked_in','in_progress') and b.status in ('confirmed','checked_in','in_progress')
     and tstzrange(a.starts_at, a.busy_until) && tstzrange(b.starts_at, b.busy_until)
     and (a.therapist_id = b.therapist_id or (a.room_id = b.room_id and not a.shares_room and not b.shares_room))`)
    expect(c.n).toBe(0)
  })

  it('never books a therapist on a day of approved leave', async () => {
    const [c] = await admin(`select count(*)::int n from appointments a
      join therapists t on t.id = a.therapist_id join branches b on b.id = a.branch_id
      join leave_requests lr on lr.profile_id = t.profile_id and lr.status = 'approved'
       and (a.starts_at at time zone b.timezone)::date between lr.start_date and lr.end_date
      where a.status in ('confirmed','checked_in','in_progress')`)
    expect(c.n).toBe(0)
  })
})

// ---------------------------------------------------------------------------
describe('booking: conflicts are impossible', () => {
  it('books, then refuses an overlapping booking for the same therapist', async () => {
    const t = await f.at(2, '09:00')
    const r = await book(f.receptionist, { p_starts_at: t, p_therapist_id: f.therapistA })
    expect(r.id).toBeTruthy()
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(2, '09:30'), p_therapist_id: f.therapistA }),
      /already has an appointment/)
  })

  it('counts cleaning time: 10:05 is refused after a 09:00–10:00 session (15 min buffer), 10:15 is fine', async () => {
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(2, '10:05'), p_therapist_id: f.therapistA }),
      /already has an appointment/)
    const ok = await book(f.receptionist, { p_starts_at: await f.at(2, '10:15'), p_therapist_id: f.therapistA })
    expect(ok.id).toBeTruthy()
  })

  it('refuses a room that is already taken, and picks a free room automatically', async () => {
    const t = await f.at(3, '09:00')
    const a = await book(f.receptionist, { p_starts_at: t, p_therapist_id: f.therapistA, p_room_id: f.room1 })
    await expectFail(book(f.receptionist, { p_starts_at: t, p_therapist_id: f.therapistB, p_room_id: f.room1 }), /already booked/)
    const b = await book(f.receptionist, { p_starts_at: t, p_therapist_id: f.therapistB })
    expect(a.room_id).toBe(f.room1)
    expect(b.room_id).toBe(f.room2)
    // both single rooms are now busy and the service does not fit the couples room
    await admin(`update therapists set specializations = '{swedish}' where id = $1`, [f.therapistA])
    await expectFail(book(f.owner, { p_starts_at: t }), /No qualified therapist is free/)
  })

  it('the database itself blocks an overlap even if the checks were skipped', async () => {
    const t = await f.at(4, '09:00')
    await book(f.receptionist, { p_starts_at: t, p_therapist_id: f.therapistA, p_room_id: f.room1 })
    const raw = (ther: string, room: string) => admin(
      `insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until, price)
       values ($1, $2, $3, $4, $5, $6::timestamptz + interval '30 min', $6::timestamptz + interval '90 min', $6::timestamptz + interval '105 min', 1)`,
      [f.branch, f.walkIn, f.swedish, ther, room, t])
    await expectFail(raw(f.therapistA, f.room2), /appt_no_therapist_overlap/)
    await expectFail(raw(f.therapistB, f.room1), /appt_no_room_overlap/)
  })

  it('auto-assigns the therapist with the lighter day', async () => {
    const day = 5
    await book(f.receptionist, { p_starts_at: await f.at(day, '08:00'), p_therapist_id: f.therapistA })
    await book(f.receptionist, { p_starts_at: await f.at(day, '15:00'), p_therapist_id: f.therapistA })
    const r = await book(f.receptionist, { p_starts_at: await f.at(day, '10:00') })
    expect(r.therapist_id).toBe(f.therapistB)
    const rec = await rows<any>(f.receptionist, 'recommend_therapists',
      { p_branch_id: f.branch, p_service_id: f.swedish, p_starts_at: await f.at(day, '11:30') })
    expect(rec[0].therapist_id).toBe(f.therapistB) // 60 booked minutes vs 120
    expect(rec.every((x: any) => x.available)).toBe(true)
  })
})

// ---------------------------------------------------------------------------
describe('booking: every rule is checked', () => {
  it('working hours, breaks, branch hours and past times', async () => {
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(6, '06:00'), p_therapist_id: f.therapistA }), /works 07:00 to 20:00/)
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(6, '16:30'), p_therapist_id: f.therapistA }), /on break/)
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(6, '22:30'), p_therapist_id: f.therapistA }), /is open 06:00 to 23:00/)
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(-1, '09:00'), p_therapist_id: f.therapistA }), /already passed/)
  })

  it('day off and qualifications', async () => {
    const [{ dow }] = await admin(`select extract(dow from ((now() at time zone $1)::date + 6))::int dow`, [f.tz])
    await admin(`delete from therapist_schedules where therapist_id = $1 and weekday = $2`, [f.therapistB, dow])
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(6, '09:00'), p_therapist_id: f.therapistB }), /day off/)
    await admin(`insert into therapist_schedules(therapist_id, weekday, start_time, end_time, break_start, break_end)
                 values ($1, $2, '07:00', '20:00', '16:00', '17:00')`, [f.therapistB, dow])
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(7, '09:00'), p_therapist_id: f.therapistB, p_service_id: f.thai }),
      /not qualified/)
    await admin(`update therapists set specializations = '{swedish,thai}' where id = $1`, [f.therapistA])
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(7, '09:00'), p_therapist_id: f.therapistA, p_service_id: f.thai }),
      /No suitable room/)
  })

  it('room under maintenance cannot be booked', async () => {
    await call(f.manager, 'set_room_status', { p_room_id: f.room2, p_status: 'maintenance' })
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(8, '09:00'), p_room_id: f.room2 }), /maintenance/)
    await call(f.manager, 'set_room_status', { p_room_id: f.room2, p_status: 'available' })
  })

  it('same-day booking is blocked when essential supplies are out; later dates only warn', async () => {
    await admin(`update inventory_stock set quantity = 10 where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
    const [{ now_local }] = await admin(`select to_char((now() at time zone $1) + interval '90 min', 'HH24:MI') now_local`, [f.tz])
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(0, now_local) }), /Not enough supplies.*Test Oil/)
    const later = await book(f.receptionist, { p_starts_at: await f.at(9, '09:00') })
    expect(later.warnings[0]).toMatch(/Test Oil/)
    await admin(`update inventory_stock set quantity = 100 where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
  })

  it('who may book: other-branch staff and therapists are refused; visitors cannot call anything', async () => {
    const t = await f.at(10, '09:00')
    await expectFail(book(f.otherReceptionist, { p_starts_at: t }), /own branch/)
    await expectFail(book(f.therapistAUser, { p_starts_at: t }), /Therapists cannot create bookings/)
    await expectFail(book(null as any, { p_starts_at: t }), /permission denied/)
  })

  it('a customer books only for themselves, online, with notice', async () => {
    const soon = await admin<{ ts: string }>(`select (now() + interval '10 min')::text ts`)
    await expectFail(book(f.customerUser, { p_starts_at: soon[0].ts }), /minutes notice/)
    const r = await book(f.customerUser, { p_starts_at: await f.at(10, '11:00'), p_customer_id: f.walkIn, p_source: 'walk_in' })
    const [a] = await admin(`select customer_id, source from appointments where id = $1`, [r.id])
    expect(a.customer_id).toBe(f.customer) // not the id they tried to pass
    expect(a.source).toBe('online')
  })

  it('available_slots only offers times that can really be booked', async () => {
    const [{ d }] = await admin(`select ((now() at time zone $1)::date + 11)::text d`, [f.tz])
    await book(f.receptionist, { p_starts_at: await f.at(11, '09:00'), p_therapist_id: f.therapistA })
    const slots = await rows<any>(f.receptionist, 'available_slots',
      { p_branch_id: f.branch, p_service_id: f.swedish, p_date: d, p_therapist_id: f.therapistA })
    const times = await admin<{ t: string }>(
      `select to_char(s at time zone $1, 'HH24:MI') t from unnest($2::timestamptz[]) s`, [f.tz, slots.map((s: any) => s.slot)])
    const set = new Set(times.map((x) => x.t))
    expect(set.has('08:00')).toBe(false) // would run into the 09:00 session's start (needs 75 min)
    expect(set.has('09:30')).toBe(false) // inside the session
    expect(set.has('10:00')).toBe(false) // inside the cleaning buffer
    expect(set.has('10:30')).toBe(true)
    expect(set.has('15:00')).toBe(true)  // ends exactly when the break starts
    expect(set.has('15:30')).toBe(false) // break 16:00–17:00
    expect(set.has('17:00')).toBe(true)
    expect(set.has('19:30')).toBe(false) // shift ends 20:00
  })
})

// ---------------------------------------------------------------------------
describe('couples booking', () => {
  it('books two therapists into one room and cancels them together', async () => {
    const t = await f.at(12, '09:00')
    const r = await book(f.receptionist, { p_starts_at: t, p_service_id: f.couple })
    const appts = await admin(`select therapist_id, room_id, shares_room, price from appointments where group_id = $1 order by shares_room`, [r.group_id])
    expect(appts).toHaveLength(2)
    expect(new Set(appts.map((a) => a.therapist_id)).size).toBe(2)
    expect(appts[0].room_id).toBe(f.roomCouple)
    expect(appts[1].room_id).toBe(f.roomCouple)
    expect(Number(appts[0].price) + Number(appts[1].price)).toBe(200)
    await expectFail(book(f.receptionist, { p_starts_at: t, p_service_id: f.couple }), /No qualified therapist|only one is free/)
    const c = await call<any>(f.receptionist, 'cancel_appointment', { p_id: r.id, p_reason: 'test' })
    expect(c.cancelled).toBe(2)
  })
})

// ---------------------------------------------------------------------------
describe('reschedule and cancel', () => {
  it('moves a booking, keeps protections, frees the old slot', async () => {
    const r1 = await book(f.receptionist, { p_starts_at: await f.at(13, '09:00'), p_therapist_id: f.therapistA })
    const r2 = await book(f.receptionist, { p_starts_at: await f.at(13, '11:00'), p_therapist_id: f.therapistA })
    await expectFail(call(f.receptionist, 'reschedule_appointment', { p_id: r1.id, p_starts_at: await f.at(13, '10:30') }),
      /already has an appointment/)
    await call(f.receptionist, 'reschedule_appointment', { p_id: r1.id, p_starts_at: await f.at(13, '15:00') })
    const again = await book(f.receptionist, { p_starts_at: await f.at(13, '09:00'), p_therapist_id: f.therapistA })
    expect(again.id).toBeTruthy()
    // manager override: give r2 to another therapist — conflict checks still apply
    await call(f.manager, 'reschedule_appointment', { p_id: r2.id, p_starts_at: await f.at(13, '11:00'), p_therapist_id: f.therapistB })
    const [a] = await admin(`select therapist_id from appointments where id = $1`, [r2.id])
    expect(a.therapist_id).toBe(f.therapistB)
  })

  it('customer policy: free to cancel early, refused inside the cancellation window', async () => {
    const far = await book(f.customerUser, { p_starts_at: await f.at(14, '09:00') })
    await call(f.customerUser, 'cancel_appointment', { p_id: far.id })
    const [a] = await admin(`select status from appointments where id = $1`, [far.id])
    expect(a.status).toBe('cancelled')

    const [{ ts }] = await admin<{ ts: string }>(`select (now() + interval '100 min')::text ts`)
    const near = await book(f.customerUser, { p_starts_at: ts })
    await expectFail(call(f.customerUser, 'cancel_appointment', { p_id: near.id }), /up to 4 hours before/)
    await expectFail(call(f.customerUser, 'reschedule_appointment', { p_id: near.id, p_starts_at: await f.at(15, '09:00') }), /up to 4 hours before/)
    await call(f.receptionist, 'cancel_appointment', { p_id: near.id, p_reason: 'cleanup' }) // staff still can
  })

  it("a customer cannot touch someone else's booking", async () => {
    const other = await book(f.receptionist, { p_starts_at: await f.at(15, '12:00') })
    await expectFail(call(f.customerUser, 'cancel_appointment', { p_id: other.id }), /not found/)
  })
})

// ---------------------------------------------------------------------------
describe('leave management', () => {
  let leaveId: string
  let apptId: string
  let day: string

  it('request → manager is notified; impact shows the clashing booking', async () => {
    day = (await admin(`select ((now() at time zone $1)::date + 20)::text d`, [f.tz]))[0].d
    apptId = (await book(f.receptionist, { p_starts_at: await f.at(20, '09:00'), p_therapist_id: f.therapistA })).id
    leaveId = await call<string>(f.therapistAUser, 'request_leave',
      { p_leave_type_id: f.annual, p_start_date: day, p_end_date: day, p_reason: 'Family event' })
    const [n] = await admin(`select count(*)::int c from notifications where user_id = $1 and kind = 'leave_request'`, [f.manager])
    expect(n.c).toBe(1)
    const impact = await call<any>(f.manager, 'leave_impact', { p_id: leaveId })
    expect(impact.conflicts).toHaveLength(1)
    expect(impact.staffing[0]).toMatchObject({ scheduled: 2, working_if_approved: 1 })
    expect(Number(impact.remaining_after)).toBe(29)
  })

  it('rules: overlapping request, no reason, over balance, deciding your own', async () => {
    await expectFail(call(f.therapistAUser, 'request_leave',
      { p_leave_type_id: f.annual, p_start_date: day, p_end_date: day, p_reason: 'again' }), /already have a leave request/)
    const d2 = (await admin(`select ((now() at time zone $1)::date + 30)::text d`, [f.tz]))[0].d
    await expectFail(call(f.therapistAUser, 'request_leave',
      { p_leave_type_id: f.annual, p_start_date: d2, p_end_date: d2, p_reason: ' ' }), /give a reason/)
    // allowance of zero for that year → refused
    await admin(`insert into leave_balances(profile_id, leave_type_id, year, entitled) values ($1, $2, extract(year from $3::date)::int, 0)
                 on conflict (profile_id, leave_type_id, year) do update set entitled = 0`, [f.therapistAUser, f.annual, d2])
    await expectFail(call(f.therapistAUser, 'request_leave',
      { p_leave_type_id: f.annual, p_start_date: d2, p_end_date: d2, p_reason: 'x' }), /Not enough annual leave balance/)
    await admin(`update leave_balances set entitled = 30 where profile_id = $1`, [f.therapistAUser])
    await expectFail(call(f.therapistAUser, 'decide_leave', { p_id: leaveId, p_approve: true }), /Only the branch manager or owner/)
    await expectFail(call(f.manager, 'decide_leave', { p_id: leaveId, p_approve: false }), /reason for rejecting/)
  })

  it('approval updates availability and balance, and NEVER cancels the customer booking', async () => {
    const r = await call<any>(f.manager, 'decide_leave', { p_id: leaveId, p_approve: true, p_note: 'ok' })
    expect(r).toMatchObject({ status: 'approved', conflicts: 1 })

    const [a] = await admin(`select status from appointments where id = $1`, [apptId])
    expect(a.status).toBe('confirmed') // still there, flagged for reassignment
    const list = await rows<any>(f.manager, 'list_appointments',
      { p_from: await f.at(20, '00:00'), p_to: await f.at(21, '00:00'), p_branch_id: f.branch })
    expect(list.find((x: any) => x.id === apptId).therapist_on_leave).toBe(true)

    const [bal] = await admin(`select used::float8 used from leave_balances where profile_id = $1 and leave_type_id = $2
                               and year = extract(year from $3::date)`, [f.therapistAUser, f.annual, day])
    expect(bal.used).toBe(1)
    const [n] = await admin(`select count(*)::int c from notifications where user_id = $1 and kind = 'leave_decision'`, [f.therapistAUser])
    expect(n.c).toBe(1)

    // new bookings for that therapist that day are refused, auto-assign skips them
    await expectFail(book(f.receptionist, { p_starts_at: await f.at(20, '15:00'), p_therapist_id: f.therapistA }), /approved leave/)
    const auto = await book(f.receptionist, { p_starts_at: await f.at(20, '15:00') })
    expect(auto.therapist_id).toBe(f.therapistB)

    // the manager reassigns the affected booking to a colleague
    await call(f.manager, 'reschedule_appointment', { p_id: apptId, p_starts_at: await f.at(20, '09:00'), p_therapist_id: f.therapistB })
    const list2 = await rows<any>(f.manager, 'list_appointments',
      { p_from: await f.at(20, '00:00'), p_to: await f.at(21, '00:00'), p_branch_id: f.branch })
    expect(list2.some((x: any) => x.therapist_on_leave)).toBe(false)
  })

  it('leave covering today shows the therapist as On Leave on the live board', async () => {
    const today = (await admin(`select (now() at time zone $1)::date::text d`, [f.tz]))[0].d
    const id = await call<string>(f.therapistBUser, 'request_leave',
      { p_leave_type_id: f.annual, p_start_date: today, p_end_date: today, p_reason: 'Sick child' })
    let board = await call<any[]>(f.receptionist, 'therapist_status_board', {})
    expect(board.find((t) => t.id === f.therapistB).status).not.toBe('on_leave')
    await call(f.manager, 'decide_leave', { p_id: id, p_approve: true })
    board = await call<any[]>(f.receptionist, 'therapist_status_board', {})
    expect(board.find((t) => t.id === f.therapistB).status).toBe('on_leave')
    await admin(`update leave_requests set status = 'cancelled' where id = $1`, [id]) // free B again for later tests
  })
})

// ---------------------------------------------------------------------------
describe('end to end: booking → check-in → session → stock → records', () => {
  let id: string

  it('walk-in is booked, checked in, started and completed', async () => {
    const [{ ts }] = await admin<{ ts: string }>(`select (now() + interval '2 min')::text ts`)
    const r = await book(f.receptionist, { p_starts_at: ts, p_therapist_id: f.therapistA, p_room_id: f.room1, p_source: 'walk_in' })
    id = r.id

    await expectFail(call(f.therapistAUser, 'start_session', { p_id: id }), /check the customer in first/)
    await expectFail(call(f.therapistAUser, 'appointment_check_in', { p_id: id }), /front-desk staff/)
    await call(f.receptionist, 'appointment_check_in', { p_id: id })
    const [n] = await admin(`select count(*)::int c from notifications where user_id = $1 and kind = 'customer_arrived'`, [f.therapistAUser])
    expect(n.c).toBe(1)

    await expectFail(call(f.therapistBUser, 'start_session', { p_id: id }), /assigned therapist/)
    await call(f.therapistAUser, 'attendance_check_in', {})
    await call(f.therapistAUser, 'start_session', { p_id: id })
    let board = await call<any[]>(f.receptionist, 'therapist_status_board', {})
    expect(board.find((t) => t.id === f.therapistA)).toMatchObject({ status: 'in_session' })
    expect(board.find((t) => t.id === f.therapistA).current.room_name).toBe('T Room 1')

    const done = await call<any>(f.therapistAUser, 'complete_session', { p_id: id })
    expect(done.actual_minutes).toBeGreaterThanOrEqual(1)
    expect(done.supplies).toEqual([{ item: 'Test Oil', quantity: 30, unit: 'ml', left: 70 }])
  })

  it('stock went down once, towels were not consumed, room needs cleaning', async () => {
    const stock = await admin(`select i.sku, s.quantity::float8 q from inventory_stock s join inventory_items i on i.id = s.item_id
                               where s.branch_id = $1 order by i.sku`, [f.branch])
    expect(stock).toEqual([{ sku: 'T-OIL', q: 70 }, { sku: 'T-TOWEL', q: 20 }])
    const tx = await admin(`select type, quantity::float8 q, balance_after::float8 b from inventory_transactions where appointment_id = $1`, [id])
    expect(tx).toEqual([{ type: 'consumption', q: -30, b: 70 }])
    const [room] = await admin(`select status from rooms where id = $1`, [f.room1])
    expect(room.status).toBe('cleaning')
  })

  it('completing twice is refused and cannot deduct stock again', async () => {
    await expectFail(call(f.therapistAUser, 'complete_session', { p_id: id }), /not in progress/)
    // even a forced second deduction is stopped by the database
    await expectFail(admin(
      `insert into inventory_transactions(item_id, branch_id, type, quantity, balance_after, appointment_id) values ($1, $2, 'consumption', -30, 40, $3)`,
      [f.oil, f.branch, id]), /inv_tx_one_consumption_per_appt/)
    const [s] = await admin(`select quantity::float8 q from inventory_stock where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
    expect(s.q).toBe(70)
  })

  it('the next session cannot start until the room is confirmed clean', async () => {
    const [{ ts }] = await admin<{ ts: string }>(`select (now() + interval '80 min')::text ts`)
    const r = await book(f.receptionist, { p_starts_at: ts, p_therapist_id: f.therapistA, p_room_id: f.room1, p_source: 'walk_in' })
    await call(f.receptionist, 'appointment_check_in', { p_id: r.id })
    await expectFail(call(f.therapistAUser, 'start_session', { p_id: r.id }), /still marked as being cleaned/)
    await call(f.therapistAUser, 'set_room_status', { p_room_id: f.room1, p_status: 'available' })
    await call(f.therapistAUser, 'start_session', { p_id: r.id })
    await call(f.therapistAUser, 'complete_session', { p_id: r.id })
    await call(f.receptionist, 'set_room_status', { p_room_id: f.room1, p_status: 'available' })
  })

  it('performance figures count completed sessions only', async () => {
    const [{ ts }] = await admin<{ ts: string }>(`select (now() + interval '200 min')::text ts`)
    const cancelled = await book(f.receptionist, { p_starts_at: ts, p_therapist_id: f.therapistA })
    await call(f.receptionist, 'cancel_appointment', { p_id: cancelled.id, p_reason: 'changed mind' })
    const stats = await call<any>(f.therapistAUser, 'my_therapist_stats', {})
    expect(stats.today).toBe(2)
    expect(stats.year).toBe(2)
    const board = await call<any[]>(f.receptionist, 'therapist_status_board', {})
    expect(board.find((t) => t.id === f.therapistA).completed_today).toBe(2)
  })

  it('every step left an audit record', async () => {
    const a = await admin(`select action from audit_logs where entity = 'appointment' and entity_id = $1 order by id`, [id])
    expect(a.map((x) => x.action)).toEqual(['appointment.book', 'appointment.check_in', 'session.start', 'session.complete'])
  })
})

// ---------------------------------------------------------------------------
describe('inventory', () => {
  it('manager receives, issues, counts; stock can never go below zero', async () => {
    const mv = (type: string, qty: number, reason?: string) =>
      call<any>(f.manager, 'inventory_move', { p_item_id: f.oil, p_branch_id: f.branch, p_type: type, p_quantity: qty, p_reason: reason ?? null })
    const [{ q: start }] = await admin(`select quantity::float8 q from inventory_stock where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
    expect(Number((await mv('receive', 500)).quantity)).toBe(start + 500)
    expect(Number((await mv('issue', 100)).quantity)).toBe(start + 400)
    await expectFail(mv('issue', 99999), /Only .* in stock/)
    await expectFail(mv('adjust', 40), /give a reason/)
    expect(Number((await mv('adjust', 60, 'Stock count')).quantity)).toBe(60)
    await expectFail(mv('damaged', 5), /give a reason/)
    expect(Number((await mv('damaged', 5, 'Bottle broke')).quantity)).toBe(55)
  })

  it('reaching the minimum level alerts the manager', async () => {
    const before = (await admin(`select count(*)::int c from notifications where user_id = $1 and kind = 'low_stock'`, [f.manager]))[0].c
    await call(f.manager, 'inventory_move', { p_item_id: f.oil, p_branch_id: f.branch, p_type: 'issue', p_quantity: 10, p_reason: null })
    const after = (await admin(`select count(*)::int c from notifications where user_id = $1 and kind = 'low_stock'`, [f.manager]))[0].c
    expect(after).toBe(before + 1) // 55 → 45, minimum is 50
  })

  it('only managers / owner move stock; transfers keep both branches in balance', async () => {
    await expectFail(call(f.receptionist, 'inventory_move',
      { p_item_id: f.oil, p_branch_id: f.branch, p_type: 'receive', p_quantity: 5, p_reason: null }), /Only the branch manager or owner/)
    await expectFail(call(f.manager, 'inventory_transfer',
      { p_item_id: f.oil, p_from_branch: f.otherBranch, p_to_branch: f.branch, p_quantity: 5 }), /sending branch/)
    await call(f.manager, 'inventory_transfer', { p_item_id: f.oil, p_from_branch: f.branch, p_to_branch: f.otherBranch, p_quantity: 20 })
    const s = await admin(`select branch_id, quantity::float8 q from inventory_stock where item_id = $1`, [f.oil])
    expect(s.find((x) => x.branch_id === f.branch).q).toBe(25)
    expect(s.find((x) => x.branch_id === f.otherBranch).q).toBe(20)
  })

  it('therapist supply request → manager approval issues the stock', async () => {
    const id = await call<string>(f.therapistAUser, 'submit_stock_request', { p_kind: 'supply', p_item_id: f.oil, p_quantity: 15, p_note: 'Room 1' })
    await expectFail(call(f.therapistAUser, 'decide_stock_request', { p_id: id, p_approve: true }), /Only the branch manager or owner/)
    await call(f.manager, 'decide_stock_request', { p_id: id, p_approve: true })
    const [s] = await admin(`select quantity::float8 q from inventory_stock where item_id = $1 and branch_id = $2`, [f.oil, f.branch])
    expect(s.q).toBe(10)
    await expectFail(call(f.therapistAUser, 'submit_stock_request', { p_kind: 'damage', p_note: ' ' }), /describe/)
  })
})

// ---------------------------------------------------------------------------
describe('security: what each account can see and change', () => {
  it('a visitor who is not signed in sees nothing', async () => {
    for (const t of ['appointments', 'customers', 'profiles', 'services', 'inventory_stock', 'settings']) {
      await expectFail(as(null, `select * from ${t} limit 1`), /permission denied/)
    }
  })

  it('a therapist sees only their own appointments and no customer contact details', async () => {
    const direct = await as(f.therapistAUser, `select distinct therapist_id from appointments`)
    expect(direct.map((r) => r.therapist_id)).toEqual([f.therapistA])
    const list = await rows<any>(f.therapistAUser, 'list_appointments', { p_from: '2000-01-01', p_to: '2100-01-01' })
    expect(list.length).toBeGreaterThan(0)
    expect(list.every((a: any) => a.therapist_id === f.therapistA && a.customer_phone === null)).toBe(true)
    expect(await as(f.therapistAUser, `select * from customers`)).toHaveLength(0)
    expect(await as(f.therapistAUser, `select * from leave_requests where profile_id <> $1`, [f.therapistAUser])).toHaveLength(0)
    expect(await as(f.therapistAUser, `select * from audit_logs`)).toHaveLength(0)
  })

  it('a customer sees only their own bookings and record', async () => {
    const mine = await as(f.customerUser, `select distinct customer_id from appointments`)
    expect(mine.map((r) => r.customer_id)).toEqual([f.customer])
    expect(await as(f.customerUser, `select id from customers`)).toEqual([{ id: f.customer }])
    expect(await as(f.customerUser, `select * from inventory_stock`)).toHaveLength(0)
    expect(await as(f.customerUser, `select * from profiles where id <> $1`, [f.customerUser])).toHaveLength(0)
    await expectFail(call(f.customerUser, 'therapist_status_board', {}), /Not allowed/)
  })

  it('front desk is limited to its own branch', async () => {
    const b = await as(f.receptionist, `select distinct branch_id from appointments`)
    expect(b.map((r) => r.branch_id)).toEqual([f.branch])
    const board = await call<any[]>(f.receptionist, 'therapist_status_board', { p_branch_id: f.otherBranch })
    expect(board.every((t) => t.branch_id === f.branch)).toBe(true)
  })

  it('nobody can promote themselves or edit records directly', async () => {
    await expectFail(as(f.customerUser, `update profiles set role = 'owner' where id = $1`, [f.customerUser]), /permission denied/)
    await expectFail(as(f.therapistAUser, `update appointments set status = 'completed'`), /permission denied/)
    await expectFail(as(f.receptionist, `insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until, price)
       values ($1, $2, $3, $4, $5, now(), now() + interval '1 hour', now() + interval '1 hour', 1)`,
      [f.branch, f.walkIn, f.swedish, f.therapistA, f.room1]), /permission denied/)
    await expectFail(as(f.manager, `update inventory_stock set quantity = 999999 where branch_id = $1`, [f.branch]), /permission denied/)
    // these are allowed as statements but the row rules make them change nothing
    await as(f.therapistAUser, `update leave_balances set entitled = 365`)
    expect((await admin(`select count(*)::int c from leave_balances where entitled = 365`))[0].c).toBe(0)
    // a therapist cannot change commission settings: the update matches no rows
    await as(f.therapistAUser, `update services set commission_value = 90 where id = $1`, [f.swedish])
    const [s] = await admin(`select commission_value::float8 v from services where id = $1`, [f.swedish])
    expect(s.v).toBe(10)
    await expectFail(call(f.manager, 'admin_set_role', { p_profile_id: f.manager, p_role: 'owner' }), /Only the owner/)
    await expectFail(call(f.manager, 'set_setting', { p_key: 'cancellation_hours', p_value: 0 }), /Only the owner/)
  })

  it('internal helper functions cannot be called from the app', async () => {
    await expectFail(as(f.receptionist, `select _stock_change($1, $2, 'receive', 1000)`, [f.oil, f.branch]), /permission denied/)
    await expectFail(as(f.customerUser, `select _demo_generate_day(current_date)`), /permission denied/)
  })

  it('a new sign-up is always a customer, whatever the browser sends', async () => {
    await admin(`insert into auth.users(id, email, raw_user_meta_data) values (gen_random_uuid(), 'sneaky@test.local',
                 '{"full_name":"Sneaky","role":"owner"}')`)
    const [p] = await admin(`select role from profiles where email = 'sneaky@test.local'`)
    expect(p.role).toBe('customer')
  })

  it('the owner can promote a registered person to therapist with a default schedule', async () => {
    const [p] = await admin(`select id from profiles where email = 'sneaky@test.local'`)
    await call(f.owner, 'admin_set_role', { p_profile_id: p.id, p_role: 'therapist', p_branch_id: f.otherBranch })
    const [t] = await admin(`select t.id, (select count(*)::int from therapist_schedules s where s.therapist_id = t.id) days
                             from therapists t where t.profile_id = $1`, [p.id])
    expect(t.days).toBe(6)
    expect(await admin(`select 1 from customers where profile_id = $1`, [p.id])).toHaveLength(0)
  })
})
