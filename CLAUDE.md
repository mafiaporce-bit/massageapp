# CLAUDE.md — Spa Manager (map of this app)

Read this first before changing anything. Keep it under 150 lines and update it after big changes.

## What it is
Massage spa management system: bookings, live therapist/room status, leave, inventory, 5 account types
(owner, manager, receptionist, therapist, customer), multi-branch. Built by Jim (JPSums) to sell to spas.

- **Stack:** React 18 + TypeScript + Tailwind 3 + Vite 5 (PWA) · Supabase (Postgres, Auth, Realtime, Storage)
- **Hosting:** Netlify (`netlify.toml`). **Database:** none connected yet → the app runs in **on-device mode** (below).
  Supabase project `spa-manager` comes later (README "Install").
- **GitHub repo:** `mafiaporce-bit/massageapp` (keep it private).
- **Status:** Part 1, Part 2A (billing, commission, offers, reports) and Part 2B (team schedule, customer care,
  laundry/orders, assistant) done. What is left is in `FEATURES.md`.

## The one big rule
**All business rules live in the database, not in the screens.** The browser only has the public key.
Anything that changes bookings, stock, leave, attendance, roles or settings goes through a SQL function
that checks who is asking and every rule, then writes a notification and an audit line. Tables are
protected by Row Level Security. Never "fix" a rule only in React.

## Database map (`supabase/`)
| File | What is in it |
|---|---|
| `migrations/0001_schema.sql` | All tables. `appointments` has the two **exclusion constraints** that make double booking impossible. |
| `migrations/0002_security.sql` | `app_role()`, `app_branch()`, `can_work_branch()`, `can_manage_branch()`, new-user trigger, RLS policies, table grants. |
| `migrations/0003_booking.sql` | `_therapist_issue` / `_room_issue` / `_time_issue` (rule checks), `recommend_therapists`, `available_slots`, `book_appointment`, `reschedule_appointment`, `cancel_appointment`, `appointment_check_in`, `mark_no_show`, `start_session`, `complete_session` (stock deduction), `list_appointments`, `_stock_change`. |
| `migrations/0004_operations.sql` | Attendance, leave (`request_leave`, `leave_impact`, `decide_leave`), inventory (`inventory_move`, `inventory_transfer`, stock requests), `set_room_status`, `therapist_status_board`, `my_therapist_stats`, `set_setting`, `admin_set_role`. |
| `migrations/0005_demo_tools.sql` | `_demo_generate_day`, `_demo_finalize`, `demo_touch` (demo only). |
| `migrations/0006_realtime_storage.sql` | Realtime tables, private `leave-docs` bucket. |
| `migrations/0007_branding.sql` | Editable `tagline` setting (shown under the business name). |
| `migrations/0008_billing.sql` | Invoices, lines, payments, offers tables, `_invoices_recalc` (discounts, VAT, commission; set-based), `_invoice_finalize`, `create_invoice`, `invoice_add_line`, discounts/promo/package use, `add_payment` (split, deposits, change, voucher, points), `refund_invoice`, `void_invoice`, `invoice_detail`, `list_invoices`, `unbilled_appointments`, cash count, `_num()`, billing settings. |
| `migrations/0009_offers_commission_reports.sql` | Voucher/membership/package admin, `adjust_loyalty`, `customer_wallet`, therapist pay, `_therapist_month`, statements (build, adjust, lock, unlock), `my_earnings`, `revenue_overview`, `run_report` (all reports in one function). |
| `migrations/0010_demo_billing.sql` | `_demo_bill` (bills finished demo bookings, no temp tables), `demo_touch` now also bills. |
| `migrations/0011_team_schedule.sql` | `shift_overrides`, `holidays`, `shift_requests`, `_shift()` (one day's hours: override > holiday > weekly), QR `attendance_qr` / `attendance_check_in(code)`, `team_schedule`, `decide_shift_request`, `attendance_history`. |
| `migrations/0012_customer_care.sql` | Care notes (consent), `feedback`, `waitlist` (+ trigger on cancel), `customer_duplicates`, `merge_customers`, `book_group`. |
| `migrations/0013_stock_extras.sql` | Laundry batches, purchase orders (`po_suggestions`, `receive_purchase_order`), `stock_forecast`, `stock_count`. |
| `migrations/0014_assistant_prefs.sql` | `notification_prefs` (muted kinds skipped by `_notify*`), `assistant_answer` (rule-based, per role). |
| `migrations/9999_function_grants.sql` | Function permissions. Always the **last** file; re-run after adding any function. |
| `seed.sql` | Fictional demo data (rows have `is_demo = true`). |

Naming: functions starting with `_` are internal (not callable from the app). Errors for people are raised
with `_fail('plain sentence')` and shown as-is in a toast. Times are `timestamptz`; "local day" always uses
the branch time zone (`branches.timezone`, default Asia/Dubai).

Main tables: `branches, profiles, therapists, therapist_schedules, customers, rooms, services,
service_supplies, appointments, attendance, leave_types, leave_balances, leave_requests, suppliers,
inventory_items (catalogue), inventory_stock (per branch), inventory_transactions, stock_requests,
notifications, audit_logs, settings`.

## App map (`src/`)
| Where | What |
|---|---|
| `main.tsx`, `App.tsx` | Start-up, routes per role (pages are lazy-loaded). |
| `lib/supabase.ts` | Client + demo-mode flags from `.env`. |
| `lib/auth.tsx` | `AuthProvider` / `useAuth()`: session, profile, branch (owner can switch), settings, 60-min idle sign-out. |
| `lib/api.ts` | **Every** database call (`api.book`, `api.board`, `api.moveStock`…). Add new calls here. |
| `lib/hooks.ts` | `useLoad` (load + reload), `useRealtime` (refresh on table change), `useNow`, `useInterval`, `useDebounced`. |
| `lib/format.ts` | Dates/times in the branch time zone, money, countdown. |
| `lib/derive.ts` | Room live state, stock level, days to expiry. |
| `lib/constants.ts` | Status colours and labels, specializations, room types, credit line. |
| `components/ui.tsx` | `Button`, `ActionButton`, `Card`, `Modal` (sheet on phone), `Tabs`, `Field`, `Badge`, `Stat`, `Loadable`, toasts (`useToast`), confirm/ask (`useAsk`), `Credit`. |
| `components/Layout.tsx` | Sidebar (PC), top bar, bottom nav (phone), `NAV` list per role, theme toggle. |
| `components/BookingModal.tsx` | Front-desk booking form (customer → service → date → therapist → time). |
| `components/AppointmentModal.tsx` | One appointment + actions (check in, start, complete, move, cancel) and `ApptRow`. |
| `components/StockRequestModal.tsx` | Request supplies / report damaged or missing. |
| `components/CustomerCare.tsx`, `StockExtras.tsx`, `ScanButton.tsx` | Care note, feedback, waitlist, duplicates, group booking · laundry, orders, forecast, count · camera barcode scan. |
| `components/InvoiceModal.tsx` | The till: items, customer, package use, discount/promo, payments, refund, cancel, printable receipt. |
| `components/WalletView.tsx` | Customer points, membership, packages, vouchers, invoices (staff + customer). |
| `components/charts.tsx` | `BarChart` (hover/tap tooltip, drill-down), `HBars`, `Delta`. One measure per chart. |
| `lib/export.ts` | CSV, Excel (.xlsx via fflate) and PDF (jsPDF, loaded only when used) downloads. |
| `pages/Login.tsx` | Sign in, customer sign-up, demo logins. |
| `pages/Dashboard.tsx` | Staff home: today's numbers, coming up, workload. |
| `pages/Appointments.tsx` | Day grid (PC) / list (phone), week, month. |
| `pages/LiveStatus.tsx` | Therapist cards with status colour and countdown. |
| `pages/Employees.tsx` | Staff list, skills + weekly hours editor, owner adds staff / changes role. |
| `pages/Leave.tsx` | Requests + review (impact), needs reassignment, team calendar, balances, leave types. |
| `pages/Rooms.tsx`, `Inventory.tsx`, `Customers.tsx`, `Services.tsx`, `Notifications.tsx`, `Settings.tsx` | As named. Settings = policies, billing & tax, branches, audit log, demo. |
| `pages/Team.tsx`, `Assistant.tsx` | Team Schedule (week grid, requests, attendance, holidays, QR code) · chat assistant. |
| `pages/Billing.tsx` | Till (ready to bill, open invoices), invoice history, cash count. `?invoice=<id>` opens one. |
| `pages/Offers.tsx`, `Commission.tsx`, `Revenue.tsx`, `Reports.tsx` | Memberships/packages/vouchers/promos/loyalty; statements + pay + tiers; owner dashboard; reports + export. |
| `pages/therapist/*` | `Home`, `Schedule`, `Sessions`, `Earnings` (My Earnings), `Leaves` (also "My Leave" for staff), `Profile`. |
| `pages/customer/*` | `Home` (design home), `Book` (= Treatments), `Bookings` (cancel / reschedule), `Wallet`. |

## Money rules (Part 2A)
- Prices include VAT by default (`tax_inclusive`, `tax_rate` 5). Tips and gift vouchers are not taxed or discounted.
- A booking can be on only one live invoice (unique index). Commission is earned when the invoice is paid, on the
  pre-VAT price; refunds in a month take back their share. Locked statements never change unless the owner unlocks.
- Front desk discount limit = `max_staff_discount_percent`; managers any. Refunds: managers/owner only.
- Points: earned on cash/card/transfer paid (not tips), `loyalty_earn_per`, worth `loyalty_point_value`.
- Number text in SQL messages: use `_num(x)` (Postgres `to_char` has no `#` pattern).

## Look and layout ("Séréna" theme)
- Colours are CSS variables in `src/index.css`. Light = warm ivory page, deep forest-green actions, gold
  accents. Dark = same idea at night: forest-green page, pale sage actions, same gold.
  Tailwind names: `bg-bg, bg-surface, bg-raised, border-line, text-ink, text-muted`, `brand` (main action
  colour), `brand-soft`, `accent` (gold: logo, fine lines), `deep` / `panel-deep` (dark green feature panels).
  Status colours: `--st-*` (fixed by the spec).
- Light/dark: class `dark` on `<html>`. Follows the device setting until the person picks one
  (`localStorage['spa-theme']`), set before paint in `index.html`.
- `components/brand.tsx`: `Lotus` logo, `Wordmark`, `BrandLockup`, `SpaArt` photo spots (real photo when a
  service has `image_url`, else botanical art via `artFor`). Business name + `tagline` come from settings.
- Fonts: Newsreader (headings, `font-display`), Cormorant Garamond (wordmark, `font-wordmark`), Manrope (text).
  Buttons are pills, at least 44px tall. Phone vs PC: `md` (768px) switches bottom nav → sidebar.
- Customer home (`pages/customer/Home.tsx`) follows the design: greeting, hero, treatments, upcoming card.
- Tailwind only keeps classes written out in full. Do not build class names with `${}`.

## On-device mode (no Supabase yet)
- No `VITE_SUPABASE_URL` → `LOCAL_MODE` (`lib/supabase.ts`). The app runs the **same migrations + seed** inside
  the browser with PGlite (Postgres in WebAssembly, in a worker, saved in IndexedDB `idb://spa-manager`).
- `src/local/engine.ts` answers supabase-js requests (sign-in, REST, rpc) on the device, as the signed-in user
  with RLS. Writes are saved to storage before answering. `src/local/status.ts` = progress + change events.
- Demo logins always on; password read from `seed.sql`. Data is per device/browser. Settings → reset button.
- When the database code changes, each device rebuilds its demo database automatically (version hash).
- `supabase/local/00_auth_stub.sql` (auth stand-in, also used by tests), `10_local_files.sql` (leave documents).
- Adding the two Supabase values switches to the shared online database with no code change.

## Data and storage
- Online: Supabase Postgres. On-device: PGlite in the browser. The browser also stores theme and chosen branch.
- Live updates: `useRealtime([...tables], reload)` + a 30–60 s fallback refresh.
- Leave documents: private bucket `leave-docs`, path `<user id>/<file>`.

## Tests and checks
- `npm test` — 85 tests (`workflows`, `billing`, `team`) on the real migrations + seed in an in-memory Postgres (PGlite).
- `TEST_DATABASE_URL=… npm test` — also runs the simultaneous-booking race test on a real Postgres.
- `scripts/smoke.sh` — builds in on-device mode and runs `tests/e2e/smoke.mjs` in Chrome: every role and screen
  (PC + phone), booking → check-in → session → billing (tip, promo, card) → cash count, leave, stock, revenue,
  report Excel/PDF download, commission, online booking, data kept after reload. Fails if port 4173 is busy.
- `npm run build` — type-check + production build.

## Release steps
1. `npm test` and `npm run build` must pass. Run `scripts/smoke.sh` after screen changes.
2. Database change? Add a **new** numbered file in `supabase/migrations/` (never edit an applied one),
   apply it to Supabase, then re-run `9999_function_grants.sql`.
3. The service worker is generated by `vite-plugin-pwa` on every build (no manual cache version to bump).
4. Commit, push to GitHub (private repo). Netlify builds and deploys from the repo.
5. Update this file and `FEATURES.md` if pages, functions or rules changed.

## Jim's rules
- Split big changes into Part 1 and Part 2, delivered one after the other.
- Before each change, suggest the model and effort (FH = Fable High, OH = Opus High, OM = Opus Medium) and wait for his OK.
- "SPF" means show preview first: show screenshots of the change and wait for his OK before applying it.
- After each update, write "✅ CPST passed" (checks and smoke test passed); if something failed, say which instead.
- Plain, simple English. Client-facing text says "I", not "we" (Jim works alone as JPSums).
- Credit line, one line, JPSums in bold: `Copyright © 2026 Jim Porce Sumicad. All rights reserved. Developed by <b>JPSums</b>`
  (in code: `CREDIT_TEXT` / `CREDIT_BY` in `lib/constants.ts`, shown by `<Credit />`).
- Keep the GitHub repo private. Never put secret keys or passwords in the code. Only the public Supabase
  URL + publishable key go in `.env`; the `service_role` key is never used by this app.
