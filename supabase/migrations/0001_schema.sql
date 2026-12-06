-- =====================================================================
-- Spa Manager · 0001 · Tables, constraints and indexes
-- Runs on Supabase (Postgres 15+). Money is numeric, times are timestamptz.
-- =====================================================================
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
create extension if not exists pgcrypto  with schema extensions;

-- ---------- Branches ----------
create table public.branches (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,
  name        text not null,
  address     text,
  phone       text,
  timezone    text not null default 'Asia/Dubai',
  open_time   time not null default '10:00',
  close_time  time not null default '22:00',
  is_active   boolean not null default true,
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now(),
  check (close_time > open_time)
);

-- ---------- People ----------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  role        text not null default 'customer'
              check (role in ('owner','manager','receptionist','therapist','customer')),
  full_name   text not null default '',
  email       text,
  phone       text,
  branch_id   uuid references public.branches(id),
  is_active   boolean not null default true,
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now(),
  check (role in ('owner','customer') or branch_id is not null)
);
create index profiles_branch_idx on public.profiles(branch_id);
create index profiles_role_idx on public.profiles(role);

create table public.therapists (
  id              uuid primary key default gen_random_uuid(),
  profile_id      uuid not null unique references public.profiles(id) on delete cascade,
  branch_id       uuid not null references public.branches(id),
  employee_code   text not null unique,
  display_name    text not null,
  specializations text[] not null default '{}',
  bio             text,
  photo_url       text,
  hire_date       date,
  is_active       boolean not null default true,
  is_demo         boolean not null default false,
  created_at      timestamptz not null default now()
);
create index therapists_branch_idx on public.therapists(branch_id);

-- Weekly working hours. weekday: 0 = Sunday … 6 = Saturday. No row = day off.
create table public.therapist_schedules (
  id            uuid primary key default gen_random_uuid(),
  therapist_id  uuid not null references public.therapists(id) on delete cascade,
  weekday       smallint not null check (weekday between 0 and 6),
  start_time    time not null,
  end_time      time not null,
  break_start   time,
  break_end     time,
  unique (therapist_id, weekday),
  check (end_time > start_time),
  check ((break_start is null and break_end is null)
      or (break_start is not null and break_end is not null and break_end > break_start))
);

create table public.customers (
  id                      uuid primary key default gen_random_uuid(),
  profile_id              uuid unique references public.profiles(id) on delete set null,
  full_name               text not null check (length(trim(full_name)) > 0),
  phone                   text,
  email                   text,
  home_branch_id          uuid references public.branches(id),
  preferred_therapist_id  uuid references public.therapists(id) on delete set null,
  notes                   text,
  loyalty_points          integer not null default 0,
  is_demo                 boolean not null default false,
  created_at              timestamptz not null default now()
);
create index customers_name_idx on public.customers(lower(full_name));
create index customers_phone_idx on public.customers(phone);

-- ---------- Rooms ----------
create table public.rooms (
  id          uuid primary key default gen_random_uuid(),
  branch_id   uuid not null references public.branches(id),
  name        text not null,
  room_type   text not null check (room_type in ('single','couple','thai','foot','vip')),
  -- Manual state only. "Reserved" and "Occupied" are worked out from appointments.
  status      text not null default 'available'
              check (status in ('available','cleaning','maintenance','out_of_service')),
  equipment   text[] not null default '{}',
  is_active   boolean not null default true,
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now(),
  unique (branch_id, name)
);

-- ---------- Services ----------
create table public.services (
  id                      uuid primary key default gen_random_uuid(),
  name                    text not null unique,
  description             text,
  category                text not null default 'Massage',
  duration_min            integer not null check (duration_min between 15 and 480),
  price                   numeric(10,2) not null check (price >= 0),
  required_specialization text,            -- null = any therapist can do it
  allowed_room_types      text[] not null default '{single}',
  therapists_required     smallint not null default 1 check (therapists_required in (1,2)),
  buffer_min              integer not null default 15 check (buffer_min between 0 and 120),
  commission_type         text not null default 'percent' check (commission_type in ('percent','fixed')),
  commission_value        numeric(10,2) not null default 10 check (commission_value >= 0),
  image_url               text,
  is_active               boolean not null default true,
  is_demo                 boolean not null default false,
  created_at              timestamptz not null default now()
);

-- ---------- Appointments ----------
create table public.appointments (
  id                    uuid primary key default gen_random_uuid(),
  branch_id             uuid not null references public.branches(id),
  customer_id           uuid not null references public.customers(id),
  service_id            uuid not null references public.services(id),
  therapist_id          uuid not null references public.therapists(id),
  room_id               uuid not null references public.rooms(id),
  starts_at             timestamptz not null,
  ends_at               timestamptz not null,
  busy_until            timestamptz not null,   -- ends_at + preparation/cleaning time
  status                text not null default 'confirmed'
                        check (status in ('confirmed','checked_in','in_progress','completed','cancelled','no_show')),
  source                text not null default 'reception'
                        check (source in ('online','walk_in','phone','reception')),
  group_id              uuid,                   -- couples / group bookings share this
  shares_room           boolean not null default false, -- 2nd person of a couples booking
  recurrence_id         uuid,
  price                 numeric(10,2) not null check (price >= 0),
  notes                 text,
  cancel_reason         text,
  checked_in_at         timestamptz,
  started_at            timestamptz,
  completed_at          timestamptz,
  cancelled_at          timestamptz,
  actual_minutes        integer,
  supplies_deducted_at  timestamptz,
  created_by            uuid references public.profiles(id),
  is_demo               boolean not null default false,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  check (ends_at > starts_at and busy_until >= ends_at),

  -- THE double-booking guard. The database itself refuses two live appointments
  -- that overlap for the same therapist or the same room, even if two people
  -- press "Book" at the very same moment.
  constraint appt_no_therapist_overlap exclude using gist
    (therapist_id with =, tstzrange(starts_at, busy_until) with &&)
    where (status in ('confirmed','checked_in','in_progress')),
  constraint appt_no_room_overlap exclude using gist
    (room_id with =, tstzrange(starts_at, busy_until) with &&)
    where (status in ('confirmed','checked_in','in_progress') and not shares_room)
);
create index appt_branch_start_idx    on public.appointments(branch_id, starts_at);
create index appt_therapist_start_idx on public.appointments(therapist_id, starts_at);
create index appt_customer_idx        on public.appointments(customer_id, starts_at desc);
create index appt_group_idx           on public.appointments(group_id) where group_id is not null;

-- ---------- Attendance ----------
create table public.attendance (
  id                uuid primary key default gen_random_uuid(),
  profile_id        uuid not null references public.profiles(id) on delete cascade,
  branch_id         uuid not null references public.branches(id),
  work_date         date not null,
  check_in_at       timestamptz,
  check_out_at      timestamptz,
  late_minutes      integer not null default 0,
  break_started_at  timestamptz,
  break_minutes     integer not null default 0,
  unique (profile_id, work_date)
);
create index attendance_branch_date_idx on public.attendance(branch_id, work_date);

-- ---------- Leave ----------
create table public.leave_types (
  id                 uuid primary key default gen_random_uuid(),
  code               text not null unique,
  name               text not null,
  default_days       numeric(5,1),          -- yearly allowance; null = no fixed balance
  is_paid            boolean not null default true,
  requires_document  boolean not null default false,
  is_active          boolean not null default true
);

create table public.leave_balances (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null references public.profiles(id) on delete cascade,
  leave_type_id  uuid not null references public.leave_types(id) on delete cascade,
  year           integer not null,
  entitled       numeric(5,1) not null default 0,
  used           numeric(5,1) not null default 0 check (used >= 0),
  unique (profile_id, leave_type_id, year)
);

create table public.leave_requests (
  id             uuid primary key default gen_random_uuid(),
  profile_id     uuid not null references public.profiles(id) on delete cascade,
  branch_id      uuid not null references public.branches(id),
  leave_type_id  uuid not null references public.leave_types(id),
  start_date     date not null,
  end_date       date not null,
  days           numeric(5,1) not null check (days >= 0),
  reason         text,
  document_path  text,
  status         text not null default 'pending'
                 check (status in ('pending','approved','rejected','cancelled')),
  decided_by     uuid references public.profiles(id),
  decided_at     timestamptz,
  decision_note  text,
  is_demo        boolean not null default false,
  created_at     timestamptz not null default now(),
  check (end_date >= start_date)
);
create index leave_req_profile_idx on public.leave_requests(profile_id, start_date);
create index leave_req_branch_idx  on public.leave_requests(branch_id, status);

-- ---------- Inventory ----------
create table public.suppliers (
  id            uuid primary key default gen_random_uuid(),
  name          text not null unique,
  contact_name  text,
  phone         text,
  email         text,
  is_demo       boolean not null default false
);

-- Product catalogue (shared by all branches)
create table public.inventory_items (
  id             uuid primary key default gen_random_uuid(),
  sku            text not null unique,
  barcode        text,
  name           text not null,
  category       text not null,
  unit           text not null check (unit in ('bottle','ml','l','piece','box','pack','kg','g','set','pair')),
  is_reusable    boolean not null default false,   -- towels, tools, beds: never "used up"
  supplier_id    uuid references public.suppliers(id) on delete set null,
  cost_per_unit  numeric(10,2) not null default 0 check (cost_per_unit >= 0),
  photo_url      text,
  is_active      boolean not null default true,
  is_demo        boolean not null default false,
  created_at     timestamptz not null default now()
);

-- Stock on hand, per branch
create table public.inventory_stock (
  id                uuid primary key default gen_random_uuid(),
  item_id           uuid not null references public.inventory_items(id) on delete cascade,
  branch_id         uuid not null references public.branches(id),
  quantity          numeric(12,2) not null default 0 check (quantity >= 0),
  min_level         numeric(12,2) not null default 0,
  max_level         numeric(12,2),
  storage_location  text,
  batch_no          text,
  purchase_date     date,
  expiry_date       date,
  updated_at        timestamptz not null default now(),
  unique (item_id, branch_id)
);

-- Every stock movement, forever (never edited or deleted)
create table public.inventory_transactions (
  id              uuid primary key default gen_random_uuid(),
  item_id         uuid not null references public.inventory_items(id),
  branch_id       uuid not null references public.branches(id),
  type            text not null check (type in
                  ('receive','issue','adjust','transfer_in','transfer_out','damaged','expired','consumption')),
  quantity        numeric(12,2) not null,          -- signed change (+ in, − out)
  balance_after   numeric(12,2) not null,
  reason          text,
  appointment_id  uuid references public.appointments(id),
  created_by      uuid references public.profiles(id),
  created_at      timestamptz not null default now()
);
create index inv_tx_item_idx on public.inventory_transactions(branch_id, item_id, created_at desc);
-- A finished session can only ever use up each item once.
create unique index inv_tx_one_consumption_per_appt
  on public.inventory_transactions(appointment_id, item_id) where type = 'consumption';

-- What each service uses up
create table public.service_supplies (
  service_id  uuid not null references public.services(id) on delete cascade,
  item_id     uuid not null references public.inventory_items(id) on delete cascade,
  quantity    numeric(10,2) not null check (quantity > 0),
  primary key (service_id, item_id)
);

create table public.stock_requests (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches(id),
  requested_by  uuid not null references public.profiles(id),
  kind          text not null check (kind in ('supply','damage','missing')),
  item_id       uuid references public.inventory_items(id),
  quantity      numeric(12,2) check (quantity is null or quantity > 0),
  note          text,
  status        text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by    uuid references public.profiles(id),
  decided_at    timestamptz,
  decision_note text,
  is_demo       boolean not null default false,
  created_at    timestamptz not null default now()
);
create index stock_req_branch_idx on public.stock_requests(branch_id, status);

-- ---------- Notifications, audit, settings ----------
create table public.notifications (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references public.profiles(id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text,
  link        text,
  read_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index notif_user_idx on public.notifications(user_id, created_at desc);

create table public.audit_logs (
  id          bigint generated always as identity primary key,
  actor_id    uuid,
  branch_id   uuid,
  action      text not null,
  entity      text not null,
  entity_id   text,
  details     jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index audit_branch_idx on public.audit_logs(branch_id, created_at desc);

create table public.settings (
  key         text primary key,
  value       jsonb not null,
  updated_by  uuid,
  updated_at  timestamptz not null default now()
);

insert into public.settings(key, value) values
  ('business_name',          '"Spa Manager"'),
  ('currency',               '"AED"'),
  ('cancellation_hours',     '4'),    -- customers may cancel/reschedule until this many hours before
  ('online_lead_minutes',    '60'),   -- earliest online booking = now + this
  ('late_grace_minutes',     '15'),   -- after this, a missing check-in shows as Absent
  ('reserved_window_minutes','30'),   -- therapist/room shows Reserved this long before a booking
  ('slot_interval_minutes',  '30');

insert into public.leave_types(code, name, default_days, is_paid, requires_document) values
  ('annual',       'Annual leave',       30,   true,  false),
  ('sick',         'Sick leave',         15,   true,  true),
  ('emergency',    'Emergency leave',    5,    true,  false),
  ('unpaid',       'Unpaid leave',       null, false, false),
  ('compensatory', 'Compensatory leave', null, true,  false);

-- keep updated_at fresh
create function public._touch_updated_at() returns trigger
language plpgsql set search_path = public as $$
begin new.updated_at := now(); return new; end $$;

create trigger appointments_touch before update on public.appointments
  for each row execute function public._touch_updated_at();
create trigger inventory_stock_touch before update on public.inventory_stock
  for each row execute function public._touch_updated_at();
