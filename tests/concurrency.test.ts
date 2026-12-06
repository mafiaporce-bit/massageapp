// Race test: many people press "Book" for the same slot at the same moment.
// Needs a real multi-connection Postgres, so it only runs when TEST_DATABASE_URL
// points at a database prepared with scripts/db-local.sh. Otherwise it is skipped
// (the in-memory test database has a single connection and cannot race).
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import pg from 'pg'
import { randomUUID } from 'node:crypto'

const url = process.env.TEST_DATABASE_URL
const d = url ? describe : describe.skip

d('simultaneous bookings (real Postgres)', () => {
  let pool: pg.Pool
  const ids: Record<string, string> = {}
  const N = 12
  const users: string[] = []

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url, max: N + 2, options: '-c search_path=public,extensions' })
    const q = async (sql: string, p: any[] = []) => (await pool.query(sql, p)).rows
    const code = 'R' + randomUUID().slice(0, 6)
    ids.branch = (await q(`insert into branches(code, name, timezone, open_time, close_time) values ($1, $1, 'UTC', '00:00', '23:59') returning id`, [code]))[0].id
    for (let i = 0; i < N; i++) {
      const id = randomUUID()
      await q(`insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, '{"full_name":"Race Desk"}')`, [id, `${code}-${i}@race.local`])
      await q(`delete from customers where profile_id = $1`, [id])
      await q(`update profiles set role = 'receptionist', branch_id = $2 where id = $1`, [id, ids.branch])
      users.push(id)
    }
    const tu = randomUUID()
    await q(`insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, '{"full_name":"Race Therapist"}')`, [tu, `${code}-t@race.local`])
    await q(`delete from customers where profile_id = $1`, [tu])
    await q(`update profiles set role = 'therapist', branch_id = $2 where id = $1`, [tu, ids.branch])
    ids.therapist = (await q(`insert into therapists(profile_id, branch_id, employee_code, display_name, specializations) values ($1, $2, $3, 'Race Therapist', '{swedish}') returning id`, [tu, ids.branch, code]))[0].id
    await q(`insert into therapist_schedules(therapist_id, weekday, start_time, end_time) select $1, g, '00:00', '23:59' from generate_series(0, 6) g`, [ids.therapist])
    ids.room1 = (await q(`insert into rooms(branch_id, name, room_type) values ($1, 'A', 'single') returning id`, [ids.branch]))[0].id
    ids.room2 = (await q(`insert into rooms(branch_id, name, room_type) values ($1, 'B', 'single') returning id`, [ids.branch]))[0].id
    ids.service = (await q(`insert into services(name, duration_min, price, required_specialization) values ($1, 60, 100, 'swedish') returning id`, ['Race ' + code]))[0].id
    ids.customer = (await q(`insert into customers(full_name) values ('Race Guest') returning id`))[0].id
    ids.slot = (await q(`select ((current_date + 3)::timestamp + time '10:00')::timestamptz::text t`))[0].t
  })
  afterAll(async () => { await pool?.end() })

  const asUser = async (uid: string, sql: string, params: any[]) => {
    const c = await pool.connect()
    try {
      await c.query('begin')
      await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid])
      await c.query('set local role authenticated')
      const r = await c.query(sql, params)
      await c.query('commit')
      return r.rows
    } catch (e) {
      await c.query('rollback')
      throw e
    } finally {
      c.release()
    }
  }

  it(`${N} receptionists book the same therapist and slot at once → exactly one gets it`, async () => {
    const results = await Promise.allSettled(users.map((u) =>
      asUser(u, `select book_appointment(p_branch_id => $1, p_customer_id => $2, p_service_id => $3, p_starts_at => $4, p_therapist_id => $5)`,
        [ids.branch, ids.customer, ids.service, ids.slot, ids.therapist])))
    const ok = results.filter((r) => r.status === 'fulfilled')
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]
    expect(ok).toHaveLength(1)
    expect(failed).toHaveLength(N - 1)
    for (const r of failed) expect(String(r.reason.message)).toMatch(/already has an appointment|just taken/)
    const n = (await pool.query(`select count(*)::int c from appointments where therapist_id = $1 and status = 'confirmed'`, [ids.therapist])).rows[0].c
    expect(n).toBe(1)
  })

  it('even raw inserts racing past every check are stopped by the table constraint', async () => {
    const slot2 = (await pool.query(`select ($1::timestamptz + interval '1 day')::text t`, [ids.slot])).rows[0].t
    const results = await Promise.allSettled(Array.from({ length: N }, (_, i) =>
      pool.query(`insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until, price)
                  values ($1, $2, $3, $4, $5, $6::timestamptz, $6::timestamptz + interval '60 min', $6::timestamptz + interval '75 min', 100)`,
        [ids.branch, ids.customer, ids.service, ids.therapist, i % 2 ? ids.room1 : ids.room2, slot2])))
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
  })
})
