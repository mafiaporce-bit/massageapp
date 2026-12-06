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

## Built in Part 2A (working, tested)

**Billing / point of sale** (Billing page, and "Bill" on any checked-in or finished booking)
- "Ready to bill" list, open invoices, new walk-in sale. A booking can never be billed twice.
- Add treatments, retail products (stock goes down when paid), packages, memberships, gift vouchers, tips.
- Split and partial payments (deposits) by cash (change worked out), card, bank transfer, gift voucher or points.
- Discounts with a reason (front desk limited to a set %, managers any), promo codes, member discounts applied
  automatically, package sessions used with one tap.
- VAT (default 5%, prices include VAT; can be changed to "added on top"), TRN and footer on the printed receipt.
- Refunds (managers only, with reason; points taken back), cancel unpaid invoices, end-of-day cash count with
  difference alert to the manager.

**Commission and salary**
- Per-treatment commission (% or fixed), per-therapist override, retail commission, monthly bonus tiers, tips.
- Monthly statements: refresh, adjust with a note, lock (therapists are notified), owner can unlock; CSV / Excel / PDF.
- My Earnings for therapists: this month live, bonus ladder, paid items, past statements.

**Offers**: membership plans, packages, gift vouchers (sold or given free), promo codes, loyalty points
(earn rate and value), customer wallet for staff and for the customer.

**Owner dashboard (Revenue)**: net sales, revenue before VAT, gross profit estimate, invoices and average ticket,
treatments, tips, refunds, discounts, each compared with the previous period; sales/treatments chart with
drill-down to that day's invoices; branch comparison; what sold; top treatments; therapists; payment methods;
booking channels; no-show rate.

**Reports** (15, with CSV / Excel / PDF): sales by day, invoices, payments and refunds, sales by treatment, retail,
therapist performance, commission, leave, customers, gift vouchers, packages, appointments, stock on hand,
stock movements, cash counts.

## Coming in Part 2B
- Full scheduling calendar (shift swaps, split shifts, holidays, overtime), attendance history and
  timesheets, QR attendance, schedule-change requests.
- Customer extras: confidential notes with consent, duplicate detection and merge, ratings and feedback,
  waiting list, group bookings.
- Towel laundry cycle, purchase orders, barcode camera scanning, stock forecasts, physical count sheets.
- AI assistant (answers from real records, within the user's permissions).
- Email / SMS / WhatsApp notifications (need paid external accounts), notification preferences.

## Later / not planned yet
- Service extensions and corrections with approval, branch-specific and promotional prices.
- Online card payment, in-app two-step sign-in set-up.

## Limitations to know about
- **On-device mode** (no Supabase connected): everything works, but data lives in that one browser. Staff on
  different devices do not see each other's changes; clearing the browser's site data erases it. Live
  updates work between tabs of the same browser only. Connect Supabase for real multi-user use.
- Photos: people and products show initials / no photo (photo upload comes in Part 2).
- Online payment is not included; customers pay at the spa (Billing records card, cash, transfer, vouchers, points).
- The profit figure is an estimate: rent, salaries and other running costs are not included.
- Receipts are printed from the browser (any printer, or "Save as PDF").
- A session cannot run past midnight; bookings must fit inside branch opening hours.
- Staff accounts start as a customer sign-up and are then promoted by the owner (no invite emails yet).
- Booking reminders are in-app only until email/SMS is connected.
- Live updates need Supabase Realtime; if it is unreachable the screens refresh every 30–60 seconds.
