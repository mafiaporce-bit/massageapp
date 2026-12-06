# Spa Manager

Massage spa smart business management system: bookings that cannot double-book, live therapist and
room status, leave management, inventory, and separate screens for owner, manager, receptionist,
therapist and customer. Works on PC, tablet, Android and iPhone, and installs as an app (PWA).

**Built so far: Part 1** (operations) **and Part 2A** (billing, commission, offers, revenue dashboard, reports).
See [`FEATURES.md`](FEATURES.md) for exactly what is built and what comes in Part 2B. Security notes are in [`SECURITY.md`](SECURITY.md). The code map is [`CLAUDE.md`](CLAUDE.md).

| | |
|---|---|
| Front end | React 18, TypeScript, Tailwind CSS, Vite (PWA) |
| Back end | Supabase: PostgreSQL, sign-in, live updates, file storage. Open source, can be self-hosted. |
| Hosting | Netlify (any static host works) |

## Project folder

```
supabase/migrations/   database: tables, security rules, booking engine (run in number order)
supabase/seed.sql      fictional demo data
src/                   the app (lib = data + helpers, components, pages per role)
tests/                 automated tests (workflows, race test, browser smoke test)
scripts/               local database + local test backend + smoke test runner
```

## Quick start: no setup needed (on-device mode)
Deploy as it is (Netlify: build `npm run build`, publish `dist`) or run `npm install && npm run dev`.
With no Supabase settings, the app runs its own database **inside the browser**, with the demo data and
one-tap demo logins. The first visit sets it up (about 5–15 seconds, plus a one-time ~6 MB download of the
database engine); after that it opens in a few seconds and keeps all changes, even offline.
**Limit:** each phone, tablet or browser has its own separate copy of the data. For one shared database for
all staff and customers, connect Supabase (below); the app switches over by itself.

## Install with Supabase (shared online database, about 15 minutes)

### 1. Create the database
1. Create a project at supabase.com (choose the region nearest the spa, e.g. Mumbai for the UAE).
2. Open **SQL Editor** and run each file in `supabase/migrations/` **in number order** (0001 → 9999; the last file sets the permissions).
3. For a demo, also run `supabase/seed.sql`. For a real spa, skip the seed and skip `0005_demo_tools.sql`.
4. **Authentication → Sign In / Providers → Email:** for a demo you can turn off "Confirm email".
   For a real spa keep it on and set up your own email sender (SMTP).
5. **Authentication → URL Configuration:** set Site URL to your Netlify address.

### 2. Configure the app
```bash
cp .env.example .env      # then fill in the two values from Supabase → Project Settings → API
npm install
npm run dev               # http://localhost:5173
```
Only the project URL and the **publishable (anon)** key go in `.env`. Never the `service_role` key.

### 3. Deploy to Netlify
1. Push this folder to a **private** GitHub repo.
2. Netlify → Add new site → Import from GitHub. Build command `npm run build`, publish folder `dist`
   (already set in `netlify.toml`).
3. Site configuration → Environment variables: add `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`
   and, for a demo, `VITE_DEMO_MODE=true` and `VITE_DEMO_PASSWORD`. Deploy.
4. On a phone, open the site and choose "Add to Home screen" / "Install app".

### Self-hosting instead
Supabase is open source: run it with Docker (`supabase/docker` in the Supabase repo), apply the same
migrations, and point `VITE_SUPABASE_URL` at your server. The app itself is static files (`dist/`).
If your database is not on `*.supabase.co`, add its address to `connect-src` in `netlify.toml`.

## Demo accounts
With demo mode on, the sign-in page shows one-tap buttons for each role. The accounts are:

| Role | Email |
|---|---|
| Owner | `owner@spa-demo.test` |
| Manager (3) | `manager1@spa-demo.test` … `manager3@…` (Marina, Corniche, Al Reem) |
| Receptionist (5) | `receptionist1@spa-demo.test` … `receptionist5@…` |
| Therapist (15) | `therapist1@spa-demo.test` … `therapist15@…` |
| Customer | `customer@spa-demo.test` |

All share the demo password set at the top of `supabase/seed.sql` (and `VITE_DEMO_PASSWORD`).
Demo data: 3 branches, 15 therapists, 5 receptionists, 3 managers, 12 rooms, 100 customers,
20 services, 50 inventory items, about 5 weeks of bookings, leave requests, low-stock examples.
Every demo row is marked `is_demo = true`. Today's sample bookings are topped up at sign-in.

### Removing demo data (before real use)
Easiest and safest: create a **fresh** Supabase project and run the migrations without the seed.
To clean an existing one, run in the SQL Editor (deletes demo rows only):
```sql
-- Part 2B extras first (team schedule, customer care, laundry and orders)
delete from feedback where branch_id in (select id from branches where is_demo);
delete from waitlist where branch_id in (select id from branches where is_demo);
delete from customer_care_notes where customer_id in (select id from customers where is_demo);
delete from shift_requests where branch_id in (select id from branches where is_demo);
delete from shift_overrides where therapist_id in (select id from therapists where is_demo);
delete from holidays where branch_id in (select id from branches where is_demo);
delete from purchase_orders where branch_id in (select id from branches where is_demo);   -- lines go with them
delete from laundry_batches where branch_id in (select id from branches where is_demo);
-- billing next (it points at bookings, customers and stock)
delete from commission_statements where branch_id in (select id from branches where is_demo);
delete from therapist_pay where therapist_id in (select id from therapists where is_demo);
delete from loyalty_transactions where customer_id in (select id from customers where is_demo);
delete from payments where branch_id in (select id from branches where is_demo);
delete from customer_packages where is_demo;  delete from customer_memberships where is_demo;  delete from vouchers where is_demo;
delete from invoice_lines where invoice_id in (select id from invoices where branch_id in (select id from branches where is_demo));
delete from invoices where branch_id in (select id from branches where is_demo);
delete from cash_counts where branch_id in (select id from branches where is_demo);
delete from invoice_counters where branch_id in (select id from branches where is_demo);
delete from packages where is_demo;  delete from membership_plans where is_demo;  delete from promo_codes where is_demo;
delete from inventory_transactions where branch_id in (select id from branches where is_demo);
delete from appointments   where branch_id in (select id from branches where is_demo);
delete from stock_requests where branch_id in (select id from branches where is_demo);
delete from leave_requests where branch_id in (select id from branches where is_demo);
delete from attendance     where branch_id in (select id from branches where is_demo);
delete from inventory_stock where branch_id in (select id from branches where is_demo);
delete from service_supplies where service_id in (select id from services where is_demo);
delete from customers where is_demo;  delete from rooms where is_demo;  delete from services where is_demo;
delete from inventory_items where is_demo;  delete from suppliers where is_demo;
delete from auth.users where id in (select id from profiles where is_demo);   -- removes demo logins
delete from branches where is_demo;
update settings set value = 'false' where key = 'demo_mode';
```
Then set `VITE_DEMO_MODE=false` on Netlify and redeploy.

## First real set-up
1. Sign up on the sign-in page with the owner's email, then in the SQL Editor run once:
   `update profiles set role = 'owner' where email = 'owner@yourspa.com';`
2. Sign in as owner → **Settings**: business name, policies, branches.
3. **Services**, **Rooms**, **Inventory**: add your own.
4. Staff: each person creates an account on the sign-in page; the owner opens
   **Employees → Add staff member**, enters their email and picks role and branch.

## Tests
```bash
npm test                                   # 66 tests (bookings, leave, stock, billing, commission, reports), no setup needed
TEST_DATABASE_URL=postgres://… npm test    # adds the simultaneous-booking race test (needs scripts/db-local.sh first)
DATABASE_URL=postgres://… scripts/smoke.sh <psql args>   # browser smoke test of every screen + a full booking flow
npm run build                              # type-check + production build
```
The tests cover: no double booking (including 12 people booking the same slot at once), every booking
rule, couples bookings, reschedule/cancel policy, leave approval that never cancels a booking,
the full flow booking → check-in → session → stock deduction → records, inventory rules, and what
each account type can and cannot see.

## Backups
Supabase makes daily backups on paid plans (Database → Backups). On the free plan, export regularly:
`pg_dump "<connection string>" > backup.sql` and restore with `psql "<connection string>" < backup.sql`.

---
Copyright © 2026 Jim Porce Sumicad. All rights reserved. Developed by **JPSums**
