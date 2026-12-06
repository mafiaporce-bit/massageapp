# Features and limitations

## Built in Part 1 (working, tested)

**Accounts and access**
- Sign in / customer sign-up, 5 roles with separate screens, role and branch rules enforced in the database.
- Owner adds staff from registered accounts, changes role/branch, deactivates accounts.
- Light and dark mode, installable PWA, phone bottom navigation, PC sidebar. Idle sign-out for staff.

**Appointments**
- Day (grid per therapist), week and month views; online, walk-in, telephone and reception bookings.
- Booking checks, all in the database: therapist availability, qualification, working hours, break,
  approved leave, room type and availability, duration, preparation/cleaning time, existing bookings,
  essential supplies (blocks same-day, warns for later dates), branch opening hours.
- Double booking impossible (table constraints, tested with 12 simultaneous bookings).
- Smart therapist assignment (qualified → free → customer's preferred → lightest day and week);
  staff can pick someone else, protections still apply.
- Couples bookings (two therapists, one room), weekly recurring bookings.
- Reschedule, reassign, cancel (with customer policy window), check-in, no-show.

**Live sessions**
- Check-in notifies the therapist → Start session → live countdown (warning at 5 minutes) → Complete.
- Completion records actual minutes, deducts consumables once (never twice), sets the room to cleaning;
  the next session cannot start until cleaning is confirmed.

**Live therapist status and rooms**
- 7 colour-coded statuses worked out from attendance, schedule, breaks, leave and bookings; current
  customer, countdown, next appointment, next available time, massages and hours today, room.
- Room board: available / reserved / occupied / cleaning / maintenance / out of service, remaining
  time, next booking, equipment; confirm cleaning; add and edit rooms.

**Therapist app (phone-first)**
- Home (check in/out, break, session countdown, numbers), My Schedule (day/week/month), My Sessions
  (today + completed history), My Leaves, Profile, supply requests, damage/missing reports, notifications.
- Numbers come only from completed sessions.

**Leave**
- Configurable leave types and yearly allowances, balances, request with optional document upload.
- Manager review shows balance, clashing bookings and day-by-day staffing before deciding.
- Approved leave removes the therapist from availability. Clashing bookings are never cancelled:
  they are listed under "Needs reassignment". Team leave calendar.

**Inventory**
- 50-item catalogue across 12 categories, stock per branch, min/max levels, batch, expiry, location.
- Receive, issue, stock count, damaged, expired, transfer between branches; full movement history.
- Low-stock and expiry alerts, supply requests with approve-and-issue, service supply templates,
  reusable items (towels, tools, beds) never deducted.

**Other**
- Customers (search, register, edit, history, book), services (full editor), notifications centre,
  settings (policies, branches), audit log, multi-branch with owner branch switcher, demo mode.

## Coming in Part 2
- Billing / point of sale: payments, split and partial payments, deposits, refunds, discounts, receipts,
  cash reconciliation, tax settings.
- Commission and salary: rules, tiers, tips, statements (review, lock, export). My Earnings for therapists.
- Memberships, packages, gift vouchers, promo codes, loyalty points earning.
- Owner dashboard with revenue, profit, charts, drill-down, branch comparison.
- Reports with PDF / Excel / CSV export.
- Full scheduling calendar (shift swaps, split shifts, holidays, overtime), attendance history and
  timesheets, QR attendance, schedule-change requests.
- Customer extras: confidential notes with consent, duplicate detection and merge, ratings and feedback,
  waiting list, group bookings.
- Towel laundry cycle, purchase orders, barcode camera scanning, stock forecasts, physical count sheets.
- AI assistant (answers from real records, within the user's permissions).
- Email / SMS / WhatsApp notifications (need paid external accounts), notification preferences.
- Service extensions and corrections with approval, branch-specific prices, promotional prices.
- In-app two-step sign-in set-up.

## Limitations to know about
- **On-device mode** (no Supabase connected): everything works, but data lives in that one browser. Staff on
  different devices do not see each other's changes; clearing the browser's site data erases it. Live
  updates work between tabs of the same browser only. Connect Supabase for real multi-user use.
- Photos: people and products show initials / no photo (photo upload comes in Part 2).
- Online payment is not included; customers pay at the spa.
- A session cannot run past midnight; bookings must fit inside branch opening hours.
- Staff accounts start as a customer sign-up and are then promoted by the owner (no invite emails yet).
- Booking reminders are in-app only until email/SMS is connected.
- Live updates need Supabase Realtime; if it is unreachable the screens refresh every 30–60 seconds.
