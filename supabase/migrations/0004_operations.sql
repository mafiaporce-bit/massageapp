-- =====================================================================
-- Spa Manager · 0004 · Attendance, leave, inventory, rooms, live status, admin
-- =====================================================================

create sequence public.employee_code_seq start 101;

-- =========================== ATTENDANCE ===========================
create function public.attendance_check_in() returns jsonb
language plpgsql security definer set search_path = public as $$
declare p profiles; b branches; sch therapist_schedules; att attendance;
        v_ld date; v_lt time; v_late integer := 0; v_grace integer := _setting_int('late_grace_minutes', 15);
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found or p.role not in ('manager','receptionist','therapist') then perform _fail('Only branch staff can check in'); end if;
  select * into b from branches where id = p.branch_id;
  v_ld := (now() at time zone b.timezone)::date;
  v_lt := (now() at time zone b.timezone)::time;

  select * into att from attendance where profile_id = p.id and work_date = v_ld;
  if found and att.check_in_at is not null then perform _fail('You are already checked in today'); end if;

  select s.* into sch from therapist_schedules s join therapists t on t.id = s.therapist_id
  where t.profile_id = p.id and s.weekday = extract(dow from v_ld)::int;
  if found and v_lt > sch.start_time then
    v_late := floor(extract(epoch from (v_lt - sch.start_time)) / 60)::integer;
    if v_late <= v_grace then v_late := 0; end if;
  end if;

  insert into attendance(profile_id, branch_id, work_date, check_in_at, late_minutes)
  values (p.id, p.branch_id, v_ld, now(), v_late)
  on conflict (profile_id, work_date) do update set check_in_at = now(), late_minutes = excluded.late_minutes;
  perform _audit('attendance.check_in', 'attendance', p.id::text, p.branch_id, jsonb_build_object('late_minutes', v_late));
  return jsonb_build_object('late_minutes', v_late);
end $$;

create function public.attendance_check_out() returns void
language plpgsql security definer set search_path = public as $$
declare p profiles; b branches; att attendance; v_ld date;
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found then perform _fail('Please sign in'); end if;
  select * into b from branches where id = p.branch_id;
  v_ld := (now() at time zone b.timezone)::date;
  select * into att from attendance where profile_id = p.id and work_date = v_ld for update;
  if not found or att.check_in_at is null then perform _fail('You have not checked in today'); end if;
  if att.check_out_at is not null then perform _fail('You have already checked out today'); end if;
  if exists (select 1 from appointments a join therapists t on t.id = a.therapist_id
             where t.profile_id = p.id and a.status = 'in_progress') then
    perform _fail('Complete your session in progress before checking out');
  end if;
  update attendance set check_out_at = now(),
    break_minutes = break_minutes + case when break_started_at is null then 0
                      else ceil(extract(epoch from (now() - break_started_at)) / 60)::integer end,
    break_started_at = null
  where id = att.id;
  perform _audit('attendance.check_out', 'attendance', p.id::text, p.branch_id, '{}');
end $$;

create function public.attendance_toggle_break() returns boolean   -- true = now on break
language plpgsql security definer set search_path = public as $$
declare p profiles; b branches; att attendance; v_ld date;
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found then perform _fail('Please sign in'); end if;
  select * into b from branches where id = p.branch_id;
  v_ld := (now() at time zone b.timezone)::date;
  select * into att from attendance where profile_id = p.id and work_date = v_ld for update;
  if not found or att.check_in_at is null or att.check_out_at is not null then perform _fail('Check in first'); end if;
  if att.break_started_at is null then
    if exists (select 1 from appointments a join therapists t on t.id = a.therapist_id
               where t.profile_id = p.id and a.status = 'in_progress') then
      perform _fail('You cannot take a break during a session');
    end if;
    update attendance set break_started_at = now() where id = att.id;
    return true;
  end if;
  update attendance set break_started_at = null,
    break_minutes = break_minutes + ceil(extract(epoch from (now() - att.break_started_at)) / 60)::integer
  where id = att.id;
  return false;
end $$;

-- =========================== LEAVE ===========================
-- Working days inside a date range (for therapists: days they are scheduled; others: calendar days)
create function public._leave_days(p_profile uuid, p_start date, p_end date) returns numeric
language plpgsql stable security definer set search_path = public as $$
declare v_tid uuid; v_n numeric;
begin
  select id into v_tid from therapists where profile_id = p_profile;
  if v_tid is null or not exists (select 1 from therapist_schedules where therapist_id = v_tid) then
    return (p_end - p_start) + 1;
  end if;
  select count(*) into v_n from generate_series(p_start, p_end, interval '1 day') d
  where exists (select 1 from therapist_schedules s where s.therapist_id = v_tid and s.weekday = extract(dow from d)::int);
  return v_n;
end $$;

-- Creates the yearly balance row the first time it is needed, from the configurable allowance
create function public._ensure_balance(p_profile uuid, p_type uuid, p_year integer) returns public.leave_balances
language plpgsql security definer set search_path = public as $$
declare lt leave_types; bal leave_balances;
begin
  select * into lt from leave_types where id = p_type;
  if lt.default_days is null then return null; end if;
  insert into leave_balances(profile_id, leave_type_id, year, entitled)
  values (p_profile, p_type, p_year, lt.default_days)
  on conflict (profile_id, leave_type_id, year) do nothing;
  select * into bal from leave_balances where profile_id = p_profile and leave_type_id = p_type and year = p_year;
  return bal;
end $$;

-- A staff member's balances for a year (creates missing rows so the screen is never empty)
create function public.my_leave_balances(p_year integer default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p profiles; v_year integer; lt leave_types; r jsonb;
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found or p.role not in ('manager','receptionist','therapist') then return '[]'::jsonb; end if;
  v_year := coalesce(p_year, extract(year from now())::integer);
  for lt in select * from leave_types where is_active and default_days is not null loop
    perform _ensure_balance(p.id, lt.id, v_year);
  end loop;
  select coalesce(jsonb_agg(jsonb_build_object(
      'leave_type_id', lt2.id, 'code', lt2.code, 'name', lt2.name, 'is_paid', lt2.is_paid,
      'entitled', b.entitled, 'used', b.used,
      'pending', coalesce((select sum(lr.days) from leave_requests lr
                           where lr.profile_id = p.id and lr.leave_type_id = lt2.id and lr.status = 'pending'
                             and extract(year from lr.start_date) = v_year), 0),
      'remaining', b.entitled - b.used) order by lt2.name), '[]'::jsonb)
  into r
  from leave_types lt2 join leave_balances b on b.leave_type_id = lt2.id and b.profile_id = p.id and b.year = v_year
  where lt2.is_active;
  return r;
end $$;

create function public.request_leave(
  p_leave_type_id uuid, p_start_date date, p_end_date date, p_reason text, p_document_path text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare p profiles; b branches; lt leave_types; bal leave_balances; v_days numeric; v_pending numeric; v_id uuid; v_today date;
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found or p.role not in ('manager','receptionist','therapist') then perform _fail('Only branch staff can request leave'); end if;
  select * into b from branches where id = p.branch_id;
  v_today := (now() at time zone b.timezone)::date;
  select * into lt from leave_types where id = p_leave_type_id and is_active;
  if not found then perform _fail('That leave type is not available'); end if;
  if p_start_date is null or p_end_date is null then perform _fail('Choose the start and end dates'); end if;
  if p_end_date < p_start_date then perform _fail('The end date is before the start date'); end if;
  if p_start_date < v_today - 7 then perform _fail('Leave cannot start more than 7 days in the past'); end if;
  if p_end_date - p_start_date > 60 then perform _fail('A single request can cover at most 60 days'); end if;
  if coalesce(trim(p_reason), '') = '' then perform _fail('Please give a reason'); end if;
  if p_document_path is not null and p_document_path not like p.id::text || '/%' then
    perform _fail('Invalid document');
  end if;

  if exists (select 1 from leave_requests lr where lr.profile_id = p.id and lr.status in ('pending','approved')
               and lr.start_date <= p_end_date and lr.end_date >= p_start_date) then
    perform _fail('You already have a leave request covering some of those dates');
  end if;

  v_days := _leave_days(p.id, p_start_date, p_end_date);
  if v_days <= 0 then perform _fail('There are no working days in that range'); end if;

  if lt.default_days is not null then
    bal := _ensure_balance(p.id, lt.id, extract(year from p_start_date)::integer);
    select coalesce(sum(days), 0) into v_pending from leave_requests
    where profile_id = p.id and leave_type_id = lt.id and status = 'pending'
      and extract(year from start_date) = extract(year from p_start_date);
    if bal.entitled - bal.used - v_pending < v_days then
      perform _fail(format('Not enough %s balance: %s day(s) requested, %s available',
                           lower(lt.name), v_days, bal.entitled - bal.used - v_pending));
    end if;
  end if;

  insert into leave_requests(profile_id, branch_id, leave_type_id, start_date, end_date, days, reason, document_path)
  values (p.id, p.branch_id, lt.id, p_start_date, p_end_date, v_days, trim(p_reason), p_document_path)
  returning id into v_id;

  insert into notifications(user_id, kind, title, body, link)
  select m.id, 'leave_request', 'Leave request from ' || p.full_name,
         lt.name || ' · ' || to_char(p_start_date, 'DD Mon') || ' to ' || to_char(p_end_date, 'DD Mon') || ' (' || v_days || ' day(s))', '/leave'
  from profiles m
  where m.is_active and m.id <> p.id
    and ((m.role = 'manager' and m.branch_id = p.branch_id) or (p.role = 'manager' and m.role = 'owner'));
  perform _audit('leave.request', 'leave_request', v_id::text, p.branch_id,
                 jsonb_build_object('type', lt.code, 'from', p_start_date, 'to', p_end_date, 'days', v_days));
  return v_id;
end $$;

create function public.cancel_leave_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare lr leave_requests; b branches; v_today date;
begin
  select * into lr from leave_requests where id = p_id for update;
  if not found or lr.profile_id <> auth.uid() then perform _fail('Leave request not found'); end if;
  select * into b from branches where id = lr.branch_id;
  v_today := (now() at time zone b.timezone)::date;
  if lr.status = 'pending' then
    update leave_requests set status = 'cancelled' where id = p_id;
  elsif lr.status = 'approved' and lr.start_date > v_today then
    update leave_requests set status = 'cancelled' where id = p_id;
    update leave_balances set used = greatest(used - lr.days, 0)
    where profile_id = lr.profile_id and leave_type_id = lr.leave_type_id and year = extract(year from lr.start_date);
    perform _notify_managers(lr.branch_id, 'leave_request', 'Approved leave was cancelled',
      (select full_name from profiles where id = lr.profile_id) || ' cancelled leave from ' || to_char(lr.start_date, 'DD Mon'), '/leave');
  else
    perform _fail('This request can no longer be cancelled');
  end if;
  perform _audit('leave.cancel', 'leave_request', p_id::text, lr.branch_id, '{}');
end $$;

-- What approving a request would do: balance, clashing appointments, staffing per day
create function public.leave_impact(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare lr leave_requests; b branches; lt leave_types; v_tid uuid; bal leave_balances;
        v_conflicts jsonb; v_staff jsonb;
begin
  select * into lr from leave_requests where id = p_id;
  if not found then perform _fail('Leave request not found'); end if;
  if not (can_manage_branch(lr.branch_id) or lr.profile_id = auth.uid()) then perform _fail('Not allowed'); end if;
  select * into b from branches where id = lr.branch_id;
  select * into lt from leave_types where id = lr.leave_type_id;
  select id into v_tid from therapists where profile_id = lr.profile_id;
  select * into bal from leave_balances
  where profile_id = lr.profile_id and leave_type_id = lr.leave_type_id and year = extract(year from lr.start_date);

  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'starts_at', a.starts_at, 'customer_name', c.full_name, 'service_name', s.name,
           'status', a.status) order by a.starts_at), '[]'::jsonb)
  into v_conflicts
  from appointments a join customers c on c.id = a.customer_id join services s on s.id = a.service_id
  where a.therapist_id = v_tid and a.status in ('confirmed','checked_in')
    and (a.starts_at at time zone b.timezone)::date between lr.start_date and lr.end_date;

  select coalesce(jsonb_agg(jsonb_build_object(
           'date', d::date,
           'scheduled', x.scheduled,
           'on_leave', x.on_leave,
           'working_if_approved', x.scheduled - x.on_leave - x.this_one,
           'bookings', x.bookings) order by d), '[]'::jsonb)
  into v_staff
  from generate_series(lr.start_date, lr.end_date, interval '1 day') d
  cross join lateral (
    select
      (select count(*) from therapists t join therapist_schedules s on s.therapist_id = t.id
        where t.branch_id = lr.branch_id and t.is_active and s.weekday = extract(dow from d)::int) as scheduled,
      (select count(*) from therapists t join therapist_schedules s on s.therapist_id = t.id
        where t.branch_id = lr.branch_id and t.is_active and s.weekday = extract(dow from d)::int
          and t.profile_id <> lr.profile_id
          and exists (select 1 from leave_requests o where o.profile_id = t.profile_id and o.status = 'approved'
                        and d::date between o.start_date and o.end_date)) as on_leave,
      (select count(*) from therapist_schedules s
        where s.therapist_id = v_tid and s.weekday = extract(dow from d)::int) as this_one,
      (select count(*) from appointments a
        where a.branch_id = lr.branch_id and a.status in ('confirmed','checked_in')
          and (a.starts_at at time zone b.timezone)::date = d::date) as bookings
  ) x;

  return jsonb_build_object(
    'days', lr.days, 'has_balance', lt.default_days is not null,
    'entitled', bal.entitled, 'used', bal.used,
    'remaining_after', case when bal.id is null then null else bal.entitled - bal.used - lr.days end,
    'conflicts', v_conflicts, 'staffing', v_staff);
end $$;

-- Approve or reject. Approval never cancels anything: clashing appointments stay
-- and are flagged for the manager to reassign or reschedule.
create function public.decide_leave(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lr leave_requests; lt leave_types; bal leave_balances; b branches; v_tid uuid; v_conflicts integer := 0; v_me text := app_role();
begin
  select * into lr from leave_requests where id = p_id for update;
  if not found then perform _fail('Leave request not found'); end if;
  if not can_manage_branch(lr.branch_id) then perform _fail('Only the branch manager or owner can decide leave'); end if;
  if lr.profile_id = auth.uid() and v_me <> 'owner' then perform _fail('You cannot decide your own leave request'); end if;
  if lr.status <> 'pending' then perform _fail('This request was already ' || lr.status); end if;
  select * into lt from leave_types where id = lr.leave_type_id;
  select * into b from branches where id = lr.branch_id;

  if p_approve then
    if lt.default_days is not null then
      bal := _ensure_balance(lr.profile_id, lt.id, extract(year from lr.start_date)::integer);
      if bal.entitled - bal.used < lr.days then
        perform _fail(format('Not enough balance: %s day(s) requested, %s left', lr.days, bal.entitled - bal.used));
      end if;
      update leave_balances set used = used + lr.days where id = bal.id;
    end if;
    update leave_requests set status = 'approved', decided_by = auth.uid(), decided_at = now(),
                              decision_note = nullif(trim(coalesce(p_note, '')), '') where id = p_id;
    select id into v_tid from therapists where profile_id = lr.profile_id;
    select count(*) into v_conflicts from appointments a
    where a.therapist_id = v_tid and a.status in ('confirmed','checked_in')
      and (a.starts_at at time zone b.timezone)::date between lr.start_date and lr.end_date;
    if v_conflicts > 0 then
      perform _notify_managers(lr.branch_id, 'reassign_needed', v_conflicts || ' appointment(s) need a new therapist',
        'Leave was approved for ' || (select full_name from profiles where id = lr.profile_id) ||
        '. Reassign or reschedule the affected bookings.', '/leave');
    end if;
  else
    if coalesce(trim(p_note), '') = '' then perform _fail('Please give a reason for rejecting'); end if;
    update leave_requests set status = 'rejected', decided_by = auth.uid(), decided_at = now(),
                              decision_note = trim(p_note) where id = p_id;
  end if;

  perform _notify(lr.profile_id, 'leave_decision',
    'Leave ' || case when p_approve then 'approved' else 'rejected' end,
    lt.name || ' · ' || to_char(lr.start_date, 'DD Mon') || ' to ' || to_char(lr.end_date, 'DD Mon') ||
    coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), ''), '/t/leaves');
  perform _audit('leave.' || case when p_approve then 'approve' else 'reject' end, 'leave_request', p_id::text, lr.branch_id,
                 jsonb_build_object('note', p_note, 'conflicts', v_conflicts));
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'conflicts', v_conflicts);
end $$;

-- Leave requests with names, for managers (their branch) and the owner (all)
create function public.list_leave_requests(p_branch_id uuid default null, p_from date default null, p_to date default null)
returns table (
  id uuid, profile_id uuid, employee_name text, employee_role text, branch_id uuid, branch_name text,
  leave_type_id uuid, leave_type text, start_date date, end_date date, days numeric, reason text,
  document_path text, status text, decision_note text, decided_at timestamptz, created_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select lr.id, lr.profile_id, p.full_name, p.role, lr.branch_id, b.name,
         lr.leave_type_id, lt.name, lr.start_date, lr.end_date, lr.days, lr.reason,
         lr.document_path, lr.status, lr.decision_note, lr.decided_at, lr.created_at
  from leave_requests lr
  join profiles p on p.id = lr.profile_id
  join branches b on b.id = lr.branch_id
  join leave_types lt on lt.id = lr.leave_type_id
  where (can_manage_branch(lr.branch_id) or lr.profile_id = auth.uid())
    and (p_branch_id is null or lr.branch_id = p_branch_id)
    and (p_from is null or lr.end_date >= p_from)
    and (p_to is null or lr.start_date <= p_to)
  order by (lr.status = 'pending') desc, lr.start_date desc
$$;

-- =========================== INVENTORY ===========================
create function public.inventory_move(
  p_item_id uuid, p_branch_id uuid, p_type text, p_quantity numeric,
  p_reason text default null, p_batch_no text default null, p_expiry_date date default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cur numeric; v_delta numeric; v_new numeric; v_item inventory_items;
begin
  if not can_manage_branch(p_branch_id) then perform _fail('Only the branch manager or owner can change stock'); end if;
  if p_type not in ('receive','issue','damaged','expired','adjust') then perform _fail('Unknown stock movement'); end if;
  if p_quantity is null or p_quantity < 0 or (p_type <> 'adjust' and p_quantity = 0) then perform _fail('Enter a quantity above zero'); end if;
  if p_type in ('adjust','damaged','expired') and coalesce(trim(p_reason), '') = '' then
    perform _fail('Please give a reason');
  end if;
  select * into v_item from inventory_items where id = p_item_id;
  if not found then perform _fail('Item not found'); end if;

  if p_type = 'adjust' then                       -- p_quantity is the counted amount
    insert into inventory_stock(item_id, branch_id, quantity) values (p_item_id, p_branch_id, 0)
    on conflict (item_id, branch_id) do nothing;
    select quantity into v_cur from inventory_stock where item_id = p_item_id and branch_id = p_branch_id for update;
    v_delta := p_quantity - v_cur;
  elsif p_type = 'receive' then v_delta := p_quantity;
  else v_delta := -p_quantity;
  end if;

  v_new := _stock_change(p_item_id, p_branch_id, p_type, v_delta, nullif(trim(coalesce(p_reason, '')), ''));
  if p_type = 'receive' then
    update inventory_stock set batch_no = coalesce(nullif(trim(coalesce(p_batch_no, '')), ''), batch_no),
                               expiry_date = coalesce(p_expiry_date, expiry_date),
                               purchase_date = current_date
    where item_id = p_item_id and branch_id = p_branch_id;
  end if;
  perform _audit('inventory.' || p_type, 'inventory_item', p_item_id::text, p_branch_id,
                 jsonb_build_object('item', v_item.name, 'change', v_delta, 'balance', v_new, 'reason', p_reason));
  return jsonb_build_object('quantity', v_new, 'change', v_delta);
end $$;

create function public.inventory_transfer(
  p_item_id uuid, p_from_branch uuid, p_to_branch uuid, p_quantity numeric, p_reason text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare v_item inventory_items; v_from text; v_to text;
begin
  if not can_manage_branch(p_from_branch) then perform _fail('Only the sending branch''s manager or the owner can transfer stock'); end if;
  if p_from_branch = p_to_branch then perform _fail('Choose a different branch to send to'); end if;
  if p_quantity is null or p_quantity <= 0 then perform _fail('Enter a quantity above zero'); end if;
  select * into v_item from inventory_items where id = p_item_id;
  if not found then perform _fail('Item not found'); end if;
  select name into v_from from branches where id = p_from_branch;
  select name into v_to from branches where id = p_to_branch;
  if v_to is null then perform _fail('Branch not found'); end if;

  -- lock both stock rows in a fixed order so two transfers can never deadlock
  insert into inventory_stock(item_id, branch_id, quantity) values (p_item_id, p_to_branch, 0)
  on conflict (item_id, branch_id) do nothing;
  perform 1 from inventory_stock where item_id = p_item_id and branch_id in (p_from_branch, p_to_branch)
  order by branch_id for update;

  perform _stock_change(p_item_id, p_from_branch, 'transfer_out', -p_quantity,
                        'To ' || v_to || coalesce(' · ' || nullif(trim(coalesce(p_reason, '')), ''), ''));
  perform _stock_change(p_item_id, p_to_branch, 'transfer_in', p_quantity,
                        'From ' || v_from || coalesce(' · ' || nullif(trim(coalesce(p_reason, '')), ''), ''));
  perform _audit('inventory.transfer', 'inventory_item', p_item_id::text, p_from_branch,
                 jsonb_build_object('item', v_item.name, 'quantity', p_quantity, 'to', v_to));
  perform _notify_managers(p_to_branch, 'stock_transfer', 'Stock transfer received',
                           p_quantity || ' ' || v_item.unit || ' of ' || v_item.name || ' from ' || v_from, '/inventory');
end $$;

create function public.submit_stock_request(
  p_kind text, p_item_id uuid default null, p_quantity numeric default null, p_note text default null
) returns uuid
language plpgsql security definer set search_path = public as $$
declare p profiles; v_item inventory_items; v_id uuid;
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found or p.role not in ('manager','receptionist','therapist') then perform _fail('Only branch staff can send requests'); end if;
  if p_kind not in ('supply','damage','missing') then perform _fail('Unknown request type'); end if;
  if p_kind = 'supply' then
    if p_item_id is null or p_quantity is null or p_quantity <= 0 then perform _fail('Choose an item and a quantity'); end if;
  elsif coalesce(trim(p_note), '') = '' then
    perform _fail('Please describe what is damaged or missing');
  end if;
  if p_item_id is not null then
    select * into v_item from inventory_items where id = p_item_id;
    if not found then perform _fail('Item not found'); end if;
  end if;

  insert into stock_requests(branch_id, requested_by, kind, item_id, quantity, note)
  values (p.branch_id, p.id, p_kind, p_item_id, p_quantity, nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_id;

  perform _notify_managers(p.branch_id, 'stock_request',
    case p_kind when 'supply' then 'Supply request' when 'damage' then 'Damaged equipment reported' else 'Missing supplies reported' end,
    p.full_name || ': ' || coalesce(p_quantity::text || ' ' || v_item.unit || ' of ' || v_item.name, v_item.name, '') ||
    coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), ''), '/inventory');
  perform _audit('stock_request.submit', 'stock_request', v_id::text, p.branch_id, jsonb_build_object('kind', p_kind));
  return v_id;
end $$;

create function public.decide_stock_request(p_id uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r stock_requests; v_item inventory_items;
begin
  select * into r from stock_requests where id = p_id for update;
  if not found then perform _fail('Request not found'); end if;
  if not can_manage_branch(r.branch_id) then perform _fail('Only the branch manager or owner can decide requests'); end if;
  if r.status <> 'pending' then perform _fail('This request was already ' || r.status); end if;
  select * into v_item from inventory_items where id = r.item_id;

  if p_approve and r.kind = 'supply' then          -- approving a supply request issues the stock
    perform _stock_change(r.item_id, r.branch_id, 'issue', -r.quantity,
                          'Issued to ' || (select full_name from profiles where id = r.requested_by));
  end if;
  update stock_requests set status = case when p_approve then 'approved' else 'rejected' end,
                            decided_by = auth.uid(), decided_at = now(),
                            decision_note = nullif(trim(coalesce(p_note, '')), '')
  where id = p_id;
  perform _notify(r.requested_by, 'stock_request',
    'Your request was ' || case when p_approve then 'approved' else 'rejected' end,
    coalesce(v_item.name, initcap(r.kind) || ' report') || coalesce(' · ' || nullif(trim(coalesce(p_note, '')), ''), ''), null);
  perform _audit('stock_request.' || case when p_approve then 'approve' else 'reject' end, 'stock_request', p_id::text, r.branch_id, '{}');
end $$;

-- Pending / past requests with names
create function public.list_stock_requests(p_branch_id uuid default null)
returns table (
  id uuid, branch_id uuid, requested_by uuid, requester_name text, kind text, item_id uuid, item_name text, unit text,
  quantity numeric, note text, status text, decision_note text, created_at timestamptz, in_stock numeric
)
language sql stable security definer set search_path = public as $$
  select r.id, r.branch_id, r.requested_by, p.full_name, r.kind, r.item_id, i.name, i.unit,
         r.quantity, r.note, r.status, r.decision_note, r.created_at, st.quantity
  from stock_requests r
  join profiles p on p.id = r.requested_by
  left join inventory_items i on i.id = r.item_id
  left join inventory_stock st on st.item_id = r.item_id and st.branch_id = r.branch_id
  where (can_manage_branch(r.branch_id) or r.requested_by = auth.uid())
    and (p_branch_id is null or r.branch_id = p_branch_id)
  order by (r.status = 'pending') desc, r.created_at desc
  limit 200
$$;

-- =========================== ROOMS ===========================
create function public.set_room_status(p_room_id uuid, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r rooms; v_role text := app_role(); v_upcoming integer := 0;
begin
  select * into r from rooms where id = p_room_id for update;
  if not found then perform _fail('Room not found'); end if;
  if p_status not in ('available','cleaning','maintenance','out_of_service') then perform _fail('Unknown room status'); end if;

  if can_work_branch(r.branch_id) then
    null;
  elsif v_role = 'therapist' and r.branch_id = app_branch() and r.status = 'cleaning' and p_status = 'available' then
    null;                                         -- a therapist may confirm a room is clean
  else
    perform _fail('You are not allowed to change this room');
  end if;

  if p_status in ('maintenance','out_of_service') then
    if exists (select 1 from appointments a where a.room_id = r.id and a.status = 'in_progress') then
      perform _fail('A session is in progress in ' || r.name);
    end if;
    select count(*) into v_upcoming from appointments a
    where a.room_id = r.id and a.status in ('confirmed','checked_in') and a.busy_until > now();
  end if;

  update rooms set status = p_status where id = r.id;
  perform _audit('room.status', 'room', r.id::text, r.branch_id, jsonb_build_object('room', r.name, 'from', r.status, 'to', p_status));
  if v_upcoming > 0 then
    perform _notify_managers(r.branch_id, 'maintenance', r.name || ' is ' || replace(p_status, '_', ' '),
                             v_upcoming || ' upcoming booking(s) in this room need another room.', '/rooms');
  end if;
  return jsonb_build_object('upcoming', v_upcoming);
end $$;

-- =========================== LIVE THERAPIST STATUS ===========================
-- One row per therapist with a status worked out from attendance, schedule,
-- approved leave and appointments. Front-desk staff see their branch (owner: any
-- branch, or all); a therapist sees only their own row.
create function public.therapist_status_board(p_branch_id uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := app_role(); v_branch uuid := app_branch(); v_tid uuid := app_therapist_id();
  v_grace integer := _setting_int('late_grace_minutes', 15);
  v_window integer := _setting_int('reserved_window_minutes', 30);
  v_result jsonb;
begin
  if v_role is null or v_role = 'customer' then perform _fail('Not allowed'); end if;
  if v_role in ('manager','receptionist','therapist') then p_branch_id := v_branch; end if;

  select coalesce(jsonb_agg(to_jsonb(q) order by q.branch_name, q.display_name), '[]'::jsonb) into v_result
  from (
    select
      t.id, t.display_name, t.employee_code, t.photo_url, t.specializations, t.branch_id, b.name as branch_name,
      case
        when lv.on_leave then 'on_leave'
        when cur.id is not null then 'in_session'
        when sch.id is null or c.lt < sch.start_time or c.lt >= sch.end_time then 'off_duty'
        when att.check_out_at is not null then 'off_duty'
        when att.check_in_at is null and c.lt > sch.start_time + make_interval(mins => v_grace) then 'absent'
        when att.check_in_at is null then 'off_duty'
        when att.break_started_at is not null
          or (sch.break_start is not null and c.lt >= sch.break_start and c.lt < sch.break_end) then 'on_break'
        when nxt.id is not null and (nxt.status = 'checked_in' or nxt.starts_at <= now() + make_interval(mins => v_window)) then 'reserved'
        else 'available'
      end as status,
      to_char(sch.start_time, 'HH24:MI') as shift_start,
      to_char(sch.end_time, 'HH24:MI') as shift_end,
      att.check_in_at, att.check_out_at, att.late_minutes,
      case when cur.id is null then null else jsonb_build_object(
        'id', cur.id, 'customer_name', cur.customer_name, 'service_name', cur.service_name, 'room_name', cur.room_name,
        'started_at', cur.started_at, 'expected_end', cur.started_at + (cur.ends_at - cur.starts_at),
        'scheduled_start', cur.starts_at, 'scheduled_end', cur.ends_at) end as "current",
      case when nxt.id is null then null else jsonb_build_object(
        'id', nxt.id, 'customer_name', nxt.customer_name, 'service_name', nxt.service_name, 'room_name', nxt.room_name,
        'starts_at', nxt.starts_at, 'ends_at', nxt.ends_at, 'status', nxt.status) end as "next",
      case
        when lv.on_leave then null
        when cur.id is not null then greatest(now(), cur.started_at + (cur.busy_until - cur.starts_at))
        when nxt.id is not null and (nxt.status = 'checked_in' or nxt.starts_at <= now() + make_interval(mins => v_window)) then nxt.busy_until
        when sch.id is not null and c.lt >= sch.start_time and c.lt < sch.end_time and att.check_in_at is not null and att.check_out_at is null then now()
        else null
      end as next_available_at,
      st.completed_today, st.minutes_today,
      coalesce(cur.room_name, nxt.room_name) as room_name
    from therapists t
    join branches b on b.id = t.branch_id
    cross join lateral (select (now() at time zone b.timezone)::date as ld, (now() at time zone b.timezone)::time as lt) c
    left join therapist_schedules sch on sch.therapist_id = t.id and sch.weekday = extract(dow from c.ld)::int
    left join attendance att on att.profile_id = t.profile_id and att.work_date = c.ld
    left join lateral (
      select a.id, a.starts_at, a.ends_at, a.busy_until, a.started_at,
             cu.full_name as customer_name, s.name as service_name, r.name as room_name
      from appointments a join customers cu on cu.id = a.customer_id
        join services s on s.id = a.service_id join rooms r on r.id = a.room_id
      where a.therapist_id = t.id and a.status = 'in_progress'
      order by a.started_at desc limit 1) cur on true
    left join lateral (
      select a.id, a.starts_at, a.ends_at, a.busy_until, a.status,
             cu.full_name as customer_name, s.name as service_name, r.name as room_name
      from appointments a join customers cu on cu.id = a.customer_id
        join services s on s.id = a.service_id join rooms r on r.id = a.room_id
      where a.therapist_id = t.id and a.status in ('confirmed','checked_in') and a.busy_until > now()
        and (a.starts_at at time zone b.timezone)::date = c.ld
      order by a.starts_at limit 1) nxt on true
    left join lateral (
      select count(*) filter (where a.status = 'completed')::integer as completed_today,
             coalesce(sum(coalesce(a.actual_minutes, (extract(epoch from (a.ends_at - a.starts_at)) / 60)::integer))
                      filter (where a.status = 'completed'), 0)::integer as minutes_today
      from appointments a
      where a.therapist_id = t.id and (a.starts_at at time zone b.timezone)::date = c.ld) st on true
    left join lateral (
      select exists (select 1 from leave_requests lr
                     where lr.profile_id = t.profile_id and lr.status = 'approved'
                       and c.ld between lr.start_date and lr.end_date) as on_leave) lv on true
    where t.is_active
      and (p_branch_id is null or t.branch_id = p_branch_id)
      and (v_role <> 'therapist' or t.id = v_tid)
  ) q;
  return v_result;
end $$;

-- A therapist's own numbers, straight from completed sessions
create function public.my_therapist_stats() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_tid uuid := app_therapist_id(); v_tz text; v_today date; r jsonb;
begin
  if v_tid is null then perform _fail('Therapist account required'); end if;
  select b.timezone into v_tz from therapists t join branches b on b.id = t.branch_id where t.id = v_tid;
  v_today := (now() at time zone v_tz)::date;
  select jsonb_build_object(
    'today', count(*) filter (where d = v_today),
    'week',  count(*) filter (where d >= date_trunc('week', v_today::timestamp)::date),
    'month', count(*) filter (where d >= date_trunc('month', v_today::timestamp)::date),
    'year',  count(*) filter (where d >= date_trunc('year', v_today::timestamp)::date),
    'minutes_today', coalesce(sum(m) filter (where d = v_today), 0),
    'minutes_month', coalesce(sum(m) filter (where d >= date_trunc('month', v_today::timestamp)::date), 0),
    'minutes_year',  coalesce(sum(m), 0))
  into r
  from (select (a.starts_at at time zone v_tz)::date as d,
               coalesce(a.actual_minutes, (extract(epoch from (a.ends_at - a.starts_at)) / 60)::integer) as m
        from appointments a
        where a.therapist_id = v_tid and a.status = 'completed'      -- cancelled / unfinished never count
          and a.starts_at >= (date_trunc('year', v_today::timestamp)) at time zone v_tz) x;
  return r;
end $$;

-- =========================== SETTINGS, PROFILE, ADMIN ===========================
create function public.set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_old jsonb;
begin
  if app_role() <> 'owner' or app_role() is null then perform _fail('Only the owner can change settings'); end if;
  if p_key not in ('business_name','currency','cancellation_hours','online_lead_minutes','late_grace_minutes',
                   'reserved_window_minutes','slot_interval_minutes','demo_mode') then
    perform _fail('Unknown setting');
  end if;
  if p_key in ('cancellation_hours','online_lead_minutes','late_grace_minutes','reserved_window_minutes','slot_interval_minutes')
     and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0 or (p_value #>> '{}')::numeric > 10080) then
    perform _fail('Enter a whole number of 0 or more');
  end if;
  select value into v_old from settings where key = p_key;
  insert into settings(key, value, updated_by, updated_at) values (p_key, p_value, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  perform _audit('settings.update', 'setting', p_key, null, jsonb_build_object('from', v_old, 'to', p_value));
end $$;

create function public.update_my_profile(p_full_name text, p_phone text default null, p_bio text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then perform _fail('Please sign in'); end if;
  if coalesce(trim(p_full_name), '') = '' then perform _fail('Please enter your name'); end if;
  update profiles set full_name = trim(p_full_name), phone = nullif(trim(coalesce(p_phone, '')), '') where id = v_uid;
  update customers set full_name = trim(p_full_name), phone = nullif(trim(coalesce(p_phone, '')), '') where profile_id = v_uid;
  update therapists set display_name = trim(p_full_name), bio = nullif(trim(coalesce(p_bio, '')), '') where profile_id = v_uid;
end $$;

-- Owner turns a registered person into staff (or changes role / branch)
create function public.admin_set_role(p_profile_id uuid, p_role text, p_branch_id uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare p profiles; v_tid uuid; d integer;
begin
  if app_role() is distinct from 'owner' then perform _fail('Only the owner can change roles'); end if;
  if p_profile_id = auth.uid() then perform _fail('You cannot change your own role'); end if;
  if p_role not in ('owner','manager','receptionist','therapist','customer') then perform _fail('Unknown role'); end if;
  if p_role in ('manager','receptionist','therapist') and p_branch_id is null then perform _fail('Choose a branch'); end if;
  select * into p from profiles where id = p_profile_id for update;
  if not found then perform _fail('Person not found'); end if;

  update profiles set role = p_role,
                      branch_id = case when p_role in ('owner','customer') then null else p_branch_id end
  where id = p_profile_id;

  if p_role = 'therapist' then
    select id into v_tid from therapists where profile_id = p_profile_id;
    if v_tid is null then
      insert into therapists(profile_id, branch_id, employee_code, display_name, specializations, hire_date)
      values (p_profile_id, p_branch_id, 'TH-' || nextval('employee_code_seq'), p.full_name, '{swedish}', current_date)
      returning id into v_tid;
      for d in 1..6 loop                          -- default: Mon–Sat 10:00–19:00, break 14:00–15:00 (editable)
        insert into therapist_schedules(therapist_id, weekday, start_time, end_time, break_start, break_end)
        values (v_tid, d, '10:00', '19:00', '14:00', '15:00');
      end loop;
    else
      update therapists set branch_id = p_branch_id, is_active = true where id = v_tid;
    end if;
  else
    update therapists set is_active = false where profile_id = p_profile_id;
  end if;

  if p_role <> 'customer' then                    -- staff do not need the empty customer record made at sign-up
    delete from customers c where c.profile_id = p_profile_id
      and not exists (select 1 from appointments a where a.customer_id = c.id);
  elsif not exists (select 1 from customers where profile_id = p_profile_id) then
    insert into customers(profile_id, full_name, email, phone) values (p_profile_id, p.full_name, p.email, p.phone);
  end if;

  perform _notify(p_profile_id, 'account', 'Your account was updated', 'Your role is now ' || p_role || '. Sign in again to see your new screens.', null);
  perform _audit('admin.set_role', 'profile', p_profile_id::text, p_branch_id,
                 jsonb_build_object('name', p.full_name, 'from', p.role, 'to', p_role));
end $$;

create function public.admin_set_active(p_profile_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = public as $$
declare p profiles; v_me text := app_role();
begin
  select * into p from profiles where id = p_profile_id for update;
  if not found then perform _fail('Person not found'); end if;
  if p_profile_id = auth.uid() then perform _fail('You cannot deactivate yourself'); end if;
  if not (v_me = 'owner' or (v_me = 'manager' and p.branch_id = app_branch() and p.role in ('receptionist','therapist'))) then
    perform _fail('You are not allowed to change this account');
  end if;
  update profiles set is_active = p_active where id = p_profile_id;
  update therapists set is_active = p_active where profile_id = p_profile_id;
  perform _audit('admin.set_active', 'profile', p_profile_id::text, p.branch_id,
                 jsonb_build_object('name', p.full_name, 'active', p_active));
end $$;

-- Owner looks up a registered person by email to promote them
create function public.admin_find_profile(p_email text)
returns table (id uuid, full_name text, email text, role text, branch_id uuid)
language sql stable security definer set search_path = public as $$
  select p.id, p.full_name, p.email, p.role, p.branch_id from profiles p
  where app_role() = 'owner' and lower(p.email) = lower(trim(p_email))
$$;
