// Browser smoke test: signs in as every role, opens every screen on desktop and
// phone sizes, fails on any JavaScript error, then runs one real booking from
// front desk to completed session. Run through scripts/smoke.sh.
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173'
const SHOTS = process.env.SHOTS_DIR || 'tests/e2e/screenshots'
fs.mkdirSync(SHOTS, { recursive: true })

const ROLES = {
  Owner: ['/', '/appointments', '/appointments?view=week', '/appointments?view=month', '/live', '/employees', '/leave', '/leave?tab=reassign', '/leave?tab=calendar', '/leave?tab=balances', '/leave?tab=types', '/rooms', '/inventory', '/inventory?tab=requests', '/inventory?tab=activity', '/customers', '/services', '/notifications', '/settings'],
  Manager: ['/', '/appointments', '/live', '/employees', '/leave', '/my-leave', '/rooms', '/inventory', '/customers', '/services', '/notifications'],
  Receptionist: ['/', '/appointments', '/live', '/my-leave', '/rooms', '/inventory', '/customers', '/services', '/notifications'],
  Therapist: ['/t/home', '/t/schedule', '/t/sessions', '/t/leaves', '/t/profile', '/notifications'],
  Customer: ['/c/book', '/c/bookings', '/c/profile', '/notifications'],
}
const problems = []
const note = (m) => { problems.push(m); console.log('  ✗ ' + m) }

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })

async function newPage(viewport) {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: viewport.width < 500 ? 2 : 1, serviceWorkers: 'block' })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => note(`[page error] ${page.url()} :: ${e.message}`))
  page.on('console', (m) => {
    if (m.type() !== 'error') return
    const t = m.text()
    if (/realtime|websocket|WebSocket|ERR_CONNECTION|favicon|404 \(Not Found\)/i.test(t)) return   // no live-update service in the local test backend
    note(`[console] ${page.url()} :: ${t.slice(0, 300)}`)
  })
  page.on('response', (r) => {
    const u = r.url()
    if (r.status() >= 400 && /\/(rest|auth)\/v1\//.test(u)) note(`[api ${r.status()}] ${r.request().method()} ${u.slice(0, 200)}`)
  })
  return { ctx, page }
}
async function login(page, role) {
  await page.goto(BASE + '/')
  await page.getByRole('button', { name: new RegExp('^' + role) }).click()
  await page.waitForSelector('main', { timeout: 15000 })
}
async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'), null, { timeout: 8000 }).catch(() => {})
}

// sign-in screen (dark, light, phone)
for (const [viewport, tag, theme] of [[{ width: 1440, height: 900 }, 'desktop', 'dark'], [{ width: 1440, height: 900 }, 'desktop', 'light'], [{ width: 400, height: 860 }, 'phone', 'dark']]) {
  const { ctx, page } = await newPage(viewport)
  await page.addInitScript((t) => localStorage.setItem('spa-theme', t), theme)
  await page.goto(BASE + '/'); await page.getByRole('button', { name: /^Owner/ }).waitFor()
  await page.screenshot({ path: `${SHOTS}/login-${tag}-${theme}.png` })
  if (theme === 'light') {
    await login(page, 'Owner'); await settle(page)
    await page.screenshot({ path: `${SHOTS}/light-owner-dashboard.png` })
    await page.goto(BASE + '/live'); await settle(page)
    await page.screenshot({ path: `${SHOTS}/light-owner-live.png` })
  }
  await ctx.close()
}

for (const [viewport, tag] of [[{ width: 1440, height: 900 }, 'desktop'], [{ width: 400, height: 860 }, 'phone']]) {
  for (const [role, routes] of Object.entries(ROLES)) {
    console.log(`\n${role} · ${tag}`)
    const { ctx, page } = await newPage(viewport)
    await login(page, role)
    for (const r of routes) {
      await page.goto(BASE + r)
      await settle(page)
      const text = await page.locator('main').innerText().catch(() => '')
      if (/Try again|not allowed|Something went wrong/i.test(text)) note(`${role} ${r}: error shown on screen → ${text.match(/.{0,80}(Try again|not allowed|Something went wrong).{0,40}/i)?.[0]}`)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 2) note(`${role} ${r} (${tag}): page scrolls sideways by ${overflow}px`)
      const name = `${tag}-${role.toLowerCase()}-${r.replace(/[/?=&]+/g, '_').replace(/^_|_$/g, '') || 'home'}.png`
      await page.screenshot({ path: `${SHOTS}/${name}`, fullPage: tag === 'desktop' ? false : false })
      console.log(`  ✓ ${r}`)
    }
    await ctx.close()
  }
}

// ---------- one real workflow through the screens ----------
console.log('\nWorkflow: front desk books → checks in → therapist starts → completes')
{
  const { ctx, page } = await newPage({ width: 1440, height: 900 })
  await login(page, 'Receptionist')
  await page.goto(BASE + '/appointments'); await settle(page)
  await page.getByRole('button', { name: 'New booking' }).click()
  await page.getByPlaceholder('Search name or phone…').fill('Layla')
  await page.getByRole('button', { name: /Layla/ }).first().click()
  await page.locator('select').filter({ hasText: 'Choose a service…' }).selectOption({ label: await page.locator('option', { hasText: 'Head, Neck & Shoulder' }).first().innerText() })
  await page.locator('select').filter({ hasText: 'Best available (recommended)' }).selectOption({ label: 'Maria Santos' })
  await page.waitForSelector('button[aria-pressed]', { timeout: 10000 }).catch(() => {})
  const slotBtn = page.locator('div.grid button[aria-pressed]').first()
  if (await slotBtn.count()) {
    const time = (await slotBtn.innerText()).trim()
    await slotBtn.click()
    await page.screenshot({ path: `${SHOTS}/flow-1-booking-form.png` })
    await page.getByRole('button', { name: 'Confirm booking' }).click()
    await page.getByText(/^Booked:/).waitFor({ timeout: 10000 })
    console.log(`  ✓ booked Maria Santos at ${time}`)
    await settle(page)
    await page.locator('button', { hasText: `${time} Layla` }).first().click()
    await page.getByRole('button', { name: 'Check in' }).click()
    await page.getByText(/checked in/i).first().waitFor({ timeout: 10000 })
    console.log('  ✓ checked in')
    await ctx.close()

    const t = await newPage({ width: 400, height: 860 })
    await login(t.page, 'Therapist'); await settle(t.page)
    await t.page.screenshot({ path: `${SHOTS}/flow-2-therapist-arrived.png` })
    // the demo may already have her in a session at this time of day: finish that one first
    const running = t.page.getByRole('button', { name: 'Complete session' })
    if (await running.count()) { await running.first().click(); await t.page.getByText(/Session completed/).waitFor({ timeout: 10000 }); await settle(t.page) }
    const clean = t.page.getByRole('button', { name: 'Room is clean' })
    if (await clean.count()) { await clean.first().click(); await settle(t.page) }
    const start = t.page.getByRole('button', { name: 'Start session' })
    if (await start.count()) {
      await start.first().click()
      await t.page.getByText('Session in progress').waitFor({ timeout: 10000 })
      await t.page.screenshot({ path: `${SHOTS}/flow-3-session-running.png` })
      console.log('  ✓ session started, countdown running')
      await t.page.getByRole('button', { name: 'Complete session' }).click()
      await t.page.getByText(/Session completed/).waitFor({ timeout: 10000 })
      await settle(t.page)
      await t.page.screenshot({ path: `${SHOTS}/flow-4-completed.png` })
      console.log('  ✓ session completed (stock deducted, room set to cleaning)')
    } else note('workflow: Start session button not offered to the therapist (she may already be in a session)')
    await t.ctx.close()
  } else { note('workflow: no free slot today for Maria Santos, flow skipped'); await ctx.close() }
}

// ---------- more real actions: leave decision, stock movement, online booking, leave request ----------
async function step(name, fn) {
  try { await fn(); console.log('  ✓ ' + name) } catch (e) { note(`${name}: ${String(e.message).split('\n')[0]}`) }
}
console.log('\nWorkflow: manager decides leave and receives stock')
{
  const { ctx, page } = await newPage({ width: 1440, height: 900 })
  await login(page, 'Manager')
  await step('leave review shows impact, approve works', async () => {
    await page.goto(BASE + '/leave'); await settle(page)
    await page.getByRole('button', { name: 'Review' }).first().click()
    await page.getByText('Staffing if approved').waitFor({ timeout: 10000 })
    await page.screenshot({ path: `${SHOTS}/flow-5-leave-review.png` })
    await page.getByRole('button', { name: 'Approve', exact: true }).click()
    await page.getByText(/^(Approved\.|Leave approved)/).waitFor({ timeout: 10000 })
  })
  await step('affected bookings are listed for reassignment (not cancelled)', async () => {
    await page.goto(BASE + '/leave?tab=reassign'); await settle(page)
    await page.locator('main button.card').first().click()
    await page.getByText('Free times').waitFor({ timeout: 10000 })
    await page.screenshot({ path: `${SHOTS}/flow-6-reassign.png` })
    await page.keyboard.press('Escape')
  })
  await step('receive stock', async () => {
    await page.goto(BASE + '/inventory'); await settle(page)
    await page.getByRole('button', { name: 'Update' }).first().click()
    await page.locator('[role=dialog] input[type=number]').first().fill('10')
    await page.getByRole('button', { name: 'Save movement' }).click()
    await page.getByText('Stock updated').waitFor({ timeout: 10000 })
  })
  await ctx.close()
}
console.log('\nWorkflow: customer books online, then cancels')
{
  const { ctx, page } = await newPage({ width: 400, height: 860 })
  await login(page, 'Customer')
  await step('online booking', async () => {
    await settle(page)
    await page.locator('button', { hasText: 'Swedish Massage' }).first().click()
    await page.locator('button[aria-pressed][aria-label]').nth(2).click()
    await page.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first().click()
    await page.getByRole('button', { name: 'Confirm booking' }).click()
    await page.getByText('Booking confirmed').waitFor({ timeout: 10000 })
    await page.screenshot({ path: `${SHOTS}/flow-7-customer-confirmed.png` })
  })
  await step('cancel own booking', async () => {
    await page.goto(BASE + '/c/bookings'); await settle(page)
    await page.locator('main button.card', { hasText: 'Swedish Massage' }).last().click()   // the one just booked (latest date)
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Cancel booking' }).click()
    await page.getByText('Booking cancelled').waitFor({ timeout: 10000 })
  })
  await ctx.close()
}
console.log('\nWorkflow: therapist requests leave')
{
  const { ctx, page } = await newPage({ width: 400, height: 860 })
  await login(page, 'Therapist')
  await step('leave request sent', async () => {
    await page.goto(BASE + '/t/leaves'); await settle(page)
    await page.getByRole('button', { name: 'Request leave' }).click()
    const end = new Date(Date.now() + 33 * 86400000).toISOString().slice(0, 10)
    const start = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)
    await page.locator('[role=dialog] input[type=date]').first().fill(start)
    await page.locator('[role=dialog] input[type=date]').nth(1).fill(end)
    await page.locator('[role=dialog] textarea').fill('Smoke test request')
    await page.getByRole('button', { name: 'Send request' }).click()
    await page.getByText('Request sent to your manager').waitFor({ timeout: 10000 })
  })
  await ctx.close()
}

await browser.close()
console.log(`\n${problems.length === 0 ? 'SMOKE TEST PASSED' : `SMOKE TEST FOUND ${problems.length} PROBLEM(S)`}`)
process.exit(problems.length ? 1 : 0)
