#!/usr/bin/env node
// =====================================================================
// LOCAL TEST BACKEND — development only, never for production.
//
// A small stand-in for the two Supabase services the app talks to
// (sign-in and the REST data API), running on your own Postgres. It lets
// the whole app be clicked through and smoke-tested with no Supabase
// account and no internet. Every request still runs as the signed-in
// user with Row Level Security on, exactly like the real thing.
//
//   scripts/db-local.sh <psql args> --seed          # build + seed a local database
//   DATABASE_URL=postgres://… node scripts/local-backend.mjs
//   VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_ANON_KEY=local npm run dev
//
// Not included: live updates (the app falls back to refreshing every
// 30–60 s) and file storage.
// =====================================================================
import http from 'node:http'
import crypto from 'node:crypto'
import pg from 'pg'

const PORT = Number(process.env.PORT || 54321)
const SECRET = process.env.LOCAL_JWT_SECRET || crypto.randomBytes(24).toString('hex')
pg.types.setTypeParser(1700, (v) => Number(v))   // numeric → number (as the real API does)
pg.types.setTypeParser(20, (v) => Number(v))     // bigint
pg.types.setTypeParser(1082, (v) => v)           // date stays 'YYYY-MM-DD'
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, options: '-c search_path=public,extensions' })

// ---------- tokens ----------
const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')
const sign = (data) => crypto.createHmac('sha256', SECRET).update(data).digest('base64url')
function makeToken(user) {
  const now = Math.floor(Date.now() / 1000)
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, email: user.email, role: 'authenticated', aud: 'authenticated', iat: now, exp: now + 3600 })}`
  return `${body}.${sign(body)}`
}
function readToken(req) {
  const t = (req.headers.authorization || '').replace(/^Bearer\s+/i, '')
  const [h, p, s] = t.split('.')
  if (!h || !p || !s || sign(`${h}.${p}`) !== s) return null
  try {
    const c = JSON.parse(Buffer.from(p, 'base64url').toString())
    return c.exp > Date.now() / 1000 ? c.sub : null
  } catch { return null }
}
const sessionFor = (user) => {
  const u = { id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, app_metadata: { provider: 'email' }, user_metadata: user.raw_user_meta_data ?? {}, created_at: new Date().toISOString() }
  return { access_token: makeToken(user), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: b64(user.id) + '.' + sign('refresh:' + user.id), user: u }
}

// ---------- run SQL as the app user ----------
async function asUser(uid, fn) {
  const c = await pool.connect()
  try {
    await c.query('begin')
    await c.query(`select set_config('request.jwt.claim.sub', $1, true)`, [uid ?? ''])
    await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`)
    const r = await fn(c)
    await c.query('commit')
    return r
  } catch (e) {
    await c.query('rollback').catch(() => {})
    throw e
  } finally { c.release() }
}

// ---------- helpers for the REST dialect ----------
const ident = (s) => {
  if (!/^[a-z_][a-z0-9_]*$/i.test(s)) throw Object.assign(new Error(`bad identifier: ${s}`), { status: 400 })
  return `"${s}"`
}
function splitTop(s) {            // split on commas that are not inside ( )
  const out = []; let depth = 0, cur = ''
  for (const ch of s) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (ch === ',' && depth === 0) { out.push(cur); cur = '' } else cur += ch
  }
  if (cur) out.push(cur)
  return out
}
const fkCache = new Map()
async function fkColumn(c, table, other) {
  const key = `${table}>${other}`
  if (!fkCache.has(key)) {
    const r = await pool.query(
      `select a.attname from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = k.conkey[1]
       where k.contype = 'f' and k.conrelid = ('public.' || $1)::regclass and k.confrelid = ('public.' || $2)::regclass limit 1`, [table, other])
    fkCache.set(key, r.rows[0]?.attname ?? null)
  }
  return fkCache.get(key)
}
function condition(col, expr, params) {
  const i = expr.indexOf('.')
  const op = expr.slice(0, i), val = expr.slice(i + 1)
  const push = (v) => { params.push(v); return `$${params.length}` }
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
    default: throw Object.assign(new Error(`unsupported filter: ${op}`), { status: 400 })
  }
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or'])

async function buildSelect(c, table, q, params) {
  const cols = ['t.*'], where = []
  for (const item of splitTop(q.get('select') || '*')) {
    const m = item.match(/^(?:(\w+):)?(\w+)(!inner)?\((.*)\)$/)
    if (!m) continue
    const [, alias, other, inner, inside] = m
    const fk = await fkColumn(c, table, other)
    if (!fk) throw Object.assign(new Error(`no relationship ${table} → ${other}`), { status: 400 })
    const list = inside === '*' ? 'e.*' : splitTop(inside).map((x) => `e.${ident(x.trim())}`).join(', ')
    const name = alias || other
    let sub = `select ${list} from public.${ident(other)} e where e.id = t.${ident(fk)}`
    for (const [k, v] of q) if (k.startsWith(name + '.')) sub += ` and ${condition('e.' + ident(k.slice(name.length + 1)), v, params)}`
    cols.push(`(select to_jsonb(x) from (${sub}) x) as ${ident(name)}`)
    if (inner) where.push(`exists (${sub})`)
  }
  for (const [k, v] of q) {
    if (RESERVED.has(k) || k.includes('.')) continue
    where.push(condition('t.' + ident(k), v, params))
  }
  if (q.get('or')) {
    const parts = splitTop(q.get('or').replace(/^\(|\)$/g, '')).map((p) => {
      const i = p.indexOf('.')
      return condition('t.' + ident(p.slice(0, i)), p.slice(i + 1), params)
    })
    where.push(`(${parts.join(' or ')})`)
  }
  return { cols: cols.join(', '), where: where.length ? ' where ' + where.join(' and ') : '' }
}

function send(res, status, body, headers = {}) {
  const data = body === undefined ? '' : JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json', 'access-control-allow-origin': '*',
    'access-control-allow-headers': '*', 'access-control-allow-methods': 'GET,POST,PATCH,DELETE,HEAD,OPTIONS',
    'access-control-expose-headers': 'content-range', ...headers,
  })
  res.end(data)
}
const readBody = (req) => new Promise((resolve) => {
  let d = ''
  req.on('data', (x) => (d += x))
  req.on('end', () => { try { resolve(d ? JSON.parse(d) : {}) } catch { resolve({}) } })
})

// ---------- sign-in service ----------
async function auth(req, res, url) {
  const path = url.pathname.replace('/auth/v1', '')
  const body = req.method === 'POST' ? await readBody(req) : {}
  if (path === '/token' && url.searchParams.get('grant_type') === 'password') {
    const r = await pool.query(
      `select id, email, raw_user_meta_data from auth.users where lower(email) = lower($1) and encrypted_password = extensions.crypt($2, encrypted_password)`,
      [body.email ?? '', body.password ?? ''])
    if (!r.rows[0]) return send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', msg: 'Invalid login credentials' })
    return send(res, 200, sessionFor(r.rows[0]))
  }
  if (path === '/token' && url.searchParams.get('grant_type') === 'refresh_token') {
    const [idPart, sig] = String(body.refresh_token ?? '').split('.')
    const id = Buffer.from(idPart || '', 'base64url').toString()
    if (sign('refresh:' + id) !== sig) return send(res, 400, { error: 'invalid_grant', msg: 'Invalid Refresh Token' })
    const r = await pool.query(`select id, email, raw_user_meta_data from auth.users where id = $1`, [id])
    return r.rows[0] ? send(res, 200, sessionFor(r.rows[0])) : send(res, 400, { msg: 'User not found' })
  }
  if (path === '/signup') {
    if (!body.email || String(body.password ?? '').length < 6) return send(res, 422, { msg: 'Email and a password of at least 6 characters are required' })
    const exists = await pool.query(`select 1 from auth.users where lower(email) = lower($1)`, [body.email])
    if (exists.rows[0]) return send(res, 422, { msg: 'User already registered' })
    const r = await pool.query(
      `insert into auth.users(id, email, encrypted_password, raw_user_meta_data, email_confirmed_at, created_at, updated_at)
       values (gen_random_uuid(), $1, extensions.crypt($2, extensions.gen_salt('bf')), $3, now(), now(), now())
       returning id, email, raw_user_meta_data`, [body.email, body.password, JSON.stringify(body.data ?? {})])
    return send(res, 200, sessionFor(r.rows[0]))
  }
  if (path === '/user') {
    const uid = readToken(req)
    if (!uid) return send(res, 401, { msg: 'invalid JWT' })
    const r = await pool.query(`select id, email, raw_user_meta_data from auth.users where id = $1`, [uid])
    return send(res, 200, sessionFor(r.rows[0]).user)
  }
  if (path === '/logout') return send(res, 204)
  return send(res, 404, { msg: 'not found' })
}

// ---------- data API ----------
const fnCache = new Map()
async function fnInfo(name) {
  if (!fnCache.has(name)) {
    const r = await pool.query(
      `select p.proretset, p.prorettype::regtype::text as ret, p.proargnames, (select array_agg(t::regtype::text order by o) from unnest(p.proargtypes) with ordinality as x(t, o)) as argtypes
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1`, [name])
    fnCache.set(name, r.rows[0] ?? null)
  }
  return fnCache.get(name)
}

async function rest(req, res, url) {
  const uid = readToken(req)
  const seg = url.pathname.replace('/rest/v1/', '').split('/')
  const q = url.searchParams
  const prefer = String(req.headers.prefer || '')
  const single = String(req.headers.accept || '').includes('vnd.pgrst.object')
  const out = (rows) => {
    if (!single) return send(res, 200, rows)
    if (rows.length !== 1) return send(res, 406, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows` })
    return send(res, 200, rows[0])
  }

  if (seg[0] === 'rpc') {
    const info = await fnInfo(seg[1])
    if (!info || seg[1].startsWith('_')) return send(res, 404, { code: 'PGRST202', message: `Could not find the function public.${seg[1]}` })
    const args = await readBody(req)
    const names = Object.keys(args)
    const params = names.map((n) => {
      const idx = (info.proargnames || []).indexOf(n)
      const type = info.argtypes?.[idx] ?? ''
      return /json/.test(type) ? JSON.stringify(args[n]) : args[n]
    })
    const call = `public.${ident(seg[1])}(${names.map((n, i) => `${ident(n)} => $${i + 1}`).join(', ')})`
    const r = await asUser(uid, (c) => c.query(info.proretset ? `select * from ${call}` : `select ${call} as r`, params))
    if (info.proretset) return send(res, 200, r.rows)
    return send(res, 200, info.ret === 'void' ? null : r.rows[0].r)
  }

  const table = ident(seg[0])
  if (req.method === 'GET' || req.method === 'HEAD') {
    const r = await asUser(uid, async (c) => {
      const params = []
      const { cols, where } = await buildSelect(c, seg[0], q, params)
      const order = q.get('order') ? ' order by ' + q.get('order').split(',').map((o) => { const [col, dir] = o.split('.'); return `t.${ident(col)} ${dir === 'desc' ? 'desc' : 'asc'}` }).join(', ') : ''
      const limit = q.get('limit') ? ` limit ${Number(q.get('limit'))}` : ''
      if (req.method === 'HEAD') return { count: (await c.query(`select count(*)::int n from public.${table} t${where}`, params)).rows[0].n, rows: [] }
      return { rows: (await c.query(`select ${cols} from public.${table} t${where}${order}${limit}`, params)).rows, count: null }
    })
    if (req.method === 'HEAD') { res.writeHead(200, { 'content-range': `*/${r.count}`, 'access-control-allow-origin': '*', 'access-control-expose-headers': 'content-range' }); return res.end() }
    return out(r.rows)
  }

  const body = await readBody(req)
  const returning = prefer.includes('return=representation')
  if (req.method === 'POST') {
    const rowsIn = Array.isArray(body) ? body : [body]
    const rows = await asUser(uid, async (c) => {
      const all = []
      for (const row of rowsIn) {
        const keys = Object.keys(row)
        const vals = keys.map((k) => (row[k] !== null && typeof row[k] === 'object' && !Array.isArray(row[k]) ? JSON.stringify(row[k]) : row[k]))
        let sql = `insert into public.${table} (${keys.map(ident).join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')})`
        if (prefer.includes('resolution=merge-duplicates')) {
          let conflict = q.get('on_conflict')
          if (!conflict) {
            conflict = (await pool.query(`select string_agg(a.attname, ',') c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = ('public.' || $1)::regclass and i.indisprimary`, [seg[0]])).rows[0].c
          }
          const ck = conflict.split(',')
          const upd = keys.filter((k) => !ck.includes(k))
          sql += ` on conflict (${ck.map(ident).join(', ')}) ${upd.length ? 'do update set ' + upd.map((k) => `${ident(k)} = excluded.${ident(k)}`).join(', ') : 'do nothing'}`
        }
        all.push(...(await c.query(sql + ' returning *', vals)).rows)
      }
      return all
    })
    return returning ? (single ? out(rows) : send(res, 201, rows)) : send(res, 201)
  }
  if (req.method === 'PATCH' || req.method === 'DELETE') {
    const rows = await asUser(uid, async (c) => {
      const keys = Object.keys(body)
      const params = req.method === 'PATCH' ? keys.map((k) => (body[k] !== null && typeof body[k] === 'object' && !Array.isArray(body[k]) ? JSON.stringify(body[k]) : body[k])) : []
      const { where } = await buildSelect(c, seg[0], q, params)
      const sql = req.method === 'PATCH'
        ? `update public.${table} t set ${keys.map((k, i) => `${ident(k)} = $${i + 1}`).join(', ')}${where} returning *`
        : `delete from public.${table} t${where} returning *`
      return (await c.query(sql, params)).rows
    })
    return returning ? out(rows) : send(res, 204)
  }
  return send(res, 405, { message: 'method not allowed' })
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`)
  if (req.method === 'OPTIONS') return send(res, 204)
  try {
    if (url.pathname.startsWith('/auth/v1')) return await auth(req, res, url)
    if (url.pathname.startsWith('/rest/v1/')) return await rest(req, res, url)
    return send(res, 404, { message: 'This local test backend only provides sign-in and data. Live updates and file storage need real Supabase.' })
  } catch (e) {
    const status = e.status || (e.code === '42501' ? 403 : 400)
    return send(res, status, { message: e.message, code: e.code ?? null, details: e.detail ?? null, hint: e.hint ?? null })
  }
}).listen(PORT, '127.0.0.1', () => console.log(`Local test backend on http://127.0.0.1:${PORT}  (development only)`))
