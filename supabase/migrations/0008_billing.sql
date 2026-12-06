-- =====================================================================
-- Spa Manager · 0008 · Billing and point of sale
-- Invoices, payments (split, partial, deposits), refunds, discounts, promo
-- codes, tax, tips, memberships, packages, gift vouchers, loyalty points and
-- the end-of-day cash count. Every change goes through a function below.
-- =====================================================================

-- ---------- settings used by billing ----------
insert into public.settings(key, value) values
  ('tax_rate',                   '5'),      -- percent (UAE VAT)
  ('tax_inclusive',              'true'),   -- menu prices already include tax
  ('tax_number',                 '""'),     -- printed on receipts (TRN)
  ('receipt_footer',             '"Thank you for visiting. See you again soon."'),
  ('loyalty_earn_per',           '10'),     -- 1 point for every 10 (currency) paid; 0 = off
  ('loyalty_point_value',        '0.1'),    -- 1 point is worth this much when redeemed
  ('max_staff_discount_percent', '10'),     -- front desk can give up to this; managers any amount
  ('product_commission_percent', '5')       -- therapists earn this on retail they sell
on conflict (key) do nothing;

-- A number as people write it: 100, 12.5, 0.25 (no trailing zeros)
create function public._num(p numeric) returns text
language sql immutable set search_path = public as $$
  select rtrim(to_char(p, 'FM999999999990.99'), '.')
$$;

-- Same as 0003, with quantities written as 30 / 12.5 instead of "30##" in messages
create or replace function public._stock_change(
  p_item uuid, p_branch uuid, p_type text, p_delta numeric,
  p_reason text default null, p_appointment uuid default null, p_clamp boolean default false
) returns numeric
language plpgsql security definer set search_path = public as $fn$
declare v_stock inventory_stock; v_item inventory_items; v_new numeric; v_delta numeric := p_delta;
begin
  select * into v_item from inventory_items where id = p_item;
  if not found then perform _fail('Item not found'); end if;

  insert into inventory_stock(item_id, branch_id, quantity) values (p_item, p_branch, 0)
  on conflict (item_id, branch_id) do nothing;
  select * into v_stock from inventory_stock where item_id = p_item and branch_id = p_branch for update;

  if v_stock.quantity + v_delta < 0 then
    if p_clamp then v_delta := -v_stock.quantity;
    else perform _fail(format('Only %s %s of %s in stock', _num(v_stock.quantity), v_item.unit, v_item.name));
    end if;
  end if;
  v_new := v_stock.quantity + v_delta;

  update inventory_stock set quantity = v_new where id = v_stock.id;
  insert into inventory_transactions(item_id, branch_id, type, quantity, balance_after, reason, appointment_id, created_by)
  values (p_item, p_branch, p_type, v_delta, v_new, p_reason, p_appointment, auth.uid());

  if v_delta < 0 and v_new <= v_stock.min_level and v_stock.quantity > v_stock.min_level then
    perform _notify_managers(p_branch, 'low_stock', 'Low stock: ' || v_item.name,
      format('%s %s left (minimum %s).', _num(v_new), v_item.unit, _num(v_stock.min_level)), '/inventory');
  end if;
  return v_new;
end $fn$;

create function public._setting_num(p_key text, p_default numeric) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::numeric from settings where key = p_key and jsonb_typeof(value) = 'number'), p_default)
$$;
create function public._setting_bool(p_key text, p_default boolean) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::boolean from settings where key = p_key and jsonb_typeof(value) = 'boolean'), p_default)
$$;

-- retail price (null = not sold to customers)
alter table public.inventory_items add column sale_price numeric(10,2) check (sale_price is null or sale_price >= 0);

-- =========================== TABLES ===========================
create table public.membership_plans (
  id                        uuid primary key default gen_random_uuid(),
  name                      text not null unique,
  description               text,
  price                     numeric(10,2) not null check (price >= 0),
  duration_days             integer not null check (duration_days between 1 and 1095),
  service_discount_percent  numeric(5,2) not null default 0 check (service_discount_percent between 0 and 100),
  product_discount_percent  numeric(5,2) not null default 0 check (product_discount_percent between 0 and 100),
  is_active                 boolean not null default true,
  is_demo                   boolean not null default false,
  created_at                timestamptz not null default now()
);

create table public.packages (
  id           uuid primary key default gen_random_uuid(),
  name         text not null unique,
  description  text,
  service_id   uuid not null references public.services(id),
  sessions     integer not null check (sessions between 2 and 100),
  price        numeric(10,2) not null check (price >= 0),
  valid_days   integer not null default 365 check (valid_days between 7 and 1095),
  is_active    boolean not null default true,
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now()
);

create table public.promo_codes (
  id           uuid primary key default gen_random_uuid(),
  code         text not null unique check (code = upper(code) and length(code) between 3 and 20 and code ~ '^[A-Z0-9-]+$'),
  description  text,
  kind         text not null check (kind in ('percent','fixed')),
  value        numeric(10,2) not null check (value > 0),
  min_spend    numeric(10,2) not null default 0 check (min_spend >= 0),
  valid_from   date,
  valid_to     date,
  max_uses     integer check (max_uses is null or max_uses > 0),
  used_count   integer not null default 0,
  is_active    boolean not null default true,
  is_demo      boolean not null default false,
  created_at   timestamptz not null default now(),
  check (kind <> 'percent' or value <= 100),
  check (valid_to is null or valid_from is null or valid_to >= valid_from)
);

create table public.invoice_counters (
  branch_id  uuid primary key references public.branches(id),
  next_no    integer not null default 1
);

create table public.invoices (
  id               uuid primary key default gen_random_uuid(),
  branch_id        uuid not null references public.branches(id),
  invoice_no       text not null unique,
  customer_id      uuid references public.customers(id),
  status           text not null default 'open' check (status in ('open','paid','void','refunded')),
  subtotal         numeric(12,2) not null default 0,   -- items after member/package discounts, before invoice discount, no tips
  discount_kind    text check (discount_kind in ('percent','fixed')),
  discount_value   numeric(10,2),
  discount_reason  text,
  promo_code_id    uuid references public.promo_codes(id),
  discount_total   numeric(12,2) not null default 0,   -- manual + promo discount
  tax_total        numeric(12,2) not null default 0,
  tip_total        numeric(12,2) not null default 0,
  total            numeric(12,2) not null default 0,   -- what the customer pays (incl. tax and tips)
  paid_total       numeric(12,2) not null default 0,   -- payments minus refunds
  refunded_total   numeric(12,2) not null default 0,
  points_earned    integer not null default 0,
  notes            text,
  created_by       uuid references public.profiles(id),
  closed_by        uuid references public.profiles(id),
  created_at       timestamptz not null default now(),
  closed_at        timestamptz,
  voided_at        timestamptz,
  void_reason      text,
  is_demo          boolean not null default false
);
create index invoices_branch_created_idx on public.invoices(branch_id, created_at desc);
create index invoices_branch_closed_idx  on public.invoices(branch_id, closed_at);
create index invoices_customer_idx       on public.invoices(customer_id, created_at desc);

create table public.customer_packages (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references public.customers(id),
  package_id       uuid not null references public.packages(id),
  service_id       uuid not null references public.services(id),
  sessions_total   integer not null check (sessions_total > 0),
  sessions_used    integer not null default 0 check (sessions_used >= 0 and sessions_used <= sessions_total),
  price            numeric(10,2) not null default 0,
  expires_on       date not null,
  status           text not null default 'active' check (status in ('active','cancelled')),
  invoice_line_id  uuid,
  is_demo          boolean not null default false,
  created_at       timestamptz not null default now()
);
create index cust_pkg_customer_idx on public.customer_packages(customer_id);

create table public.invoice_lines (
  id                   uuid primary key default gen_random_uuid(),
  invoice_id           uuid not null references public.invoices(id) on delete cascade,
  kind                 text not null check (kind in ('service','product','package','membership','voucher','tip')),
  appointment_id       uuid references public.appointments(id),
  service_id           uuid references public.services(id),
  item_id              uuid references public.inventory_items(id),
  package_id           uuid references public.packages(id),
  plan_id              uuid references public.membership_plans(id),
  therapist_id         uuid references public.therapists(id),
  description          text not null,
  qty                  numeric(10,2) not null default 1 check (qty > 0),
  unit_price           numeric(10,2) not null check (unit_price >= 0),
  line_discount        numeric(12,2) not null default 0,  -- member discount or package session (worked out automatically)
  discount_note        text,
  customer_package_id  uuid references public.customer_packages(id),
  package_credit       numeric(10,2),                      -- value of the package session used (for commission)
  line_total           numeric(12,2) not null default 0,   -- qty × price − line discount
  net                  numeric(12,2) not null default 0,   -- after its share of the invoice discount
  tax                  numeric(12,2) not null default 0,
  commission_base      numeric(12,2) not null default 0,
  commission_amount    numeric(12,2) not null default 0,
  recipient_name       text,                               -- gift voucher "for"
  voided               boolean not null default false,
  created_at           timestamptz not null default now()
);
create index inv_lines_invoice_idx   on public.invoice_lines(invoice_id);
create index inv_lines_therapist_idx on public.invoice_lines(therapist_id) where therapist_id is not null;
-- A booking can only be on one (not voided) invoice: it can never be charged twice.
create unique index inv_lines_one_bill_per_appt on public.invoice_lines(appointment_id)
  where appointment_id is not null and not voided;

alter table public.customer_packages add constraint cust_pkg_line_fk
  foreign key (invoice_line_id) references public.invoice_lines(id);

create table public.customer_memberships (
  id               uuid primary key default gen_random_uuid(),
  customer_id      uuid not null references public.customers(id),
  plan_id          uuid not null references public.membership_plans(id),
  starts_on        date not null,
  ends_on          date not null,
  status           text not null default 'active' check (status in ('active','cancelled')),
  invoice_line_id  uuid references public.invoice_lines(id),
  is_demo          boolean not null default false,
  created_at       timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create index cust_mem_customer_idx on public.customer_memberships(customer_id, ends_on);

create table public.vouchers (
  id                     uuid primary key default gen_random_uuid(),
  code                   text not null unique,
  initial_value          numeric(10,2) not null check (initial_value > 0),
  balance                numeric(10,2) not null check (balance >= 0 and balance <= initial_value),
  recipient_name         text,
  purchaser_customer_id  uuid references public.customers(id),
  branch_id              uuid references public.branches(id),
  expires_on             date not null,
  status                 text not null default 'active' check (status in ('active','void')),
  note                   text,
  invoice_line_id        uuid references public.invoice_lines(id),
  created_by             uuid references public.profiles(id),
  is_demo                boolean not null default false,
  created_at             timestamptz not null default now()
);

create table public.payments (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.invoices(id),
  branch_id   uuid not null references public.branches(id),
  kind        text not null check (kind in ('payment','refund')),
  method      text not null check (method in ('cash','card','transfer','voucher','points')),
  amount      numeric(12,2) not null,              -- + paid in, − paid back
  reference   text,
  voucher_id  uuid references public.vouchers(id),
  points      integer,
  local_date  date not null,                       -- the branch's calendar day (for the cash count)
  created_by  uuid references public.profiles(id),
  is_demo     boolean not null default false,
  created_at  timestamptz not null default now(),
  check ((kind = 'payment' and amount > 0) or (kind = 'refund' and amount < 0))
);
create index payments_branch_day_idx on public.payments(branch_id, local_date);
create index payments_invoice_idx    on public.payments(invoice_id);

create table public.loyalty_transactions (
  id          uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  invoice_id  uuid references public.invoices(id),
  points      integer not null check (points <> 0),
  reason      text not null,
  created_by  uuid references public.profiles(id),
  created_at  timestamptz not null default now()
);
create index loyalty_customer_idx on public.loyalty_transactions(customer_id, created_at desc);

-- pay settings per therapist (kept apart from `therapists`, which customers can read)
create table public.therapist_pay (
  therapist_id        uuid primary key references public.therapists(id) on delete cascade,
  base_salary         numeric(10,2) not null default 0 check (base_salary >= 0),
  commission_percent  numeric(5,2) check (commission_percent is null or commission_percent between 0 and 100), -- overrides the service's %
  updated_by          uuid references public.profiles(id),
  updated_at          timestamptz not null default now()
);

create table public.cash_counts (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references public.branches(id),
  count_date     date not null,
  opening_float  numeric(10,2) not null default 0,
  expected       numeric(12,2) not null,
  counted        numeric(12,2) not null,
  difference     numeric(12,2) not null,
  note           text,
  counted_by     uuid references public.profiles(id),
  created_at     timestamptz not null default now(),
  unique (branch_id, count_date)
);

-- =========================== SECURITY ===========================
alter table public.membership_plans     enable row level security;
alter table public.packages             enable row level security;
alter table public.promo_codes          enable row level security;
alter table public.invoice_counters     enable row level security;
alter table public.invoices             enable row level security;
alter table public.invoice_lines        enable row level security;
alter table public.customer_packages    enable row level security;
alter table public.customer_memberships enable row level security;
alter table public.vouchers             enable row level security;
alter table public.payments             enable row level security;
alter table public.loyalty_transactions enable row level security;
alter table public.cash_counts          enable row level security;
alter table public.therapist_pay        enable row level security;

revoke all on public.membership_plans, public.packages, public.promo_codes, public.invoice_counters, public.invoices,
              public.invoice_lines, public.customer_packages, public.customer_memberships, public.vouchers,
              public.payments, public.loyalty_transactions, public.cash_counts, public.therapist_pay from anon, authenticated;
grant select on public.membership_plans, public.packages, public.promo_codes, public.invoices, public.invoice_lines,
                public.customer_packages, public.customer_memberships, public.vouchers, public.payments,
                public.loyalty_transactions, public.cash_counts to authenticated;
grant insert, update on public.membership_plans, public.packages to authenticated;
grant insert (code, description, kind, value, min_spend, valid_from, valid_to, max_uses, is_active),
      update (description, kind, value, min_spend, valid_from, valid_to, max_uses, is_active)
      on public.promo_codes to authenticated;    -- used_count only through billing

-- offers: active ones are visible to everyone signed in; only the owner changes them
create policy plans_read on public.membership_plans for select to authenticated
  using (is_active or (select app_role()) in ('owner','manager','receptionist'));
create policy plans_insert on public.membership_plans for insert to authenticated with check ((select app_role()) = 'owner');
create policy plans_update on public.membership_plans for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');
create policy packages_read on public.packages for select to authenticated
  using (is_active or (select app_role()) in ('owner','manager','receptionist'));
create policy packages_insert on public.packages for insert to authenticated with check ((select app_role()) = 'owner');
create policy packages_update on public.packages for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');

-- promo codes: front desk can see them, owner and managers make them
create policy promo_read on public.promo_codes for select to authenticated
  using ((select app_role()) in ('owner','manager','receptionist'));
create policy promo_insert on public.promo_codes for insert to authenticated
  with check ((select app_role()) in ('owner','manager'));
create policy promo_update on public.promo_codes for update to authenticated
  using ((select app_role()) in ('owner','manager')) with check ((select app_role()) in ('owner','manager'));

-- invoices and everything on them: front desk of the branch, or the customer's own
create policy invoices_read on public.invoices for select to authenticated using (
  can_work_branch(branch_id) or (customer_id = (select app_customer_id()) and status <> 'void')
);
create policy inv_lines_read on public.invoice_lines for select to authenticated using (
  exists (select 1 from invoices i where i.id = invoice_id
          and (can_work_branch(i.branch_id) or (i.customer_id = (select app_customer_id()) and i.status <> 'void')))
);
create policy payments_read on public.payments for select to authenticated using (
  can_work_branch(branch_id)
  or exists (select 1 from invoices i where i.id = invoice_id and i.customer_id = (select app_customer_id()))
);
create policy cust_pkg_read on public.customer_packages for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist') or customer_id = (select app_customer_id())
);
create policy cust_mem_read on public.customer_memberships for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist') or customer_id = (select app_customer_id())
);
create policy vouchers_read on public.vouchers for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist') or purchaser_customer_id = (select app_customer_id())
);
create policy loyalty_read on public.loyalty_transactions for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist') or customer_id = (select app_customer_id())
);
create policy cash_read on public.cash_counts for select to authenticated using (can_work_branch(branch_id));
-- pay: the owner, the therapist's branch manager, and the therapist themself (changed only through set_therapist_pay)
grant select on public.therapist_pay to authenticated;
create policy pay_read on public.therapist_pay for select to authenticated using (
  therapist_id = (select app_therapist_id())
  or exists (select 1 from therapists t where t.id = therapist_id and can_manage_branch(t.branch_id))
);

-- =========================== INTERNAL HELPERS ===========================
create function public._next_invoice_no(p_branch uuid) returns text
language plpgsql security definer set search_path = public as $$
declare n integer; c text;
begin
  insert into invoice_counters(branch_id) values (p_branch) on conflict (branch_id) do nothing;
  update invoice_counters set next_no = next_no + 1 where branch_id = p_branch returning next_no - 1 into n;
  select code into c from branches where id = p_branch;
  return c || '-' || lpad(n::text, 6, '0');
end $$;

create function public._voucher_code() returns text
language plpgsql volatile set search_path = public as $$
declare v text;
begin
  loop
    v := upper(translate(substr(md5(gen_random_uuid()::text), 1, 8), '01', 'XY'));
    v := 'GV-' || substr(v, 1, 4) || '-' || substr(v, 5, 4);
    exit when not exists (select 1 from vouchers where code = v);
  end loop;
  return v;
end $$;

create function public._branch_today(p_branch uuid) returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone timezone)::date from branches where id = p_branch
$$;

-- Work out every amount on a set of invoices: member and package discounts,
-- the invoice discount (manual + promo, spread over services and products),
-- tax, commission and totals. Set-based so it is fast for one or thousands.
create function public._invoices_recalc(p_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_rate numeric := _setting_num('tax_rate', 5);
  v_incl boolean := _setting_bool('tax_inclusive', true);
  v_pc   numeric := _setting_num('product_commission_percent', 5);
begin
  -- 1. member discount / package session, then the line total
  with m as (
    select i.id, coalesce(max(mp.service_discount_percent), 0) sd, coalesce(max(mp.product_discount_percent), 0) pd
    from invoices i
    join branches b on b.id = i.branch_id
    left join customer_memberships cm on cm.customer_id = i.customer_id and cm.status = 'active'
         and (coalesce(i.closed_at, now()) at time zone b.timezone)::date between cm.starts_on and cm.ends_on
    left join membership_plans mp on mp.id = cm.plan_id
    where i.id = any(p_ids)
    group by i.id)
  update invoice_lines l set
    line_discount = case when l.customer_package_id is not null then round(l.qty * l.unit_price, 2)
                         when l.kind = 'service' then round(l.qty * l.unit_price * m.sd / 100, 2)
                         when l.kind = 'product' then round(l.qty * l.unit_price * m.pd / 100, 2)
                         else 0 end,
    discount_note = case when l.customer_package_id is not null then 'Package session'
                         when l.kind = 'service' and m.sd > 0 then 'Member ' || _num(m.sd) || '% off'
                         when l.kind = 'product' and m.pd > 0 then 'Member ' || _num(m.pd) || '% off'
                    end
  from m where l.invoice_id = m.id and not l.voided;

  update invoice_lines set line_total = round(qty * unit_price - line_discount, 2)
  where invoice_id = any(p_ids) and not voided;

  -- 2. invoice discount (manual + promo) shared over services and products
  with b as (
    select i.id, i.discount_kind, i.discount_value, p.kind as pk, p.value as pv,
           coalesce(sum(l.line_total) filter (where l.kind in ('service','product')), 0) as base
    from invoices i
    left join promo_codes p on p.id = i.promo_code_id
    left join invoice_lines l on l.invoice_id = i.id and not l.voided
    where i.id = any(p_ids)
    group by i.id, p.id),
  d as (
    select id, base, least(base, round(
             coalesce(case discount_kind when 'percent' then base * discount_value / 100 when 'fixed' then discount_value end, 0)
           + coalesce(case pk when 'percent' then base * pv / 100 when 'fixed' then pv end, 0), 2)) as disc
    from b)
  update invoice_lines l set
    net = case when l.kind in ('service','product') and d.base > 0 and d.disc > 0
               then round(l.line_total - d.disc * l.line_total / d.base, 2) else l.line_total end
  from d where l.invoice_id = d.id and not l.voided;

  -- 3. tax (tips and gift vouchers are not taxed when sold)
  update invoice_lines set tax = case when kind in ('service','product','package','membership') then
           case when v_incl then round(net * v_rate / (100 + v_rate), 2) else round(net * v_rate / 100, 2) end
         else 0 end
  where invoice_id = any(p_ids) and not voided;

  -- 4. commission: on the price before tax; a package session counts at the package's per-session value
  update invoice_lines l set
    commission_base = case
      when l.kind = 'service' and l.customer_package_id is not null
        then round(coalesce(l.package_credit, 0) / case when v_incl then 1 + v_rate / 100 else 1 end, 2)
      when l.kind in ('service','product') then l.net - case when v_incl then l.tax else 0 end
      else 0 end
  where l.invoice_id = any(p_ids) and not l.voided;

  update invoice_lines l set commission_amount = case
      when l.therapist_id is null then 0
      when l.kind = 'service' then round(case when s.commission_type = 'fixed' then s.commission_value * l.qty
                                         else l.commission_base * coalesce(tp.commission_percent, s.commission_value) / 100 end, 2)
      when l.kind = 'product' then round(l.commission_base * v_pc / 100, 2)
      else 0 end
  from invoice_lines x
  left join services s on s.id = x.service_id
  left join therapist_pay tp on tp.therapist_id = x.therapist_id
  where l.id = x.id and l.invoice_id = any(p_ids) and not l.voided;

  -- 5. totals
  with t as (
    select i.id,
           coalesce(sum(l.line_total) filter (where l.kind <> 'tip'), 0) as sub,
           coalesce(sum(l.line_total - l.net) filter (where l.kind <> 'tip'), 0) as disc,
           coalesce(sum(l.tax), 0) as tax,
           coalesce(sum(l.net) filter (where l.kind = 'tip'), 0) as tips,
           coalesce(sum(l.net), 0) as net
    from invoices i left join invoice_lines l on l.invoice_id = i.id and not l.voided
    where i.id = any(p_ids) group by i.id)
  update invoices i set subtotal = t.sub, discount_total = t.disc, tax_total = t.tax, tip_total = t.tips,
                        total = t.net + case when v_incl then 0 else t.tax end
  from t where i.id = t.id;
end $$;

-- Paid in full: hand over what was bought (stock out, packages, memberships,
-- vouchers), use package sessions, count the promo, and give loyalty points.
create function public._invoice_finalize(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  i invoices; v_today date; r record; k integer; v_start date; v_earn numeric; v_pts integer; v_money numeric;
begin
  select * into i from invoices where id = p_id for update;
  v_today := _branch_today(i.branch_id);

  if exists (select 1 from customer_packages cp
             join (select customer_package_id, count(*) n from invoice_lines
                   where invoice_id = p_id and not voided and customer_package_id is not null group by 1) u
               on u.customer_package_id = cp.id
             where cp.sessions_used + u.n > cp.sessions_total) then
    perform _fail('No sessions left on that package');
  end if;
  update customer_packages cp set sessions_used = cp.sessions_used + u.n
  from (select customer_package_id, count(*)::integer n from invoice_lines
        where invoice_id = p_id and not voided and customer_package_id is not null group by 1) u
  where cp.id = u.customer_package_id;

  for r in select * from invoice_lines where invoice_id = p_id and not voided order by created_at loop
    if r.kind = 'product' then
      perform _stock_change(r.item_id, i.branch_id, 'issue', -r.qty, 'Sold on ' || i.invoice_no, null, true);
    elsif r.kind = 'package' then
      for k in 1 .. greatest(1, r.qty::integer) loop
        insert into customer_packages(customer_id, package_id, service_id, sessions_total, price, expires_on, invoice_line_id, is_demo)
        select i.customer_id, p.id, p.service_id, p.sessions, round(r.net / greatest(1, r.qty), 2), v_today + p.valid_days, r.id, i.is_demo
        from packages p where p.id = r.package_id;
      end loop;
    elsif r.kind = 'membership' then
      select greatest(v_today, coalesce(max(ends_on) + 1, v_today)) into v_start
      from customer_memberships where customer_id = i.customer_id and status = 'active' and ends_on >= v_today;
      insert into customer_memberships(customer_id, plan_id, starts_on, ends_on, invoice_line_id, is_demo)
      select i.customer_id, mp.id, v_start, v_start + mp.duration_days - 1, r.id, i.is_demo
      from membership_plans mp where mp.id = r.plan_id;
    elsif r.kind = 'voucher' then
      for k in 1 .. greatest(1, r.qty::integer) loop
        insert into vouchers(code, initial_value, balance, recipient_name, purchaser_customer_id, branch_id, expires_on, invoice_line_id, created_by, is_demo)
        values (_voucher_code(), r.unit_price, r.unit_price, r.recipient_name, i.customer_id, i.branch_id, v_today + 365, r.id, auth.uid(), i.is_demo);
      end loop;
    end if;
  end loop;

  if i.promo_code_id is not null then
    update promo_codes set used_count = used_count + 1 where id = i.promo_code_id;
  end if;

  -- loyalty: points on money paid (not on points or vouchers, not on tips)
  v_earn := _setting_num('loyalty_earn_per', 10);
  v_pts := 0;
  if i.customer_id is not null and v_earn > 0 then
    select coalesce(sum(amount), 0) into v_money from payments
    where invoice_id = p_id and method in ('cash','card','transfer');
    v_pts := floor(greatest(0, least(v_money, i.total) - i.tip_total) / v_earn)::integer;
    if v_pts > 0 then
      update customers set loyalty_points = loyalty_points + v_pts where id = i.customer_id;
      insert into loyalty_transactions(customer_id, invoice_id, points, reason, created_by)
      values (i.customer_id, p_id, v_pts, 'Earned on ' || i.invoice_no, auth.uid());
    end if;
  end if;

  update invoices set status = 'paid', closed_at = now(), closed_by = auth.uid(), points_earned = v_pts where id = p_id;
  perform _audit('invoice.paid', 'invoice', p_id::text, i.branch_id,
                 jsonb_build_object('invoice_no', i.invoice_no, 'total', i.total, 'points', v_pts));
end $$;

-- the open invoice, locked, after checking the person may change it
create function public._open_invoice(p_id uuid) returns public.invoices
language plpgsql security definer set search_path = public as $$
declare i invoices;
begin
  select * into i from invoices where id = p_id for update;
  if not found then perform _fail('Invoice not found'); end if;
  if not can_work_branch(i.branch_id) then perform _fail('Only front-desk staff of this branch can change this invoice'); end if;
  if i.status <> 'open' then perform _fail('This invoice is already ' || case i.status when 'paid' then 'paid' when 'void' then 'cancelled' else i.status end); end if;
  return i;
end $$;

-- =========================== BILLING FUNCTIONS ===========================

-- New invoice. With an appointment: bills that booking (and its couples partner),
-- or returns the invoice it is already on, so a booking is never billed twice.
create function public.create_invoice(p_branch_id uuid default null, p_customer_id uuid default null, p_appointment_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare a appointments; v_id uuid; v_inv uuid; r record;
begin
  if p_appointment_id is not null then
    select * into a from appointments where id = p_appointment_id;
    if not found then perform _fail('Appointment not found'); end if;
    p_branch_id := a.branch_id; p_customer_id := a.customer_id;
  end if;
  if p_branch_id is null then perform _fail('Choose a branch'); end if;
  if not can_work_branch(p_branch_id) then perform _fail('Only front-desk staff of this branch can bill'); end if;

  if p_appointment_id is not null then
    select l.invoice_id into v_inv from invoice_lines l
    where l.appointment_id = p_appointment_id and not l.voided limit 1;
    if v_inv is not null then return v_inv; end if;
    if a.status in ('cancelled','no_show') then
      perform _fail('This booking was ' || replace(replace(a.status, 'no_show', 'a no-show'), '_', ' ') || ' and cannot be billed');
    end if;
  end if;
  if p_customer_id is not null and not exists (select 1 from customers where id = p_customer_id) then
    perform _fail('Customer not found');
  end if;

  insert into invoices(branch_id, invoice_no, customer_id, created_by)
  values (p_branch_id, _next_invoice_no(p_branch_id), p_customer_id, auth.uid()) returning id into v_id;

  if p_appointment_id is not null then
    for r in select x.*, s.name as service_name from appointments x join services s on s.id = x.service_id
             where (x.id = a.id or (a.group_id is not null and x.group_id = a.group_id))
               and x.status not in ('cancelled','no_show')
               and not exists (select 1 from invoice_lines l where l.appointment_id = x.id and not l.voided)
             order by x.shares_room, x.starts_at loop
      insert into invoice_lines(invoice_id, kind, appointment_id, service_id, therapist_id, description, qty, unit_price)
      values (v_id, 'service', r.id, r.service_id, r.therapist_id, r.service_name, 1, r.price);
    end loop;
  end if;

  perform _invoices_recalc(array[v_id]);
  perform _audit('invoice.create', 'invoice', v_id::text, p_branch_id, jsonb_build_object('appointment', p_appointment_id));
  return v_id;
end $$;

-- Add something to an open invoice.
--   service    p_ref_id = service      (extra treatment, optional therapist)
--   product    p_ref_id = item         (retail, p_qty, optional "sold by" therapist)
--   package    p_ref_id = package      (needs a customer)
--   membership p_ref_id = plan         (needs a customer)
--   voucher    p_amount = value, p_note = who it is for
--   tip        p_amount, p_therapist_id
create function public.invoice_add_line(
  p_invoice_id uuid, p_kind text, p_ref_id uuid default null, p_qty numeric default 1,
  p_amount numeric default null, p_therapist_id uuid default null, p_note text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare i invoices; v_id uuid; s services; it inventory_items; pk packages; mp membership_plans; v_have numeric;
begin
  i := _open_invoice(p_invoice_id);
  p_qty := coalesce(p_qty, 1);
  if p_qty <= 0 or p_qty > 999 then perform _fail('Enter a quantity between 1 and 999'); end if;
  if p_therapist_id is not null and not exists (select 1 from therapists where id = p_therapist_id and branch_id = i.branch_id) then
    perform _fail('That therapist does not work at this branch');
  end if;

  if p_kind = 'service' then
    select * into s from services where id = p_ref_id and is_active;
    if not found then perform _fail('That service is not available'); end if;
    insert into invoice_lines(invoice_id, kind, service_id, therapist_id, description, qty, unit_price)
    values (i.id, 'service', s.id, p_therapist_id, s.name, p_qty, s.price) returning id into v_id;

  elsif p_kind = 'product' then
    select * into it from inventory_items where id = p_ref_id and is_active;
    if not found then perform _fail('Item not found'); end if;
    if it.sale_price is null then perform _fail(it.name || ' is not for sale. Set a sale price in Inventory first.'); end if;
    select coalesce(quantity, 0) into v_have from inventory_stock where item_id = it.id and branch_id = i.branch_id;
    v_have := coalesce(v_have, 0) - coalesce((select sum(l.qty) from invoice_lines l join invoices x on x.id = l.invoice_id
                                             where l.item_id = it.id and x.branch_id = i.branch_id and x.status = 'open' and not l.voided), 0);
    if p_qty > v_have then
      perform _fail(format('Only %s %s of %s available', _num(greatest(v_have, 0)), it.unit, it.name));
    end if;
    insert into invoice_lines(invoice_id, kind, item_id, therapist_id, description, qty, unit_price)
    values (i.id, 'product', it.id, p_therapist_id, it.name, p_qty, it.sale_price) returning id into v_id;

  elsif p_kind = 'package' then
    if i.customer_id is null then perform _fail('Choose the customer first: a package belongs to a customer'); end if;
    select * into pk from packages where id = p_ref_id and is_active;
    if not found then perform _fail('That package is not available'); end if;
    insert into invoice_lines(invoice_id, kind, package_id, service_id, description, qty, unit_price)
    values (i.id, 'package', pk.id, pk.service_id, pk.name, round(p_qty), pk.price) returning id into v_id;

  elsif p_kind = 'membership' then
    if i.customer_id is null then perform _fail('Choose the customer first: a membership belongs to a customer'); end if;
    select * into mp from membership_plans where id = p_ref_id and is_active;
    if not found then perform _fail('That membership is not available'); end if;
    if exists (select 1 from invoice_lines where invoice_id = i.id and kind = 'membership' and not voided) then
      perform _fail('This invoice already has a membership');
    end if;
    insert into invoice_lines(invoice_id, kind, plan_id, description, qty, unit_price)
    values (i.id, 'membership', mp.id, mp.name || ' membership', 1, mp.price) returning id into v_id;

  elsif p_kind = 'voucher' then
    if p_amount is null or p_amount < 10 or p_amount > 20000 then perform _fail('Gift voucher value must be between 10 and 20,000'); end if;
    insert into invoice_lines(invoice_id, kind, description, qty, unit_price, recipient_name)
    values (i.id, 'voucher', 'Gift voucher' || coalesce(' for ' || nullif(trim(p_note), ''), ''), round(p_qty), round(p_amount, 2),
            nullif(trim(p_note), '')) returning id into v_id;

  elsif p_kind = 'tip' then
    if p_therapist_id is null then perform _fail('Choose the therapist who gets the tip'); end if;
    if p_amount is null or p_amount <= 0 or p_amount > 5000 then perform _fail('Enter a tip between 0 and 5,000'); end if;
    insert into invoice_lines(invoice_id, kind, therapist_id, description, qty, unit_price)
    select i.id, 'tip', t.id, 'Tip for ' || t.display_name, 1, round(p_amount, 2) from therapists t where t.id = p_therapist_id
    returning id into v_id;

  else
    perform _fail('Unknown item type');
  end if;

  perform _invoices_recalc(array[i.id]);
  return v_id;
end $$;

create function public.invoice_remove_line(p_line_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l invoice_lines; i invoices;
begin
  select * into l from invoice_lines where id = p_line_id;
  if not found then perform _fail('Line not found'); end if;
  i := _open_invoice(l.invoice_id);
  delete from invoice_lines where id = l.id;
  perform _invoices_recalc(array[i.id]);
  select * into i from invoices where id = i.id;
  if i.total < i.paid_total then
    perform _fail('More has already been paid than the new total. Give a refund first.');
  end if;
end $$;

-- Who the invoice is for (walk-in retail can be billed with no customer)
create function public.invoice_set_customer(p_invoice_id uuid, p_customer_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i invoices;
begin
  i := _open_invoice(p_invoice_id);
  if p_customer_id is not null and not exists (select 1 from customers where id = p_customer_id) then perform _fail('Customer not found'); end if;
  if p_customer_id is null and exists (select 1 from invoice_lines where invoice_id = i.id and kind in ('package','membership') and not voided) then
    perform _fail('Packages and memberships need a customer');
  end if;
  if exists (select 1 from payments where invoice_id = i.id and method = 'points') then
    perform _fail('Points were already used on this invoice');
  end if;
  update invoice_lines set customer_package_id = null, package_credit = null
  where invoice_id = i.id and customer_package_id is not null;
  update invoices set customer_id = p_customer_id where id = i.id;
  perform _invoices_recalc(array[i.id]);
end $$;

-- Manual discount on services and products. Front desk is limited to
-- max_staff_discount_percent; managers and the owner can give any amount.
create function public.invoice_set_discount(p_invoice_id uuid, p_kind text, p_value numeric, p_reason text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i invoices; v_base numeric; v_amt numeric; v_max numeric := _setting_num('max_staff_discount_percent', 10);
begin
  i := _open_invoice(p_invoice_id);
  if p_kind is null or coalesce(p_value, 0) = 0 then
    update invoices set discount_kind = null, discount_value = null, discount_reason = null where id = i.id;
  else
    if p_kind not in ('percent','fixed') then perform _fail('Unknown discount type'); end if;
    if p_value < 0 or (p_kind = 'percent' and p_value > 100) then perform _fail('Enter a discount between 0 and 100%'); end if;
    if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason for the discount'); end if;
    select coalesce(sum(line_total), 0) into v_base from invoice_lines
    where invoice_id = i.id and kind in ('service','product') and not voided;
    v_amt := case when p_kind = 'percent' then v_base * p_value / 100 else p_value end;
    if app_role() = 'receptionist' and v_amt > round(v_base * v_max / 100, 2) + 0.005 then
      perform _fail(format('Front desk can give up to %s%% off. Ask a manager for a bigger discount.', _num(v_max)));
    end if;
    update invoices set discount_kind = p_kind, discount_value = round(p_value, 2), discount_reason = trim(p_reason) where id = i.id;
  end if;
  perform _invoices_recalc(array[i.id]);
  select * into i from invoices where id = i.id;
  if i.total < i.paid_total then perform _fail('More has already been paid than the new total'); end if;
  perform _audit('invoice.discount', 'invoice', i.id::text, i.branch_id,
                 jsonb_build_object('kind', p_kind, 'value', p_value, 'reason', p_reason, 'discount', i.discount_total));
end $$;

-- Apply (or with an empty code, remove) a promo code
create function public.invoice_apply_promo(p_invoice_id uuid, p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare i invoices; p promo_codes; v_today date; v_base numeric;
begin
  i := _open_invoice(p_invoice_id);
  if nullif(trim(p_code), '') is null then
    update invoices set promo_code_id = null where id = i.id;
  else
    select * into p from promo_codes where code = upper(trim(p_code));
    if not found or not p.is_active then perform _fail('That promo code is not valid'); end if;
    v_today := _branch_today(i.branch_id);
    if p.valid_from is not null and v_today < p.valid_from then perform _fail('That promo code starts on ' || to_char(p.valid_from, 'DD Mon YYYY')); end if;
    if p.valid_to is not null and v_today > p.valid_to then perform _fail('That promo code has expired'); end if;
    if p.max_uses is not null and p.used_count >= p.max_uses then perform _fail('That promo code has been fully used'); end if;
    select coalesce(sum(line_total), 0) into v_base from invoice_lines
    where invoice_id = i.id and kind in ('service','product') and not voided;
    if v_base < p.min_spend then
      perform _fail(format('This code needs a spend of at least %s', trim(to_char(p.min_spend, 'FM999990.00'))));
    end if;
    update invoices set promo_code_id = p.id where id = i.id;
  end if;
  perform _invoices_recalc(array[i.id]);
  select * into i from invoices where id = i.id;
  if i.total < i.paid_total then perform _fail('More has already been paid than the new total'); end if;
  return jsonb_build_object('discount_total', i.discount_total, 'total', i.total);
end $$;

-- Cover a service line with one session from the customer's package (or undo with null)
create function public.invoice_use_package(p_line_id uuid, p_customer_package_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare l invoice_lines; i invoices; cp customer_packages; v_pending integer;
begin
  select * into l from invoice_lines where id = p_line_id;
  if not found then perform _fail('Line not found'); end if;
  i := _open_invoice(l.invoice_id);
  if p_customer_package_id is null then
    update invoice_lines set customer_package_id = null, package_credit = null where id = l.id;
  else
    if l.kind <> 'service' then perform _fail('Packages can only pay for treatments'); end if;
    select * into cp from customer_packages where id = p_customer_package_id;
    if not found or cp.customer_id is distinct from i.customer_id then perform _fail('That package belongs to another customer'); end if;
    if cp.status <> 'active' then perform _fail('That package was cancelled'); end if;
    if cp.service_id <> l.service_id then perform _fail('That package is for a different treatment'); end if;
    if cp.expires_on < _branch_today(i.branch_id) then perform _fail('That package expired on ' || to_char(cp.expires_on, 'DD Mon YYYY')); end if;
    select count(*) into v_pending from invoice_lines x join invoices y on y.id = x.invoice_id
    where x.customer_package_id = cp.id and y.status = 'open' and not x.voided and x.id <> l.id;
    if cp.sessions_used + v_pending >= cp.sessions_total then perform _fail('No sessions left on that package'); end if;
    update invoice_lines set customer_package_id = cp.id, package_credit = round(cp.price / cp.sessions_total, 2) where id = l.id;
  end if;
  perform _invoices_recalc(array[i.id]);
  select * into i from invoices where id = i.id;
  if i.total < i.paid_total then perform _fail('More has already been paid than the new total. Give a refund first.'); end if;
end $$;

-- Take a payment. Split payments = several calls. A deposit = a part payment
-- on an open invoice. Cash can be more than the balance (change is returned).
create function public.add_payment(
  p_invoice_id uuid, p_method text, p_amount numeric default null, p_reference text default null,
  p_voucher_code text default null, p_points integer default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare
  i invoices; v_bal numeric; v_apply numeric; v_change numeric := 0; v vouchers; c customers;
  v_val numeric := _setting_num('loyalty_point_value', 0.1); v_voucher uuid; v_pts integer;
begin
  i := _open_invoice(p_invoice_id);
  if not exists (select 1 from invoice_lines where invoice_id = i.id and not voided) then perform _fail('Add at least one item first'); end if;
  v_bal := i.total - i.paid_total;
  if v_bal <= 0 then perform _fail('Nothing left to pay. Close the invoice instead.'); end if;

  if p_method = 'cash' then
    if coalesce(p_amount, 0) <= 0 then perform _fail('Enter the amount received'); end if;
    v_apply := least(p_amount, v_bal);
    v_change := p_amount - v_apply;
  elsif p_method in ('card','transfer') then
    if coalesce(p_amount, 0) <= 0 then perform _fail('Enter an amount'); end if;
    if p_amount > v_bal + 0.004 then perform _fail(format('That is more than the balance of %s', trim(to_char(v_bal, 'FM999999990.00')))); end if;
    v_apply := p_amount;
  elsif p_method = 'voucher' then
    select * into v from vouchers where code = upper(trim(coalesce(p_voucher_code, ''))) for update;
    if not found or v.status <> 'active' then perform _fail('Gift voucher not found'); end if;
    if v.expires_on < _branch_today(i.branch_id) then perform _fail('That gift voucher expired on ' || to_char(v.expires_on, 'DD Mon YYYY')); end if;
    if v.balance <= 0 then perform _fail('That gift voucher has been fully used'); end if;
    v_apply := least(coalesce(nullif(p_amount, 0), v_bal), v.balance, v_bal);
    update vouchers set balance = balance - v_apply where id = v.id;
    v_voucher := v.id;
  elsif p_method = 'points' then
    if i.customer_id is null then perform _fail('Choose the customer first'); end if;
    if v_val <= 0 then perform _fail('Paying with points is turned off'); end if;
    if coalesce(p_points, 0) <= 0 then perform _fail('Enter how many points to use'); end if;
    select * into c from customers where id = i.customer_id for update;
    if c.loyalty_points < p_points then perform _fail(format('%s has only %s points', c.full_name, c.loyalty_points)); end if;
    v_apply := round(p_points * v_val, 2);
    if v_apply > v_bal + 0.004 then
      perform _fail(format('That is more than the balance. Use up to %s points.', floor(v_bal / v_val)::integer));
    end if;
    v_pts := p_points;
    update customers set loyalty_points = loyalty_points - p_points where id = c.id;
    insert into loyalty_transactions(customer_id, invoice_id, points, reason, created_by)
    values (c.id, i.id, -p_points, 'Used on ' || i.invoice_no, auth.uid());
  else
    perform _fail('Unknown payment method');
  end if;

  insert into payments(invoice_id, branch_id, kind, method, amount, reference, voucher_id, points, local_date, created_by)
  values (i.id, i.branch_id, 'payment', p_method, v_apply, nullif(trim(p_reference), ''), v_voucher, v_pts,
          _branch_today(i.branch_id), auth.uid());
  update invoices set paid_total = paid_total + v_apply where id = i.id returning * into i;
  if i.paid_total >= i.total - 0.004 then perform _invoice_finalize(i.id); end if;
  select * into i from invoices where id = i.id;
  perform _audit('invoice.payment', 'invoice', i.id::text, i.branch_id,
                 jsonb_build_object('method', p_method, 'amount', v_apply, 'invoice_no', i.invoice_no));
  return jsonb_build_object('paid', v_apply, 'change', v_change, 'balance', i.total - i.paid_total, 'status', i.status);
end $$;

-- Close an invoice that needs no (more) money, e.g. fully paid by a package
create function public.close_invoice(p_invoice_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare i invoices;
begin
  i := _open_invoice(p_invoice_id);
  if not exists (select 1 from invoice_lines where invoice_id = i.id and not voided) then perform _fail('Add at least one item first'); end if;
  if i.total - i.paid_total > 0.004 then perform _fail('There is still a balance to pay'); end if;
  perform _invoice_finalize(i.id);
end $$;

-- Give money back (managers and the owner). Works on paid invoices and on
-- deposits taken on open ones. Points used can be given back as points.
create function public.refund_invoice(p_invoice_id uuid, p_amount numeric, p_method text, p_reason text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  i invoices; v_rev integer; v_val numeric := _setting_num('loyalty_point_value', 0.1); v_pts integer; v_paid_before numeric;
begin
  select * into i from invoices where id = p_invoice_id for update;
  if not found then perform _fail('Invoice not found'); end if;
  if not can_manage_branch(i.branch_id) then perform _fail('Only a manager or the owner can give refunds'); end if;
  if i.status not in ('open','paid') then perform _fail('This invoice cannot be refunded'); end if;
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason for the refund'); end if;
  if coalesce(p_amount, 0) <= 0 then perform _fail('Enter the amount to refund'); end if;
  if p_amount > i.paid_total + 0.004 then
    perform _fail(format('You can refund up to %s', trim(to_char(i.paid_total, 'FM999999990.00'))));
  end if;
  if p_method not in ('cash','card','transfer','points') then perform _fail('Unknown refund method'); end if;

  if p_method = 'points' then
    if i.customer_id is null or v_val <= 0 then perform _fail('Points cannot be given back on this invoice'); end if;
    if p_amount > coalesce((select sum(amount) from payments where invoice_id = i.id and method = 'points'), 0) + 0.004 then
      perform _fail('That is more than was paid with points');
    end if;
    v_pts := round(p_amount / v_val)::integer;
    update customers set loyalty_points = loyalty_points + v_pts where id = i.customer_id;
    insert into loyalty_transactions(customer_id, invoice_id, points, reason, created_by)
    values (i.customer_id, i.id, v_pts, 'Points returned on ' || i.invoice_no, auth.uid());
  end if;

  v_paid_before := i.paid_total;
  insert into payments(invoice_id, branch_id, kind, method, amount, reference, points, local_date, created_by)
  values (i.id, i.branch_id, 'refund', p_method, -round(p_amount, 2), trim(p_reason), v_pts, _branch_today(i.branch_id), auth.uid());
  update invoices set paid_total = paid_total - round(p_amount, 2), refunded_total = refunded_total + round(p_amount, 2)
  where id = i.id returning * into i;

  -- take back loyalty points earned on the refunded part
  if i.status = 'paid' and i.points_earned > 0 and i.customer_id is not null and v_paid_before > 0 then
    v_rev := least(i.points_earned, ceil(i.points_earned * p_amount / v_paid_before)::integer);
    v_rev := least(v_rev, (select loyalty_points from customers where id = i.customer_id));
    if v_rev > 0 then
      update customers set loyalty_points = loyalty_points - v_rev where id = i.customer_id;
      update invoices set points_earned = points_earned - v_rev where id = i.id;
      insert into loyalty_transactions(customer_id, invoice_id, points, reason, created_by)
      values (i.customer_id, i.id, -v_rev, 'Refund on ' || i.invoice_no, auth.uid());
    end if;
  end if;

  if i.status = 'paid' and i.paid_total <= 0.004 then update invoices set status = 'refunded' where id = i.id; end if;
  select * into i from invoices where id = i.id;
  perform _audit('invoice.refund', 'invoice', i.id::text, i.branch_id,
                 jsonb_build_object('amount', p_amount, 'method', p_method, 'reason', p_reason, 'invoice_no', i.invoice_no));
  perform _notify_managers(i.branch_id, 'refund', 'Refund on ' || i.invoice_no,
    format('%s refunded by %s. Reason: %s', trim(to_char(p_amount, 'FM999999990.00')), p_method, trim(p_reason)), '/billing');
  return jsonb_build_object('status', i.status, 'paid_total', i.paid_total);
end $$;

-- Cancel an invoice that has nothing paid on it (refund any deposit first)
create function public.void_invoice(p_invoice_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare i invoices;
begin
  i := _open_invoice(p_invoice_id);
  if abs(i.paid_total) > 0.004 then perform _fail('Money has been paid on this invoice. Refund it first.'); end if;
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason'); end if;
  update invoices set status = 'void', voided_at = now(), void_reason = trim(p_reason) where id = i.id;
  update invoice_lines set voided = true where invoice_id = i.id;
  perform _audit('invoice.void', 'invoice', i.id::text, i.branch_id, jsonb_build_object('reason', p_reason, 'invoice_no', i.invoice_no));
end $$;

-- Everything the till screen needs about one invoice, in one call
create function public.invoice_detail(p_invoice_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare i invoices; b branches; v_today date; r jsonb;
begin
  select * into i from invoices where id = p_invoice_id;
  if not found then perform _fail('Invoice not found'); end if;
  if not (can_work_branch(i.branch_id) or (i.customer_id = app_customer_id() and i.status <> 'void')) then
    perform _fail('You cannot see this invoice');
  end if;
  select * into b from branches where id = i.branch_id;
  v_today := (now() at time zone b.timezone)::date;

  select jsonb_build_object(
    'invoice', to_jsonb(i) || jsonb_build_object('branch_name', b.name, 'branch_address', b.address, 'branch_phone', b.phone,
                                                 'timezone', b.timezone, 'balance', i.total - i.paid_total,
                                                 'promo_code', (select code from promo_codes where id = i.promo_code_id),
                                                 'created_by_name', (select full_name from profiles where id = i.created_by)),
    'customer', (select jsonb_build_object('id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'email', c.email,
                   'loyalty_points', c.loyalty_points,
                   'membership', (select jsonb_build_object('name', mp.name, 'ends_on', cm.ends_on,
                                     'service_discount_percent', mp.service_discount_percent, 'product_discount_percent', mp.product_discount_percent)
                                  from customer_memberships cm join membership_plans mp on mp.id = cm.plan_id
                                  where cm.customer_id = c.id and cm.status = 'active' and v_today between cm.starts_on and cm.ends_on
                                  order by mp.service_discount_percent desc, cm.ends_on desc limit 1),
                   'packages', coalesce((select jsonb_agg(jsonb_build_object('id', cp.id, 'name', p.name, 'service_id', cp.service_id,
                                           'left', cp.sessions_total - cp.sessions_used, 'expires_on', cp.expires_on) order by cp.expires_on)
                                         from customer_packages cp join packages p on p.id = cp.package_id
                                         where cp.customer_id = c.id and cp.status = 'active' and cp.expires_on >= v_today
                                           and cp.sessions_used < cp.sessions_total), '[]'::jsonb))
                 from customers c where c.id = i.customer_id),
    'lines', coalesce((select jsonb_agg(to_jsonb(l) || jsonb_build_object('therapist_name', t.display_name) order by l.created_at)
                       from invoice_lines l left join therapists t on t.id = l.therapist_id
                       where l.invoice_id = i.id and (not l.voided or i.status = 'void')), '[]'::jsonb),
    'payments', coalesce((select jsonb_agg(to_jsonb(p) || jsonb_build_object('by', pr.full_name,
                            'voucher_code', (select code from vouchers v where v.id = p.voucher_id)) order by p.created_at)
                          from payments p left join profiles pr on pr.id = p.created_by where p.invoice_id = i.id), '[]'::jsonb),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('code', v.code, 'value', v.initial_value, 'recipient', v.recipient_name, 'expires_on', v.expires_on))
                          from vouchers v join invoice_lines l on l.id = v.invoice_line_id where l.invoice_id = i.id), '[]'::jsonb),
    'settings', jsonb_build_object('tax_rate', _setting_num('tax_rate', 5), 'tax_inclusive', _setting_bool('tax_inclusive', true),
                                   'point_value', _setting_num('loyalty_point_value', 0.1),
                                   'max_staff_discount_percent', _setting_num('max_staff_discount_percent', 10))
  ) into r;
  return r;
end $$;

create function public.list_invoices(
  p_branch_id uuid default null, p_from date default null, p_to date default null,
  p_status text default null, p_search text default null
) returns table (
  id uuid, invoice_no text, branch_id uuid, branch_name text, timezone text, customer_id uuid, customer_name text,
  status text, total numeric, paid_total numeric, balance numeric, refunded_total numeric,
  items text, created_at timestamptz, closed_at timestamptz
) language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role(); v_branch uuid := app_branch(); v_q text := nullif(trim(p_search), '');
begin
  if v_role not in ('owner','manager','receptionist') or v_role is null then perform _fail('Staff only'); end if;
  return query
  select i.id, i.invoice_no, i.branch_id, b.name, b.timezone, i.customer_id, coalesce(c.full_name, 'Walk-in'),
         i.status, i.total, i.paid_total, i.total - i.paid_total, i.refunded_total,
         (select string_agg(l.description, ', ' order by l.created_at) from invoice_lines l
           where l.invoice_id = i.id and (not l.voided or i.status = 'void')),
         i.created_at, i.closed_at
  from invoices i join branches b on b.id = i.branch_id left join customers c on c.id = i.customer_id
  where (v_role = 'owner' or i.branch_id = v_branch)
    and (p_branch_id is null or i.branch_id = p_branch_id)
    and (p_from is null or (i.created_at at time zone b.timezone)::date >= p_from or i.status = 'open')
    and (p_to is null or (i.created_at at time zone b.timezone)::date <= p_to)
    and (p_status is null or i.status = p_status)
    and (v_q is null or i.invoice_no ilike '%' || v_q || '%' or c.full_name ilike '%' || v_q || '%' or c.phone ilike '%' || v_q || '%')
  order by (i.status = 'open') desc, i.created_at desc
  limit 300;
end $$;

-- Treatments of a day that have started or finished but are not on an invoice yet
create function public.unbilled_appointments(p_branch_id uuid, p_date date default null)
returns table (id uuid, customer_id uuid, customer_name text, service_name text, therapist_name text,
               starts_at timestamptz, status text, price numeric, group_id uuid)
language plpgsql stable security definer set search_path = public as $$
declare b branches;
begin
  if not can_work_branch(p_branch_id) then perform _fail('Staff of this branch only'); end if;
  select * into b from branches x where x.id = p_branch_id;
  p_date := coalesce(p_date, (now() at time zone b.timezone)::date);
  return query
  select a.id, a.customer_id, c.full_name, s.name, t.display_name, a.starts_at, a.status, a.price, a.group_id
  from appointments a
  join customers c on c.id = a.customer_id join services s on s.id = a.service_id join therapists t on t.id = a.therapist_id
  where a.branch_id = p_branch_id and a.status in ('checked_in','in_progress','completed')
    and (a.starts_at at time zone b.timezone)::date = p_date
    and not exists (select 1 from invoice_lines l where l.appointment_id = a.id and not l.voided)
  order by a.starts_at;
end $$;

-- What should be in the till for a day, by payment method
create function public.cash_summary(p_branch_id uuid, p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare b branches; v_count cash_counts; v_cash numeric; r jsonb;
begin
  if not can_work_branch(p_branch_id) then perform _fail('Staff of this branch only'); end if;
  select * into b from branches where id = p_branch_id;
  p_date := coalesce(p_date, (now() at time zone b.timezone)::date);
  select * into v_count from cash_counts where branch_id = p_branch_id and count_date = p_date;
  select coalesce(sum(amount), 0) into v_cash from payments where branch_id = p_branch_id and local_date = p_date and method = 'cash';
  select jsonb_build_object(
    'date', p_date,
    'methods', coalesce((select jsonb_agg(jsonb_build_object('method', m.method,
                  'received', coalesce(x.received, 0), 'refunded', coalesce(x.refunded, 0), 'net', coalesce(x.net, 0), 'count', coalesce(x.n, 0)) order by m.o)
                from (values ('cash',1),('card',2),('transfer',3),('voucher',4),('points',5)) m(method, o)
                left join (select p.method, sum(p.amount) filter (where p.kind = 'payment') received,
                                  -sum(p.amount) filter (where p.kind = 'refund') refunded, sum(p.amount) net, count(*) n
                           from payments p where p.branch_id = p_branch_id and p.local_date = p_date group by p.method) x on x.method = m.method), '[]'::jsonb),
    'invoices_paid', (select count(*) from invoices i where i.branch_id = p_branch_id and i.status in ('paid','refunded')
                        and (i.closed_at at time zone b.timezone)::date = p_date),
    'sales', (select coalesce(sum(i.total - i.tip_total), 0) from invoices i where i.branch_id = p_branch_id and i.status in ('paid','refunded')
                and (i.closed_at at time zone b.timezone)::date = p_date),
    'tips', (select coalesce(sum(i.tip_total), 0) from invoices i where i.branch_id = p_branch_id and i.status in ('paid','refunded')
               and (i.closed_at at time zone b.timezone)::date = p_date),
    'open_invoices', (select count(*) from invoices i where i.branch_id = p_branch_id and i.status = 'open'),
    'cash_net', v_cash,
    'opening_float', coalesce(v_count.opening_float, 0),
    'expected_cash', coalesce(v_count.opening_float, 0) + v_cash,
    'count', case when v_count.id is null then null else to_jsonb(v_count) || jsonb_build_object('by', (select full_name from profiles where id = v_count.counted_by)) end
  ) into r;
  return r;
end $$;

create function public.save_cash_count(p_branch_id uuid, p_date date, p_opening_float numeric, p_counted numeric, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_cash numeric; v_exp numeric; v_diff numeric; b branches; r cash_counts;
begin
  if not can_work_branch(p_branch_id) then perform _fail('Staff of this branch only'); end if;
  if coalesce(p_counted, -1) < 0 or coalesce(p_opening_float, -1) < 0 then perform _fail('Enter the amounts counted'); end if;
  select * into b from branches where id = p_branch_id;
  if p_date > (now() at time zone b.timezone)::date then perform _fail('You cannot count a day that has not happened yet'); end if;
  if exists (select 1 from cash_counts where branch_id = p_branch_id and count_date = p_date) and not can_manage_branch(p_branch_id) then
    perform _fail('This day was already counted. Ask a manager to change it.');
  end if;
  select coalesce(sum(amount), 0) into v_cash from payments where branch_id = p_branch_id and local_date = p_date and method = 'cash';
  v_exp := round(p_opening_float + v_cash, 2);
  v_diff := round(p_counted - v_exp, 2);
  if v_diff <> 0 and nullif(trim(p_note), '') is null then perform _fail('The count does not match. Please add a note explaining the difference.'); end if;
  insert into cash_counts(branch_id, count_date, opening_float, expected, counted, difference, note, counted_by)
  values (p_branch_id, p_date, round(p_opening_float, 2), v_exp, round(p_counted, 2), v_diff, nullif(trim(p_note), ''), auth.uid())
  on conflict (branch_id, count_date) do update set opening_float = excluded.opening_float, expected = excluded.expected,
     counted = excluded.counted, difference = excluded.difference, note = excluded.note, counted_by = excluded.counted_by, created_at = now()
  returning * into r;
  if v_diff <> 0 then
    perform _notify_managers(p_branch_id, 'cash_difference', 'Cash difference at ' || b.name,
      format('%s: counted %s, expected %s (%s%s).', to_char(p_date, 'DD Mon'), trim(to_char(p_counted, 'FM999999990.00')),
             trim(to_char(v_exp, 'FM999999990.00')), case when v_diff > 0 then '+' else '' end, trim(to_char(v_diff, 'FM999999990.00'))), '/billing');
  end if;
  perform _audit('cash.count', 'cash_count', r.id::text, p_branch_id, to_jsonb(r));
  return to_jsonb(r);
end $$;

-- ---------- settings: billing keys ----------
create or replace function public.set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_n numeric;
begin
  if app_role() <> 'owner' or app_role() is null then perform _fail('Only the owner can change settings'); end if;
  if p_key not in ('business_name','tagline','currency','cancellation_hours','online_lead_minutes','late_grace_minutes',
                   'reserved_window_minutes','slot_interval_minutes','demo_mode',
                   'tax_rate','tax_inclusive','tax_number','receipt_footer','loyalty_earn_per','loyalty_point_value',
                   'max_staff_discount_percent','product_commission_percent') then
    perform _fail('Unknown setting');
  end if;
  if p_key in ('cancellation_hours','online_lead_minutes','late_grace_minutes','reserved_window_minutes','slot_interval_minutes')
     and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0 or (p_value #>> '{}')::numeric > 10080) then
    perform _fail('Enter a whole number of 0 or more');
  end if;
  if p_key in ('tax_rate','loyalty_earn_per','loyalty_point_value','max_staff_discount_percent','product_commission_percent') then
    if jsonb_typeof(p_value) <> 'number' then perform _fail('Enter a number'); end if;
    v_n := (p_value #>> '{}')::numeric;
    if v_n < 0 or (p_key in ('tax_rate') and v_n > 50) or (p_key in ('max_staff_discount_percent','product_commission_percent') and v_n > 100)
       or (p_key = 'loyalty_earn_per' and v_n > 100000) or (p_key = 'loyalty_point_value' and v_n > 1000) then
      perform _fail('That number is out of range');
    end if;
  end if;
  if p_key in ('tax_inclusive','demo_mode') and jsonb_typeof(p_value) <> 'boolean' then perform _fail('Choose yes or no'); end if;
  if p_key in ('business_name','tagline','currency','tax_number','receipt_footer') and jsonb_typeof(p_value) <> 'string' then
    perform _fail('Enter some text');
  end if;
  select value into v_old from settings where key = p_key;
  insert into settings(key, value, updated_by, updated_at) values (p_key, p_value, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  perform _audit('settings.update', 'setting', p_key, null, jsonb_build_object('from', v_old, 'to', p_value));
end $$;

-- Live updates for the till (Supabase only; skipped on plain Postgres)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['invoices','payments'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
