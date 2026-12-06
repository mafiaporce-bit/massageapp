-- =====================================================================
-- Spa Manager · 0003 · Booking engine and live sessions
-- All appointment changes go through these functions. Each one checks who
-- is asking, validates every rule, writes a notification and an audit line.
-- Friendly error text is raised with code P0001 and shown as-is in the app.
-- =====================================================================

-- ---------- small internal helpers (names start with _ : not callable from the app) ----------
create function public._fail(p_msg text) returns void
language plpgsql set search_path = public as $$
begin raise exception using message = p_msg, errcode = 'P0001'; end $$;

create function public._setting_int(p_key text, p_default integer) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select (value #>> '{}')::integer from settings where key = p_key), p_default)
$$;

create function public._notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select p_user, p_kind, p_title, p_body, p_link where p_user is not null
$$;

create function public._notify_managers(p_branch uuid, p_kind text, p_title text, p_body text, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select p.id, p_kind, p_title, p_body, p_link
  from profiles p
  where p.is_active and ((p.role = 'manager' and p.branch_id = p_branch) or p.role = 'owner')
$$;

create function public._audit(p_action text, p_entity text, p_entity_id text, p_branch uuid, p_details jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into audit_logs(actor_id, branch_id, action, entity, entity_id, details)
  values (auth.uid(), p_branch, p_action, p_entity, p_entity_id, coalesce(p_details, '{}'))
$$;

-- Change stock by p_delta (+ in, − out), record the movement, warn managers when
-- an item drops to its minimum. With p_clamp the change is limited to what is on hand.
create function public._stock_change(
  p_item uuid, p_branch uuid, p_type text, p_delta numeric,
  p_reason text default null, p_appointment uuid default null, p_clamp boolean default false
) returns numeric
language plpgsql security definer set search_path = public as $$
declare v_stock inventory_stock; v_item inventory_items; v_new numeric; v_delta numeric := p_delta;
begin
  select * into v_item from inventory_items where id = p_item;
  if not found then perform _fail('Item not found'); end if;

  insert into inventory_stock(item_id, branch_id, quantity) values (p_item, p_branch, 0)
  on conflict (item_id, branch_id) do nothing;
  select * into v_stock from inventory_stock where item_id = p_item and branch_id = p_branch for update;

  if v_stock.quantity + v_delta < 0 then
    if p_clamp then v_delta := -v_stock.quantity;
    else perform _fail(format('Only %s %s of %s in stock', trim(to_char(v_stock.quantity, 'FM999999990.##')), v_item.unit, v_item.name));
    end if;
  end if;
  v_new := v_stock.quantity + v_delta;

  update inventory_stock set quantity = v_new where id = v_stock.id;
  insert into inventory_transactions(item_id, branch_id, type, quantity, balance_after, reason, appointment_id, created_by)
  values (p_item, p_branch, p_type, v_delta, v_new, p_reason, p_appointment, auth.uid());

  if v_delta < 0 and v_new <= v_stock.min_level and v_stock.quantity > v_stock.min_level then
    perform _notify_managers(p_branch, 'low_stock', 'Low stock: ' || v_item.name,
      format('%s %s left (minimum %s).', trim(to_char(v_new, 'FM999999990.##')), v_item.unit,
             trim(to_char(v_stock.min_level, 'FM999999990.##'))), '/inventory');
  end if;
  return v_new;
end $$;

-- ---------- The rule checks. Each returns NULL when fine, or a sentence saying why not. ----------

-- Branch is open, session fits inside opening hours
create function public._time_issue(p_branch uuid, p_start timestamptz, p_end timestamptz) returns text
language plpgsql stable security definer set search_path = public as $$
declare b branches;
begin
  select * into b from branches where id = p_branch;
  if not found or not b.is_active then return 'This branch is not open for bookings'; end if;
  if (p_end at time zone b.timezone)::date <> (p_start at time zone b.timezone)::date then
    return 'The session must finish on the same day';
  end if;
  if (p_start at time zone b.timezone)::time < b.open_time or (p_end at time zone b.timezone)::time > b.close_time then
    return format('%s is open %s to %s', b.name, to_char(b.open_time, 'HH24:MI'), to_char(b.close_time, 'HH24:MI'));
  end if;
  return null;
end $$;

-- Therapist: right branch, qualified, working that day and hour, not on break,
-- not on approved leave, no other appointment (including cleaning time)
create function public._therapist_issue(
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

  select * into sch from therapist_schedules where therapist_id = p_therapist and weekday = extract(dow from ld)::int;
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

-- Room: right branch, right type, in service, free
create function public._room_issue(
  p_room uuid, p_branch uuid, p_service uuid,
  p_start timestamptz, p_busy_until timestamptz, p_exclude uuid[] default '{}'
) returns text
language plpgsql stable security definer set search_path = public as $$
declare r rooms; s services;
begin
  select * into r from rooms where id = p_room;
  if not found or not r.is_active then return 'That room is not available'; end if;
  if r.branch_id <> p_branch then return r.name || ' belongs to a different branch'; end if;
  if r.status in ('maintenance','out_of_service') then
    return r.name || ' is ' || replace(r.status, '_', ' ');
  end if;
  select * into s from services where id = p_service;
  if not (r.room_type = any(s.allowed_room_types)) then return r.name || ' is not suitable for ' || s.name; end if;
  if exists (select 1 from appointments a
             where a.room_id = p_room and not a.shares_room
               and a.status in ('confirmed','checked_in','in_progress')
               and a.id <> all(p_exclude)
               and tstzrange(a.starts_at, a.busy_until) && tstzrange(p_start, p_busy_until)) then
    return r.name || ' is already booked at that time';
  end if;
  return null;
end $$;

-- First suitable free room (follows the order of services.allowed_room_types)
create function public._pick_room(
  p_branch uuid, p_service uuid, p_start timestamptz, p_busy_until timestamptz, p_exclude uuid[] default '{}'
) returns uuid
language sql stable security definer set search_path = public as $$
  select r.id from rooms r join services s on s.id = p_service
  where r.branch_id = p_branch and r.is_active
    and _room_issue(r.id, p_branch, p_service, p_start, p_busy_until, p_exclude) is null
  order by array_position(s.allowed_room_types, r.room_type), r.name
  limit 1
$$;

-- Consumable supplies the branch does not have enough of for one session
create function public._supply_shortages(p_branch uuid, p_service uuid, p_people integer default 1) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(i.name order by i.name), '{}')
  from service_supplies ss
  join inventory_items i on i.id = ss.item_id and not i.is_reusable and i.is_active
  left join inventory_stock st on st.item_id = i.id and st.branch_id = p_branch
  where ss.service_id = p_service and coalesce(st.quantity, 0) < ss.quantity * p_people
$$;

-- ---------- Smart therapist recommendation ----------
-- Ranks therapists for a slot: free and qualified first, then the customer's
-- preferred therapist, then whoever has the lightest day and week.
create function public.recommend_therapists(
  p_branch_id uuid, p_service_id uuid, p_starts_at timestamptz,
  p_customer_id uuid default null, p_exclude uuid[] default '{}'
) returns table (
  therapist_id uuid, display_name text, photo_url text, specializations text[],
  available boolean, reason text, booked_minutes integer, sessions_today integer,
  week_sessions integer, is_preferred boolean, rank integer
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := app_role(); s services; b branches;
  v_end timestamptz; v_busy timestamptz; v_ld date; v_pref uuid; v_week timestamptz;
begin
  if v_role is null then perform _fail('Please sign in'); end if;
  select * into s from services where id = p_service_id;
  select * into b from branches where id = p_branch_id;
  if s.id is null or b.id is null then return; end if;
  v_end  := p_starts_at + make_interval(mins => s.duration_min);
  v_busy := v_end + make_interval(mins => s.buffer_min);
  v_ld   := (p_starts_at at time zone b.timezone)::date;
  v_week := (date_trunc('week', v_ld::timestamp))::timestamp at time zone b.timezone;
  if v_role = 'customer' then p_customer_id := app_customer_id(); end if;
  select c.preferred_therapist_id into v_pref from customers c where c.id = p_customer_id;

  return query
  with base as (
    select t.id, t.display_name as dn, t.photo_url as ph, t.specializations as sp,
      _therapist_issue(t.id, p_branch_id, p_service_id, p_starts_at, v_end, v_busy, p_exclude) as issue,
      coalesce((select sum(extract(epoch from (a.ends_at - a.starts_at)) / 60)::integer from appointments a
                where a.therapist_id = t.id and a.status in ('confirmed','checked_in','in_progress','completed')
                  and (a.starts_at at time zone b.timezone)::date = v_ld), 0) as booked,
      (select count(*)::integer from appointments a
        where a.therapist_id = t.id and a.status = 'completed'
          and (a.starts_at at time zone b.timezone)::date = v_ld) as done_today,
      (select count(*)::integer from appointments a
        where a.therapist_id = t.id and a.status in ('confirmed','checked_in','in_progress','completed')
          and a.starts_at >= v_week and a.starts_at < v_week + interval '7 days') as week_n,
      coalesce(t.id = v_pref, false) as pref
    from therapists t
    where t.branch_id = p_branch_id and t.is_active
  )
  select base.id, base.dn, base.ph, base.sp, base.issue is null, base.issue,
    case when v_role = 'customer' then null else base.booked end,
    case when v_role = 'customer' then null else base.done_today end,
    case when v_role = 'customer' then null else base.week_n end,
    base.pref,
    (row_number() over (order by (base.issue is null) desc, base.pref desc, base.booked, base.week_n, base.dn))::integer
  from base
  order by 11;
end $$;

-- ---------- Free time slots for a service on a date ----------
create function public.available_slots(
  p_branch_id uuid, p_service_id uuid, p_date date,
  p_therapist_id uuid default null, p_exclude uuid[] default '{}'
) returns table (slot timestamptz, free_therapists integer)
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := app_role(); b branches; s services;
  v_step integer; v_min timestamptz; v_m integer; v_close integer;
  v_start timestamptz; v_end timestamptz; v_busy timestamptz; v_cnt integer;
begin
  if v_role is null then perform _fail('Please sign in'); end if;
  select * into b from branches where id = p_branch_id and is_active;
  select * into s from services where id = p_service_id and is_active;
  if b.id is null or s.id is null then return; end if;

  v_step  := greatest(5, _setting_int('slot_interval_minutes', 30));
  v_min   := case when v_role = 'customer'
                  then now() + make_interval(mins => _setting_int('online_lead_minutes', 60))
                  else now() end;
  v_m     := (extract(epoch from b.open_time) / 60)::integer;
  v_close := (extract(epoch from b.close_time) / 60)::integer;

  while v_m + s.duration_min <= v_close loop
    v_start := (p_date::timestamp + make_interval(mins => v_m)) at time zone b.timezone;
    v_end   := v_start + make_interval(mins => s.duration_min);
    v_busy  := v_end + make_interval(mins => s.buffer_min);
    if v_start >= v_min then
      select count(*)::integer into v_cnt from therapists t
      where t.branch_id = p_branch_id and t.is_active
        and (p_therapist_id is null or t.id = p_therapist_id)
        and _therapist_issue(t.id, p_branch_id, p_service_id, v_start, v_end, v_busy, p_exclude) is null;
      if v_cnt >= (case when p_therapist_id is null then s.therapists_required else 1 end)
         and _pick_room(p_branch_id, p_service_id, v_start, v_busy, p_exclude) is not null then
        slot := v_start; free_therapists := v_cnt; return next;
      end if;
    end if;
    v_m := v_m + v_step;
  end loop;
end $$;

-- ---------- Create a booking ----------
create function public.book_appointment(
  p_branch_id uuid, p_customer_id uuid, p_service_id uuid, p_starts_at timestamptz,
  p_therapist_id uuid default null, p_room_id uuid default null,
  p_source text default 'reception', p_notes text default null,
  p_second_therapist_id uuid default null, p_recurrence_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := app_role(); s services; b branches; c customers;
  v_end timestamptz; v_busy timestamptz; v_ld date; v_issue text;
  v_id uuid; v_id2 uuid; v_group uuid; v_price numeric; v_short text[]; v_warn jsonb := '[]'::jsonb;
  v_t1 therapists; v_t2 therapists; v_when text;
begin
  -- 1. who is booking
  if v_role is null then perform _fail('Please sign in'); end if;
  if v_role = 'customer' then
    p_customer_id := app_customer_id();
    p_source := 'online';
    p_room_id := null;               -- customers never pick the room
    if p_customer_id is null then perform _fail('Your customer record was not found'); end if;
    if p_starts_at < now() + make_interval(mins => _setting_int('online_lead_minutes', 60)) then
      perform _fail(format('Online bookings need at least %s minutes notice', _setting_int('online_lead_minutes', 60)));
    end if;
  elsif v_role in ('owner','manager','receptionist') then
    if not can_work_branch(p_branch_id) then perform _fail('You can only book for your own branch'); end if;
    if p_starts_at < now() - interval '15 minutes' then perform _fail('That time has already passed'); end if;
  else
    perform _fail('Therapists cannot create bookings');
  end if;
  if p_source not in ('online','walk_in','phone','reception') then perform _fail('Unknown booking source'); end if;

  -- 2. what is being booked
  select * into s from services where id = p_service_id;
  if not found or not s.is_active then perform _fail('That service is not available'); end if;
  select * into b from branches where id = p_branch_id;
  if not found then perform _fail('Branch not found'); end if;
  select * into c from customers where id = p_customer_id;
  if not found then perform _fail('Customer not found'); end if;

  v_end  := p_starts_at + make_interval(mins => s.duration_min);
  v_busy := v_end + make_interval(mins => s.buffer_min);
  v_ld   := (p_starts_at at time zone b.timezone)::date;
  v_when := to_char(p_starts_at at time zone b.timezone, 'Dy DD Mon, HH24:MI');

  v_issue := _time_issue(p_branch_id, p_starts_at, v_end);
  if v_issue is not null then perform _fail(v_issue); end if;

  -- One booking at a time per branch and day, so two people booking the same
  -- slot get a clear answer instead of a race. (The table constraint is the final guard.)
  perform pg_advisory_xact_lock(hashtextextended(p_branch_id::text || ':' || v_ld::text, 0));

  -- 3. therapist (chosen, or the best free one)
  if p_therapist_id is null then
    select r.therapist_id into p_therapist_id
    from recommend_therapists(p_branch_id, p_service_id, p_starts_at, p_customer_id) r
    where r.available order by r.rank limit 1;
    if p_therapist_id is null then perform _fail('No qualified therapist is free at that time'); end if;
  else
    v_issue := _therapist_issue(p_therapist_id, p_branch_id, p_service_id, p_starts_at, v_end, v_busy);
    if v_issue is not null then perform _fail(v_issue); end if;
  end if;

  if s.therapists_required = 2 then
    if p_second_therapist_id is null then
      select r.therapist_id into p_second_therapist_id
      from recommend_therapists(p_branch_id, p_service_id, p_starts_at, p_customer_id) r
      where r.available and r.therapist_id <> p_therapist_id order by r.rank limit 1;
      if p_second_therapist_id is null then perform _fail('This service needs two therapists and only one is free at that time'); end if;
    else
      if p_second_therapist_id = p_therapist_id then perform _fail('Please choose two different therapists'); end if;
      v_issue := _therapist_issue(p_second_therapist_id, p_branch_id, p_service_id, p_starts_at, v_end, v_busy);
      if v_issue is not null then perform _fail(v_issue); end if;
    end if;
    v_group := gen_random_uuid();
  end if;

  -- 4. room (chosen, or the first suitable free one)
  if p_room_id is null then
    p_room_id := _pick_room(p_branch_id, p_service_id, p_starts_at, v_busy);
    if p_room_id is null then perform _fail('No suitable room is free at that time'); end if;
  else
    v_issue := _room_issue(p_room_id, p_branch_id, p_service_id, p_starts_at, v_busy);
    if v_issue is not null then perform _fail(v_issue); end if;
  end if;

  -- 5. essential supplies: blocks a same-day booking, warns for later dates
  v_short := _supply_shortages(p_branch_id, p_service_id, s.therapists_required);
  if array_length(v_short, 1) > 0 then
    if v_ld = (now() at time zone b.timezone)::date then
      perform _fail('Not enough supplies in stock for this service today: ' || array_to_string(v_short, ', '));
    end if;
    v_warn := to_jsonb('Low on supplies for this service: ' || array_to_string(v_short, ', ') || '. Please restock before the appointment.');
    v_warn := jsonb_build_array(v_warn);
    perform _notify_managers(p_branch_id, 'low_stock', 'Supplies needed for a booking',
      s.name || ' on ' || v_when || ' needs: ' || array_to_string(v_short, ', '), '/inventory');
  end if;

  -- 6. save
  v_price := round(s.price / s.therapists_required, 2);
  begin
    insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until,
                             status, source, group_id, shares_room, recurrence_id, price, notes, created_by)
    values (p_branch_id, p_customer_id, p_service_id, p_therapist_id, p_room_id, p_starts_at, v_end, v_busy,
            'confirmed', p_source, v_group, false, p_recurrence_id, v_price, nullif(trim(p_notes), ''), auth.uid())
    returning id into v_id;
    if s.therapists_required = 2 then
      insert into appointments(branch_id, customer_id, service_id, therapist_id, room_id, starts_at, ends_at, busy_until,
                               status, source, group_id, shares_room, recurrence_id, price, notes, created_by)
      values (p_branch_id, p_customer_id, p_service_id, p_second_therapist_id, p_room_id, p_starts_at, v_end, v_busy,
              'confirmed', p_source, v_group, true, p_recurrence_id, v_price, nullif(trim(p_notes), ''), auth.uid())
      returning id into v_id2;
    end if;
  exception when exclusion_violation then
    perform _fail('That time was just taken by another booking. Please choose another time.');
  end;

  -- 7. tell people, keep a record
  select * into v_t1 from therapists where id = p_therapist_id;
  perform _notify(v_t1.profile_id, 'appointment_new', 'New appointment',
                  s.name || ' · ' || v_when, '/t/schedule');
  if v_id2 is not null then
    select * into v_t2 from therapists where id = p_second_therapist_id;
    perform _notify(v_t2.profile_id, 'appointment_new', 'New appointment', s.name || ' · ' || v_when, '/t/schedule');
  end if;
  perform _notify(c.profile_id, 'booking_confirmed', 'Booking confirmed',
                  s.name || ' with ' || v_t1.display_name || ' · ' || v_when || ' · ' || b.name, '/c/bookings');
  perform _audit('appointment.book', 'appointment', v_id::text, p_branch_id,
                 jsonb_build_object('service', s.name, 'therapist', v_t1.display_name, 'starts_at', p_starts_at,
                                    'source', p_source, 'customer', c.full_name));

  return jsonb_build_object('id', v_id, 'second_id', v_id2, 'group_id', v_group,
                            'therapist_id', p_therapist_id, 'therapist_name', v_t1.display_name,
                            'room_id', p_room_id, 'starts_at', p_starts_at, 'ends_at', v_end, 'warnings', v_warn);
end $$;

-- ---------- Move a booking (new time, and/or another therapist or room) ----------
create function public.reschedule_appointment(
  p_id uuid, p_starts_at timestamptz, p_therapist_id uuid default null, p_room_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := app_role(); a appointments; g appointments; s services; b branches; c customers; t therapists;
  v_ids uuid[]; v_end timestamptz; v_busy timestamptz; v_issue text; v_ther uuid; v_room uuid; v_group_room uuid;
  v_hours integer := _setting_int('cancellation_hours', 4); v_when text; v_old_ther uuid;
begin
  if v_role is null then perform _fail('Please sign in'); end if;
  select * into a from appointments where id = p_id for update;
  if not found then perform _fail('Appointment not found'); end if;

  if v_role in ('owner','manager','receptionist') then
    if not can_work_branch(a.branch_id) then perform _fail('This appointment belongs to another branch'); end if;
    if a.status not in ('confirmed','checked_in') then perform _fail('Only upcoming appointments can be moved'); end if;
    if p_starts_at < now() - interval '15 minutes' then perform _fail('That time has already passed'); end if;
  elsif v_role = 'customer' then
    if a.customer_id is distinct from app_customer_id() then perform _fail('Appointment not found'); end if;
    if a.status <> 'confirmed' then perform _fail('This booking can no longer be changed'); end if;
    if a.starts_at - now() < make_interval(hours => v_hours) then
      perform _fail(format('Bookings can be changed up to %s hours before the start. Please call the spa.', v_hours));
    end if;
    if p_starts_at < now() + make_interval(mins => _setting_int('online_lead_minutes', 60)) then
      perform _fail('Please choose a later time');
    end if;
  else
    perform _fail('Therapists cannot move bookings. Please ask reception.');
  end if;

  select * into s from services where id = a.service_id;
  select * into b from branches where id = a.branch_id;
  select * into c from customers where id = a.customer_id;
  v_end  := p_starts_at + make_interval(mins => s.duration_min);
  v_busy := v_end + make_interval(mins => s.buffer_min);
  v_when := to_char(p_starts_at at time zone b.timezone, 'Dy DD Mon, HH24:MI');

  v_issue := _time_issue(a.branch_id, p_starts_at, v_end);
  if v_issue is not null then perform _fail(v_issue); end if;

  perform pg_advisory_xact_lock(hashtextextended(a.branch_id::text || ':' || ((p_starts_at at time zone b.timezone)::date)::text, 0));

  -- a couples booking moves together
  select array_agg(x.id) into v_ids from appointments x
  where x.id = a.id or (a.group_id is not null and x.group_id = a.group_id
                        and x.status in ('confirmed','checked_in'));

  begin
    for g in select * from appointments where id = any(v_ids) order by shares_room, id for update loop
      v_old_ther := g.therapist_id;
      v_ther := case when g.id = a.id and p_therapist_id is not null then p_therapist_id else g.therapist_id end;
      v_issue := _therapist_issue(v_ther, g.branch_id, g.service_id, p_starts_at, v_end, v_busy, v_ids);
      if v_issue is not null then perform _fail(v_issue); end if;

      if g.shares_room and v_group_room is not null then
        v_room := v_group_room;
      else
        v_room := coalesce(p_room_id, g.room_id);
        v_issue := _room_issue(v_room, g.branch_id, g.service_id, p_starts_at, v_busy, v_ids);
        if v_issue is not null then
          if p_room_id is not null then perform _fail(v_issue); end if;
          v_room := _pick_room(g.branch_id, g.service_id, p_starts_at, v_busy, v_ids);
          if v_room is null then perform _fail('No suitable room is free at that time'); end if;
        end if;
        if not g.shares_room then v_group_room := v_room; end if;
      end if;

      update appointments set starts_at = p_starts_at, ends_at = v_end, busy_until = v_busy,
                              therapist_id = v_ther, room_id = v_room
      where id = g.id;

      select * into t from therapists where id = v_ther;
      perform _notify(t.profile_id, 'appointment_changed',
                      case when v_ther <> v_old_ther then 'Appointment assigned to you' else 'Appointment moved' end,
                      s.name || ' · now ' || v_when, '/t/schedule');
      if v_ther <> v_old_ther then
        perform _notify((select profile_id from therapists where id = v_old_ther), 'appointment_changed',
                        'Appointment reassigned', s.name || ' on ' ||
                        to_char(g.starts_at at time zone b.timezone, 'Dy DD Mon, HH24:MI') || ' was given to a colleague', '/t/schedule');
      end if;
    end loop;
  exception when exclusion_violation then
    perform _fail('That time was just taken by another booking. Please choose another time.');
  end;

  perform _notify(c.profile_id, 'booking_changed', 'Booking updated', s.name || ' · now ' || v_when || ' · ' || b.name, '/c/bookings');
  perform _audit('appointment.reschedule', 'appointment', a.id::text, a.branch_id,
                 jsonb_build_object('from', a.starts_at, 'to', p_starts_at,
                                    'therapist_changed', p_therapist_id is not null and p_therapist_id <> a.therapist_id));
  return jsonb_build_object('id', a.id, 'starts_at', p_starts_at, 'ends_at', v_end);
end $$;

-- ---------- Cancel ----------
create function public.cancel_appointment(p_id uuid, p_reason text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_role text := app_role(); a appointments; g appointments; s services; b branches; c customers;
  v_hours integer := _setting_int('cancellation_hours', 4); v_when text; v_n integer := 0;
begin
  if v_role is null then perform _fail('Please sign in'); end if;
  select * into a from appointments where id = p_id for update;
  if not found then perform _fail('Appointment not found'); end if;

  if v_role in ('owner','manager','receptionist') then
    if not can_work_branch(a.branch_id) then perform _fail('This appointment belongs to another branch'); end if;
    if a.status not in ('confirmed','checked_in') then perform _fail('Only upcoming appointments can be cancelled'); end if;
  elsif v_role = 'customer' then
    if a.customer_id is distinct from app_customer_id() then perform _fail('Appointment not found'); end if;
    if a.status <> 'confirmed' then perform _fail('This booking can no longer be cancelled'); end if;
    if a.starts_at - now() < make_interval(hours => v_hours) then
      perform _fail(format('Bookings can be cancelled up to %s hours before the start. Please call the spa.', v_hours));
    end if;
  else
    perform _fail('Therapists cannot cancel bookings. Please ask reception.');
  end if;

  select * into s from services where id = a.service_id;
  select * into b from branches where id = a.branch_id;
  select * into c from customers where id = a.customer_id;
  v_when := to_char(a.starts_at at time zone b.timezone, 'Dy DD Mon, HH24:MI');

  for g in select * from appointments x
           where x.id = a.id or (a.group_id is not null and x.group_id = a.group_id and x.status in ('confirmed','checked_in'))
           for update loop
    update appointments set status = 'cancelled', cancelled_at = now(),
                            cancel_reason = nullif(trim(coalesce(p_reason, '')), '')
    where id = g.id;
    v_n := v_n + 1;
    perform _notify((select profile_id from therapists where id = g.therapist_id), 'appointment_cancelled',
                    'Appointment cancelled', s.name || ' · ' || v_when, '/t/schedule');
  end loop;

  if v_role <> 'customer' then
    perform _notify(c.profile_id, 'booking_cancelled', 'Booking cancelled', s.name || ' · ' || v_when || ' · ' || b.name, '/c/bookings');
  else
    perform _notify_managers(a.branch_id, 'appointment_cancelled', 'Customer cancelled a booking',
                             c.full_name || ' · ' || s.name || ' · ' || v_when, '/appointments');
  end if;
  perform _audit('appointment.cancel', 'appointment', a.id::text, a.branch_id,
                 jsonb_build_object('reason', p_reason, 'by', v_role, 'starts_at', a.starts_at));
  return jsonb_build_object('cancelled', v_n);
end $$;

-- ---------- Front desk: check in, no-show ----------
create function public.appointment_check_in(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a appointments; g appointments; s services; c customers; r rooms;
begin
  select * into a from appointments where id = p_id for update;
  if not found then perform _fail('Appointment not found'); end if;
  if not can_work_branch(a.branch_id) then perform _fail('Only front-desk staff of this branch can check customers in'); end if;
  if a.status <> 'confirmed' then perform _fail('This appointment is already ' || replace(a.status, '_', ' ')); end if;
  if a.starts_at > now() + interval '12 hours' then perform _fail('Too early to check in for this appointment'); end if;

  select * into s from services where id = a.service_id;
  select * into c from customers where id = a.customer_id;
  select * into r from rooms where id = a.room_id;
  for g in select * from appointments x
           where x.id = a.id or (a.group_id is not null and x.group_id = a.group_id and x.status = 'confirmed')
           for update loop
    update appointments set status = 'checked_in', checked_in_at = now() where id = g.id;
    perform _notify((select profile_id from therapists where id = g.therapist_id), 'customer_arrived',
                    'Your customer has arrived', c.full_name || ' · ' || s.name || ' · ' || r.name, '/t/sessions');
  end loop;
  perform _audit('appointment.check_in', 'appointment', a.id::text, a.branch_id, jsonb_build_object('customer', c.full_name));
end $$;

create function public.mark_no_show(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a appointments;
begin
  select * into a from appointments where id = p_id for update;
  if not found then perform _fail('Appointment not found'); end if;
  if not can_work_branch(a.branch_id) then perform _fail('Only front-desk staff of this branch can do this'); end if;
  if a.status <> 'confirmed' then perform _fail('Only a confirmed appointment can be marked as no-show'); end if;
  if a.starts_at > now() then perform _fail('The appointment has not started yet'); end if;
  update appointments set status = 'no_show'
  where id = a.id or (a.group_id is not null and group_id = a.group_id and status = 'confirmed');
  perform _notify((select profile_id from therapists where id = a.therapist_id), 'appointment_cancelled',
                  'Customer did not arrive', 'Your ' || to_char(a.starts_at at time zone (select timezone from branches where id = a.branch_id), 'HH24:MI') || ' appointment was marked no-show', '/t/schedule');
  perform _audit('appointment.no_show', 'appointment', a.id::text, a.branch_id, '{}');
end $$;

-- ---------- Therapist: start and complete a session ----------
create function public.start_session(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
declare a appointments; r rooms; v_role text := app_role();
begin
  select * into a from appointments where id = p_id for update;
  if not found then perform _fail('Appointment not found'); end if;
  if not (can_work_branch(a.branch_id) or (v_role = 'therapist' and a.therapist_id = app_therapist_id())) then
    perform _fail('Only the assigned therapist or front-desk staff can start this session');
  end if;
  if a.status = 'confirmed' then perform _fail('Reception needs to check the customer in first'); end if;
  if a.status <> 'checked_in' then perform _fail('This session is already ' || replace(a.status, '_', ' ')); end if;
  if exists (select 1 from appointments x where x.therapist_id = a.therapist_id and x.status = 'in_progress') then
    perform _fail('Finish the session already in progress first');
  end if;
  select * into r from rooms where id = a.room_id;
  if r.status = 'cleaning' then perform _fail(r.name || ' is still marked as being cleaned. Confirm cleaning first.'); end if;
  if r.status in ('maintenance','out_of_service') then perform _fail(r.name || ' is ' || replace(r.status, '_', ' ') || '. Ask reception for another room.'); end if;

  update appointments set status = 'in_progress', started_at = now() where id = a.id;
  perform _audit('session.start', 'appointment', a.id::text, a.branch_id, '{}');
end $$;

create function public.complete_session(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a appointments; s services; c customers; v_role text := app_role(); v_minutes integer;
  ss record; v_used jsonb := '[]'::jsonb; v_bal numeric;
begin
  select * into a from appointments where id = p_id for update;
  if not found then perform _fail('Appointment not found'); end if;
  if not (can_work_branch(a.branch_id) or (v_role = 'therapist' and a.therapist_id = app_therapist_id())) then
    perform _fail('Only the assigned therapist or front-desk staff can complete this session');
  end if;
  if a.status <> 'in_progress' then perform _fail('This session is not in progress'); end if;

  select * into s from services where id = a.service_id;
  select * into c from customers where id = a.customer_id;
  v_minutes := greatest(1, round(extract(epoch from (now() - a.started_at)) / 60)::integer);

  -- use up consumables exactly once (towels, tools and beds are reusable and never deducted)
  if a.supplies_deducted_at is null then
    for ss in select x.item_id, x.quantity, i.name, i.unit
              from service_supplies x join inventory_items i on i.id = x.item_id
              where x.service_id = a.service_id and not i.is_reusable and i.is_active
              order by x.item_id loop
      if not exists (select 1 from inventory_transactions tx
                     where tx.appointment_id = a.id and tx.item_id = ss.item_id and tx.type = 'consumption') then
        v_bal := _stock_change(ss.item_id, a.branch_id, 'consumption', -ss.quantity, s.name || ' session', a.id, true);
        v_used := v_used || jsonb_build_object('item', ss.name, 'quantity', ss.quantity, 'unit', ss.unit, 'left', v_bal);
      end if;
    end loop;
  end if;

  update appointments set status = 'completed', completed_at = now(), actual_minutes = v_minutes,
                          supplies_deducted_at = coalesce(supplies_deducted_at, now())
  where id = a.id;

  -- the room needs cleaning once nobody else is still being treated in it
  if not exists (select 1 from appointments x where x.room_id = a.room_id and x.status = 'in_progress' and x.id <> a.id) then
    update rooms set status = 'cleaning' where id = a.room_id and status = 'available';
  end if;

  perform _audit('session.complete', 'appointment', a.id::text, a.branch_id,
                 jsonb_build_object('actual_minutes', v_minutes, 'supplies', v_used));
  return jsonb_build_object('actual_minutes', v_minutes, 'supplies', v_used);
end $$;

-- ---------- Reading appointments (the app's one way to list them) ----------
-- Staff see their branch with customer contact details. A therapist sees only
-- their own sessions and only the customer's name. A customer sees only their own.
create function public.list_appointments(
  p_from timestamptz, p_to timestamptz, p_branch_id uuid default null,
  p_therapist_id uuid default null, p_customer_id uuid default null
) returns table (
  id uuid, branch_id uuid, branch_name text, timezone text,
  customer_id uuid, customer_name text, customer_phone text,
  service_id uuid, service_name text, duration_min integer,
  therapist_id uuid, therapist_name text, room_id uuid, room_name text,
  starts_at timestamptz, ends_at timestamptz, busy_until timestamptz,
  status text, source text, group_id uuid, shares_room boolean, recurrence_id uuid,
  price numeric, notes text, cancel_reason text,
  checked_in_at timestamptz, started_at timestamptz, completed_at timestamptz,
  actual_minutes integer, therapist_on_leave boolean
)
language plpgsql stable security definer set search_path = public as $$
declare
  v_role text := app_role(); v_branch uuid := app_branch();
  v_tid uuid := app_therapist_id(); v_cid uuid := app_customer_id();
begin
  if v_role is null then perform _fail('Please sign in'); end if;
  return query
  select a.id, a.branch_id, b.name, b.timezone,
         a.customer_id, cu.full_name,
         case when v_role in ('owner','manager','receptionist') then cu.phone end,
         a.service_id, s.name, s.duration_min,
         a.therapist_id, t.display_name, a.room_id, r.name,
         a.starts_at, a.ends_at, a.busy_until,
         a.status, a.source, a.group_id, a.shares_room, a.recurrence_id,
         a.price, a.notes, a.cancel_reason,
         a.checked_in_at, a.started_at, a.completed_at, a.actual_minutes,
         (a.status in ('confirmed','checked_in') and exists (
            select 1 from leave_requests lr
            where lr.profile_id = t.profile_id and lr.status = 'approved'
              and (a.starts_at at time zone b.timezone)::date between lr.start_date and lr.end_date))
  from appointments a
  join branches b   on b.id = a.branch_id
  join customers cu on cu.id = a.customer_id
  join services s   on s.id = a.service_id
  join therapists t on t.id = a.therapist_id
  join rooms r      on r.id = a.room_id
  where a.starts_at >= p_from and a.starts_at < p_to
    and (p_branch_id is null or a.branch_id = p_branch_id)
    and (p_therapist_id is null or a.therapist_id = p_therapist_id)
    and (p_customer_id is null or a.customer_id = p_customer_id)
    and (  v_role = 'owner'
        or (v_role in ('manager','receptionist') and a.branch_id = v_branch)
        or (v_role = 'therapist' and a.therapist_id = v_tid)
        or (v_role = 'customer' and a.customer_id = v_cid))
  order by a.starts_at, t.display_name;
end $$;
