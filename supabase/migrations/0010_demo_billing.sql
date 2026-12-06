-- =====================================================================
-- Spa Manager · 0010 · Demo billing history
-- Bills finished demo treatments (as front desk would), with tips, some
-- retail, a few discounts, payments by card / cash / transfer, loyalty
-- points and daily cash counts. Only ever touches is_demo rows.
-- Skip this file (with 0005 and seed.sql) for a production install.
-- =====================================================================
-- a steady 0..1 number per invoice, so demo data looks random but is repeatable
create function public._demo_dice(p uuid) returns double precision
language sql immutable as $$ select (abs(hashtext(p::text)) % 10000) / 10000.0 $$;

create function public._demo_bill() returns integer
language plpgsql security definer set search_path = public as $$
declare
  b branches; v_base integer; v_n integer; v_total integer := 0; v_ids uuid[]; v_recep uuid; r record;
  v_earn numeric := _setting_num('loyalty_earn_per', 10);
begin
  -- No temporary tables here: on-device (PGlite) storage syncs files in the
  -- background and short-lived temp files can upset it. Invoice ids are derived
  -- from the booking (md5), and the "dice" per invoice from its id.
  for b in select * from branches where is_demo order by code loop
    select id into v_recep from profiles where is_demo and role = 'receptionist' and branch_id = b.id order by full_name limit 1;

    -- one invoice per finished booking (a couples booking shares one invoice);
    -- the last 45 minutes stay unbilled so the till has something "to bill"
    select count(*) into v_n from (
      select 1 from appointments a
      where a.is_demo and a.branch_id = b.id and a.status = 'completed' and a.completed_at < now() - interval '45 minutes'
        and not exists (select 1 from invoice_lines l where l.appointment_id = a.id and not l.voided)
      group by coalesce(a.group_id, a.id)) x;
    continue when v_n = 0;

    insert into invoice_counters(branch_id) values (b.id) on conflict (branch_id) do nothing;
    update invoice_counters set next_no = next_no + v_n where branch_id = b.id returning next_no - v_n into v_base;

    with g as (
      select md5(coalesce(a.group_id, a.id)::text || ':demo-invoice:' || v_base)::uuid as inv_id,
             min(a.customer_id::text)::uuid as customer_id,
             min(coalesce(a.checked_in_at, a.starts_at)) as opened, max(a.completed_at) + interval '4 minutes' as closed
      from appointments a
      where a.is_demo and a.branch_id = b.id and a.status = 'completed' and a.completed_at < now() - interval '45 minutes'
        and not exists (select 1 from invoice_lines l where l.appointment_id = a.id and not l.voided)
      group by coalesce(a.group_id, a.id)),
    ins as (
      insert into invoices(id, branch_id, invoice_no, customer_id, status, discount_kind, discount_value, discount_reason,
                           created_by, closed_by, created_at, closed_at, is_demo)
      select g.inv_id, b.id, b.code || '-' || lpad((v_base + row_number() over (order by g.closed, g.inv_id) - 1)::text, 6, '0'),
             g.customer_id, 'open',
             case when _demo_dice(g.inv_id) < 0.07 then 'percent' end, case when _demo_dice(g.inv_id) < 0.07 then 10 end,
             case when _demo_dice(g.inv_id) < 0.07 then 'Returning customer' end,
             v_recep, v_recep, g.opened, g.closed, true
      from g
      returning id)
    select array_agg(id) into v_ids from ins;

    insert into invoice_lines(invoice_id, kind, appointment_id, service_id, therapist_id, description, qty, unit_price, created_at)
    select i.id, 'service', a.id, a.service_id, a.therapist_id, s.name, 1, a.price, i.created_at
    from invoices i
    join appointments a on md5(coalesce(a.group_id, a.id)::text || ':demo-invoice:' || v_base)::uuid = i.id and a.status = 'completed'
    join services s on s.id = a.service_id
    where i.id = any(v_ids);

    -- some guests buy a product at the desk, many leave a tip
    insert into invoice_lines(invoice_id, kind, item_id, therapist_id, description, qty, unit_price, created_at)
    select i.id, 'product', it.id, l.therapist_id, it.name, 1, it.sale_price, i.closed_at - interval '2 minutes'
    from invoices i
    join lateral (select x.therapist_id from invoice_lines x where x.invoice_id = i.id limit 1) l on true
    join lateral (select * from inventory_items i2 where i2.is_demo and i2.sale_price is not null
                  order by md5(i.id::text || i2.sku) limit 1) it on true
    where i.id = any(v_ids) and _demo_dice(i.id) between 0.07 and 0.15;

    insert into invoice_lines(invoice_id, kind, therapist_id, description, qty, unit_price, created_at)
    select i.id, 'tip', l.therapist_id, 'Tip for ' || t.display_name, 1,
           (array[20, 25, 30, 50])[1 + floor(_demo_dice(i.id) * 1000)::int % 4], i.closed_at - interval '1 minute'
    from invoices i
    join lateral (select x.therapist_id from invoice_lines x where x.invoice_id = i.id and x.kind = 'service' limit 1) l on true
    join therapists t on t.id = l.therapist_id
    where i.id = any(v_ids) and _demo_dice(i.id) >= 0.70;

    perform _invoices_recalc(v_ids);

    insert into payments(invoice_id, branch_id, kind, method, amount, local_date, created_by, created_at, is_demo)
    select i.id, b.id, 'payment',
           case when _demo_dice(i.id) < 0.55 or _demo_dice(i.id) >= 0.95 then 'card' when _demo_dice(i.id) < 0.90 then 'cash' else 'transfer' end,
           i.total, (i.closed_at at time zone b.timezone)::date, v_recep, i.closed_at, true
    from invoices i where i.id = any(v_ids) and i.total > 0;

    update invoices i set status = 'paid', paid_total = i.total,
           points_earned = case when i.customer_id is not null and v_earn > 0 then floor(greatest(0, i.total - i.tip_total) / v_earn)::int else 0 end
    where i.id = any(v_ids);

    insert into loyalty_transactions(customer_id, invoice_id, points, reason, created_by, created_at)
    select i.customer_id, i.id, i.points_earned, 'Earned on ' || i.invoice_no, v_recep, i.closed_at
    from invoices i where i.id = any(v_ids) and i.points_earned > 0;
    update customers c set loyalty_points = c.loyalty_points + x.p
    from (select i.customer_id, sum(i.points_earned)::int p from invoices i
          where i.id = any(v_ids) and i.points_earned > 0 group by 1) x where c.id = x.customer_id;

    for r in select l.item_id, l.qty, i.invoice_no from invoices i join invoice_lines l on l.invoice_id = i.id and l.kind = 'product'
             where i.id = any(v_ids) loop
      perform _stock_change(r.item_id, b.id, 'issue', -r.qty, 'Sold on ' || r.invoice_no, null, true);
    end loop;

    -- cash counted at the end of each past day (one small difference now and then)
    insert into cash_counts(branch_id, count_date, opening_float, expected, counted, difference, note, counted_by, created_at)
    select b.id, p.local_date, 500, 500 + sum(p.amount),
           500 + sum(p.amount) + case when abs(hashtext(b.code || p.local_date::text)) % 11 = 0 then -10 else 0 end,
           case when abs(hashtext(b.code || p.local_date::text)) % 11 = 0 then -10 else 0 end,
           case when abs(hashtext(b.code || p.local_date::text)) % 11 = 0 then 'Short by 10, probably change given twice' end,
           v_recep, ((p.local_date + 1)::timestamp at time zone b.timezone) - interval '1 hour'
    from payments p
    where p.branch_id = b.id and p.is_demo and p.method = 'cash' and p.local_date < (now() at time zone b.timezone)::date
    group by p.local_date
    on conflict (branch_id, count_date) do nothing;

    v_total := v_total + v_n;
  end loop;
  return v_total;
end $$;

-- Keep the demo alive: bookings for the coming week, then bill what is finished.
create or replace function public.demo_touch() returns integer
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
  perform _demo_bill();
  return v_n;
end $$;
