-- =====================================================================
-- Spa Manager · 0012 · Customer care
-- Confidential care notes (with consent), duplicate finder and merge,
-- ratings and feedback, waiting list, group bookings.
-- =====================================================================

-- ---------- tables ----------
-- Health / comfort notes (allergies, injuries, pressure). Stored only with the customer's consent.
create table public.customer_care_notes (
  customer_id           uuid primary key references public.customers(id) on delete cascade,
  note                  text not null check (length(trim(note)) between 1 and 1000),
  share_with_therapist  boolean not null default true,
  consent_at            timestamptz not null,
  consent_recorded_by   uuid references public.profiles(id),
  updated_by            uuid references public.profiles(id),
  updated_at            timestamptz not null default now()
);

create table public.feedback (
  id              uuid primary key default gen_random_uuid(),
  appointment_id  uuid not null unique references public.appointments(id) on delete cascade,
  customer_id     uuid not null references public.customers(id),
  therapist_id    uuid not null references public.therapists(id),
  branch_id       uuid not null references public.branches(id),
  rating          smallint not null check (rating between 1 and 5),
  comment         text check (comment is null or length(comment) <= 1000),
  reply           text,
  replied_by      uuid references public.profiles(id),
  replied_at      timestamptz,
  is_demo         boolean not null default false,
  created_at      timestamptz not null default now()
);
create index feedback_branch_idx on public.feedback(branch_id, created_at desc);
create index feedback_therapist_idx on public.feedback(therapist_id);

create table public.waitlist (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches(id),
  customer_id   uuid not null references public.customers(id),
  service_id    uuid not null references public.services(id),
  therapist_id  uuid references public.therapists(id),
  wanted_date   date not null,
  time_from     time,
  time_to       time,
  note          text,
  status        text not null default 'waiting' check (status in ('waiting','offered','booked','cancelled')),
  notified_at   timestamptz,
  created_by    uuid references public.profiles(id),
  is_demo       boolean not null default false,
  created_at    timestamptz not null default now(),
  check (time_to is null or time_from is null or time_to > time_from)
);
create index waitlist_branch_idx on public.waitlist(branch_id, wanted_date, status);

alter table public.customer_care_notes enable row level security;
alter table public.feedback            enable row level security;
alter table public.waitlist            enable row level security;
revoke all on public.customer_care_notes, public.feedback, public.waitlist from anon, authenticated;
grant select on public.customer_care_notes, public.feedback, public.waitlist to authenticated;

-- care notes: front desk and the customer themself. Therapists only through appointment_care_note().
create policy care_read on public.customer_care_notes for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist') or customer_id = (select app_customer_id())
);
create policy feedback_read on public.feedback for select to authenticated using (
  can_work_branch(branch_id) or therapist_id = (select app_therapist_id()) or customer_id = (select app_customer_id())
);
create policy waitlist_read on public.waitlist for select to authenticated using (
  can_work_branch(branch_id) or customer_id = (select app_customer_id())
);

-- front desk = owner, branch manager and receptionists
create function public._notify_front_desk(p_branch uuid, p_kind text, p_title text, p_body text, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select p.id, p_kind, p_title, p_body, p_link from profiles p
  where p.is_active and (p.role = 'owner' or (p.role in ('manager','receptionist') and p.branch_id = p_branch))
$$;

-- =========================== CARE NOTES ===========================
create function public.save_care_note(p_customer_id uuid, p_note text, p_consent boolean, p_share boolean default true)
returns void language plpgsql security definer set search_path = public as $$
declare v_role text := app_role();
begin
  if v_role = 'customer' then p_customer_id := app_customer_id(); p_consent := true;   -- writing it yourself is consent
  elsif v_role not in ('owner','manager','receptionist') or v_role is null then perform _fail('Not allowed');
  end if;
  if not exists (select 1 from customers where id = p_customer_id) then perform _fail('Customer not found'); end if;
  if nullif(trim(p_note), '') is null then
    delete from customer_care_notes where customer_id = p_customer_id;
    perform _audit('care_note.delete', 'customer', p_customer_id::text, null, '{}');
    return;
  end if;
  if not coalesce(p_consent, false) then perform _fail('Ask the customer first. A care note can only be kept with their consent.'); end if;
  insert into customer_care_notes(customer_id, note, share_with_therapist, consent_at, consent_recorded_by, updated_by, updated_at)
  values (p_customer_id, trim(p_note), coalesce(p_share, true), now(), auth.uid(), auth.uid(), now())
  on conflict (customer_id) do update set note = excluded.note, share_with_therapist = excluded.share_with_therapist,
    updated_by = excluded.updated_by, updated_at = now();
  perform _audit('care_note.save', 'customer', p_customer_id::text, null, jsonb_build_object('share', p_share)); -- the note itself is not copied
end $$;

-- What the therapist needs to know for this session (only their own bookings, only if shared)
create function public.appointment_care_note(p_appointment_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare a appointments; n customer_care_notes; v_role text := app_role();
begin
  select * into a from appointments where id = p_appointment_id;
  if not found then perform _fail('Appointment not found'); end if;
  if not (can_work_branch(a.branch_id) or (v_role = 'therapist' and a.therapist_id = app_therapist_id())) then
    perform _fail('Not allowed');
  end if;
  select * into n from customer_care_notes where customer_id = a.customer_id;
  if not found or (v_role = 'therapist' and not n.share_with_therapist) then return null; end if;
  if v_role = 'therapist' then
    if a.status not in ('confirmed','checked_in','in_progress') then return null; end if;   -- only around the session
    perform _audit('care_note.view', 'appointment', a.id::text, a.branch_id, '{}');
  end if;
  return jsonb_build_object('note', n.note, 'updated_at', n.updated_at);
end $$;

-- =========================== DUPLICATES & MERGE ===========================
create function public.customer_duplicates()
returns table (a_id uuid, a_name text, a_phone text, a_email text, a_visits integer, a_online boolean,
               b_id uuid, b_name text, b_phone text, b_email text, b_visits integer, b_online boolean, reason text)
language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(app_role(), '') not in ('owner','manager') then perform _fail('Only a manager or the owner can do this'); end if;
  return query
  with c as (
    select x.*, right(regexp_replace(coalesce(x.phone, ''), '\D', '', 'g'), 9) as ph, lower(trim(coalesce(x.email, ''))) as em,
           lower(regexp_replace(trim(x.full_name), '\s+', ' ', 'g')) as nm,
           (select count(*) from appointments a where a.customer_id = x.id and a.status = 'completed')::integer as visits
    from customers x),
  pairs as (
    select a.id as a, b.id as b,
           concat_ws(' · ', case when a.ph <> '' and length(a.ph) >= 7 and a.ph = b.ph then 'same phone' end,
                     case when a.em <> '' and a.em = b.em then 'same email' end,
                     case when a.nm = b.nm then 'same name' end) as why
    from c a join c b on a.id < b.id
     and ((a.ph <> '' and length(a.ph) >= 7 and a.ph = b.ph) or (a.em <> '' and a.em = b.em) or a.nm = b.nm))
  select a.id, a.full_name, a.phone, a.email, a.visits, a.profile_id is not null,
         b.id, b.full_name, b.phone, b.email, b.visits, b.profile_id is not null, p.why
  from pairs p join c a on a.id = p.a join c b on b.id = p.b
  where not (a.profile_id is not null and b.profile_id is not null)
  order by (p.why like '%phone%' or p.why like '%email%') desc, a.full_name
  limit 100;
end $$;

-- Move everything from one customer record into another, then remove the extra one
create function public.merge_customers(p_keep uuid, p_remove uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare k customers; r customers; v_appts integer;
begin
  if coalesce(app_role(), '') not in ('owner','manager') then perform _fail('Only a manager or the owner can merge customers'); end if;
  if p_keep = p_remove then perform _fail('Choose two different customers'); end if;
  select * into k from customers where id = p_keep for update;
  select * into r from customers where id = p_remove for update;
  if k.id is null or r.id is null then perform _fail('Customer not found'); end if;
  if k.profile_id is not null and r.profile_id is not null then perform _fail('Both have an online account. They cannot be merged.'); end if;

  update appointments set customer_id = k.id where customer_id = r.id;
  get diagnostics v_appts = row_count;
  update invoices set customer_id = k.id where customer_id = r.id;
  update customer_packages set customer_id = k.id where customer_id = r.id;
  update customer_memberships set customer_id = k.id where customer_id = r.id;
  update vouchers set purchaser_customer_id = k.id where purchaser_customer_id = r.id;
  update loyalty_transactions set customer_id = k.id where customer_id = r.id;
  update feedback set customer_id = k.id where customer_id = r.id;
  update waitlist set customer_id = k.id where customer_id = r.id;
  if not exists (select 1 from customer_care_notes where customer_id = k.id) then
    update customer_care_notes set customer_id = k.id where customer_id = r.id;
  end if;
  delete from customer_care_notes where customer_id = r.id;

  update customers set profile_id = null where id = r.id;
  update customers set
    profile_id = coalesce(k.profile_id, r.profile_id),
    phone = coalesce(k.phone, r.phone), email = coalesce(k.email, r.email),
    home_branch_id = coalesce(k.home_branch_id, r.home_branch_id),
    preferred_therapist_id = coalesce(k.preferred_therapist_id, r.preferred_therapist_id),
    notes = nullif(concat_ws(' | ', k.notes, r.notes), ''),
    loyalty_points = k.loyalty_points + r.loyalty_points,
    created_at = least(k.created_at, r.created_at)
  where id = k.id;
  delete from customers where id = r.id;
  perform _audit('customer.merge', 'customer', k.id::text, null,
                 jsonb_build_object('removed', r.id, 'removed_name', r.full_name, 'appointments_moved', v_appts));
  return jsonb_build_object('kept', k.id, 'appointments_moved', v_appts);
end $$;

-- =========================== FEEDBACK ===========================
create function public.leave_feedback(p_appointment_id uuid, p_rating integer, p_comment text default null) returns void
language plpgsql security definer set search_path = public as $$
declare a appointments; t therapists; c customers;
begin
  select * into a from appointments where id = p_appointment_id;
  if not found or a.customer_id is distinct from app_customer_id() then perform _fail('Booking not found'); end if;
  if a.status <> 'completed' then perform _fail('You can rate a visit after it has finished'); end if;
  if a.completed_at < now() - interval '30 days' then perform _fail('Ratings can be given up to 30 days after a visit'); end if;
  if p_rating is null or p_rating not between 1 and 5 then perform _fail('Choose 1 to 5 stars'); end if;
  if exists (select 1 from feedback where appointment_id = a.id and created_at < now() - interval '1 day') then
    perform _fail('This visit was already rated');
  end if;
  insert into feedback(appointment_id, customer_id, therapist_id, branch_id, rating, comment)
  values (a.id, a.customer_id, a.therapist_id, a.branch_id, p_rating, nullif(trim(p_comment), ''))
  on conflict (appointment_id) do update set rating = excluded.rating, comment = excluded.comment, created_at = now();
  select * into t from therapists where id = a.therapist_id;
  select * into c from customers where id = a.customer_id;
  if p_rating <= 2 then
    perform _notify_managers(a.branch_id, 'feedback_low', 'Low rating: ' || p_rating || ' star' || case when p_rating = 1 then '' else 's' end,
      c.full_name || ' · ' || t.display_name || coalesce(' · "' || left(nullif(trim(p_comment), ''), 80) || '"', ''), '/customers?tab=feedback');
  else
    perform _notify(t.profile_id, 'feedback', 'New rating: ' || p_rating || ' stars', coalesce(left(nullif(trim(p_comment), ''), 100), 'From a recent guest'), '/t/profile');
  end if;
end $$;

create function public.reply_feedback(p_id uuid, p_reply text) returns void
language plpgsql security definer set search_path = public as $$
declare f feedback;
begin
  select * into f from feedback where id = p_id;
  if not found then perform _fail('Feedback not found'); end if;
  if not can_manage_branch(f.branch_id) then perform _fail('Only the manager of this branch or the owner can reply'); end if;
  if nullif(trim(p_reply), '') is null then perform _fail('Write a reply'); end if;
  update feedback set reply = trim(p_reply), replied_by = auth.uid(), replied_at = now() where id = f.id;
  perform _notify((select profile_id from customers where id = f.customer_id), 'feedback_reply', 'The spa replied to your feedback',
                  left(trim(p_reply), 120), '/c/bookings');
end $$;

create function public.list_feedback(p_branch_id uuid default null, p_limit integer default 100)
returns table (id uuid, created_at timestamptz, rating smallint, comment text, reply text, replied_at timestamptz,
               customer_name text, therapist_id uuid, therapist_name text, service_name text, branch_name text, appointment_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role();
begin
  if v_role is null or v_role = 'customer' then perform _fail('Not allowed'); end if;
  if v_role in ('manager','receptionist') then p_branch_id := app_branch(); end if;
  return query
  select f.id, f.created_at, f.rating, f.comment, f.reply, f.replied_at,
         case when v_role = 'therapist' then split_part(c.full_name, ' ', 1) else c.full_name end,
         f.therapist_id, t.display_name, s.name, b.name, a.starts_at
  from feedback f join customers c on c.id = f.customer_id join therapists t on t.id = f.therapist_id
  join appointments a on a.id = f.appointment_id join services s on s.id = a.service_id join branches b on b.id = f.branch_id
  where (v_role = 'therapist' and f.therapist_id = app_therapist_id())
     or (v_role <> 'therapist' and (p_branch_id is null or f.branch_id = p_branch_id))
  order by f.created_at desc
  limit least(coalesce(p_limit, 100), 500);
end $$;

create function public.rating_summary(p_branch_id uuid default null)
returns table (therapist_id uuid, therapist_name text, ratings integer, average numeric, last_30_average numeric)
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role();
begin
  if v_role is null or v_role = 'customer' then perform _fail('Not allowed'); end if;
  if v_role in ('manager','receptionist','therapist') then p_branch_id := app_branch(); end if;
  return query
  select t.id, t.display_name, count(f.id)::integer, round(avg(f.rating), 2),
         round(avg(f.rating) filter (where f.created_at > now() - interval '30 days'), 2)
  from therapists t left join feedback f on f.therapist_id = t.id
  where t.is_active and (p_branch_id is null or t.branch_id = p_branch_id)
    and (v_role <> 'therapist' or t.id = app_therapist_id())
  group by t.id, t.display_name
  order by 4 desc nulls last, 1;
end $$;

-- =========================== WAITING LIST ===========================
create function public.join_waitlist(
  p_branch_id uuid, p_service_id uuid, p_date date, p_from time default null, p_to time default null,
  p_therapist_id uuid default null, p_note text default null, p_customer_id uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare v_role text := app_role(); v_id uuid; c customers; s services;
begin
  if v_role = 'customer' then p_customer_id := app_customer_id();
  elsif v_role in ('owner','manager','receptionist') then
    if not can_work_branch(p_branch_id) then perform _fail('You can only add to your own branch'); end if;
  else perform _fail('Not allowed'); end if;
  select * into c from customers where id = p_customer_id;
  if not found then perform _fail('Choose the customer'); end if;
  select * into s from services where id = p_service_id and is_active;
  if not found then perform _fail('That service is not available'); end if;
  if p_date < _branch_today(p_branch_id) then perform _fail('Choose today or a later day'); end if;
  if p_from is not null and p_to is not null and p_to <= p_from then perform _fail('The end of the time window must be after the start'); end if;
  if exists (select 1 from waitlist where customer_id = c.id and service_id = s.id and wanted_date = p_date and status in ('waiting','offered')) then
    perform _fail('Already on the waiting list for that day');
  end if;
  insert into waitlist(branch_id, customer_id, service_id, therapist_id, wanted_date, time_from, time_to, note, created_by)
  values (p_branch_id, c.id, s.id, p_therapist_id, p_date, p_from, p_to, nullif(trim(p_note), ''), auth.uid()) returning id into v_id;
  perform _notify_front_desk(p_branch_id, 'waitlist', 'Waiting list: ' || c.full_name, s.name || ' · ' || to_char(p_date, 'Dy DD Mon'), '/customers?tab=waitlist');
  return v_id;
end $$;

create function public.set_waitlist_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare w waitlist;
begin
  select * into w from waitlist where id = p_id for update;
  if not found then perform _fail('Not found'); end if;
  if not (can_work_branch(w.branch_id) or (w.customer_id = app_customer_id() and p_status = 'cancelled')) then perform _fail('Not allowed'); end if;
  if p_status not in ('waiting','offered','booked','cancelled') then perform _fail('Unknown status'); end if;
  update waitlist set status = p_status where id = w.id;
end $$;

create function public.list_waitlist(p_branch_id uuid default null)
returns table (id uuid, branch_id uuid, customer_id uuid, customer_name text, customer_phone text, service_id uuid, service_name text,
               therapist_id uuid, therapist_name text, wanted_date date, time_from time, time_to time, note text, status text,
               notified_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare v_role text := app_role();
begin
  if v_role = 'customer' then
    return query select w.id, w.branch_id, w.customer_id, c.full_name, null::text, w.service_id, s.name, w.therapist_id, t.display_name,
      w.wanted_date, w.time_from, w.time_to, w.note, w.status, w.notified_at, w.created_at
    from waitlist w join customers c on c.id = w.customer_id join services s on s.id = w.service_id left join therapists t on t.id = w.therapist_id
    where w.customer_id = app_customer_id() and w.wanted_date >= current_date - 1 order by w.wanted_date;
    return;
  end if;
  if v_role not in ('owner','manager','receptionist') or v_role is null then perform _fail('Not allowed'); end if;
  if v_role <> 'owner' then p_branch_id := app_branch(); end if;
  return query select w.id, w.branch_id, w.customer_id, c.full_name, c.phone, w.service_id, s.name, w.therapist_id, t.display_name,
      w.wanted_date, w.time_from, w.time_to, w.note, w.status, w.notified_at, w.created_at
    from waitlist w join customers c on c.id = w.customer_id join services s on s.id = w.service_id left join therapists t on t.id = w.therapist_id
    join branches b on b.id = w.branch_id
    where (p_branch_id is null or w.branch_id = p_branch_id)
      and w.wanted_date >= (now() at time zone b.timezone)::date
    order by (w.status in ('waiting','offered')) desc, w.wanted_date, w.created_at;
end $$;

-- When a booking is cancelled, tell guests waiting for that day (and the front desk)
create function public._waitlist_on_cancel() returns trigger
language plpgsql security definer set search_path = public as $$
declare b branches; w record; v_d date; v_t time;
begin
  if new.status <> 'cancelled' or old.status = 'cancelled' or new.starts_at < now() then return new; end if;
  select * into b from branches where id = new.branch_id;
  v_d := (new.starts_at at time zone b.timezone)::date;
  v_t := (new.starts_at at time zone b.timezone)::time;
  for w in select wl.*, c.profile_id, c.full_name, s.name as service_name from waitlist wl
           join customers c on c.id = wl.customer_id join services s on s.id = wl.service_id
           where wl.branch_id = new.branch_id and wl.wanted_date = v_d and wl.status = 'waiting'
             and wl.customer_id <> new.customer_id
             and (wl.therapist_id is null or wl.therapist_id = new.therapist_id)
             and (wl.time_from is null or v_t >= wl.time_from) and (wl.time_to is null or v_t < wl.time_to) loop
    update waitlist set status = 'offered', notified_at = now() where id = w.id;
    perform _notify(w.profile_id, 'waitlist_open', 'A time just opened up',
      w.service_name || ' · ' || to_char(new.starts_at at time zone b.timezone, 'Dy DD Mon, HH24:MI') || '. Book now before it goes.', '/c/book?service=' || w.service_id);
    perform _notify_front_desk(new.branch_id, 'waitlist_open', 'Slot free for ' || w.full_name,
      w.service_name || ' · ' || to_char(new.starts_at at time zone b.timezone, 'Dy DD Mon, HH24:MI') || ' (waiting list)', '/customers?tab=waitlist');
  end loop;
  return new;
end $$;
create trigger appointments_waitlist after update of status on public.appointments
  for each row when (new.status = 'cancelled' and old.status is distinct from 'cancelled')
  execute function public._waitlist_on_cancel();

-- =========================== GROUP BOOKINGS ===========================
-- Several guests, same treatment, same start time: each gets a free therapist and room.
-- All or nothing. They share a group, so they are billed on one invoice.
create function public.book_group(
  p_branch_id uuid, p_service_id uuid, p_starts_at timestamptz, p_customer_ids uuid[],
  p_source text default 'reception', p_notes text default null
) returns jsonb language plpgsql security definer set search_path = public as $$
declare s services; v_group uuid := gen_random_uuid(); v_cid uuid; r jsonb; v_out jsonb := '[]'::jsonb; i integer := 0;
begin
  if coalesce(app_role(), '') not in ('owner','manager','receptionist') then perform _fail('Front-desk staff only'); end if;
  select * into s from services where id = p_service_id and is_active;
  if not found then perform _fail('That service is not available'); end if;
  if s.therapists_required > 1 then perform _fail('Choose a single-guest treatment for a group'); end if;
  if coalesce(array_length(p_customer_ids, 1), 0) < 2 then perform _fail('A group needs at least 2 guests'); end if;
  if array_length(p_customer_ids, 1) > 8 then perform _fail('A group can have up to 8 guests'); end if;
  if (select count(distinct x) from unnest(p_customer_ids) x) <> array_length(p_customer_ids, 1) then perform _fail('Each guest can only be added once'); end if;
  foreach v_cid in array p_customer_ids loop
    i := i + 1;
    begin
      r := book_appointment(p_branch_id, v_cid, p_service_id, p_starts_at, null, null, p_source, p_notes);
    exception when sqlstate 'P0001' then
      perform _fail(format('Guest %s of %s: %s. Nobody was booked.', i, array_length(p_customer_ids, 1), sqlerrm));
    end;
    update appointments set group_id = v_group where id = (r->>'id')::uuid;
    v_out := v_out || jsonb_build_array(r);
  end loop;
  perform _audit('appointment.book_group', 'appointment_group', v_group::text, p_branch_id,
                 jsonb_build_object('guests', array_length(p_customer_ids, 1), 'service', s.name, 'starts_at', p_starts_at));
  return jsonb_build_object('group_id', v_group, 'bookings', v_out);
end $$;

-- realtime (Supabase only)
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['feedback','waitlist'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
