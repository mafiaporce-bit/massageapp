# Security

## How the app is protected
- **Rules are enforced in the database.** The browser holds only the public (publishable) key. Every
  table has Row Level Security; every change to bookings, stock, leave, attendance, roles or settings
  goes through a database function that checks who is asking. Editing the app's code in a browser
  cannot bypass a rule.
- **Role-based access** (`supabase/migrations/0002_security.sql`):
  - Owner: everything, all branches.
  - Manager: own branch (staff, schedules, leave decisions, stock).
  - Receptionist: own branch bookings, customers, rooms; cannot move stock or decide leave.
  - Therapist: only their own sessions, attendance, leave and numbers. Sees a customer's **name only**
    for their own sessions (no phone, email or front-desk notes). Cannot change commission rates.
  - Customer: only their own bookings and profile.
  - Not signed in: nothing.
- **Sign-up cannot grant a staff role.** New accounts are always customers; only the owner promotes.
- **Double booking is blocked by the table itself** (exclusion constraints on therapist and room), so
  it holds even when several people book at the same moment.
- **Audit trail:** bookings, check-ins, sessions, stock movements, leave decisions, role changes and
  settings changes are written to `audit_logs`. The app has no way to edit or delete them.
  Stock movements (`inventory_transactions`) are append-only.
- **Passwords** are hashed by Supabase Auth (bcrypt). The app never sees or stores them.
- **Sessions:** short-lived tokens refreshed automatically; staff are signed out after 60 minutes idle.
- **Transport:** HTTPS only (Netlify + Supabase). `netlify.toml` adds HSTS, a Content-Security-Policy,
  no-framing and no-sniff headers.
- **Documents:** leave documents go to a private bucket, 5 MB limit, PDF/JPG/PNG/WebP only; readable by
  the uploader, their branch manager and the owner through short-lived links.
- **Input validation:** all values are checked again in the database functions (dates, quantities,
  reasons, ownership); SQL is parameterised, so SQL injection is not possible through the API.
- **No secrets in the front end.** `.env` holds only the public URL and publishable key.
  The `service_role` key is never used by this app. Do not add it.

## Your checklist before going live
1. Use a fresh Supabase project without demo data (or remove it, see README) and set `VITE_DEMO_MODE=false`.
2. Keep "Confirm email" on and configure your own SMTP sender in Supabase.
3. Turn on **leaked password protection** and set a minimum password length (Authentication → Policies).
4. Turn on **two-step sign-in (MFA)** in Supabase Auth for owner and manager accounts
   (the in-app enrolment screen comes in Part 2).
5. Enable backups (paid plan) or schedule `pg_dump` exports; test a restore once.
6. Keep the GitHub repo private. Rotate the Supabase keys if they are ever shared by mistake.
7. In Supabase → Advisors, review any security warnings after each database change.

## On-device mode
Without Supabase, the database runs inside the browser. The same rules (RLS, functions) still decide what
each signed-in role can see and do, but the data file is on that device: anyone with access to the device's
browser could read it with developer tools. Use it for demos and trials, not for real customer records.

## Known limits (Part 1)
- Two-step sign-in is available in Supabase but has no in-app set-up screen yet.
- The demo password is public by design; never reuse demo accounts for real work.
- Online payments are not included yet, so no card data touches the system.
- Health-related customer notes (allergies etc.) with consent tracking are planned for Part 2;
  do not put medical details in the general notes field until then.

## Reporting a problem
Contact the developer (JPSums) with the steps to reproduce. Do not post security issues publicly.
