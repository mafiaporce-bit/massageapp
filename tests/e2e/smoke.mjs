// Browser smoke test of the production build in on-device mode.
// One browser profile = one on-device database, so every role signs in on the same
// profile (like several staff sharing the front-desk PC). Opens every screen on PC and
// phone sizes, fails on any JavaScript error or error message on screen, then clicks
// through the real workflows. Run through scripts/smoke.sh.
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:4173'
const SHOTS = process.env.SHOTS_DIR || 'tests/e2e/screenshots'
fs.mkdirSync(SHOTS, { recursive: true })
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 400, height: 860 }

const ROLES = {
  Owner: ['/', '/appointments', '/appointments?view=week', '/appointments?view=month', '/live', '/employees', '/leave', '/leave?tab=reassign', '/leave?tab=calendar', '/leave?tab=balances', '/leave?tab=types', '/rooms', '/inventory', '/inventory?tab=requests', '/inventory?tab=activity', '/customers', '/services', '/notifications', '/settings',
          '/billing', '/billing?tab=invoices', '/billing?tab=cash', '/offers', '/commission', '/revenue', '/reports', '/reports?r=sales_daily', '/reports?r=therapists',
          '/team', '/team?tab=requests', '/team?tab=attendance', '/team?tab=holidays', '/team?tab=checkin', '/customers?tab=feedback', '/customers?tab=waitlist',
          '/customers?tab=duplicates', '/inventory?tab=laundry', '/inventory?tab=orders', '/inventory?tab=forecast', '/inventory?tab=count', '/assistant'],
  Manager: ['/', '/appointments', '/live', '/employees', '/leave', '/my-leave', '/rooms', '/inventory', '/customers', '/services', '/notifications',
            '/billing', '/offers', '/commission', '/revenue', '/reports?r=invoices', '/team', '/team?tab=requests', '/customers?tab=feedback', '/inventory?tab=orders'],
  Receptionist: ['/', '/appointments', '/live', '/my-leave', '/rooms', '/inventory', '/customers', '/services', '/notifications', '/billing', '/billing?tab=cash', '/offers', '/team', '/team?tab=checkin', '/inventory?tab=laundry', '/customers?tab=waitlist', '/assistant'],
  Therapist: ['/t/home', '/t/schedule', '/t/sessions', '/t/earnings', '/t/leaves', '/t/profile', '/notifications', '/assistant'],
  Customer: ['/c/home', '/c/book', '/c/bookings', '/c/wallet', '/c/profile', '/notifications', '/assistant'],
}
const problems = []
const note = (m) => { problems.push(m); console.log('  ✗ ' + m) }
const T0 = Date.now()
const secs = () => `${Math.round((Date.now() - T0) / 1000)}s`

const browser = await chromium.launch({ channel: 'chrome', args: ['--no-sandbox'] })
const ctx = await browser.newContext({ viewport: DESKTOP, serviceWorkers: 'block' })
const page = await ctx.newPage()
page.setDefaultTimeout(60_000)
page.on('pageerror', (e) => note(`[page error] ${page.url()} :: ${e.message}`))
page.on('console', (m) => {
  if (m.type() !== 'error') return
  const t = m.text()
  if (/favicon|404 \(Not Found\)/i.test(t)) return
  note(`[console] ${page.url()} :: ${t.slice(0, 300)}`)
})

async function settle() {
  await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {})
  await page.waitForFunction(() => !document.body.innerText.includes('Loading…'), null, { timeout: 15000 }).catch(() => {})
}
/** in-app navigation, like tapping a link (no page reload) */
async function go(path) {
  await page.evaluate((p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')) }, path)
  await settle()
}
async function login(role) {
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k)))
  await page.goto(BASE + '/')
  await page.getByRole('button', { name: new RegExp('^' + role) }).click()   // waits until the on-device database is ready
  await page.waitForSelector('main')
  await settle()
}
async function step(name, fn) {
  try { await fn(); console.log(`  ✓ ${name}`) } catch (e) {
    note(`${name}: ${String(e.message).split('\n')[0]}`)
    await page.screenshot({ path: `${SHOTS}/FAIL-${name.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}.png` }).catch(() => {})
  }
}

// ---------- sign-in screen, first start ----------
console.log('Sign-in screen')
await page.goto(BASE + '/')
await page.getByRole('button', { name: /^Owner/ }).waitFor()
await page.screenshot({ path: `${SHOTS}/login-desktop.png` })
await page.waitForFunction(() => ![...document.querySelectorAll('button')].some((b) => /^Owner/.test(b.textContent || '') && b.disabled), null, { timeout: 120_000 })
console.log(`  ✓ on-device database built and ready after ${secs()}`)

// ---------- every role, every screen, PC + phone ----------
for (const [viewport, tag] of [[DESKTOP, 'desktop'], [PHONE, 'phone']]) {
  await page.setViewportSize(viewport)
  for (const [role, routes] of Object.entries(ROLES)) {
    console.log(`\n${role} · ${tag}`)
    await login(role)
    for (const r of routes) {
      await go(r)
      const text = await page.locator('main').innerText().catch(() => '')
      if (/Try again|not allowed|Something went wrong|could not/i.test(text)) note(`${role} ${r}: error shown on screen → ${text.match(/.{0,80}(Try again|not allowed|Something went wrong|could not).{0,40}/i)?.[0]}`)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (overflow > 2) note(`${role} ${r} (${tag}): page scrolls sideways by ${overflow}px`)
      const name = `${tag}-${role.toLowerCase()}-${r.replace(/[/?=&]+/g, '_').replace(/^_|_$/g, '') || 'home'}.png`
      await page.screenshot({ path: `${SHOTS}/${name}` })
      console.log(`  ✓ ${r}`)
    }
  }
}
await page.setViewportSize(DESKTOP)

// ---------- workflows ----------
console.log(`\nWorkflow: front desk books → checks in → therapist starts → completes   (${secs()})`)
let time = ''
await step('owner opens up Maria Santos until closing today (so the test works late in the day)', async () => {
  await login('Owner')
  await page.locator('header select[aria-label=Branch]').first().selectOption({ label: 'Marina Branch (Demo)' }).catch(() => {})
  await go('/team')
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dubai' })
  await page.getByRole('button', { name: `Change Maria Santos on ${today}` }).click()
  await page.getByRole('radio', { name: 'Different hours' }).click()
  const t = page.locator('[role=dialog] input[type=time]')
  await t.nth(0).fill('10:00'); await t.nth(1).fill('22:00'); await t.nth(2).fill(''); await t.nth(3).fill('')
  await page.locator('[role=dialog]').getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText(/Shift saved|Some bookings are now outside/).first().waitFor()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(800)
  await page.screenshot({ path: `${SHOTS}/flow-0-team-shift.png` })
})
await step('reception books Maria Santos for Layla', async () => {
  await login('Receptionist')
  await go('/appointments')
  await page.getByRole('button', { name: 'New booking' }).click()
  await page.getByPlaceholder('Search name or phone…').fill('Layla')
  await page.getByRole('button', { name: /Layla/ }).first().click()
  await page.locator('select').filter({ hasText: 'Choose a service…' }).selectOption({ label: await page.locator('option', { hasText: 'Head, Neck & Shoulder' }).first().innerText() })
  await page.locator('select').filter({ hasText: 'Best available (recommended)' }).selectOption({ label: 'Maria Santos' })
  const dlg = page.locator('[role=dialog]')
  const slot = dlg.locator('div.grid button[aria-pressed]').first()
  await dlg.locator('div.grid button[aria-pressed]').or(dlg.getByText(/No free time/)).first().waitFor({ timeout: 20000 })
  if (await dlg.getByText(/No free time/).count()) {
    // late in the day Maria may be fully booked: free her last booking today, then book again
    console.log('    (Maria is fully booked today: cancelling her last booking to make room)')
    await page.keyboard.press('Escape')
    await page.setViewportSize(PHONE)
    await go('/appointments')
    await page.locator('main button.card', { hasText: 'Maria Santos' }).filter({ hasText: 'Confirmed' }).last().click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByRole('button', { name: 'Cancel booking' }).click()
    await page.getByText('Booking cancelled').waitFor()
    await page.setViewportSize(DESKTOP)
    await go('/appointments')
    await page.getByRole('button', { name: 'New booking' }).click()
    await page.getByPlaceholder('Search name or phone…').fill('Layla')
    await page.getByRole('button', { name: /Layla/ }).first().click()
    await page.locator('select').filter({ hasText: 'Choose a service…' }).selectOption({ label: await page.locator('option', { hasText: 'Head, Neck & Shoulder' }).first().innerText() })
    await page.locator('select').filter({ hasText: 'Best available (recommended)' }).selectOption({ label: 'Maria Santos' })
  }
  await slot.waitFor({ timeout: 15000 })
  time = (await slot.innerText()).trim()
  await slot.click()
  await page.locator('div.grid button[aria-pressed=true]').waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-1-booking-form.png` })
  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await page.getByText(/^Booked:/).waitFor()
})
await step('reception checks her in (therapist is notified)', async () => {
  await settle()
  await page.locator('button', { hasText: `${time} Layla Al Mansoori` }).first().click()
  await page.screenshot({ path: `${SHOTS}/flow-1b-appointment.png` })
  await page.getByRole('button', { name: 'Check in' }).click()
  await page.getByText('Customer checked in, therapist notified').waitFor()
  await page.waitForTimeout(1500)
  await page.screenshot({ path: `${SHOTS}/flow-1c-after-checkin.png` })
})
await page.setViewportSize(PHONE)
await step('therapist sees the arrival and starts the session', async () => {
  await login('Therapist')
  await page.screenshot({ path: `${SHOTS}/flow-2-therapist-arrived.png` })
  const running = page.getByRole('button', { name: 'Complete session' })   // the demo may already have her in a session
  if (await running.count()) { await running.first().click(); await page.getByText(/Session completed/).waitFor(); await settle() }
  const clean = page.getByRole('button', { name: 'Room is clean' })
  if (await clean.count()) { await clean.first().click(); await settle() }
  await page.getByRole('button', { name: 'Start session' }).first().click()
  await page.getByText('Session in progress').waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-3-session-running.png` })
})
await step('therapist completes it (stock deducted, room set to cleaning)', async () => {
  await page.getByRole('button', { name: 'Complete session' }).click()
  await page.getByText(/Session completed/).waitFor()
  await settle()
  await page.screenshot({ path: `${SHOTS}/flow-4-completed.png` })
})
await step('therapist requests leave', async () => {
  await go('/t/leaves')
  await page.getByRole('button', { name: 'Request leave' }).click()
  const d = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10)
  await page.locator('[role=dialog] input[type=date]').first().fill(d(30))
  await page.locator('[role=dialog] input[type=date]').nth(1).fill(d(33))
  await page.locator('[role=dialog] textarea').fill('Smoke test request')
  await page.getByRole('button', { name: 'Send request' }).click()
  await page.getByText('Request sent to your manager').waitFor()
})
await step('therapist asks for a day off', async () => {
  await go('/t/schedule')
  await page.getByRole('button', { name: 'Request a change' }).click()
  await page.getByRole('radio', { name: 'Day off' }).click()
  const d = new Date(Date.now() + 20 * 86400000).toISOString().slice(0, 10)
  await page.locator('[role=dialog] input[type=date]').fill(d)
  await page.locator('[role=dialog] textarea').fill('Smoke test day off')
  await page.getByRole('button', { name: 'Send request' }).click()
  await page.getByText('Shift request sent to your manager').waitFor()
})
await page.setViewportSize(DESKTOP)

console.log(`\nWorkflow: front desk bills the finished treatment   (${secs()})`)
await login('Receptionist')
await step("Layla's finished treatment is ready to bill", async () => {
  await go('/billing')
  await page.locator('main li', { hasText: 'Layla Al Mansoori' }).first().getByRole('button', { name: 'Bill' }).click()
  await page.locator('[role=dialog]').getByText(/Head, Neck & Shoulder/).first().waitFor()
})
await step('add a tip and a promo code, pay by card', async () => {
  const dlg = page.locator('[role=dialog]')
  await dlg.getByRole('button', { name: 'Tip', exact: true }).click()
  await dlg.getByRole('button', { name: 'Add', exact: true }).click()
  await dlg.getByText(/^Tip for /).waitFor()
  await dlg.getByPlaceholder('Promo code').fill('welcome15')
  await dlg.getByRole('button', { name: 'Apply', exact: true }).click()
  await page.getByText('Promo code applied').first().waitFor()
  await dlg.getByText('WELCOME15').first().waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-4b-invoice.png` })
  await dlg.getByRole('radio', { name: /Card/ }).click()
  await dlg.getByRole('button', { name: /^Pay / }).click()
  await page.getByText('Paid in full').waitFor()
  await dlg.getByText(/points earned/).waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-4c-paid.png` })
  await page.keyboard.press('Escape')
})
await step('cash count shows the day by payment method', async () => {
  await go('/billing?tab=cash')
  await page.getByText('Should be in the till').waitFor()
})

console.log(`\nWorkflow: manager decides leave and receives stock   (${secs()})`)
await login('Manager')
await step('leave review shows impact, approve works', async () => {
  await go('/leave')
  await page.locator('main .card', { hasText: 'Ananya Rao' }).getByRole('button', { name: 'Review' }).click()
  await page.getByText('Staffing if approved').waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-5-leave-review.png` })
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  await page.getByText(/^(Approved\.|Leave approved)/).waitFor()
})
await step('affected bookings are listed for reassignment (not cancelled)', async () => {
  await go('/leave?tab=reassign')
  await page.locator('main button.card').first().click()
  await page.getByText('Free times').waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-6-reassign.png` })
  await page.keyboard.press('Escape')
})
await step('manager receives stock', async () => {
  await go('/inventory')
  await page.getByRole('button', { name: 'Update' }).first().click()
  await page.locator('[role=dialog] input[type=number]').first().fill('10')
  await page.getByRole('button', { name: 'Save movement' }).click()
  await page.getByText('Stock updated').waitFor()
})

await step('revenue dashboard and a report download as Excel and PDF', async () => {
  await go('/revenue')
  await page.getByText('Net sales by day').waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-8-revenue.png` })
  await go('/reports?r=sales_daily')
  await page.locator('main table.data tbody tr').first().waitFor()
  const [x] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Excel' }).click()])
  if (!/\.xlsx$/.test(x.suggestedFilename())) throw new Error('Excel file name: ' + x.suggestedFilename())
  const [p] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'PDF' }).click()])
  if (!/\.pdf$/.test(p.suggestedFilename())) throw new Error('PDF file name: ' + p.suggestedFilename())
  await p.saveAs(`${SHOTS}/sample-report.pdf`)
  await x.saveAs(`${SHOTS}/sample-report.xlsx`)
})
await step('manager approves the day-off request', async () => {
  await go('/team?tab=requests')
  await page.locator('main .card', { hasText: 'Smoke test day off' }).getByRole('button', { name: 'Approve' }).click()
  await page.getByText(/^Approved\./).waitFor()
})
await step('towels go to the laundry', async () => {
  await go('/inventory?tab=laundry')
  await page.getByRole('button', { name: 'Send to laundry' }).first().click()
  await page.locator('[role=dialog]').getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByText('Sent to laundry').waitFor()
})
await step('the assistant answers from the records', async () => {
  await go('/assistant')
  await page.getByLabel('Your question').fill('Sales this month')
  await page.getByRole('button', { name: 'Send' }).click()
  await page.getByText(/Net sales this month/).waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-10-assistant.png` })
})
await step('commission statements load for last month', async () => {
  await go('/commission')
  await page.locator('main table.data tbody tr').first().waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-9-commission.png` })
})

console.log(`\nWorkflow: customer books online, then cancels   (${secs()})`)
await page.setViewportSize(PHONE)
await login('Customer')
await step('online booking', async () => {
  await page.getByRole('button', { name: /Book a massage/ }).click()
  await page.locator('button', { hasText: 'Swedish Massage' }).first().click()
  await page.locator('button[aria-pressed][aria-label]').nth(2).click()
  await page.getByRole('button', { name: /^\d{2}:\d{2}$/ }).first().click()
  await page.getByRole('button', { name: 'Confirm booking' }).click()
  await page.getByText('Booking confirmed').waitFor()
  await page.screenshot({ path: `${SHOTS}/flow-7-customer-confirmed.png` })
})
await step('rate a recent visit', async () => {
  await go('/c/bookings')
  await page.getByRole('tab', { name: /History/ }).click()
  const btn = page.getByRole('button', { name: 'Rate this visit' })
  if (await btn.count() === 0) { console.log('    (no unrated visit in the last 30 days, skipped)'); return }
  await btn.first().click()
  await page.getByRole('button', { name: '4 stars' }).click()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByText('Thank you for your feedback!').waitFor()
})
await step('cancel own booking', async () => {
  await go('/c/bookings')
  await page.getByRole('tab', { name: /Upcoming/ }).click()
  await page.locator('main button.card', { hasText: 'Swedish Massage' }).last().click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('button', { name: 'Cancel booking' }).click()
  await page.getByText('Booking cancelled').waitFor()
})

console.log(`\nData is kept after a full page reload   (${secs()})`)
await step('reload keeps the session and the data', async () => {
  await page.reload()
  await page.waitForSelector('main')
  await settle()
  await go('/c/bookings')
  await page.getByRole('tab', { name: /History/ }).click()
  await page.locator('main button.card', { hasText: 'Swedish Massage' }).first().waitFor()
})

// ---------- dark mode screenshots ----------
await page.evaluate(() => localStorage.setItem('spa-theme', 'dark'))
await page.setViewportSize(PHONE)
await login('Customer')
await page.screenshot({ path: `${SHOTS}/dark-phone-customer-home.png` })
await page.setViewportSize(DESKTOP)
await login('Owner')
await page.screenshot({ path: `${SHOTS}/dark-owner-dashboard.png` })
await go('/live')
await page.screenshot({ path: `${SHOTS}/dark-owner-live.png` })
await go('/revenue')
await page.screenshot({ path: `${SHOTS}/dark-owner-revenue.png` })
await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('sb-')).forEach((k) => localStorage.removeItem(k)))
await page.goto(BASE + '/')
await page.getByRole('button', { name: /^Owner/ }).waitFor()
await page.screenshot({ path: `${SHOTS}/dark-login-desktop.png` })
await page.evaluate(() => localStorage.setItem('spa-theme', 'light'))

await browser.close()
console.log(`\n${problems.length === 0 ? 'SMOKE TEST PASSED' : `SMOKE TEST FOUND ${problems.length} PROBLEM(S)`}   (${secs()})`)
process.exit(problems.length ? 1 : 0)
