-- =====================================================================
-- Spa Manager · 0009 · Offers admin, commission & salary statements,
-- My Earnings, customer wallet, owner revenue dashboard and reports
-- =====================================================================

-- =========================== TABLES ===========================
-- Extra commission when a therapist's monthly treatment sales reach a level
create table public.commission_tiers (
  id             uuid primary key default gen_random_uuid(),
  min_revenue    numeric(12,2) not null unique check (min_revenue > 0),
  bonus_percent  numeric(5,2) not null check (bonus_percent between 0 and 50),
  created_at     timestamptz not null default now()
);

create table public.commission_statements (
  id                  uuid primary key default gen_random_uuid(),
  therapist_id        uuid not null references public.therapists(id),
  branch_id           uuid not null references public.branches(id),
  month               date not null check (extract(day from month) = 1),
  sessions            integer not null default 0,
  minutes             integer not null default 0,
  service_revenue     numeric(12,2) not null default 0,   -- treatment sales before tax
  service_commission  numeric(12,2) not null default 0,
  product_commission  numeric(12,2) not null default 0,
  tier_percent        numeric(5,2) not null default 0,
  tier_bonus          numeric(12,2) not null default 0,
  refund_deduction    numeric(12,2) not null default 0,
  tips                numeric(12,2) not null default 0,
  base_salary         numeric(12,2) not null default 0,
  adjustment          numeric(12,2) not null default 0,
  adjustment_note     text,
  total               numeric(12,2) not null default 0,
  status              text not null default 'draft' check (status in ('draft','locked')),
  built_at            timestamptz not null default now(),
  locked_by           uuid references public.profiles(id),
  locked_at           timestamptz,
  unique (therapist_id, month)
);
create index comm_stmt_branch_idx on public.commission_statements(branch_id, month);

alter table public.commission_tiers      enable row level security;
alter table public.commission_statements enable row level security;
revoke all on public.commission_tiers, public.commission_statements from anon, authenticated;
grant select on public.commission_tiers, public.commission_statements to authenticated;
grant insert, update, delete on public.commission_tiers to authenticated;

create policy tiers_read on public.commission_tiers for select to authenticated
  using ((select app_role()) in ('owner','manager','therapist'));
create policy tiers_insert on public.commission_tiers for insert to authenticated with check ((select app_role()) = 'owner');
create policy tiers_update on public.commission_tiers for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');
create policy tiers_delete on public.commission_tiers for delete to authenticated using ((select app_role()) = 'owner');

create policy stmt_read on public.commission_statements for select to authenticated using (
  therapist_id = (select app_therapist_id()) or can_manage_branch(branch_id)
);

-- =========================== OFFERS ADMIN ===========================
create function public._manager_any() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(app_role(), '') not in ('owner','manager') then perform _fail('Only a manager or the owner can do this'); end if;
end $$;

-- A complimentary gift voucher (no sale), e.g. for a complaint or a promotion
create function public.issue_voucher(p_value numeric, p_recipient text, p_expires_on date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v vouchers; v_branch uuid := app_branch();
begin
  perform _manager_any();
  if coalesce(p_value, 0) < 10 or p_value > 20000 then perform _fail('Voucher value must be between 10 and 20,000'); end if;
  if nullif(trim(p_note), '') is null then perform _fail('Please add a note saying why this voucher is given'); end if;
  insert into vouchers(code, initial_value, balance, recipient_name, branch_id, expires_on, note, created_by)
  values (_voucher_code(), round(p_value, 2), round(p_value, 2), nullif(trim(p_recipient), ''), v_branch,
          coalesce(p_expires_on, current_date + 365), trim(p_note), auth.uid())
  returning * into v;
  perform _audit('voucher.issue', 'voucher', v.id::text, v_branch, jsonb_build_object('code', v.code, 'value', v.initial_value, 'note', p_note));
  return to_jsonb(v);
end $$;

create function public.void_voucher(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare v vouchers;
begin
  perform _manager_any();
  select * into v from vouchers where id = p_id for update;
  if not found then perform _fail('Voucher not found'); end if;
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason'); end if;
  update vouchers set status = 'void', note = coalesce(note || ' · ', '') || 'Cancelled: ' || trim(p_reason) where id = v.id;
  perform _audit('voucher.void', 'voucher', v.id::text, v.branch_id, jsonb_build_object('code', v.code, 'balance', v.balance, 'reason', p_reason));
end $$;

create function public.cancel_membership(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _manager_any();
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason'); end if;
  update customer_memberships set status = 'cancelled' where id = p_id and status = 'active';
  if not found then perform _fail('Membership not found'); end if;
  perform _audit('membership.cancel', 'customer_membership', p_id::text, null, jsonb_build_object('reason', p_reason));
end $$;

create function public.cancel_customer_package(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform _manager_any();
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason'); end if;
  update customer_packages set status = 'cancelled' where id = p_id and status = 'active';
  if not found then perform _fail('Package not found'); end if;
  perform _audit('package.cancel', 'customer_package', p_id::text, null, jsonb_build_object('reason', p_reason));
end $$;

create function public.adjust_loyalty(p_customer_id uuid, p_points integer, p_reason text) returns integer
language plpgsql security definer set search_path = public as $$
declare c customers;
begin
  perform _manager_any();
  if coalesce(p_points, 0) = 0 then perform _fail('Enter the points to add (or a minus number to remove)'); end if;
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason'); end if;
  select * into c from customers where id = p_customer_id for update;
  if not found then perform _fail('Customer not found'); end if;
  if c.loyalty_points + p_points < 0 then perform _fail(format('%s has only %s points', c.full_name, c.loyalty_points)); end if;
  update customers set loyalty_points = loyalty_points + p_points where id = c.id;
  insert into loyalty_transactions(customer_id, points, reason, created_by) values (c.id, p_points, trim(p_reason), auth.uid());
  perform _audit('loyalty.adjust', 'customer', c.id::text, null, jsonb_build_object('points', p_points, 'reason', p_reason));
  return c.loyalty_points + p_points;
end $$;

-- Points, memberships, packages, vouchers and recent invoices of one customer.
-- Front desk can open anyone; a customer gets their own (p_customer_id ignored).
create function public.customer_wallet(p_customer_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role(); c customers; v_today date := (now() at time zone 'Asia/Dubai')::date; r jsonb;
begin
  if v_role = 'customer' then p_customer_id := app_customer_id();
  elsif v_role not in ('owner','manager','receptionist') or v_role is null then perform _fail('Not allowed');
  end if;
  select * into c from customers where id = p_customer_id;
  if not found then perform _fail('Customer not found'); end if;
  select (now() at time zone b.timezone)::date into v_today from branches b where b.id = c.home_branch_id;
  v_today := coalesce(v_today, (now() at time zone 'Asia/Dubai')::date);
  select jsonb_build_object(
    'customer_id', c.id, 'full_name', c.full_name, 'points', c.loyalty_points,
    'point_value', _setting_num('loyalty_point_value', 0.1), 'earn_per', _setting_num('loyalty_earn_per', 10),
    'memberships', coalesce((select jsonb_agg(jsonb_build_object('id', cm.id, 'name', mp.name, 'starts_on', cm.starts_on, 'ends_on', cm.ends_on,
                       'status', case when cm.status = 'cancelled' then 'cancelled' when cm.ends_on < v_today then 'expired'
                                      when cm.starts_on > v_today then 'upcoming' else 'active' end,
                       'service_discount_percent', mp.service_discount_percent, 'product_discount_percent', mp.product_discount_percent)
                       order by cm.ends_on desc)
                     from customer_memberships cm join membership_plans mp on mp.id = cm.plan_id where cm.customer_id = c.id), '[]'::jsonb),
    'packages', coalesce((select jsonb_agg(jsonb_build_object('id', cp.id, 'name', p.name, 'service_name', s.name,
                       'sessions_total', cp.sessions_total, 'sessions_used', cp.sessions_used, 'expires_on', cp.expires_on,
                       'status', case when cp.status = 'cancelled' then 'cancelled' when cp.sessions_used >= cp.sessions_total then 'used'
                                      when cp.expires_on < v_today then 'expired' else 'active' end)
                       order by cp.expires_on desc)
                     from customer_packages cp join packages p on p.id = cp.package_id join services s on s.id = cp.service_id
                     where cp.customer_id = c.id), '[]'::jsonb),
    'vouchers', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'code', v.code, 'initial_value', v.initial_value, 'balance', v.balance,
                       'recipient_name', v.recipient_name, 'expires_on', v.expires_on,
                       'status', case when v.status = 'void' then 'cancelled' when v.balance <= 0 then 'used'
                                      when v.expires_on < v_today then 'expired' else 'active' end) order by v.created_at desc)
                     from vouchers v where v.purchaser_customer_id = c.id), '[]'::jsonb),
    'points_history', coalesce((select jsonb_agg(x order by x.created_at desc) from
                       (select lt.points, lt.reason, lt.created_at from loyalty_transactions lt where lt.customer_id = c.id
                        order by lt.created_at desc limit 20) x), '[]'::jsonb),
    'invoices', coalesce((select jsonb_agg(x order by x.created_at desc) from
                       (select i.id, i.invoice_no, i.status, i.total, i.paid_total, i.created_at, i.closed_at, b.name as branch_name
                        from invoices i join branches b on b.id = i.branch_id
                        where i.customer_id = c.id and i.status <> 'void' order by i.created_at desc limit 20) x), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- =========================== COMMISSION & SALARY ===========================
create function public.set_therapist_pay(p_therapist_id uuid, p_base_salary numeric, p_commission_percent numeric default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if coalesce(app_role(), '') <> 'owner' then perform _fail('Only the owner can change pay'); end if;
  if coalesce(p_base_salary, -1) < 0 then perform _fail('Enter a salary of 0 or more'); end if;
  if p_commission_percent is not null and (p_commission_percent < 0 or p_commission_percent > 100) then
    perform _fail('Commission must be between 0 and 100%');
  end if;
  insert into therapist_pay(therapist_id, base_salary, commission_percent, updated_by, updated_at)
  values (p_therapist_id, round(p_base_salary, 2), p_commission_percent, auth.uid(), now())
  on conflict (therapist_id) do update set base_salary = excluded.base_salary, commission_percent = excluded.commission_percent,
     updated_by = excluded.updated_by, updated_at = now();
  perform _audit('pay.update', 'therapist', p_therapist_id::text, null,
                 jsonb_build_object('base_salary', p_base_salary, 'commission_percent', p_commission_percent));
end $$;

-- One therapist's figures for one calendar month (branch time). Commission is
-- earned when an invoice is paid; refunds in the month take back their share.
create function public._therapist_month(p_therapist uuid, p_month date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  t therapists; v_tz text; v_from timestamptz; v_to timestamptz; v_sessions integer; v_minutes integer;
  v_rev numeric; v_scomm numeric; v_pcomm numeric; v_tips numeric; v_ref numeric; v_pct numeric; v_bonus numeric; v_salary numeric;
begin
  select * into t from therapists where id = p_therapist;
  select timezone into v_tz from branches where id = t.branch_id;
  p_month := date_trunc('month', p_month)::date;
  v_from := p_month::timestamp at time zone v_tz;
  v_to := (p_month + interval '1 month')::timestamp at time zone v_tz;

  select count(*), coalesce(sum(coalesce(a.actual_minutes, (extract(epoch from (a.ends_at - a.starts_at)) / 60)::integer)), 0)
  into v_sessions, v_minutes
  from appointments a where a.therapist_id = p_therapist and a.status = 'completed' and a.starts_at >= v_from and a.starts_at < v_to;

  select coalesce(sum(l.commission_base) filter (where l.kind = 'service'), 0),
         coalesce(sum(l.commission_amount) filter (where l.kind = 'service'), 0),
         coalesce(sum(l.commission_amount) filter (where l.kind = 'product'), 0),
         coalesce(sum(l.net) filter (where l.kind = 'tip'), 0)
  into v_rev, v_scomm, v_pcomm, v_tips
  from invoice_lines l join invoices i on i.id = l.invoice_id
  where l.therapist_id = p_therapist and not l.voided and i.status in ('paid','refunded')
    and i.closed_at >= v_from and i.closed_at < v_to;

  -- refunds given this month on invoices this therapist earned on
  select coalesce(round(sum(-p.amount / nullif(i.total, 0) * x.earned), 2), 0) into v_ref
  from payments p join invoices i on i.id = p.invoice_id
  join (select l.invoice_id, sum(l.commission_amount) earned from invoice_lines l
        where l.therapist_id = p_therapist and not l.voided group by l.invoice_id) x on x.invoice_id = i.id
  where p.kind = 'refund' and i.closed_at is not null and p.created_at >= i.closed_at
    and p.created_at >= v_from and p.created_at < v_to;

  select coalesce((select bonus_percent from commission_tiers where min_revenue <= v_rev order by min_revenue desc limit 1), 0) into v_pct;
  v_bonus := round(v_rev * v_pct / 100, 2);
  select coalesce((select base_salary from therapist_pay where therapist_id = p_therapist), 0) into v_salary;

  return jsonb_build_object(
    'therapist_id', p_therapist, 'branch_id', t.branch_id, 'display_name', t.display_name, 'month', p_month,
    'sessions', v_sessions, 'minutes', v_minutes, 'service_revenue', v_rev,
    'service_commission', v_scomm, 'product_commission', v_pcomm, 'tier_percent', v_pct, 'tier_bonus', v_bonus,
    'refund_deduction', v_ref, 'tips', v_tips, 'base_salary', v_salary,
    'total', round(v_salary + v_scomm + v_pcomm + v_bonus + v_tips - v_ref, 2),
    'next_tier', (select jsonb_build_object('min_revenue', min_revenue, 'bonus_percent', bonus_percent)
                  from commission_tiers where min_revenue > v_rev order by min_revenue limit 1));
end $$;

-- (Re)work out the draft statements of a branch for a month. Locked ones are never touched.
create function public.build_commission_statements(p_branch_id uuid, p_month date) returns integer
language plpgsql security definer set search_path = public as $$
declare t record; j jsonb; v_n integer := 0; v_tz text;
begin
  if not can_manage_branch(p_branch_id) then perform _fail('Only the manager of this branch or the owner can do this'); end if;
  p_month := date_trunc('month', p_month)::date;
  select timezone into v_tz from branches where id = p_branch_id;
  if p_month > date_trunc('month', (now() at time zone v_tz)::date)::date then perform _fail('That month has not started yet'); end if;
  for t in select x.id from therapists x where x.branch_id = p_branch_id
             and (x.is_active or exists (select 1 from invoice_lines l join invoices i on i.id = l.invoice_id
                                         where l.therapist_id = x.id and i.closed_at >= (p_month::timestamp at time zone v_tz)))
  loop
    j := _therapist_month(t.id, p_month);
    insert into commission_statements as cs(therapist_id, branch_id, month, sessions, minutes, service_revenue, service_commission,
           product_commission, tier_percent, tier_bonus, refund_deduction, tips, base_salary, total, built_at)
    values (t.id, p_branch_id, p_month, (j->>'sessions')::int, (j->>'minutes')::int, (j->>'service_revenue')::numeric,
            (j->>'service_commission')::numeric, (j->>'product_commission')::numeric, (j->>'tier_percent')::numeric,
            (j->>'tier_bonus')::numeric, (j->>'refund_deduction')::numeric, (j->>'tips')::numeric, (j->>'base_salary')::numeric,
            (j->>'total')::numeric, now())
    on conflict (therapist_id, month) do update set
      branch_id = excluded.branch_id, sessions = excluded.sessions, minutes = excluded.minutes,
      service_revenue = excluded.service_revenue, service_commission = excluded.service_commission,
      product_commission = excluded.product_commission, tier_percent = excluded.tier_percent, tier_bonus = excluded.tier_bonus,
      refund_deduction = excluded.refund_deduction, tips = excluded.tips, base_salary = excluded.base_salary,
      total = excluded.total + cs.adjustment, built_at = now()
    where cs.status = 'draft';
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create function public.list_commission_statements(p_branch_id uuid, p_month date)
returns table (id uuid, therapist_id uuid, display_name text, employee_code text, month date, sessions integer, minutes integer,
               service_revenue numeric, service_commission numeric, product_commission numeric, tier_percent numeric, tier_bonus numeric,
               refund_deduction numeric, tips numeric, base_salary numeric, adjustment numeric, adjustment_note text, total numeric,
               status text, built_at timestamptz, locked_at timestamptz, locked_by_name text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_manage_branch(p_branch_id) then perform _fail('Only the manager of this branch or the owner can see this'); end if;
  return query
  select s.id, s.therapist_id, t.display_name, t.employee_code, s.month, s.sessions, s.minutes, s.service_revenue, s.service_commission,
         s.product_commission, s.tier_percent, s.tier_bonus, s.refund_deduction, s.tips, s.base_salary, s.adjustment, s.adjustment_note,
         s.total, s.status, s.built_at, s.locked_at, p.full_name
  from commission_statements s join therapists t on t.id = s.therapist_id left join profiles p on p.id = s.locked_by
  where s.branch_id = p_branch_id and s.month = date_trunc('month', p_month)::date
  order by t.display_name;
end $$;

create function public.set_statement_adjustment(p_id uuid, p_amount numeric, p_note text) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_statements;
begin
  select * into s from commission_statements where id = p_id for update;
  if not found then perform _fail('Statement not found'); end if;
  if not can_manage_branch(s.branch_id) then perform _fail('Only the manager of this branch or the owner can do this'); end if;
  if s.status = 'locked' then perform _fail('This statement is locked. The owner can unlock it.'); end if;
  if coalesce(p_amount, 0) <> 0 and nullif(trim(p_note), '') is null then perform _fail('Please add a note for the adjustment'); end if;
  update commission_statements set adjustment = round(coalesce(p_amount, 0), 2), adjustment_note = nullif(trim(p_note), ''),
         total = total - s.adjustment + round(coalesce(p_amount, 0), 2)
  where id = s.id;
  perform _audit('commission.adjust', 'commission_statement', s.id::text, s.branch_id, jsonb_build_object('amount', p_amount, 'note', p_note));
end $$;

-- Refresh, then lock every draft of the month. Therapists are told their statement is ready.
create function public.lock_commission_statements(p_branch_id uuid, p_month date) returns integer
language plpgsql security definer set search_path = public as $$
declare v_n integer; r record;
begin
  perform build_commission_statements(p_branch_id, p_month);
  for r in update commission_statements set status = 'locked', locked_by = auth.uid(), locked_at = now()
           where branch_id = p_branch_id and month = date_trunc('month', p_month)::date and status = 'draft'
           returning therapist_id, total loop
    perform _notify((select profile_id from therapists where id = r.therapist_id), 'statement', 'Your earnings statement is ready',
                    to_char(date_trunc('month', p_month), 'FMMonth YYYY') || ' · total ' || trim(to_char(r.total, 'FM999999990.00')), '/t/earnings');
  end loop;
  select count(*) into v_n from commission_statements
  where branch_id = p_branch_id and month = date_trunc('month', p_month)::date and status = 'locked';
  perform _audit('commission.lock', 'branch', p_branch_id::text, p_branch_id, jsonb_build_object('month', p_month));
  return v_n;
end $$;

create function public.unlock_commission_statement(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare s commission_statements;
begin
  if coalesce(app_role(), '') <> 'owner' then perform _fail('Only the owner can unlock a statement'); end if;
  update commission_statements set status = 'draft', locked_by = null, locked_at = null where id = p_id returning * into s;
  if not found then perform _fail('Statement not found'); end if;
  perform _audit('commission.unlock', 'commission_statement', p_id::text, s.branch_id, '{}');
end $$;

-- A therapist's own earnings for a month (live figures), their statements, and the paid lines
create function public.my_earnings(p_month date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_tid uuid := app_therapist_id(); v_tz text; v_from timestamptz; v_to timestamptz; r jsonb;
begin
  if v_tid is null then perform _fail('Therapist account required'); end if;
  select b.timezone into v_tz from therapists t join branches b on b.id = t.branch_id where t.id = v_tid;
  p_month := date_trunc('month', coalesce(p_month, (now() at time zone v_tz)::date))::date;
  v_from := p_month::timestamp at time zone v_tz;
  v_to := (p_month + interval '1 month')::timestamp at time zone v_tz;
  select jsonb_build_object(
    'month', p_month,
    'live', _therapist_month(v_tid, p_month),
    'statement', (select to_jsonb(s) from commission_statements s where s.therapist_id = v_tid and s.month = p_month and s.status = 'locked'),
    'statements', coalesce((select jsonb_agg(jsonb_build_object('month', s.month, 'total', s.total, 'status', s.status, 'sessions', s.sessions) order by s.month desc)
                            from (select * from commission_statements s where s.therapist_id = v_tid and s.status = 'locked'
                                  order by s.month desc limit 12) s), '[]'::jsonb),
    'tiers', coalesce((select jsonb_agg(jsonb_build_object('min_revenue', min_revenue, 'bonus_percent', bonus_percent) order by min_revenue)
                       from commission_tiers), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(x order by x.closed_at desc) from (
                select l.kind, l.description, i.closed_at, c.full_name as customer_name, l.commission_base, l.commission_amount,
                       case when l.kind = 'tip' then l.net else 0 end as tip
                from invoice_lines l join invoices i on i.id = l.invoice_id left join customers c on c.id = i.customer_id
                where l.therapist_id = v_tid and not l.voided and i.status in ('paid','refunded')
                  and i.closed_at >= v_from and i.closed_at < v_to
                order by i.closed_at desc limit 300) x), '[]'::jsonb)
  ) into r;
  return r;
end $$;

-- =========================== OWNER REVENUE DASHBOARD ===========================
create function public._revenue_scope(p_branch_id uuid) returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role();
begin
  if v_role = 'owner' then return p_branch_id; end if;
  if v_role = 'manager' then return app_branch(); end if;
  perform _fail('Only a manager or the owner can see revenue');
end $$;

create function public._revenue_totals(p_from date, p_to date, p_branch uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_rate numeric := _setting_num('tax_rate', 5); v_incl boolean := _setting_bool('tax_inclusive', true); r jsonb;
begin
  with sl as (
    select l.*, i.id as inv
    from invoice_lines l join invoices i on i.id = l.invoice_id join branches b on b.id = i.branch_id
    where i.status in ('paid','refunded') and not l.voided
      and (i.closed_at at time zone b.timezone)::date between p_from and p_to
      and (p_branch is null or i.branch_id = p_branch)),
  t as (
    select coalesce(sum(qty * unit_price) filter (where kind <> 'tip'), 0) gross,
           coalesce(sum(qty * unit_price - net) filter (where kind <> 'tip'), 0) discounts,
           coalesce(sum(net) filter (where kind <> 'tip'), 0) sales,
           coalesce(sum(tax), 0) tax,
           coalesce(sum(net) filter (where kind = 'tip'), 0) tips,
           coalesce(sum(commission_amount), 0) commission,
           count(distinct inv) invoices,
           coalesce(sum(l2.cost), 0) product_cost
    from sl left join lateral (select sl.qty * it.cost_per_unit as cost from inventory_items it
                                where sl.kind = 'product' and it.id = sl.item_id) l2 on true),
  rf as (
    select coalesce(-sum(p.amount), 0) refunds from payments p
    where p.kind = 'refund' and p.local_date between p_from and p_to and (p_branch is null or p.branch_id = p_branch)),
  col as (
    select coalesce(sum(p.amount) filter (where p.method in ('cash','card','transfer')), 0) collected from payments p
    where p.local_date between p_from and p_to and (p_branch is null or p.branch_id = p_branch)),
  sup as (
    select coalesce(sum(-tx.quantity * it.cost_per_unit), 0) supplies
    from inventory_transactions tx join inventory_items it on it.id = tx.item_id join branches b on b.id = tx.branch_id
    where tx.type = 'consumption' and (tx.created_at at time zone b.timezone)::date between p_from and p_to
      and (p_branch is null or tx.branch_id = p_branch)),
  ses as (
    select count(*) sessions from appointments a join branches b on b.id = a.branch_id
    where a.status = 'completed' and (a.starts_at at time zone b.timezone)::date between p_from and p_to
      and (p_branch is null or a.branch_id = p_branch))
  select jsonb_build_object(
    'gross', round(t.gross, 2), 'discounts', round(t.discounts, 2), 'sales', round(t.sales, 2), 'tax', round(t.tax, 2),
    'tips', round(t.tips, 2), 'refunds', round(rf.refunds, 2), 'collected', round(col.collected, 2),
    'revenue', round(t.sales - case when v_incl then t.tax else 0 end
                     - rf.refunds / case when v_incl then 1 + v_rate / 100 else 1 end, 2),
    'commission', round(t.commission, 2), 'supplies_cost', round(sup.supplies, 2), 'product_cost', round(t.product_cost, 2),
    'invoices', t.invoices, 'avg_ticket', case when t.invoices > 0 then round(t.sales / t.invoices, 2) else 0 end,
    'sessions', ses.sessions)
  into r from t, rf, col, sup, ses;
  r := r || jsonb_build_object('profit', round((r->>'revenue')::numeric - (r->>'commission')::numeric
                                                - (r->>'supplies_cost')::numeric - (r->>'product_cost')::numeric, 2));
  return r;
end $$;

create function public.revenue_overview(p_from date, p_to date, p_branch_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_branch uuid; v_days integer; v_month boolean; r jsonb;
begin
  v_branch := _revenue_scope(p_branch_id);
  if p_from is null or p_to is null or p_to < p_from then perform _fail('Choose a valid date range'); end if;
  v_days := p_to - p_from + 1;
  if v_days > 731 then perform _fail('Choose up to 2 years at a time'); end if;
  v_month := v_days > 92;

  with sl as (
    select l.*, i.branch_id, (i.closed_at at time zone b.timezone)::date as d
    from invoice_lines l join invoices i on i.id = l.invoice_id join branches b on b.id = i.branch_id
    where i.status in ('paid','refunded') and not l.voided
      and (i.closed_at at time zone b.timezone)::date between p_from and p_to
      and (v_branch is null or i.branch_id = v_branch)),
  ap as (
    select a.*, (a.starts_at at time zone b.timezone)::date as d
    from appointments a join branches b on b.id = a.branch_id
    where (a.starts_at at time zone b.timezone)::date between p_from and p_to
      and (v_branch is null or a.branch_id = v_branch))
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'branch_id', v_branch, 'bucket', case when v_month then 'month' else 'day' end,
    'totals', _revenue_totals(p_from, p_to, v_branch),
    'previous', _revenue_totals(p_from - v_days, p_from - 1, v_branch),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('d', g.d,
                      'sales', coalesce((select sum(net) from sl where sl.kind <> 'tip'
                                           and sl.d >= g.d and sl.d < case when v_month then (g.d + interval '1 month')::date else g.d + 1 end), 0),
                      'sessions', (select count(*) from ap where ap.status = 'completed'
                                     and ap.d >= g.d and ap.d < case when v_month then (g.d + interval '1 month')::date else g.d + 1 end))
                    order by g.d), '[]'::jsonb)
               from (select generate_series(case when v_month then date_trunc('month', p_from)::date else p_from end, p_to,
                                            case when v_month then interval '1 month' else interval '1 day' end)::date as d) g),
    'by_branch', (select coalesce(jsonb_agg(x order by x.sales desc), '[]'::jsonb) from (
                    select b.id, b.name,
                           coalesce((select sum(net) from sl where sl.branch_id = b.id and sl.kind <> 'tip'), 0) sales,
                           (select count(distinct invoice_id) from sl where sl.branch_id = b.id) invoices,
                           (select count(*) from ap where ap.branch_id = b.id and ap.status = 'completed') sessions
                    from branches b where b.is_active and (v_branch is null or b.id = v_branch)) x),
    'by_kind', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'sales', s, 'count', n) order by s desc), '[]'::jsonb)
                from (select kind, sum(net) s, sum(qty) n from sl group by kind) x),
    'by_service', (select coalesce(jsonb_agg(x order by x.sales desc), '[]'::jsonb) from (
                     select sl.description as name, sum(sl.net) sales, count(*) n from sl where sl.kind = 'service'
                     group by sl.description order by sum(sl.net) desc limit 10) x),
    'by_therapist', (select coalesce(jsonb_agg(x order by x.sales desc), '[]'::jsonb) from (
                       select t.id, t.display_name as name,
                              coalesce(sum(sl.net) filter (where sl.kind in ('service','product')), 0) sales,
                              count(*) filter (where sl.kind = 'service') services,
                              coalesce(sum(sl.commission_amount), 0) commission,
                              coalesce(sum(sl.net) filter (where sl.kind = 'tip'), 0) tips
                       from sl join therapists t on t.id = sl.therapist_id
                       group by t.id, t.display_name order by 3 desc limit 15) x),
    'by_method', (select coalesce(jsonb_agg(jsonb_build_object('method', method, 'amount', s) order by s desc), '[]'::jsonb)
                  from (select p.method, sum(p.amount) s from payments p
                        where p.local_date between p_from and p_to and (v_branch is null or p.branch_id = v_branch)
                        group by p.method) x),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object('source', source, 'count', n) order by n desc), '[]'::jsonb)
                  from (select source, count(*) n from ap where status = 'completed' group by source) x),
    'appointments', (select jsonb_build_object('completed', count(*) filter (where status = 'completed'),
                                               'cancelled', count(*) filter (where status = 'cancelled'),
                                               'no_show', count(*) filter (where status = 'no_show'),
                                               'upcoming', count(*) filter (where status in ('confirmed','checked_in','in_progress'))) from ap)
  ) into r;
  return r;
end $$;

-- =========================== REPORTS ===========================
-- One function for every report so the permission check lives in one place.
-- Returns { title, columns: [{key,label,type}], rows: [...] }  (type: text, money, number, date, datetime, percent)
create function public.run_report(p_report text, p_from date, p_to date, p_branch_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_b uuid; v_title text; v_cols jsonb; v_rows jsonb;
begin
  v_b := _revenue_scope(p_branch_id);
  if p_from is null or p_to is null or p_to < p_from then perform _fail('Choose a valid date range'); end if;
  if p_to - p_from > 731 then perform _fail('Choose up to 2 years at a time'); end if;

  if p_report = 'sales_daily' then
    v_title := 'Sales by day';
    v_cols := '[{"key":"date","label":"Date","type":"date"},{"key":"branch","label":"Branch","type":"text"},{"key":"invoices","label":"Invoices","type":"number"},
                {"key":"gross","label":"Gross","type":"money"},{"key":"discounts","label":"Discounts","type":"money"},{"key":"sales","label":"Net sales","type":"money"},
                {"key":"tax","label":"Tax","type":"money"},{"key":"tips","label":"Tips","type":"money"}]';
    select coalesce(jsonb_agg(x order by x.date, x.branch), '[]') into v_rows from (
      select (i.closed_at at time zone b.timezone)::date as date, b.name as branch, count(distinct i.id) as invoices,
             round(sum(l.qty * l.unit_price) filter (where l.kind <> 'tip'), 2) as gross,
             round(sum(l.qty * l.unit_price - l.net) filter (where l.kind <> 'tip'), 2) as discounts,
             round(sum(l.net) filter (where l.kind <> 'tip'), 2) as sales, round(sum(l.tax), 2) as tax,
             round(coalesce(sum(l.net) filter (where l.kind = 'tip'), 0), 2) as tips
      from invoices i join branches b on b.id = i.branch_id join invoice_lines l on l.invoice_id = i.id and not l.voided
      where i.status in ('paid','refunded') and (i.closed_at at time zone b.timezone)::date between p_from and p_to
        and (v_b is null or i.branch_id = v_b)
      group by 1, 2) x;

  elsif p_report = 'invoices' then
    v_title := 'Invoices';
    v_cols := '[{"key":"invoice_no","label":"Invoice","type":"text"},{"key":"date","label":"Date","type":"datetime"},{"key":"branch","label":"Branch","type":"text"},
                {"key":"customer","label":"Customer","type":"text"},{"key":"status","label":"Status","type":"text"},{"key":"items","label":"Items","type":"text"},
                {"key":"discount","label":"Discount","type":"money"},{"key":"tax","label":"Tax","type":"money"},{"key":"total","label":"Total","type":"money"},
                {"key":"paid","label":"Paid","type":"money"},{"key":"refunded","label":"Refunded","type":"money"}]';
    select coalesce(jsonb_agg(x order by x.date), '[]') into v_rows from (
      select i.invoice_no, i.created_at as date, b.name as branch, coalesce(c.full_name, 'Walk-in') as customer, i.status,
             (select string_agg(l.description, ', ') from invoice_lines l where l.invoice_id = i.id and not l.voided) as items,
             i.discount_total as discount, i.tax_total as tax, i.total, i.paid_total as paid, i.refunded_total as refunded
      from invoices i join branches b on b.id = i.branch_id left join customers c on c.id = i.customer_id
      where (i.created_at at time zone b.timezone)::date between p_from and p_to and (v_b is null or i.branch_id = v_b)) x;

  elsif p_report = 'payments' then
    v_title := 'Payments and refunds';
    v_cols := '[{"key":"date","label":"Date","type":"datetime"},{"key":"branch","label":"Branch","type":"text"},{"key":"invoice_no","label":"Invoice","type":"text"},
                {"key":"kind","label":"Type","type":"text"},{"key":"method","label":"Method","type":"text"},{"key":"amount","label":"Amount","type":"money"},
                {"key":"reference","label":"Reference / reason","type":"text"},{"key":"by","label":"By","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.date), '[]') into v_rows from (
      select p.created_at as date, b.name as branch, i.invoice_no, p.kind, p.method, p.amount, p.reference, pr.full_name as by
      from payments p join invoices i on i.id = p.invoice_id join branches b on b.id = p.branch_id left join profiles pr on pr.id = p.created_by
      where p.local_date between p_from and p_to and (v_b is null or p.branch_id = v_b)) x;

  elsif p_report = 'services' then
    v_title := 'Sales by treatment';
    v_cols := '[{"key":"service","label":"Treatment","type":"text"},{"key":"category","label":"Category","type":"text"},{"key":"count","label":"Sold","type":"number"},
                {"key":"gross","label":"Gross","type":"money"},{"key":"discounts","label":"Discounts","type":"money"},{"key":"sales","label":"Net sales","type":"money"},
                {"key":"average","label":"Average price","type":"money"}]';
    select coalesce(jsonb_agg(x order by x.sales desc), '[]') into v_rows from (
      select s.name as service, s.category, count(*) as count, round(sum(l.qty * l.unit_price), 2) as gross,
             round(sum(l.qty * l.unit_price - l.net), 2) as discounts, round(sum(l.net), 2) as sales, round(avg(l.net), 2) as average
      from invoice_lines l join invoices i on i.id = l.invoice_id join branches b on b.id = i.branch_id join services s on s.id = l.service_id
      where l.kind = 'service' and not l.voided and i.status in ('paid','refunded')
        and (i.closed_at at time zone b.timezone)::date between p_from and p_to and (v_b is null or i.branch_id = v_b)
      group by s.name, s.category) x;

  elsif p_report = 'therapists' then
    v_title := 'Therapist performance';
    v_cols := '[{"key":"therapist","label":"Therapist","type":"text"},{"key":"branch","label":"Branch","type":"text"},{"key":"sessions","label":"Sessions","type":"number"},
                {"key":"hours","label":"Hours","type":"number"},{"key":"no_shows","label":"No-shows","type":"number"},{"key":"sales","label":"Treatment sales","type":"money"},
                {"key":"retail","label":"Retail sales","type":"money"},{"key":"commission","label":"Commission","type":"money"},{"key":"tips","label":"Tips","type":"money"}]';
    select coalesce(jsonb_agg(x order by x.sales desc), '[]') into v_rows from (
      select t.display_name as therapist, b.name as branch,
             (select count(*) from appointments a where a.therapist_id = t.id and a.status = 'completed'
                and (a.starts_at at time zone b.timezone)::date between p_from and p_to) as sessions,
             round(coalesce((select sum(coalesce(a.actual_minutes, (extract(epoch from (a.ends_at - a.starts_at)) / 60)::int)) from appointments a
                where a.therapist_id = t.id and a.status = 'completed'
                  and (a.starts_at at time zone b.timezone)::date between p_from and p_to), 0) / 60.0, 1) as hours,
             (select count(*) from appointments a where a.therapist_id = t.id and a.status = 'no_show'
                and (a.starts_at at time zone b.timezone)::date between p_from and p_to) as no_shows,
             round(coalesce(sum(l.net) filter (where l.kind = 'service'), 0), 2) as sales,
             round(coalesce(sum(l.net) filter (where l.kind = 'product'), 0), 2) as retail,
             round(coalesce(sum(l.commission_amount), 0), 2) as commission,
             round(coalesce(sum(l.net) filter (where l.kind = 'tip'), 0), 2) as tips
      from therapists t join branches b on b.id = t.branch_id
      left join (invoice_lines l join invoices i on i.id = l.invoice_id and i.status in ('paid','refunded'))
        on l.therapist_id = t.id and not l.voided
           and (i.closed_at at time zone (select timezone from branches where id = i.branch_id))::date between p_from and p_to
      where (v_b is null or t.branch_id = v_b)
      group by t.id, t.display_name, b.name, b.timezone) x;

  elsif p_report = 'customers' then
    v_title := 'Customers';
    v_cols := '[{"key":"customer","label":"Customer","type":"text"},{"key":"phone","label":"Phone","type":"text"},{"key":"visits","label":"Visits","type":"number"},
                {"key":"spend","label":"Spend","type":"money"},{"key":"last_visit","label":"Last visit","type":"date"},
                {"key":"points","label":"Points","type":"number"},{"key":"member","label":"Member","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.spend desc, x.customer), '[]') into v_rows from (
      select c.full_name as customer, c.phone,
             (select count(*) from appointments a join branches b on b.id = a.branch_id where a.customer_id = c.id and a.status = 'completed'
                and (a.starts_at at time zone b.timezone)::date between p_from and p_to and (v_b is null or a.branch_id = v_b)) as visits,
             coalesce((select round(sum(i.paid_total), 2) from invoices i join branches b on b.id = i.branch_id where i.customer_id = c.id
                and i.status in ('paid','refunded') and (i.closed_at at time zone b.timezone)::date between p_from and p_to
                and (v_b is null or i.branch_id = v_b)), 0) as spend,
             (select max((a.starts_at at time zone b.timezone)::date) from appointments a join branches b on b.id = a.branch_id
                where a.customer_id = c.id and a.status = 'completed') as last_visit,
             c.loyalty_points as points,
             (select mp.name from customer_memberships cm join membership_plans mp on mp.id = cm.plan_id
                where cm.customer_id = c.id and cm.status = 'active' and current_date between cm.starts_on and cm.ends_on limit 1) as member
      from customers c
      where v_b is null or c.home_branch_id = v_b
         or exists (select 1 from appointments a where a.customer_id = c.id and a.branch_id = v_b)) x
    where x.visits > 0 or x.spend > 0;

  elsif p_report = 'products' then
    v_title := 'Retail product sales';
    v_cols := '[{"key":"item","label":"Product","type":"text"},{"key":"qty","label":"Sold","type":"number"},{"key":"sales","label":"Net sales","type":"money"},
                {"key":"cost","label":"Cost","type":"money"},{"key":"margin","label":"Margin","type":"money"}]';
    select coalesce(jsonb_agg(x order by x.sales desc), '[]') into v_rows from (
      select it.name as item, sum(l.qty) as qty, round(sum(l.net - case when _setting_bool('tax_inclusive', true) then l.tax else 0 end), 2) as sales,
             round(sum(l.qty * it.cost_per_unit), 2) as cost,
             round(sum(l.net - case when _setting_bool('tax_inclusive', true) then l.tax else 0 end) - sum(l.qty * it.cost_per_unit), 2) as margin
      from invoice_lines l join invoices i on i.id = l.invoice_id join branches b on b.id = i.branch_id join inventory_items it on it.id = l.item_id
      where l.kind = 'product' and not l.voided and i.status in ('paid','refunded')
        and (i.closed_at at time zone b.timezone)::date between p_from and p_to and (v_b is null or i.branch_id = v_b)
      group by it.name) x;

  elsif p_report = 'inventory' then
    v_title := 'Stock on hand (value)';
    v_cols := '[{"key":"item","label":"Item","type":"text"},{"key":"category","label":"Category","type":"text"},{"key":"branch","label":"Branch","type":"text"},
                {"key":"quantity","label":"On hand","type":"number"},{"key":"unit","label":"Unit","type":"text"},{"key":"min_level","label":"Minimum","type":"number"},
                {"key":"value","label":"Value","type":"money"},{"key":"state","label":"Status","type":"text"},{"key":"expiry","label":"Expiry","type":"date"}]';
    select coalesce(jsonb_agg(x order by x.category, x.item, x.branch), '[]') into v_rows from (
      select it.name as item, it.category, b.name as branch, st.quantity, it.unit, st.min_level,
             round(st.quantity * it.cost_per_unit, 2) as value,
             case when st.quantity <= 0 then 'Out of stock' when st.quantity <= st.min_level then 'Low' else 'OK' end as state,
             st.expiry_date as expiry
      from inventory_stock st join inventory_items it on it.id = st.item_id join branches b on b.id = st.branch_id
      where it.is_active and (v_b is null or st.branch_id = v_b)) x;

  elsif p_report = 'stock_usage' then
    v_title := 'Stock movements';
    v_cols := '[{"key":"item","label":"Item","type":"text"},{"key":"unit","label":"Unit","type":"text"},{"key":"received","label":"Received","type":"number"},
                {"key":"used","label":"Used in sessions","type":"number"},{"key":"issued","label":"Issued / sold","type":"number"},
                {"key":"lost","label":"Damaged / expired","type":"number"},{"key":"transfers","label":"Transfers (net)","type":"number"},
                {"key":"cost_used","label":"Cost of use","type":"money"}]';
    select coalesce(jsonb_agg(x order by x.cost_used desc, x.item), '[]') into v_rows from (
      select it.name as item, it.unit,
             coalesce(sum(tx.quantity) filter (where tx.type = 'receive'), 0) as received,
             coalesce(-sum(tx.quantity) filter (where tx.type = 'consumption'), 0) as used,
             coalesce(-sum(tx.quantity) filter (where tx.type = 'issue'), 0) as issued,
             coalesce(-sum(tx.quantity) filter (where tx.type in ('damaged','expired')), 0) as lost,
             coalesce(sum(tx.quantity) filter (where tx.type in ('transfer_in','transfer_out')), 0) as transfers,
             round(coalesce(-sum(tx.quantity) filter (where tx.type in ('consumption','issue','damaged','expired')), 0) * it.cost_per_unit, 2) as cost_used
      from inventory_transactions tx join inventory_items it on it.id = tx.item_id join branches b on b.id = tx.branch_id
      where (tx.created_at at time zone b.timezone)::date between p_from and p_to and (v_b is null or tx.branch_id = v_b)
      group by it.id, it.name, it.unit, it.cost_per_unit) x;

  elsif p_report = 'appointments' then
    v_title := 'Appointments by day';
    v_cols := '[{"key":"date","label":"Date","type":"date"},{"key":"total","label":"Booked","type":"number"},{"key":"completed","label":"Completed","type":"number"},
                {"key":"cancelled","label":"Cancelled","type":"number"},{"key":"no_show","label":"No-show","type":"number"},
                {"key":"online","label":"Online","type":"number"},{"key":"phone","label":"Phone","type":"number"},
                {"key":"walk_in","label":"Walk-in","type":"number"},{"key":"reception","label":"Reception","type":"number"}]';
    select coalesce(jsonb_agg(x order by x.date), '[]') into v_rows from (
      select (a.starts_at at time zone b.timezone)::date as date, count(*) as total,
             count(*) filter (where a.status = 'completed') as completed, count(*) filter (where a.status = 'cancelled') as cancelled,
             count(*) filter (where a.status = 'no_show') as no_show, count(*) filter (where a.source = 'online') as online,
             count(*) filter (where a.source = 'phone') as phone, count(*) filter (where a.source = 'walk_in') as walk_in,
             count(*) filter (where a.source = 'reception') as reception
      from appointments a join branches b on b.id = a.branch_id
      where (a.starts_at at time zone b.timezone)::date between p_from and p_to and (v_b is null or a.branch_id = v_b)
      group by 1) x;

  elsif p_report = 'leave' then
    v_title := 'Leave';
    v_cols := '[{"key":"name","label":"Staff","type":"text"},{"key":"branch","label":"Branch","type":"text"},{"key":"type","label":"Leave type","type":"text"},
                {"key":"start_date","label":"From","type":"date"},{"key":"end_date","label":"To","type":"date"},{"key":"days","label":"Days","type":"number"},
                {"key":"status","label":"Status","type":"text"},{"key":"reason","label":"Reason","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.start_date), '[]') into v_rows from (
      select p.full_name as name, b.name as branch, lt.name as type, lr.start_date, lr.end_date, lr.days, lr.status, lr.reason
      from leave_requests lr join profiles p on p.id = lr.profile_id join branches b on b.id = lr.branch_id join leave_types lt on lt.id = lr.leave_type_id
      where lr.start_date <= p_to and lr.end_date >= p_from and (v_b is null or lr.branch_id = v_b)) x;

  elsif p_report = 'cash' then
    v_title := 'Cash counts';
    v_cols := '[{"key":"date","label":"Date","type":"date"},{"key":"branch","label":"Branch","type":"text"},{"key":"opening_float","label":"Float","type":"money"},
                {"key":"expected","label":"Expected","type":"money"},{"key":"counted","label":"Counted","type":"money"},
                {"key":"difference","label":"Difference","type":"money"},{"key":"by","label":"Counted by","type":"text"},{"key":"note","label":"Note","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.date, x.branch), '[]') into v_rows from (
      select cc.count_date as date, b.name as branch, cc.opening_float, cc.expected, cc.counted, cc.difference, p.full_name as by, cc.note
      from cash_counts cc join branches b on b.id = cc.branch_id left join profiles p on p.id = cc.counted_by
      where cc.count_date between p_from and p_to and (v_b is null or cc.branch_id = v_b)) x;

  elsif p_report = 'vouchers' then
    v_title := 'Gift vouchers (open balance)';
    v_cols := '[{"key":"code","label":"Code","type":"text"},{"key":"issued","label":"Issued","type":"date"},{"key":"recipient","label":"For","type":"text"},
                {"key":"value","label":"Value","type":"money"},{"key":"balance","label":"Balance","type":"money"},{"key":"expires_on","label":"Expires","type":"date"},
                {"key":"state","label":"Status","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.issued), '[]') into v_rows from (
      select v.code, v.created_at::date as issued, v.recipient_name as recipient, v.initial_value as value, v.balance, v.expires_on,
             case when v.status = 'void' then 'Cancelled' when v.balance <= 0 then 'Used' when v.expires_on < current_date then 'Expired' else 'Active' end as state
      from vouchers v
      where v.created_at::date <= p_to and (v_b is null or v.branch_id = v_b)) x;

  elsif p_report = 'packages' then
    v_title := 'Customer packages (sessions left)';
    v_cols := '[{"key":"customer","label":"Customer","type":"text"},{"key":"package","label":"Package","type":"text"},{"key":"bought","label":"Bought","type":"date"},
                {"key":"total","label":"Sessions","type":"number"},{"key":"used","label":"Used","type":"number"},{"key":"left","label":"Left","type":"number"},
                {"key":"value_left","label":"Value left","type":"money"},{"key":"expires_on","label":"Expires","type":"date"},{"key":"state","label":"Status","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.bought), '[]') into v_rows from (
      select c.full_name as customer, p.name as package, cp.created_at::date as bought, cp.sessions_total as total, cp.sessions_used as used,
             cp.sessions_total - cp.sessions_used as left,
             round(cp.price / cp.sessions_total * (cp.sessions_total - cp.sessions_used), 2) as value_left, cp.expires_on,
             case when cp.status = 'cancelled' then 'Cancelled' when cp.sessions_used >= cp.sessions_total then 'Used'
                  when cp.expires_on < current_date then 'Expired' else 'Active' end as state
      from customer_packages cp join customers c on c.id = cp.customer_id join packages p on p.id = cp.package_id
      left join invoice_lines l on l.id = cp.invoice_line_id left join invoices i on i.id = l.invoice_id
      where cp.created_at::date <= p_to and (v_b is null or i.branch_id = v_b or i.branch_id is null)) x;

  elsif p_report = 'commission' then
    v_title := 'Commission and salary statements';
    v_cols := '[{"key":"month","label":"Month","type":"date"},{"key":"therapist","label":"Therapist","type":"text"},{"key":"branch","label":"Branch","type":"text"},
                {"key":"sessions","label":"Sessions","type":"number"},{"key":"service_revenue","label":"Treatment sales","type":"money"},
                {"key":"commission","label":"Commission","type":"money"},{"key":"tier_bonus","label":"Bonus","type":"money"},{"key":"tips","label":"Tips","type":"money"},
                {"key":"refund_deduction","label":"Refund deduction","type":"money"},{"key":"base_salary","label":"Salary","type":"money"},
                {"key":"adjustment","label":"Adjustment","type":"money"},{"key":"total","label":"Total","type":"money"},{"key":"status","label":"Status","type":"text"}]';
    select coalesce(jsonb_agg(x order by x.month, x.therapist), '[]') into v_rows from (
      select s.month, t.display_name as therapist, b.name as branch, s.sessions, s.service_revenue,
             s.service_commission + s.product_commission as commission, s.tier_bonus, s.tips, s.refund_deduction, s.base_salary,
             s.adjustment, s.total, s.status
      from commission_statements s join therapists t on t.id = s.therapist_id join branches b on b.id = s.branch_id
      where s.month between date_trunc('month', p_from)::date and p_to and (v_b is null or s.branch_id = v_b)) x;

  else
    perform _fail('Unknown report');
  end if;

  return jsonb_build_object('title', v_title, 'columns', v_cols, 'rows', v_rows, 'from', p_from, 'to', p_to,
                            'branch', (select name from branches where id = v_b));
end $$;
