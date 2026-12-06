// =====================================================================
// ON-DEVICE MODE (no Supabase needed)
//
// When no Supabase project is configured, the app runs the REAL database
// code (supabase/migrations + demo data) inside the browser with PGlite
// (Postgres compiled to WebAssembly), saved in this browser's storage.
// This file answers the same web requests Supabase would (sign-in and the
// data API), so the rest of the app does not know the difference.
// Every request still runs as the signed-in user with Row Level Security.
//
// Limits: data lives on this one device/browser; no email sign-up checks.
// Connect Supabase (.env) for real multi-user use.
// =====================================================================
import { PGliteWorker } from '@electric-sql/pglite/worker'
import type { Transaction } from '@electric-sql/pglite'
import authStub from '../../supabase/local/00_auth_stub.sql?raw'
import localFiles from '../../supabase/local/10_local_files.sql?raw'
import seed from '../../supabase/seed.sql?raw'
import { announceChange, setLocalStatus } from './status'

const MIGRATIONS = Object.entries(import.meta.glob('../../supabase/migrations/*.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([, sql]) => sql)
const GRANTS = MIGRATIONS[MIGRATIONS.length - 1]

/** Demo password, read from the demo data so there is only one place to change it. */
export const DEMO_PASSWORD = /v_pw constant text := '([^']+)'/.exec(seed)?.[1] ?? ''

// a fingerprint of all database code: when it changes (new app version), the demo database is rebuilt
function hash(s: string) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
const VERSION = hash(authStub + MIGRATIONS.join('\n') + localFiles + seed)

// numbers as numbers, dates as 'YYYY-MM-DD' (like the real Supabase API)
const PARSERS = { 1700: Number, 20: Number, 1082: (v: string) => v }
type Q = { query: <T = any>(sql: string, params?: unknown[], opts?: object) => Promise<{ rows: T[] }> }
const run = async <T = any>(q: Q, sql: string, params: unknown[] = []) => (await q.query<T>(sql, params, { parsers: PARSERS })).rows

// ---------------------------------------------------------------------
// Opening and building the database
// ---------------------------------------------------------------------
let dbPromise: Promise<PGliteWorker> | null = null
export function start() { return (dbPromise ??= open()) }

async function open(): Promise<PGliteWorker> {
  try {
    setLocalStatus({ phase: 'starting', message: 'Opening the database on this device…' })
    const db = await PGliteWorker.create(
      new Worker(new URL('./pglite.worker.ts', import.meta.url), { type: 'module' }),
      { dataDir: storageDir(), relaxedDurability: true },
    )
    const build = () => ensureSchema(db)
    if (navigator.locks) await navigator.locks.request('spa-local-setup', build)   // one tab builds, others wait
    else await build()
    setLocalStatus({ phase: 'ready', message: 'Ready' })
    return db
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    setLocalStatus({ phase: 'error', message: `The on-device database could not start: ${msg}. Try another browser, or turn off private browsing.` })
    throw e
  }
}

/** Browser storage for the on-device database (IndexedDB works in every browser, iPhone included). */
const storageDir = () => 'idb://spa-manager'

async function ensureSchema(db: PGliteWorker, force = false) {
  if (!force) {
    const [{ has }] = await run(db, `select to_regclass('public._local_meta') is not null as has`)
    if (has) {
      const [m] = await run(db, `select version from public._local_meta limit 1`)
      if (m?.version === VERSION) return
    }
  }
  setLocalStatus({ phase: 'building', message: 'Setting up the demo database on this device. First time only, about 10–30 seconds…' })
  await db.exec(`drop schema if exists public cascade; drop schema if exists auth cascade; drop schema if exists extensions cascade; create schema public;`)
  await db.exec(authStub)
  await db.exec('set search_path to public, extensions')
  for (const sql of MIGRATIONS) await db.exec(sql)
  await db.exec(localFiles)
  await db.exec(GRANTS)                       // permissions for the functions above too
  setLocalStatus({ phase: 'building', message: 'Loading the demo spa: branches, therapists, bookings and stock…' })
  await db.exec(seed)
  await db.exec(`create table public._local_meta (version text not null); insert into public._local_meta values ('${VERSION}');`)
  await db.syncToFs()
}

/** Settings → "Reset demo data": wipe this device's database and load fresh demo data. */
export async function resetLocalDatabase() {
  const db = await start()
  const go = () => ensureSchema(db, true)
  if (navigator.locks) await navigator.locks.request('spa-local-setup', go)
  else await go()
  setLocalStatus({ phase: 'ready', message: 'Ready' })
  announceChange()
}

// ---------------------------------------------------------------------
// Sign-in tokens (signed with a secret kept on this device)
// ---------------------------------------------------------------------
const enc = new TextEncoder()
const b64url = (b: ArrayBuffer | Uint8Array | string) => {
  const bytes = typeof b === 'string' ? enc.encode(b) : b instanceof Uint8Array ? b : new Uint8Array(b)
  let s = ''
  bytes.forEach((x) => (s += String.fromCharCode(x)))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64url = (s: string) => decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))
let keyPromise: Promise<CryptoKey> | null = null
function hmacKey() {
  return (keyPromise ??= (async () => {
    let secret: string | null = null
    try { secret = localStorage.getItem('spa-local-secret') } catch { /* ignore */ }
    if (!secret) {
      secret = b64url(crypto.getRandomValues(new Uint8Array(32)))
      try { localStorage.setItem('spa-local-secret', secret) } catch { /* ignore */ }
    }
    return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  })())
}
const sign = async (data: string) => b64url(await crypto.subtle.sign('HMAC', await hmacKey(), enc.encode(data)))

interface AuthUser { id: string; email: string; raw_user_meta_data: Record<string, unknown> | null }
async function makeSession(u: AuthUser) {
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64url(JSON.stringify({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 }))}`
  const user = { id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, app_metadata: { provider: 'email' }, user_metadata: u.raw_user_meta_data ?? {}, created_at: new Date().toISOString() }
  return {
    access_token: `${body}.${await sign(body)}`, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600,
    refresh_token: `${b64url(u.id)}.${await sign('refresh:' + u.id)}`, user,
  }
}
async function userFromToken(req: Request): Promise<string | null> {
  const t = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  const [h, p, s] = t.split('.')
  if (!h || !p || !s || (await sign(`${h}.${p}`)) !== s) return null
  try {
    const c = JSON.parse(fromB64url(p))
    return c.exp > Date.now() / 1000 ? c.sub : null
  } catch { return null }
}

// ---------------------------------------------------------------------
// Request handling
// ---------------------------------------------------------------------
class HttpError extends Error { constructor(public status: number, message: string) { super(message) } }
const json = (status: number, body?: unknown, headers: Record<string, string> = {}) =>
  new Response(status === 204 || body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

/** Same contract as fetch(): supabase-js calls this instead of the network. */
export async function handle(req: Request): Promise<Response> {
  const url = new URL(req.url)
  try {
    const db = await start()
    if (url.pathname.startsWith('/auth/v1/')) return await auth(db, req, url)
    if (url.pathname.startsWith('/rest/v1/')) return await rest(db, req, url)
    return json(404, { message: 'Not available on this device' })
  } catch (e: any) {
    const status = e instanceof HttpError ? e.status : e?.code === '42501' ? 403 : 400
    return json(status, { message: e?.message ?? String(e), code: e?.code ?? null, details: e?.detail ?? null, hint: e?.hint ?? null })
  }
}

async function readJson(req: Request): Promise<any> {
  const t = await req.text()
  try { return t ? JSON.parse(t) : {} } catch { return {} }
}

async function auth(db: PGliteWorker, req: Request, url: URL) {
  const path = url.pathname.replace('/auth/v1', '')
  const grant = url.searchParams.get('grant_type')
  const body = req.method === 'POST' ? await readJson(req) : {}
  if (path === '/token' && grant === 'password') {
    const r = await run<AuthUser>(db,
      `select id, email, raw_user_meta_data from auth.users where lower(email) = lower($1) and encrypted_password = extensions.crypt($2, encrypted_password)`,
      [String(body.email ?? ''), String(body.password ?? '')])
    if (!r[0]) return json(400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' })
    return json(200, await makeSession(r[0]))
  }
  if (path === '/token' && grant === 'refresh_token') {
    const [idPart, sig] = String(body.refresh_token ?? '').split('.')
    let id = ''
    try { id = fromB64url(idPart || '') } catch { /* invalid */ }
    if (!id || (await sign('refresh:' + id)) !== sig) return json(400, { error: 'invalid_grant', msg: 'Invalid Refresh Token' })
    const r = await run<AuthUser>(db, `select id, email, raw_user_meta_data from auth.users where id = $1`, [id])
    return r[0] ? json(200, await makeSession(r[0])) : json(400, { error: 'invalid_grant', msg: 'User not found' })
  }
  if (path === '/signup') {
    const email = String(body.email ?? '').trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(422, { msg: 'Enter a valid email address' })
    if (String(body.password ?? '').length < 8) return json(422, { msg: 'Choose a password with at least 8 characters' })
    if ((await run(db, `select 1 from auth.users where lower(email) = lower($1)`, [email]))[0]) return json(422, { msg: 'An account with this email already exists' })
    const r = await run<AuthUser>(db,
      `insert into auth.users(id, email, encrypted_password, raw_user_meta_data, email_confirmed_at, created_at, updated_at)
       values (gen_random_uuid(), $1, extensions.crypt($2, extensions.gen_salt('bf')), $3::text::jsonb, now(), now(), now())
       returning id, email, raw_user_meta_data`,
      [email, String(body.password), JSON.stringify(body.data ?? {})])
    await saved(db)
    return json(200, await makeSession(r[0]))
  }
  if (path === '/user') {
    const uid = await userFromToken(req)
    if (!uid) return json(401, { msg: 'invalid JWT' })
    const r = await run<AuthUser>(db, `select id, email, raw_user_meta_data from auth.users where id = $1`, [uid])
    return r[0] ? json(200, (await makeSession(r[0])).user) : json(401, { msg: 'User not found' })
  }
  if (path === '/logout') return json(204)
  return json(404, { msg: 'Not available on this device' })
}

/**
 * Reads skip the slow save-to-disk step (relaxed durability), so after every
 * write we wait until it is safely stored before answering. A refresh or a
 * closed tab right after an action never loses it.
 */
async function saved(db: PGliteWorker) {
  await db.syncToFs()
  announceChange()
}

/** Run as the signed-in user (or as a visitor), with the security rules on. Returns rows and whether anything was written. */
async function asUser<T>(db: PGliteWorker, uid: string | null, fn: (tx: Transaction) => Promise<T>): Promise<{ result: T; wrote: boolean }> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
    await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`)
    const result = await fn(tx)
    await tx.exec('reset role')
    const [{ wrote }] = await run<{ wrote: boolean }>(tx, `select pg_current_xact_id_if_assigned() is not null as wrote`)
    return { result, wrote }
  })
}

const ident = (s: string) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw new HttpError(400, `bad name: ${s}`)
  return `"${s}"`
}
function splitTop(s: string) {
  const out: string[] = []; let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}

const fkCache = new Map<string, string | null>()
async function fkColumn(q: Q, table: string, other: string) {
  const key = `${table}>${other}`
  if (!fkCache.has(key)) {
    const r = await run(q,
      `select a.attname from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
       where k.contype = 'f' and k.conrelid = ('public.' || $1)::regclass and k.confrelid = ('public.' || $2)::regclass limit 1`, [table, other])
    fkCache.set(key, r[0]?.attname ?? null)
  }
  return fkCache.get(key)!
}

function condition(col: string, expr: string, params: unknown[]) {
  const i = expr.indexOf('.')
  const op = expr.slice(0, i), val = expr.slice(i + 1)
  const push = (v: unknown) => { params.push(v); return `$${params.length}` }
  switch (op) {
    case 'eq': return `${col} = ${push(val)}`
    case 'neq': return `${col} <> ${push(val)}`
    case 'gt': return `${col} > ${push(val)}`
    case 'gte': return `${col} >= ${push(val)}`
    case 'lt': return `${col} < ${push(val)}`
    case 'lte': return `${col} <= ${push(val)}`
    case 'ilike': return `${col}::text ilike ${push(val.replace(/\*/g, '%'))}`
    case 'like': return `${col}::text like ${push(val.replace(/\*/g, '%'))}`
    case 'is': return `${col} is ${val === 'null' ? 'null' : val === 'true' ? 'true' : 'false'}`
    case 'in': return `${col}::text = any(${push(val.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/^"|"$/g, '')))}::text[])`
    default: throw new HttpError(400, `unsupported filter: ${op}`)
  }
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'])

async function buildSelect(q: Q, table: string, sp: URLSearchParams, params: unknown[]) {
  const cols = ['to_jsonb(t) as _row'], joins: string[] = [], where: string[] = []
  for (const item of splitTop(sp.get('select') || '*')) {
    const m = item.match(/^(?:(\w+):)?(\w+)(!inner)?\((.*)\)$/)
    if (!m) continue
    const [, alias, other, inner, inside] = m
    const fk = await fkColumn(q, table, other)
    if (!fk) throw new HttpError(400, `no relationship ${table} → ${other}`)
    const list = inside === '*' ? 'e.*' : splitTop(inside).map((x) => `e.${ident(x.trim())}`).join(', ')
    const name = alias || other
    let sub = `select ${list} from public.${ident(other)} e where e.id = t.${ident(fk)}`
    for (const [k, v] of sp) if (k.startsWith(name + '.')) sub += ` and ${condition('e.' + ident(k.slice(name.length + 1)), v, params)}`
    joins.push(`(select to_jsonb(x) from (${sub}) x) as ${ident(name)}`)
    if (inner) where.push(`exists (${sub})`)
  }
  for (const [k, v] of sp) {
    if (RESERVED.has(k) || k.includes('.')) continue
    where.push(condition('t.' + ident(k), v, params))
  }
  if (sp.get('or')) {
    const parts = splitTop(sp.get('or')!.replace(/^\(|\)$/g, '')).map((p) => {
      const i = p.indexOf('.')
      return condition('t.' + ident(p.slice(0, i)), p.slice(i + 1), params)
    })
    where.push(`(${parts.join(' or ')})`)
  }
  return { cols: [...cols, ...joins].join(', '), where: where.length ? ' where ' + where.join(' and ') : '', embeds: joins.length > 0 }
}
// rows come back as {_row: {...}, embed: {...}} → flatten (keeps every column type exactly as JSON)
const flatten = (rows: any[]) => rows.map(({ _row, ...rest }) => ({ ..._row, ...rest }))

const fnCache = new Map<string, { proretset: boolean; ret: string; names: string[]; types: string[] } | null>()
async function fnInfo(db: PGliteWorker, name: string) {
  if (!fnCache.has(name)) {
    const r = await run(db,
      `select p.proretset, p.prorettype::regtype::text as ret, coalesce(p.proargnames, '{}') as names,
              coalesce((select array_agg(t::regtype::text order by o) from unnest(p.proargtypes) with ordinality as x(t, o)), '{}') as types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name])
    fnCache.set(name, r[0] ?? null)
  }
  return fnCache.get(name)!
}

async function rest(db: PGliteWorker, req: Request, url: URL) {
  const uid = await userFromToken(req)
  const seg = url.pathname.replace('/rest/v1/', '').split('/')
  const sp = url.searchParams
  const prefer = req.headers.get('prefer') || ''
  const single = (req.headers.get('accept') || '').includes('vnd.pgrst.object')
  const out = (rows: unknown[], status = 200) => {
    if (!single) return json(status, rows)
    if (rows.length !== 1) return json(406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows` })
    return json(status, rows[0])
  }

  // ---- functions ----
  if (seg[0] === 'rpc') {
    const name = seg[1]
    const info = name.startsWith('_') ? null : await fnInfo(db, name)
    if (!info) return json(404, { code: 'PGRST202', message: `Could not find the function public.${name}` })
    const args = await readJson(req)
    const keys = Object.keys(args)
    const params = keys.map((k) => {
      const t = info.types[info.names.indexOf(k)] ?? ''
      return /json/.test(t) ? JSON.stringify(args[k]) : args[k]
    })
    const call = `public.${ident(name)}(${keys.map((k, i) => {
      const t = info.types[info.names.indexOf(k)] ?? ''
      return `${ident(k)} => $${i + 1}${/json/.test(t) ? `::text::${t}` : ''}`
    }).join(', ')})`
    const { result, wrote } = await asUser(db, uid, (tx) =>
      run(tx, info.proretset ? `select * from ${call}` : `select ${call} as r`, params))
    if (wrote) await saved(db)
    if (info.proretset) return json(200, result)
    return json(200, info.ret === 'void' ? null : (result[0] as any)?.r ?? null)
  }

  const tableName = seg[0]
  const table = ident(tableName)

  // ---- read ----
  if (req.method === 'GET' || req.method === 'HEAD') {
    const { result } = await asUser(db, uid, async (tx) => {
      const params: unknown[] = []
      const { cols, where } = await buildSelect(tx, tableName, sp, params)
      if (req.method === 'HEAD') return { count: (await run(tx, `select count(*)::int as n from public.${table} t${where}`, params))[0].n as number, rows: [] }
      const order = sp.get('order')
        ? ' order by ' + sp.get('order')!.split(',').map((o) => { const [c, dir] = o.split('.'); return `t.${ident(c)} ${dir === 'desc' ? 'desc' : 'asc'}` }).join(', ')
        : ''
      const limit = sp.get('limit') ? ` limit ${Math.max(0, Math.floor(Number(sp.get('limit'))))}` : ''
      return { rows: flatten(await run(tx, `select ${cols} from public.${table} t${where}${order}${limit}`, params)), count: null }
    })
    if (req.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `*/${result.count}` } })
    return out(result.rows)
  }

  // ---- write ----
  const body = await readJson(req)
  const returning = prefer.includes('return=representation')
  const val = (v: unknown) => (v !== null && typeof v === 'object' && !Array.isArray(v) ? JSON.stringify(v) : v)

  if (req.method === 'POST') {
    const rowsIn: Record<string, unknown>[] = Array.isArray(body) ? body : [body]
    const { result } = await asUser(db, uid, async (tx) => {
      const all: unknown[] = []
      for (const row of rowsIn) {
        const keys = Object.keys(row)
        let sql = `insert into public.${table} (${keys.map(ident).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`
        if (prefer.includes('resolution=merge-duplicates')) {
          let conflict = sp.get('on_conflict')
          if (!conflict) {
            conflict = (await run(tx, `select string_agg(a.attname, ',') as c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                                       where i.indrelid = ('public.' || $1)::regclass and i.indisprimary`, [tableName]))[0].c as string
          }
          const ck = conflict.split(',')
          const upd = keys.filter((k) => !ck.includes(k))
          sql += ` on conflict (${ck.map(ident).join(', ')}) ${upd.length ? 'do update set ' + upd.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(', ') : 'do nothing'}`
        }
        all.push(...(await run(tx, `with w as (${sql} returning *) select to_jsonb(w) as j from w`, keys.map((k) => val(row[k])))).map((r: any) => r.j))
      }
      return all
    })
    await saved(db)
    return returning ? out(result, 201) : json(201)
  }

  if (req.method === 'PATCH' || req.method === 'DELETE') {
    const { result } = await asUser(db, uid, async (tx) => {
      const keys = Object.keys(body)
      const params: unknown[] = req.method === 'PATCH' ? keys.map((k) => val(body[k])) : []
      const { where } = await buildSelect(tx, tableName, sp, params)
      const sql = req.method === 'PATCH'
        ? `update public.${table} t set ${keys.map((k, i) => `${ident(k)} = $${i + 1}`).join(', ')}${where} returning t.*`
        : `delete from public.${table} t${where} returning t.*`
      return (await run(tx, `with w as (${sql}) select to_jsonb(w) as j from w`, params)).map((r: any) => r.j)
    })
    await saved(db)
    return returning ? out(result) : json(204)
  }
  return json(405, { message: 'method not allowed' })
}

// ---------------------------------------------------------------------
// Leave documents (stand-in for Supabase Storage)
// ---------------------------------------------------------------------
async function currentUid(): Promise<string> {
  const raw = Object.keys(localStorage).find((k) => k.startsWith('sb-') && k.endsWith('-auth-token'))
  const token = raw ? JSON.parse(localStorage.getItem(raw) || '{}')?.access_token : null
  const uid = token ? await userFromToken(new Request('http://local/', { headers: { authorization: `Bearer ${token}` } })) : null
  if (!uid) throw new Error('Please sign in again')
  return uid
}

export async function saveLocalFile(path: string, file: File) {
  const db = await start()
  const uid = await currentUid()
  if (file.size > 5 * 1024 * 1024) throw new Error('The document must be smaller than 5 MB')
  const data = new Uint8Array(await file.arrayBuffer())
  await asUser(db, uid, (tx) => tx.query(`insert into public._local_files(path, mime, size_bytes, data) values ($1, $2, $3, $4)`, [path, file.type, file.size, data]))
  await saved(db)
}

export async function localFileUrl(path: string) {
  const db = await start()
  const uid = await currentUid()
  const { result } = await asUser(db, uid, (tx) => run<{ mime: string; data: Uint8Array }>(tx, `select mime, data from public._local_files where path = $1`, [path]))
  if (!result[0]) throw new Error('Document not found, or you are not allowed to open it')
  return URL.createObjectURL(new Blob([result[0].data as BlobPart], { type: result[0].mime }))
}
