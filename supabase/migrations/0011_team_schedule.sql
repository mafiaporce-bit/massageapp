-- =====================================================================
-- Spa Manager · 0011 · Team scheduling and attendance
-- Day-by-day shift changes (split shifts via breaks, days off, extra days),
-- holidays, shift change / swap requests with manager approval, QR check-in,
-- attendance history with timesheets and overtime.
-- =====================================================================

insert into public.settings(key, value) values ('attendance_qr_required', 'false') on conflict (key) do nothing;

-- settings: allow the new switch (same as 0008 plus attendance_qr_required)
create or replace function public.set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_old jsonb; v_n numeric;
begin
  if app_role() <> 'owner' or app_role() is null then perform _fail('Only the owner can change settings'); end if;
  if p_key not in ('business_name','tagline','currency','cancellation_hours','online_lead_minutes','late_grace_minutes',
                   'reserved_window_minutes','slot_interval_minutes','demo_mode',
                   'tax_rate','tax_inclusive','tax_number','receipt_footer','loyalty_earn_per','loyalty_point_value',
                   'max_staff_discount_percent','product_commission_percent','attendance_qr_required') then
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
  if p_key in ('tax_inclusive','demo_mode','attendance_qr_required') and jsonb_typeof(p_value) <> 'boolean' then perform _fail('Choose yes or no'); end if;
  if p_key in ('business_name','tagline','currency','tax_number','receipt_footer') and jsonb_typeof(p_value) <> 'string' then
    perform _fail('Enter some text');
  end if;
  select value into v_old from settings where key = p_key;
  insert into settings(key, value, updated_by, updated_at) values (p_key, p_value, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  perform _audit('settings.update', 'setting', p_key, null, jsonb_build_object('from', v_old, 'to', p_value));
end $$;

-- ---------- tables ----------
create table public.shift_overrides (
  id            uuid primary key default gen_random_uuid(),
  therapist_id  uuid not null references public.therapists(id) on delete cascade,
  work_date     date not null,
  is_off        boolean not null default false,
  start_time    time,
  end_time      time,
  break_start   time,
  break_end     time,
  note          text,
  created_by    uuid references public.profiles(id),
  created_at    timestamptz not null default now(),
  unique (therapist_id, work_date),
  check (is_off or (start_time is not null and end_time is not null and end_time > start_time)),
  check ((break_start is null and break_end is null)
      or (break_start is not null and break_end is not null and break_end > break_start))
);

create table public.holidays (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid references public.branches(id) on delete cascade,   -- null = every branch
  holiday_date  date not null,
  name          text not null check (length(trim(name)) > 0),
  closed        boolean not null default true,                            -- false = open, shown for information
  created_at    timestamptz not null default now()
);
create unique index holidays_unique on public.holidays(coalesce(branch_id, '00000000-0000-0000-0000-000000000000'::uuid), holiday_date);

create table public.shift_requests (
  id             uuid primary key default gen_random_uuid(),
  branch_id      uuid not null references public.branches(id),
  therapist_id   uuid not null references public.therapists(id) on delete cascade,
  kind           text not null check (kind in ('change','off','swap')),
  work_date      date not null,
  start_time     time,
  end_time       time,
  swap_with      uuid references public.therapists(id),
  reason         text not null,
  status         text not null default 'pending' check (status in ('pending','approved','rejected','cancelled')),
  decided_by     uuid references public.profiles(id),
  decided_at     timestamptz,
  decision_note  text,
  is_demo        boolean not null default false,
  created_at     timestamptz not null default now(),
  check (kind <> 'change' or (start_time is not null and end_time is not null and end_time > start_time)),
  check (kind <> 'swap' or swap_with is not null)
);
create index shift_req_branch_idx on public.shift_requests(branch_id, status);

-- secret per branch for the rotating QR check-in code (never readable from the app)
create table public.attendance_keys (
  branch_id  uuid primary key references public.branches(id) on delete cascade,
  secret     text not null
);

alter table public.shift_overrides enable row level security;
alter table public.holidays        enable row level security;
alter table public.shift_requests  enable row level security;
alter table public.attendance_keys enable row level security;
revoke all on public.shift_overrides, public.holidays, public.shift_requests, public.attendance_keys from anon, authenticated;
grant select on public.shift_overrides, public.holidays, public.shift_requests to authenticated;
grant insert, update, delete on public.holidays to authenticated;

create policy overrides_read on public.shift_overrides for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist') or therapist_id = (select app_therapist_id())
);
create policy holidays_read on public.holidays for select to authenticated using (true);
create policy holidays_insert on public.holidays for insert to authenticated with check ((select app_role()) = 'owner');
create policy holidays_update on public.holidays for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');
create policy holidays_delete on public.holidays for delete to authenticated using ((select app_role()) = 'owner');
create policy shift_req_read on public.shift_requests for select to authenticated using (
  therapist_id = (select app_therapist_id()) or swap_with = (select app_therapist_id()) or can_manage_branch(branch_id)
);

-- ---------- the shift a therapist works on a date ----------
-- A day change wins over the weekly hours; a closed holiday means no shift.
create function public._shift(p_therapist uuid, p_date date) returns setof public.therapist_schedules
language plpgsql stable security definer set search_path = public as $$
declare o shift_overrides; t therapists;
begin
  select * into t from therapists where id = p_therapist;
  if exists (select 1 from holidays h where h.holiday_date = p_date and h.closed
             and (h.branch_id is null or h.branch_id = t.branch_id)) then
    return;
  end if;
  select * into o from shift_overrides where therapist_id = p_therapist and work_date = p_date;
  if found then
    if o.is_off then return; end if;
    return query select o.id, p_therapist, extract(dow from p_date)::smallint, o.start_time, o.end_time, o.break_start, o.break_end;
    return;
  end if;
  return query select * from therapist_schedules s where s.therapist_id = p_therapist and s.weekday = extract(dow from p_date)::int;
end $$;

-- Branch closed on a holiday → no bookings that day
create or replace function public._time_issue(p_branch uuid, p_start timestamptz, p_end timestamptz) returns text
language plpgsql stable security definer set search_path = public as $$
declare b branches; h holidays;
begin
  select * into b from branches where id = p_branch;
  if not found or not b.is_active then return 'This branch is not open for bookings'; end if;
  if (p_end at time zone b.timezone)::date <> (p_start at time zone b.timezone)::date then
    return 'The session must finish on the same day';
  end if;
  select * into h from holidays where closed and holiday_date = (p_start at time zone b.timezone)::date
    and (branch_id is null or branch_id = p_branch) limit 1;
  if found then return format('%s is closed on %s (%s)', b.name, to_char(h.holiday_date, 'FMDay DD Mon'), h.name); end if;
  if (p_start at time zone b.timezone)::time < b.open_time or (p_end at time zone b.timezone)::time > b.close_time then
    return format('%s is open %s to %s', b.name, to_char(b.open_time, 'HH24:MI'), to_char(b.close_time, 'HH24:MI'));
  end if;
  return null;
end $$;

-- Same as 0003, but working hours come from _shift (day changes, swaps, holidays)
create or replace function public._therapist_issue(
  p_therapist uuid, p_branch uuid, p_service uuid,
  p_start timestamptz, p_end timestamptz, p_busy_until timestamptz, p_exclude uuid[] default '{}'
) returns text
language plpgsql stable security definer set search_path = public as $$
declare t therapists; s services; b branches; sch therapist_schedules; ld date; ts time; te time;
begin
  select * into t from therapists where id = p_therapist;
  if not found or not t.is_active then return 'That therapist is not available'; end if;
  if t.branch_id <> p_branch then return t.display_name || ' works at a different branch'; end if;

  select * into s from services where id = p_service;
  if s.required_specialization is not null and not (s.required_specialization = any(t.specializations)) then
    return t.display_name || ' is not qualified for ' || s.name;
  end if;

  select * into b from branches where id = p_branch;
  ld := (p_start at time zone b.timezone)::date;
  ts := (p_start at time zone b.timezone)::time;
  te := (p_end   at time zone b.timezone)::time;

  select * into sch from _shift(p_therapist, ld);
  if not found then return t.display_name || ' has a day off on ' || to_char(ld, 'FMDay'); end if;
  if ts < sch.start_time or te > sch.end_time then
    return format('%s works %s to %s that day', t.display_name, to_char(sch.start_time, 'HH24:MI'), to_char(sch.end_time, 'HH24:MI'));
  end if;
  if sch.break_start is not null and ts < sch.break_end and te > sch.break_start then
    return format('%s is on break %s to %s', t.display_name, to_char(sch.break_start, 'HH24:MI'), to_char(sch.break_end, 'HH24:MI'));
  end if;

  if exists (select 1 from leave_requests lr
             where lr.profile_id = t.profile_id and lr.status = 'approved'
               and ld between lr.start_date and lr.end_date) then
    return t.display_name || ' is on approved leave that day';
  end if;

  if exists (select 1 from appointments a
             where a.therapist_id = p_therapist
               and a.status in ('confirmed','checked_in','in_progress')
               and a.id <> all(p_exclude)
               and tstzrange(a.starts_at, a.busy_until) && tstzrange(p_start, p_busy_until)) then
    return t.display_name || ' already has an appointment at that time';
  end if;
  return null;
end $$;

-- ---------- QR check-in ----------
create function public._attendance_code(p_branch uuid, p_step bigint) returns text
language plpgsql security definer set search_path = public as $$
declare v_secret text;
begin
  select secret into v_secret from attendance_keys where branch_id = p_branch;
  if v_secret is null then
    v_secret := md5(gen_random_uuid()::text || clock_timestamp()::text);
    insert into attendance_keys(branch_id, secret) values (p_branch, v_secret)
    on conflict (branch_id) do nothing;
    select secret into v_secret from attendance_keys where branch_id = p_branch;
  end if;
  return lpad((('x' || substr(md5(v_secret || ':' || p_step), 1, 8))::bit(32)::bigint % 1000000)::text, 6, '0');
end $$;

-- The code shown at reception. It changes every 30 seconds.
create function public.attendance_qr(p_branch_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_step bigint := floor(extract(epoch from now()) / 30);
begin
  if not can_work_branch(p_branch_id) then perform _fail('Front-desk staff of this branch only'); end if;
  return jsonb_build_object('code', _attendance_code(p_branch_id, v_step), 'branch_id', p_branch_id,
                            'seconds_left', 30 - (floor(extract(epoch from now()))::bigint % 30));
end $$;

drop function public.attendance_check_in();
create function public.attendance_check_in(p_code text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare p profiles; b branches; sch therapist_schedules; att attendance; v_tid uuid;
        v_ld date; v_lt time; v_late integer := 0; v_grace integer := _setting_int('late_grace_minutes', 15);
        v_step bigint := floor(extract(epoch from now()) / 30); v_qr boolean := false;
begin
  select * into p from profiles where id = auth.uid() and is_active;
  if not found or p.role not in ('manager','receptionist','therapist') then perform _fail('Only branch staff can check in'); end if;
  select * into b from branches where id = p.branch_id;
  v_ld := (now() at time zone b.timezone)::date;
  v_lt := (now() at time zone b.timezone)::time;

  if nullif(trim(p_code), '') is not null then
    if trim(p_code) not in (_attendance_code(b.id, v_step), _attendance_code(b.id, v_step - 1)) then
      perform _fail('That code is not valid or has expired. Scan the code at reception again.');
    end if;
    v_qr := true;
  elsif coalesce((select value from settings where key = 'attendance_qr_required'), 'false'::jsonb) = 'true'::jsonb then
    perform _fail('Scan the check-in code at reception to check in');
  end if;

  select * into att from attendance where profile_id = p.id and work_date = v_ld;
  if found and att.check_in_at is not null then perform _fail('You are already checked in today'); end if;

  select id into v_tid from therapists where profile_id = p.id;
  if v_tid is not null then
    select * into sch from _shift(v_tid, v_ld);
    if found and v_lt > sch.start_time then
      v_late := floor(extract(epoch from (v_lt - sch.start_time)) / 60)::integer;
      if v_late <= v_grace then v_late := 0; end if;
    end if;
  end if;

  insert into attendance(profile_id, branch_id, work_date, check_in_at, late_minutes)
  values (p.id, p.branch_id, v_ld, now(), v_late)
  on conflict (profile_id, work_date) do update set check_in_at = now(), late_minutes = excluded.late_minutes;
  perform _audit('attendance.check_in', 'attendance', p.id::text, p.branch_id, jsonb_build_object('late_minutes', v_late, 'qr', v_qr));
  return jsonb_build_object('late_minutes', v_late, 'qr', v_qr);
end $$;

-- Live board: same as 0004, with the day's real shift (changes, swaps, holidays)
create or replace function public.therapist_status_board(p_branch_id uuid default null) returns jsonb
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
    left join lateral (select * from _shift(t.id, c.ld)) sch on true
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

-- ---------- the team calendar ----------
-- One row per therapist per day: hours, where they come from, leave, booked time.
create function public.team_schedule(p_branch_id uuid, p_from date, p_to date)
returns table (therapist_id uuid, display_name text, work_date date, start_time time, end_time time,
               break_start time, break_end time, source text, note text, holiday text, booked_minutes integer, bookings integer)
language plpgsql stable security definer set search_path = public as $$
declare v_tz text;
begin
  if not (can_work_branch(p_branch_id) or (app_role() = 'therapist' and app_branch() = p_branch_id)) then
    perform _fail('Staff of this branch only');
  end if;
  if p_to < p_from or p_to - p_from > 62 then perform _fail('Choose up to 9 weeks at a time'); end if;
  select timezone into v_tz from branches where id = p_branch_id;
  return query
  select t.id, t.display_name, d.d::date,
         sh.start_time, sh.end_time, sh.break_start, sh.break_end,
         case when lv.id is not null then 'leave'
              when h.id is not null and h.closed then 'holiday'
              when o.id is not null and o.is_off then 'off'
              when o.id is not null then 'changed'
              when sh.id is not null then 'weekly'
              else 'off' end,
         coalesce(o.note, lt.name),
         h.name,
         coalesce((select sum((extract(epoch from (a.ends_at - a.starts_at)) / 60)::integer) from appointments a
                   where a.therapist_id = t.id and a.status not in ('cancelled','no_show')
                     and (a.starts_at at time zone v_tz)::date = d.d::date), 0)::integer,
         (select count(*) from appointments a where a.therapist_id = t.id and a.status not in ('cancelled','no_show')
            and (a.starts_at at time zone v_tz)::date = d.d::date)::integer
  from therapists t
  cross join generate_series(p_from, p_to, interval '1 day') d(d)
  left join lateral (select * from _shift(t.id, d.d::date)) sh on true
  left join shift_overrides o on o.therapist_id = t.id and o.work_date = d.d::date
  left join lateral (select * from holidays x where x.holiday_date = d.d::date and (x.branch_id is null or x.branch_id = t.branch_id)
                     order by x.closed desc limit 1) h on true
  left join lateral (select lr.id, lr.leave_type_id from leave_requests lr where lr.profile_id = t.profile_id and lr.status = 'approved'
                     and d.d::date between lr.start_date and lr.end_date limit 1) lv on true
  left join leave_types lt on lt.id = lv.leave_type_id
  where t.branch_id = p_branch_id and t.is_active
  order by t.display_name, d.d;
end $$;

-- Bookings that fall outside a therapist's hours on a date (after a change)
create function public._outside_shift(p_therapist uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare v_tz text; sch therapist_schedules; v_has boolean; r jsonb;
begin
  select b.timezone into v_tz from therapists t join branches b on b.id = t.branch_id where t.id = p_therapist;
  select * into sch from _shift(p_therapist, p_date);
  v_has := found;
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', a.starts_at, 'customer_name', c.full_name, 'service_name', s.name)
                            order by a.starts_at), '[]'::jsonb) into r
  from appointments a join customers c on c.id = a.customer_id join services s on s.id = a.service_id
  where a.therapist_id = p_therapist and a.status in ('confirmed','checked_in')
    and (a.starts_at at time zone v_tz)::date = p_date
    and (not v_has
         or (a.starts_at at time zone v_tz)::time < sch.start_time or (a.ends_at at time zone v_tz)::time > sch.end_time
         or (sch.break_start is not null and (a.starts_at at time zone v_tz)::time < sch.break_end
             and (a.ends_at at time zone v_tz)::time > sch.break_start));
  return r;
end $$;

-- Manager sets one day for one therapist (or clears it with p_clear)
create function public.set_shift_override(
  p_therapist_id uuid, p_date date, p_off boolean default false, p_start time default null, p_end time default null,
  p_break_start time default null, p_break_end time default null, p_note text default null, p_clear boolean default false
) returns jsonb language plpgsql security definer set search_path = public as $$
declare t therapists;
begin
  select * into t from therapists where id = p_therapist_id;
  if not found then perform _fail('Therapist not found'); end if;
  if not can_manage_branch(t.branch_id) then perform _fail('Only the manager of this branch or the owner can change shifts'); end if;
  if p_date < _branch_today(t.branch_id) then perform _fail('That day has already passed'); end if;
  if p_clear then
    delete from shift_overrides where therapist_id = t.id and work_date = p_date;
  else
    if not p_off and (p_start is null or p_end is null or p_end <= p_start) then perform _fail('Enter a start and end time'); end if;
    if (p_break_start is null) <> (p_break_end is null) or (p_break_start is not null and p_break_end <= p_break_start) then
      perform _fail('Enter both break times, end after start');
    end if;
    if not p_off and p_break_start is not null and (p_break_start < p_start or p_break_end > p_end) then
      perform _fail('The break must be inside the working hours');
    end if;
    insert into shift_overrides(therapist_id, work_date, is_off, start_time, end_time, break_start, break_end, note, created_by)
    values (t.id, p_date, p_off, case when p_off then null else p_start end, case when p_off then null else p_end end,
            case when p_off then null else p_break_start end, case when p_off then null else p_break_end end, nullif(trim(p_note), ''), auth.uid())
    on conflict (therapist_id, work_date) do update set is_off = excluded.is_off, start_time = excluded.start_time,
      end_time = excluded.end_time, break_start = excluded.break_start, break_end = excluded.break_end,
      note = excluded.note, created_by = excluded.created_by, created_at = now();
  end if;
  perform _notify(t.profile_id, 'schedule', 'Your shift changed',
    to_char(p_date, 'FMDay DD Mon') || ': ' || case when p_clear then 'back to your usual hours'
      when p_off then 'day off' else to_char(p_start, 'HH24:MI') || '–' || to_char(p_end, 'HH24:MI') end, '/t/schedule');
  perform _audit('shift.set', 'therapist', t.id::text, t.branch_id,
                 jsonb_build_object('date', p_date, 'off', p_off, 'start', p_start, 'end', p_end, 'clear', p_clear));
  return jsonb_build_object('outside', _outside_shift(t.id, p_date));
end $$;

-- ---------- shift change / swap requests ----------
create function public.request_shift_change(
  p_kind text, p_date date, p_start time default null, p_end time default null, p_swap_with uuid default null, p_reason text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare t therapists; o therapists; v_id uuid;
begin
  select * into t from therapists where id = app_therapist_id();
  if not found then perform _fail('Therapist account required'); end if;
  if p_kind not in ('change','off','swap') then perform _fail('Unknown request'); end if;
  if p_date < _branch_today(t.branch_id) then perform _fail('Choose today or a later day'); end if;
  if nullif(trim(p_reason), '') is null then perform _fail('Please give a reason'); end if;
  if p_kind = 'change' and (p_start is null or p_end is null or p_end <= p_start) then perform _fail('Enter the new start and end time'); end if;
  if p_kind = 'swap' then
    select * into o from therapists where id = p_swap_with and is_active;
    if not found or o.branch_id <> t.branch_id or o.id = t.id then perform _fail('Choose a colleague from your branch'); end if;
  end if;
  if exists (select 1 from shift_requests where therapist_id = t.id and work_date = p_date and status = 'pending') then
    perform _fail('You already have a request waiting for that day');
  end if;
  insert into shift_requests(branch_id, therapist_id, kind, work_date, start_time, end_time, swap_with, reason)
  values (t.branch_id, t.id, p_kind, p_date, p_start, p_end, p_swap_with, trim(p_reason)) returning id into v_id;
  perform _notify_managers(t.branch_id, 'shift_request', 'Shift request from ' || t.display_name,
    to_char(p_date, 'FMDay DD Mon') || ' · ' || case p_kind when 'off' then 'day off' when 'swap' then 'swap with ' || o.display_name
      else to_char(p_start, 'HH24:MI') || '–' || to_char(p_end, 'HH24:MI') end, '/team?tab=requests');
  if p_kind = 'swap' then
    perform _notify(o.profile_id, 'shift_request', t.display_name || ' asked to swap shifts', to_char(p_date, 'FMDay DD Mon') || '. Your manager will decide.', '/t/schedule');
  end if;
  return v_id;
end $$;

create function public.cancel_shift_request(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  update shift_requests set status = 'cancelled' where id = p_id and therapist_id = app_therapist_id() and status = 'pending';
  if not found then perform _fail('Request not found or already decided'); end if;
end $$;

create function public.list_shift_requests(p_branch_id uuid default null)
returns table (id uuid, therapist_id uuid, therapist_name text, kind text, work_date date, start_time time, end_time time,
               swap_with uuid, swap_name text, reason text, status text, decided_at timestamptz, decision_note text,
               created_at timestamptz, current_shift text, outside jsonb)
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role(); v_tid uuid := app_therapist_id();
begin
  if v_role is null or v_role = 'customer' then perform _fail('Not allowed'); end if;
  if v_role in ('manager','receptionist') then p_branch_id := app_branch(); end if;
  return query
  select r.id, r.therapist_id, t.display_name, r.kind, r.work_date, r.start_time, r.end_time, r.swap_with, o.display_name,
         r.reason, r.status, r.decided_at, r.decision_note, r.created_at,
         (select coalesce(to_char(s.start_time, 'HH24:MI') || '–' || to_char(s.end_time, 'HH24:MI'), 'Day off') from (select 1) z
            left join lateral (select * from _shift(r.therapist_id, r.work_date)) s on true),
         case when r.status = 'pending' and r.kind in ('off','change') then
           (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', a.starts_at, 'customer_name', c.full_name, 'service_name', s.name) order by a.starts_at), '[]'::jsonb)
            from appointments a join customers c on c.id = a.customer_id join services s on s.id = a.service_id join branches b on b.id = a.branch_id
            where a.therapist_id = r.therapist_id and a.status in ('confirmed','checked_in')
              and (a.starts_at at time zone b.timezone)::date = r.work_date
              and (r.kind = 'off' or (a.starts_at at time zone b.timezone)::time < r.start_time or (a.ends_at at time zone b.timezone)::time > r.end_time))
         else '[]'::jsonb end
  from shift_requests r join therapists t on t.id = r.therapist_id left join therapists o on o.id = r.swap_with
  where (v_role = 'therapist' and (r.therapist_id = v_tid or r.swap_with = v_tid))
     or (v_role in ('owner','manager') and (p_branch_id is null or r.branch_id = p_branch_id))
     or (v_role = 'receptionist' and r.branch_id = p_branch_id)
  order by (r.status = 'pending') desc, r.work_date desc, r.created_at desc
  limit 200;
end $$;

create function public.decide_shift_request(p_id uuid, p_approve boolean, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r shift_requests; t therapists; o therapists; a therapist_schedules; b therapist_schedules; v_has_a boolean; v_has_b boolean; v_out jsonb := '[]'::jsonb;
begin
  select * into r from shift_requests where id = p_id for update;
  if not found then perform _fail('Request not found'); end if;
  if not can_manage_branch(r.branch_id) then perform _fail('Only the manager of this branch or the owner can decide'); end if;
  if r.status <> 'pending' then perform _fail('This request was already ' || r.status); end if;
  select * into t from therapists where id = r.therapist_id;
  if t.profile_id = auth.uid() then perform _fail('You cannot decide your own request'); end if;
  if not p_approve and nullif(trim(p_note), '') is null then perform _fail('Please give a reason for saying no'); end if;

  if p_approve then
    if r.kind = 'off' then
      insert into shift_overrides(therapist_id, work_date, is_off, note, created_by) values (t.id, r.work_date, true, 'Approved request: ' || r.reason, auth.uid())
      on conflict (therapist_id, work_date) do update set is_off = true, start_time = null, end_time = null, break_start = null, break_end = null,
        note = excluded.note, created_by = excluded.created_by, created_at = now();
    elsif r.kind = 'change' then
      insert into shift_overrides(therapist_id, work_date, is_off, start_time, end_time, note, created_by)
      values (t.id, r.work_date, false, r.start_time, r.end_time, 'Approved request: ' || r.reason, auth.uid())
      on conflict (therapist_id, work_date) do update set is_off = false, start_time = excluded.start_time, end_time = excluded.end_time,
        break_start = null, break_end = null, note = excluded.note, created_by = excluded.created_by, created_at = now();
    else
      select * into o from therapists where id = r.swap_with;
      select * into a from _shift(t.id, r.work_date); v_has_a := found;
      select * into b from _shift(o.id, r.work_date); v_has_b := found;
      insert into shift_overrides(therapist_id, work_date, is_off, start_time, end_time, break_start, break_end, note, created_by)
      values (t.id, r.work_date, not v_has_b, b.start_time, b.end_time, b.break_start, b.break_end, 'Swapped with ' || o.display_name, auth.uid()),
             (o.id, r.work_date, not v_has_a, a.start_time, a.end_time, a.break_start, a.break_end, 'Swapped with ' || t.display_name, auth.uid())
      on conflict (therapist_id, work_date) do update set is_off = excluded.is_off, start_time = excluded.start_time, end_time = excluded.end_time,
        break_start = excluded.break_start, break_end = excluded.break_end, note = excluded.note, created_by = excluded.created_by, created_at = now();
      v_out := _outside_shift(o.id, r.work_date);
      perform _notify(o.profile_id, 'schedule', 'Shift swap approved', to_char(r.work_date, 'FMDay DD Mon') || ' with ' || t.display_name, '/t/schedule');
    end if;
    v_out := v_out || _outside_shift(t.id, r.work_date);
  end if;

  update shift_requests set status = case when p_approve then 'approved' else 'rejected' end, decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(trim(p_note), '') where id = r.id;
  perform _notify(t.profile_id, 'schedule', 'Shift request ' || case when p_approve then 'approved' else 'not approved' end,
    to_char(r.work_date, 'FMDay DD Mon') || coalesce(' · ' || nullif(trim(p_note), ''), ''), '/t/schedule');
  perform _audit('shift.request.' || case when p_approve then 'approve' else 'reject' end, 'shift_request', r.id::text, r.branch_id,
                 jsonb_build_object('outside', jsonb_array_length(v_out)));
  return jsonb_build_object('status', case when p_approve then 'approved' else 'rejected' end, 'outside', v_out);
end $$;

-- ---------- attendance history, timesheets and overtime ----------
create function public.attendance_history(p_branch_id uuid default null, p_from date default null, p_to date default null, p_profile_id uuid default null)
returns table (profile_id uuid, full_name text, role text, branch_name text, work_date date, check_in_at timestamptz, check_out_at timestamptz,
               late_minutes integer, break_minutes integer, worked_minutes integer, scheduled_minutes integer, overtime_minutes integer, timezone text)
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role();
begin
  if v_role is null or v_role = 'customer' then perform _fail('Not allowed'); end if;
  if v_role in ('receptionist','therapist') then p_profile_id := auth.uid(); end if;
  if v_role = 'manager' then p_branch_id := app_branch(); end if;
  p_to := coalesce(p_to, current_date);
  p_from := coalesce(p_from, p_to - 30);
  if p_to - p_from > 400 then perform _fail('Choose up to a year at a time'); end if;
  return query
  select x.profile_id, x.full_name, x.role, x.branch_name, x.work_date, x.check_in_at, x.check_out_at, x.late_minutes, x.break_minutes,
         x.worked, x.sched, case when x.worked is not null and x.sched > 0 and x.worked - x.sched >= 15 then x.worked - x.sched else 0 end, x.tz
  from (
    select at.profile_id, p.full_name, p.role, b.name as branch_name, at.work_date, at.check_in_at, at.check_out_at,
           at.late_minutes, at.break_minutes,
           case when at.check_out_at is null then null
                else greatest(0, floor(extract(epoch from (at.check_out_at - at.check_in_at)) / 60)::integer - at.break_minutes) end as worked,
           coalesce((select (extract(epoch from (s.end_time - s.start_time)) / 60)::integer
                       - coalesce((extract(epoch from (s.break_end - s.break_start)) / 60)::integer, 0)
                     from therapists t2 cross join lateral _shift(t2.id, at.work_date) s where t2.profile_id = at.profile_id limit 1), 0) as sched,
           b.timezone as tz
    from attendance at join profiles p on p.id = at.profile_id join branches b on b.id = at.branch_id
    where at.work_date between p_from and p_to
      and (p_branch_id is null or at.branch_id = p_branch_id)
      and (p_profile_id is null or at.profile_id = p_profile_id)
  ) x
  order by x.work_date desc, x.full_name;
end $$;

-- realtime for the requests list (Supabase only)
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'shift_requests') then
    alter publication supabase_realtime add table public.shift_requests;
  end if;
end $$;
