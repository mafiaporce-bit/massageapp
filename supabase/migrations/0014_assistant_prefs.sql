-- =====================================================================
-- Spa Manager · 0014 · Notification preferences and the Spa Assistant
-- =====================================================================

-- ---------- notification preferences ----------
create table public.notification_prefs (
  profile_id  uuid primary key references public.profiles(id) on delete cascade,
  muted       text[] not null default '{}',      -- notification kinds this person does not want
  email       boolean not null default false,    -- stored for when an email / SMS / WhatsApp service is connected
  sms         boolean not null default false,
  whatsapp    boolean not null default false,
  updated_at  timestamptz not null default now()
);
alter table public.notification_prefs enable row level security;
revoke all on public.notification_prefs from anon, authenticated;
grant select on public.notification_prefs to authenticated;
create policy prefs_read on public.notification_prefs for select to authenticated using (profile_id = (select auth.uid()));

create function public.save_notification_prefs(p_muted text[], p_email boolean default false, p_sms boolean default false, p_whatsapp boolean default false)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then perform _fail('Please sign in'); end if;
  insert into notification_prefs(profile_id, muted, email, sms, whatsapp, updated_at)
  values (auth.uid(), coalesce(p_muted, '{}'), coalesce(p_email, false), coalesce(p_sms, false), coalesce(p_whatsapp, false), now())
  on conflict (profile_id) do update set muted = excluded.muted, email = excluded.email, sms = excluded.sms,
    whatsapp = excluded.whatsapp, updated_at = now();
end $$;

-- The notification senders now respect what each person turned off
create or replace function public._notify(p_user uuid, p_kind text, p_title text, p_body text, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select p_user, p_kind, p_title, p_body, p_link where p_user is not null
    and not exists (select 1 from notification_prefs np where np.profile_id = p_user and p_kind = any(np.muted))
$$;
create or replace function public._notify_managers(p_branch uuid, p_kind text, p_title text, p_body text, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select p.id, p_kind, p_title, p_body, p_link
  from profiles p
  where p.is_active and ((p.role = 'manager' and p.branch_id = p_branch) or p.role = 'owner')
    and not exists (select 1 from notification_prefs np where np.profile_id = p.id and p_kind = any(np.muted))
$$;
create or replace function public._notify_front_desk(p_branch uuid, p_kind text, p_title text, p_body text, p_link text default null)
returns void language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select p.id, p_kind, p_title, p_body, p_link from profiles p
  where p.is_active and (p.role = 'owner' or (p.role in ('manager','receptionist') and p.branch_id = p_branch))
    and not exists (select 1 from notification_prefs np where np.profile_id = p.id and p_kind = any(np.muted))
$$;

-- ---------- Spa Assistant ----------
-- Answers everyday questions from the real records, using the same functions and
-- permission checks as the screens: nobody can learn more here than they could see there.
-- It matches plain-English questions to known topics (no outside AI service is used).
create function public.assistant_answer(p_question text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  q text := lower(coalesce(p_question, ''));
  v_role text := app_role(); v_branch uuid := app_branch(); v_tid uuid := app_therapist_id(); v_cid uuid := app_customer_id();
  b branches; v_today date; v_from date; v_to date; v_label text; t jsonb; j jsonb; r record; v_items jsonb := '[]'::jsonb;
  v_cur text := coalesce((select value #>> '{}' from settings where key = 'currency'), 'AED');
  v_ans text; v_link text; v_n integer; v_staff boolean;
begin
  if v_role is null then perform _fail('Please sign in'); end if;
  v_staff := v_role in ('owner','manager','receptionist');
  select * into b from branches where id = coalesce(v_branch, (select home_branch_id from customers where id = v_cid),
                                                   (select id from branches where is_active order by name limit 1));
  v_today := (now() at time zone coalesce(b.timezone, 'Asia/Dubai'))::date;

  -- the period the question talks about
  if q ~ 'yesterday' then v_from := v_today - 1; v_to := v_today - 1; v_label := 'yesterday';
  elsif q ~ 'last month' then v_from := (date_trunc('month', v_today) - interval '1 month')::date; v_to := (date_trunc('month', v_today) - interval '1 day')::date; v_label := 'last month';
  elsif q ~ '(this|the) month|month' then v_from := date_trunc('month', v_today)::date; v_to := v_today; v_label := 'this month';
  elsif q ~ 'last week' then v_from := v_today - 13; v_to := v_today - 7; v_label := 'the week before';
  elsif q ~ 'week|7 days' then v_from := v_today - 6; v_to := v_today; v_label := 'the last 7 days';
  elsif q ~ 'year' then v_from := date_trunc('year', v_today)::date; v_to := v_today; v_label := 'this year';
  elsif q ~ 'tomorrow' then v_from := v_today + 1; v_to := v_today + 1; v_label := 'tomorrow';
  else v_from := v_today; v_to := v_today; v_label := 'today';
  end if;

  -- ===== staff questions =====
  if v_staff then
    if q ~ '(sales|revenue|takings|income|money|earn|sold|profit)' and q !~ 'top|best|which|who' then
      if v_role = 'receptionist' then
        j := cash_summary(v_branch, v_today);
        v_ans := format('Sales today at %s: %s %s from %s paid invoices (tips %s %s).', b.name, v_cur, _num((j->>'sales')::numeric),
                        j->>'invoices_paid', v_cur, _num((j->>'tips')::numeric));
        v_link := '/billing';
      else
        t := _revenue_totals(v_from, v_to, case when v_role = 'manager' then v_branch end);
        v_ans := format('Net sales %s: %s %s from %s invoices (average %s %s). Revenue before VAT %s %s, estimated gross profit %s %s.',
                        v_label, v_cur, _num((t->>'sales')::numeric), t->>'invoices', v_cur, _num((t->>'avg_ticket')::numeric),
                        v_cur, _num((t->>'revenue')::numeric), v_cur, _num((t->>'profit')::numeric));
        v_link := '/revenue';
      end if;
      return jsonb_build_object('answer', v_ans, 'link', v_link);
    end if;

    if q ~ '(free|available|who.*(working|in)|busy|status)' and q !~ 'room' then
      for r in select x->>'display_name' as name, x->>'status' as status, x->>'next_available_at' as nxt
               from jsonb_array_elements(therapist_status_board(case when v_role = 'owner' then b.id end)) x loop
        v_items := v_items || jsonb_build_object('label', r.name, 'value', initcap(replace(r.status, '_', ' ')));
      end loop;
      select count(*) into v_n from jsonb_array_elements(v_items) x where x->>'value' = 'Available';
      return jsonb_build_object('answer', format('%s therapist%s available right now at %s.', v_n, case when v_n = 1 then ' is' else 's are' end, b.name),
                                'items', v_items, 'link', '/live');
    end if;

    if q ~ '(low stock|reorder|running out|run out|running low|\mlow\M|stock|supplies|order)' then
      for r in select f.name, f.quantity, f.unit, f.runs_out_on, f.min_level from stock_forecast(b.id) f
               where f.quantity <= f.min_level or (f.runs_out_on is not null and f.runs_out_on <= v_today + 14)
               order by f.runs_out_on nulls last limit 10 loop
        v_items := v_items || jsonb_build_object('label', r.name,
          'value', _num(r.quantity) || ' ' || r.unit || coalesce(' · runs out about ' || to_char(r.runs_out_on, 'DD Mon'), '') ||
                   case when r.quantity <= r.min_level then ' · below minimum' else '' end);
      end loop;
      return jsonb_build_object('answer', case when jsonb_array_length(v_items) = 0 then 'Nothing is low or running out in the next two weeks.'
                                else format('%s item%s need attention at %s:', jsonb_array_length(v_items), case when jsonb_array_length(v_items) = 1 then '' else 's' end, b.name) end,
                                'items', v_items, 'link', '/inventory?filter=low');
    end if;

    if q ~ '(bill|unpaid|not paid|open invoice|invoice)' then
      select count(*) into v_n from unbilled_appointments(b.id, v_today);
      return jsonb_build_object('answer', format('%s treatment%s ready to bill and %s open invoice%s at %s.', v_n, case when v_n = 1 then ' is' else 's are' end,
                                (select count(*) from invoices i where i.branch_id = b.id and i.status = 'open'),
                                case when (select count(*) from invoices i where i.branch_id = b.id and i.status = 'open') = 1 then '' else 's' end, b.name),
                                'link', '/billing');
    end if;

    if q ~ '(leave|off today|day off|who.*off|holiday|absent)' then
      for r in select p.full_name, lt.name as lt, lr.start_date, lr.end_date, lr.status from leave_requests lr
               join profiles p on p.id = lr.profile_id join leave_types lt on lt.id = lr.leave_type_id
               where (v_role = 'owner' or lr.branch_id = v_branch) and lr.branch_id = b.id
                 and ((lr.status = 'approved' and lr.end_date >= v_today and lr.start_date <= v_today + 7) or lr.status = 'pending')
               order by lr.status, lr.start_date limit 12 loop
        v_items := v_items || jsonb_build_object('label', r.full_name, 'value', r.lt || ' · ' || to_char(r.start_date, 'DD Mon') ||
                   case when r.end_date <> r.start_date then '–' || to_char(r.end_date, 'DD Mon') else '' end || case when r.status = 'pending' then ' · waiting for decision' else '' end);
      end loop;
      return jsonb_build_object('answer', case when jsonb_array_length(v_items) = 0 then 'Nobody is on leave in the next 7 days and nothing is waiting for a decision.'
                                else 'Leave in the next 7 days and requests waiting:' end, 'items', v_items,
                                'link', case when v_role in ('owner','manager') then '/leave' else '/my-leave' end);
    end if;

    if q ~ '(top|best|most).*(therapist|staff)|(therapist|staff).*(top|best|most)|rating' then
      if v_role = 'receptionist' then
        for r in select * from rating_summary(v_branch) where ratings > 0 limit 5 loop
          v_items := v_items || jsonb_build_object('label', r.therapist_name, 'value', r.average || ' stars · ' || r.ratings || ' ratings');
        end loop;
        return jsonb_build_object('answer', 'Guest ratings at your branch:', 'items', v_items);
      end if;
      j := revenue_overview(v_from, v_to, case when v_role = 'owner' then null else v_branch end);
      for r in select x->>'name' as name, (x->>'sales')::numeric as sales, x->>'services' as n from jsonb_array_elements(j->'by_therapist') x limit 5 loop
        v_items := v_items || jsonb_build_object('label', r.name, 'value', v_cur || ' ' || _num(r.sales) || ' · ' || r.n || ' treatments');
      end loop;
      return jsonb_build_object('answer', 'Top therapists by sales ' || v_label || ':', 'items', v_items, 'link', '/revenue');
    end if;

    if q ~ '(popular|best sell|top|most).*(treatment|service|massage)|(treatment|service|massage).*(popular|best|top|most)' and v_role in ('owner','manager') then
      j := revenue_overview(v_from, v_to, case when v_role = 'owner' then null else v_branch end);
      for r in select x->>'name' as name, (x->>'sales')::numeric as sales, x->>'n' as n from jsonb_array_elements(j->'by_service') x limit 5 loop
        v_items := v_items || jsonb_build_object('label', r.name, 'value', r.n || ' sold · ' || v_cur || ' ' || _num(r.sales));
      end loop;
      return jsonb_build_object('answer', 'Best-selling treatments ' || v_label || ':', 'items', v_items, 'link', '/revenue');
    end if;

    if q ~ '(no.?show|cancel)' then
      select count(*) filter (where a.status = 'no_show') as ns, count(*) filter (where a.status = 'cancelled') as cn, count(*) as tot
      into r from appointments a join branches x on x.id = a.branch_id
      where (a.starts_at at time zone x.timezone)::date between case when v_label = 'today' then date_trunc('month', v_today)::date else v_from end and v_to
        and (v_role = 'owner' or a.branch_id = v_branch);
      return jsonb_build_object('answer', format('%s: %s no-shows and %s cancellations out of %s bookings.',
        initcap(case when v_label = 'today' then 'this month' else v_label end), r.ns, r.cn, r.tot), 'link', '/reports?r=appointments');
    end if;

    if q ~ '(booking|appointment|busy|how many|schedule|coming)' then
      for r in select a.starts_at, c.full_name, s.name as service, t.display_name, a.status from appointments a
               join customers c on c.id = a.customer_id join services s on s.id = a.service_id join therapists t on t.id = a.therapist_id
               join branches x on x.id = a.branch_id
               where a.branch_id = b.id and (a.starts_at at time zone x.timezone)::date between v_from and v_to
                 and a.status in ('confirmed','checked_in','in_progress') and a.ends_at > now()
               order by a.starts_at limit 8 loop
        v_items := v_items || jsonb_build_object('label', to_char(r.starts_at at time zone b.timezone, 'HH24:MI') || ' ' || r.full_name,
                                                 'value', r.service || ' · ' || r.display_name);
      end loop;
      select count(*) into v_n from appointments a where a.branch_id = b.id and a.status not in ('cancelled','no_show')
        and (a.starts_at at time zone b.timezone)::date between v_from and v_to;
      return jsonb_build_object('answer', format('%s booking%s %s at %s.%s', v_n, case when v_n = 1 then '' else 's' end, v_label, b.name,
                                case when jsonb_array_length(v_items) > 0 then ' Coming up:' else '' end),
                                'items', v_items, 'link', '/appointments?view=day&date=' || v_from);
    end if;

    if q ~ '(customer|guest|client|find|who is) ' then
      for r in select c.id, c.full_name, c.phone, c.loyalty_points,
                      (select count(*) from appointments a where a.customer_id = c.id and a.status = 'completed') as visits,
                      (select max(a.starts_at) from appointments a where a.customer_id = c.id and a.status = 'completed') as last_visit
               from customers c
               where length(regexp_replace(q, '^.*(customer|guest|client|find|who is) ', '')) >= 2
                 and c.full_name ilike '%' || trim(regexp_replace(regexp_replace(q, '^.*(customer|guest|client|find|who is) ', ''), '[?.!]', '', 'g')) || '%'
               order by c.full_name limit 5 loop
        v_items := v_items || jsonb_build_object('label', r.full_name, 'value',
          coalesce(r.phone, 'no phone') || ' · ' || r.visits || ' visits' || coalesce(' · last ' || to_char(r.last_visit at time zone b.timezone, 'DD Mon YYYY'), '') ||
          ' · ' || r.loyalty_points || ' points');
      end loop;
      return jsonb_build_object('answer', case when jsonb_array_length(v_items) = 0 then 'I could not find that customer. Try part of their name.' else 'Customers I found:' end,
                                'items', v_items, 'link', '/customers');
    end if;
  end if;

  -- ===== therapist questions =====
  if v_role = 'therapist' then
    if q ~ '(earn|commission|salary|money|pay|tip)' then
      j := _therapist_month(v_tid, v_today);
      return jsonb_build_object('answer', format('This month so far: %s %s in total (commission %s, tips %s, bonus %s, salary %s) from %s treatments.',
        v_cur, _num((j->>'total')::numeric), _num((j->>'service_commission')::numeric + (j->>'product_commission')::numeric),
        _num((j->>'tips')::numeric), _num((j->>'tier_bonus')::numeric), _num((j->>'base_salary')::numeric), j->>'sessions'), 'link', '/t/earnings');
    end if;
    if q ~ '(rating|review|feedback|star)' then
      select * into r from rating_summary(null) limit 1;
      return jsonb_build_object('answer', case when coalesce(r.ratings, 0) = 0 then 'No ratings yet.'
        else format('Your average is %s stars from %s ratings%s.', r.average, r.ratings, coalesce(' (last 30 days: ' || r.last_30_average || ')', '')) end);
    end if;
    if q ~ '(leave|holiday|balance|days off)' then
      for r in select x->>'name' as name, x->>'remaining' as rem from jsonb_array_elements(my_leave_balances(null)) x loop
        v_items := v_items || jsonb_build_object('label', r.name, 'value', coalesce(r.rem, '—') || ' days left');
      end loop;
      return jsonb_build_object('answer', 'Your leave balances this year:', 'items', v_items, 'link', '/t/leaves');
    end if;
    if q ~ '(shift|work|hours|schedule|tomorrow|today|next|appointment|booking|session)' then
      select * into r from _shift(v_tid, v_from);
      v_ans := case when r.start_time is null then initcap(v_label) || ' is a day off.'
                    else format('%s you work %s to %s%s.', initcap(v_label), to_char(r.start_time, 'HH24:MI'), to_char(r.end_time, 'HH24:MI'),
                                coalesce(', break ' || to_char(r.break_start, 'HH24:MI') || '–' || to_char(r.break_end, 'HH24:MI'), '')) end;
      for r in select a.starts_at, c.full_name, s.name as service from appointments a join customers c on c.id = a.customer_id
               join services s on s.id = a.service_id
               where a.therapist_id = v_tid and a.status in ('confirmed','checked_in','in_progress') and a.ends_at > now()
                 and (a.starts_at at time zone b.timezone)::date between v_from and v_to order by a.starts_at limit 8 loop
        v_items := v_items || jsonb_build_object('label', to_char(r.starts_at at time zone b.timezone, 'HH24:MI') || ' ' || split_part(r.full_name, ' ', 1), 'value', r.service);
      end loop;
      return jsonb_build_object('answer', v_ans || case when jsonb_array_length(v_items) > 0 then ' Your sessions:' else ' No sessions booked.' end,
                                'items', v_items, 'link', '/t/schedule');
    end if;
  end if;

  -- ===== customer questions =====
  if v_role = 'customer' then
    if q ~ '(point|wallet|membership|package|voucher)' then
      j := customer_wallet(null);
      return jsonb_build_object('answer', format('You have %s points (worth %s %s).%s', j->>'points', v_cur,
        _num((j->>'points')::numeric * (j->>'point_value')::numeric),
        coalesce((select ' You are a ' || (m->>'name') || ' member until ' || to_char((m->>'ends_on')::date, 'DD Mon YYYY') || '.'
                  from jsonb_array_elements(j->'memberships') m where m->>'status' = 'active' limit 1), '')), 'link', '/c/wallet');
    end if;
    if q ~ '(next|my booking|appointment|when)' then
      select a.starts_at, s.name, t.display_name, x.name as branch, x.timezone into r from appointments a join services s on s.id = a.service_id
      join therapists t on t.id = a.therapist_id join branches x on x.id = a.branch_id
      where a.customer_id = v_cid and a.status in ('confirmed','checked_in') and a.ends_at > now() order by a.starts_at limit 1;
      return jsonb_build_object('answer', case when r.starts_at is null then 'You have no upcoming booking. Would you like to book a treatment?'
        else format('Your next visit: %s with %s, %s at %s.', r.name, r.display_name, to_char(r.starts_at at time zone r.timezone, 'FMDay DD Mon, HH24:MI'), r.branch) end,
        'link', case when r.starts_at is null then '/c/book' else '/c/bookings' end);
    end if;
    if q ~ '(cancel|reschedul|change)' then
      return jsonb_build_object('answer', format('You can cancel or move a booking yourself up to %s hours before it starts, under Bookings. After that, please call the spa.',
        _setting_int('cancellation_hours', 4)), 'link', '/c/bookings');
    end if;
  end if;

  -- ===== everyone =====
  if q ~ '(open|hours|close|time)' then
    for r in select name, open_time, close_time, phone from branches where is_active order by name loop
      v_items := v_items || jsonb_build_object('label', r.name, 'value', to_char(r.open_time, 'HH24:MI') || '–' || to_char(r.close_time, 'HH24:MI') || coalesce(' · ' || r.phone, ''));
    end loop;
    return jsonb_build_object('answer', 'Opening hours:', 'items', v_items);
  end if;
  if q ~ '(price|cost|how much|menu|treatment|massage|service)' then
    for r in select name, price, duration_min from services where is_active
             and (q !~ '(swedish|thai|deep|stone|aroma|foot|reflex|sport|couple|prenatal|head|signature)'
                  or lower(name) ~ substring(q from '(swedish|thai|deep|stone|aroma|foot|reflex|sport|couple|prenatal|head|signature)'))
             order by category, price limit 12 loop
      v_items := v_items || jsonb_build_object('label', r.name, 'value', v_cur || ' ' || _num(r.price));
    end loop;
    return jsonb_build_object('answer', 'Treatments and prices:', 'items', v_items,
                              'link', case when v_role = 'customer' then '/c/book' when v_staff then '/services' end);
  end if;

  return jsonb_build_object('answer', 'Sorry, I did not understand that yet. Try one of these:',
    'suggestions', case v_role
      when 'customer' then to_jsonb(array['When is my next booking?','How many points do I have?','How much is a Thai massage?','What are your opening hours?'])
      when 'therapist' then to_jsonb(array['What are my sessions today?','How much have I earned this month?','My leave balance','My rating'])
      when 'receptionist' then to_jsonb(array['Sales today','Who is free now?','Bookings tomorrow','What is ready to bill?','Find customer Layla','What is running low?'])
      else to_jsonb(array['Sales this month','Top therapists this month','Best-selling treatments this month','Who is free now?','What is running low?','No-shows this month','Who is on leave?']) end);
end $$;
