-- =====================================================================
-- Spa Manager · 0005 · Demo mode tools
-- Only ever touch rows marked is_demo, and only while the setting demo_mode
-- is true. Skip this file (and supabase/seed.sql) for a production install.
-- =====================================================================

-- Fill one calendar day with realistic demo bookings for every demo therapist.
-- Every booking passes the same rule checks as a real one, so demo data can
-- never contain a double booking.
create function public._demo_generate_day(p_date date) returns integer
language plpgsql security definer set search_path = public as $$
declare
  b branches; t therapists; sch therapist_schedules; s services;
  v_m integer; v_end_m integer; v_start timestamptz; v_end timestamptz; v_busy timestamptz;
  v_room uuid; v_cust uuid; v_n integer := 0; v_ahead integer; v_p double precision; v_r double precision;
begin
  for b in select * from branches where is_demo and is_active order by code loop
    v_ahead := p_date - (now() at time zone b.timezone)::date;
    v_p := case when v_ahead <= 0 then 0.42 else 0.42 * greatest(0.3, 1 - v_ahead / 9.0) end;  -- future days fill up gradually
    for t in select * from therapists where branch_id = b.id and is_demo and is_active order by employee_code loop
      select * into sch from therapist_schedules where therapist_id = t.id and weekday = extract(dow from p_date)::int;
      continue when not found;
      v_m     := (extract(epoch from sch.start_time) / 60)::integer;
      v_end_m := (extract(epoch from sch.end_time) / 60)::integer;
      while v_m + 30 <= v_end_m loop
        if random() < v_p then
          select * into s from services x
          where x.is_demo and x.is_active and x.therapists_required = 1 and x.duration_min <= 90
            and (x.required_specialization is null or x.required_specialization = any(t.specializations))
            and v_m + x.duration_min <= v_end_m
          order by random() limit 1;
          if found then
            v_start := (p_date::timestamp + make_interval(mins => v_m)) at time zone b.timezone;
            v_end   := v_start + make_interval(mins => s.duration_min);
            v_busy  := v_end + make_interval(mins => s.buffer_min);
            if _time_issue(b.id, v_start, v_end) is null
               and _therapist_issue(t.id, b.id, s.id, v_start, v_end, v_busy) is null then
              v_room := _pick_room(b.id, s.id, v_start, v_busy);
              if v_room is not null then
                select id into v_cust from customers where is_demo
                order by (home_branch_id = b.id) desc, random() limit 1;
                v_r := random();
                insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at,
                                         busy_until, status, source, price, is_demo, created_at)
                values (b.id, v_cust, s.id, t.id, v_room, v_start, v_end, v_busy, 'confirmed',
                        case when v_r < 0.40 then 'online' when v_r < 0.65 then 'phone' when v_r < 0.85 then 'walk_in' else 'reception' end,
                        s.price, true, least(now(), v_start - interval '1 day' * (1 + floor(random() * 5))));
                v_n := v_n + 1;
                v_m := v_m + (ceil((s.duration_min + s.buffer_min) / 30.0) * 30)::integer;
                continue;
              end if;
            end if;
          end if;
        end if;
        v_m := v_m + 30;
      end loop;
    end loop;
  end loop;
  return v_n;
end $$;

-- Bring demo bookings up to "now": past ones become completed (a few cancelled /
-- no-show), the current one is in session, the next few are checked in, and
-- today's attendance is filled in.
create function public._demo_finalize() returns void
language plpgsql security definer set search_path = public as $$
begin
  with x as (select id, random() as r from appointments where is_demo and status in ('confirmed','checked_in','in_progress') and ends_at <= now())
  update appointments a set
    status               = case when x.r < 0.05 then 'cancelled' when x.r < 0.08 then 'no_show' else 'completed' end,
    checked_in_at        = case when x.r >= 0.08 then coalesce(a.checked_in_at, a.starts_at - interval '8 minutes') end,
    started_at           = case when x.r >= 0.08 then coalesce(a.started_at, a.starts_at + make_interval(mins => (x.r * 5)::integer)) end,
    completed_at         = case when x.r >= 0.08 then a.ends_at + make_interval(mins => (x.r * 5)::integer) end,
    actual_minutes       = case when x.r >= 0.08 then (extract(epoch from (a.ends_at - a.starts_at)) / 60)::integer - 2 + (x.r * 5)::integer end,
    supplies_deducted_at = case when x.r >= 0.08 then a.ends_at end,
    cancelled_at         = case when x.r < 0.05 then a.starts_at - interval '1 day' end,
    cancel_reason        = case when x.r < 0.05 then 'Customer changed plans' end
  from x where a.id = x.id;

  update appointments set status = 'in_progress',
         checked_in_at = coalesce(checked_in_at, starts_at - interval '6 minutes'),
         started_at = coalesce(started_at, starts_at)
  where is_demo and status in ('confirmed','checked_in') and starts_at <= now() and ends_at > now();

  update appointments set status = 'checked_in', checked_in_at = now() - interval '3 minutes'
  where is_demo and status = 'confirmed' and starts_at > now() and starts_at <= now() + interval '20 minutes';

  -- today's attendance for demo therapists whose shift has started (one arrives late)
  insert into attendance(profile_id, branch_id, work_date, check_in_at, late_minutes)
  select t.profile_id, t.branch_id, c.ld,
         ((c.ld::timestamp + s.start_time) at time zone b.timezone)
           + case when t.employee_code like '%4' then interval '25 minutes' else - interval '7 minutes' end,
         case when t.employee_code like '%4' then 25 else 0 end
  from therapists t
  join branches b on b.id = t.branch_id
  cross join lateral (select (now() at time zone b.timezone)::date as ld, (now() at time zone b.timezone)::time as lt) c
  join therapist_schedules s on s.therapist_id = t.id and s.weekday = extract(dow from c.ld)::int
  where t.is_demo and t.is_active
    and c.lt >= s.start_time + case when t.employee_code like '%4' then interval '25 minutes' else interval '0' end
    and not exists (select 1 from leave_requests lr where lr.profile_id = t.profile_id and lr.status = 'approved'
                      and c.ld between lr.start_date and lr.end_date)
  on conflict (profile_id, work_date) do nothing;
end $$;

-- Called by the app after sign-in while demo mode is on: keeps the demo
-- "alive" (bookings for today and the next week) no matter when it is opened.
create function public.demo_touch() returns integer
language plpgsql security definer set search_path = public as $$
declare v_today date; d date; v_n integer := 0;
begin
  if auth.uid() is null then perform _fail('Please sign in'); end if;
  if coalesce((select value from settings where key = 'demo_mode'), 'false'::jsonb) <> 'true'::jsonb then return 0; end if;
  perform pg_advisory_xact_lock(hashtextextended('spa-demo-touch', 0));
  select (now() at time zone timezone)::date into v_today from branches where is_demo order by code limit 1;
  if v_today is null then return 0; end if;
  for d in select generate_series(v_today, v_today + 7, interval '1 day')::date loop
    if not exists (select 1 from appointments a join branches b on b.id = a.branch_id
                   where a.is_demo and (a.starts_at at time zone b.timezone)::date = d) then
      v_n := v_n + _demo_generate_day(d);
    end if;
  end loop;
  perform _demo_finalize();
  return v_n;
end $$;
