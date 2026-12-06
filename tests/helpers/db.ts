// Test database: the REAL migrations + seed, loaded into an in-memory Postgres
// (PGlite), so `npm test` needs no server, no Docker and no Supabase account.
import { PGlite } from '@electric-sql/pglite'
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist'
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto'
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'

const root = path.resolve(__dirname, '../..')
export let db: PGlite

export async function setupDb(withSeed = true) {
  db = new PGlite({ extensions: { btree_gist, pgcrypto } })
  await db.exec(fs.readFileSync(path.join(root, 'tests/helpers/supabase_stub.sql'), 'utf8'))
  await db.exec('set search_path = public, extensions')
  const dir = path.join(root, 'supabase/migrations')
  for (const f of fs.readdirSync(dir).sort()) await db.exec(fs.readFileSync(path.join(dir, f), 'utf8'))
  if (withSeed) await db.exec(fs.readFileSync(path.join(root, 'supabase/seed.sql'), 'utf8'))
  return db
}

/** Run SQL as the database owner (bypasses the security rules) — for fixtures and checks. */
export async function admin<T = any>(sql: string, params: any[] = []): Promise<T[]> {
  return (await db.query<T>(sql, params)).rows
}

/** Run SQL exactly as a signed-in app user would (or as a visitor when uid is null). */
export async function as<T = any>(uid: string | null, sql: string, params: any[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
    return (await tx.query<T>(sql, params)).rows
  })
}

function argList(args: Record<string, unknown>) {
  const keys = Object.keys(args)
  return { sql: keys.map((k, i) => `${k} => $${i + 1}`).join(', '), params: keys.map((k) => args[k]) }
}

/** Call a function that returns one value (like supabase.rpc). */
export async function call<T = any>(uid: string | null, fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const a = argList(args)
  const rows = await as<{ r: T }>(uid, `select public.${fn}(${a.sql}) as r`, a.params)
  return rows[0]?.r
}

/** Call a function that returns rows. */
export async function rows<T = any>(uid: string | null, fn: string, args: Record<string, unknown> = {}): Promise<T[]> {
  const a = argList(args)
  return as<T>(uid, `select * from public.${fn}(${a.sql})`, a.params)
}

/** Create a login. Like a real sign-up, the person starts as a customer. */
export async function mkUser(email: string, name: string): Promise<string> {
  const id = randomUUID()
  await admin(
    `insert into auth.users(id, email, raw_user_meta_data) values ($1, $2, jsonb_build_object('full_name', $3::text))`,
    [id, email, name],
  )
  return id
}

export async function expectFail(p: Promise<unknown>, pattern: RegExp) {
  let msg = ''
  try {
    await p
  } catch (e: any) {
    msg = String(e?.message ?? e)
  }
  if (!msg) throw new Error(`Expected a failure matching ${pattern}, but the call succeeded`)
  if (!pattern.test(msg)) throw new Error(`Expected failure matching ${pattern}, got: ${msg}`)
}

/**
 * A small private branch for rule tests. Its time zone is chosen so that "now"
 * is always between 08:00 and 09:00 there, which keeps the tests independent of the hour
 * of day they are run at.
 */
export interface Fixture {
  tz: string; branch: string; otherBranch: string
  owner: string; manager: string; receptionist: string; otherReceptionist: string
  therapistAUser: string; therapistBUser: string; therapistA: string; therapistB: string
  customerUser: string; customer: string; walkIn: string
  room1: string; room2: string; roomCouple: string
  swedish: string; thai: string; couple: string
  oil: string; towel: string; annual: string
  /** timestamp `days` from today at hh:mm branch time */
  at: (days: number, hhmm: string) => Promise<string>
}

export async function makeFixture(): Promise<Fixture> {
  const h = new Date().getUTCHours()
  const off = ((((8 - h + 12) % 24) + 24) % 24) - 12 // local hour ≈ 8
  const tz = off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`

  const [{ id: branch }] = await admin(
    `insert into branches(code, name, timezone, open_time, close_time) values ('TST', 'Test Branch', $1, '06:00', '23:00') returning id`, [tz])
  const [{ id: otherBranch }] = await admin(
    `insert into branches(code, name, timezone, open_time, close_time) values ('TS2', 'Other Test Branch', $1, '06:00', '23:00') returning id`, [tz])

  const owner = await mkUser('t-owner@test.local', 'Test Owner')
  const manager = await mkUser('t-manager@test.local', 'Test Manager')
  const receptionist = await mkUser('t-reception@test.local', 'Test Reception')
  const otherReceptionist = await mkUser('t-reception2@test.local', 'Other Reception')
  const therapistAUser = await mkUser('t-ther-a@test.local', 'Therapist A')
  const therapistBUser = await mkUser('t-ther-b@test.local', 'Therapist B')
  const customerUser = await mkUser('t-customer@test.local', 'Test Customer')

  await admin(`delete from customers where profile_id = any($1::uuid[])`,
    [[owner, manager, receptionist, otherReceptionist, therapistAUser, therapistBUser]])
  await admin(`update profiles set role = 'owner' where id = $1`, [owner])
  await admin(`update profiles set role = 'manager', branch_id = $2 where id = $1`, [manager, branch])
  await admin(`update profiles set role = 'receptionist', branch_id = $2 where id = $1`, [receptionist, branch])
  await admin(`update profiles set role = 'receptionist', branch_id = $2 where id = $1`, [otherReceptionist, otherBranch])
  await admin(`update profiles set role = 'therapist', branch_id = $2 where id = any($1::uuid[])`, [[therapistAUser, therapistBUser], branch])

  const mkTher = async (uid: string, code: string, name: string, specs: string) => {
    const [{ id }] = await admin(
      `insert into therapists(profile_id, branch_id, employee_code, display_name, specializations)
       values ($1, $2, $3, $4, $5::text[]) returning id`, [uid, branch, code, name, specs])
    // works every day 07:00–20:00, break 16:00–17:00
    await admin(
      `insert into therapist_schedules(therapist_id, weekday, start_time, end_time, break_start, break_end)
       select $1, d, '07:00', '20:00', '16:00', '17:00' from generate_series(0, 6) d`, [id])
    return id as string
  }
  const therapistA = await mkTher(therapistAUser, 'T-A', 'Therapist A', '{swedish,thai}')
  const therapistB = await mkTher(therapistBUser, 'T-B', 'Therapist B', '{swedish}')

  const [{ id: customer }] = await admin(`select id from customers where profile_id = $1`, [customerUser])
  const [{ id: walkIn }] = await admin(`insert into customers(full_name, phone) values ('Walk In Guest', '050 000 0000') returning id`)

  const mkRoom = async (name: string, type: string) =>
    (await admin(`insert into rooms(branch_id, name, room_type) values ($1, $2, $3) returning id`, [branch, name, type]))[0].id as string
  const room1 = await mkRoom('T Room 1', 'single')
  const room2 = await mkRoom('T Room 2', 'single')
  const roomCouple = await mkRoom('T Room 3', 'couple')

  const mkSvc = async (name: string, spec: string | null, rooms: string, n: number) =>
    (await admin(
      `insert into services(name, duration_min, price, required_specialization, allowed_room_types, therapists_required, buffer_min)
       values ($1, 60, 200, $2, $3::text[], $4, 15) returning id`, [name, spec, rooms, n]))[0].id as string
  const swedish = await mkSvc('Test Swedish 60', 'swedish', '{single}', 1)
  const thai = await mkSvc('Test Thai 60', 'thai', '{thai}', 1) // this branch has no thai room
  const couple = await mkSvc('Test Couples 60', 'swedish', '{couple}', 2)

  const mkItem = async (sku: string, name: string, unit: string, reusable: boolean, qty: number, min: number) => {
    const [{ id }] = await admin(
      `insert into inventory_items(sku, name, category, unit, is_reusable) values ($1, $2, 'Test', $3, $4) returning id`,
      [sku, name, unit, reusable])
    await admin(`insert into inventory_stock(item_id, branch_id, quantity, min_level) values ($1, $2, $3, $4)`, [id, branch, qty, min])
    return id as string
  }
  const oil = await mkItem('T-OIL', 'Test Oil', 'ml', false, 100, 50)
  const towel = await mkItem('T-TOWEL', 'Test Towel', 'piece', true, 20, 5)
  await admin(`insert into service_supplies(service_id, item_id, quantity) values ($1, $2, 30), ($1, $3, 2), ($4, $2, 30)`,
    [swedish, oil, towel, couple])

  const [{ id: annual }] = await admin(`select id from leave_types where code = 'annual'`)

  const at = async (days: number, hhmm: string) =>
    (await admin<{ ts: string }>(
      `select ((((now() at time zone $1)::date + $2::int)::timestamp + $3::time) at time zone $1)::text as ts`, [tz, days, hhmm]))[0].ts

  return {
    tz, branch, otherBranch, owner, manager, receptionist, otherReceptionist,
    therapistAUser, therapistBUser, therapistA, therapistB, customerUser, customer, walkIn,
    room1, room2, roomCouple, swedish, thai, couple, oil, towel, annual, at,
  }
}
