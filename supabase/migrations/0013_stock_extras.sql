-- =====================================================================
-- Spa Manager · 0013 · Laundry, purchase orders, stock forecast, stock count
-- =====================================================================

-- towels going to and coming back from the laundry are stock movements too
alter table public.inventory_transactions drop constraint inventory_transactions_type_check;
alter table public.inventory_transactions add constraint inventory_transactions_type_check check (type in
  ('receive','issue','adjust','transfer_in','transfer_out','damaged','expired','consumption','laundry_out','laundry_in'));

-- ---------- tables ----------
create table public.laundry_batches (
  id            uuid primary key default gen_random_uuid(),
  branch_id     uuid not null references public.branches(id),
  item_id       uuid not null references public.inventory_items(id),
  sent_qty      numeric(10,2) not null check (sent_qty > 0),
  returned_qty  numeric(10,2),
  damaged_qty   numeric(10,2),
  status        text not null default 'at_laundry' check (status in ('at_laundry','returned')),
  note          text,
  sent_by       uuid references public.profiles(id),
  sent_at       timestamptz not null default now(),
  returned_by   uuid references public.profiles(id),
  returned_at   timestamptz,
  is_demo       boolean not null default false
);
create index laundry_branch_idx on public.laundry_batches(branch_id, status, sent_at desc);

create sequence public.purchase_order_seq start 1001;
create table public.purchase_orders (
  id           uuid primary key default gen_random_uuid(),
  branch_id    uuid not null references public.branches(id),
  po_no        text not null unique,
  supplier_id  uuid references public.suppliers(id),
  status       text not null default 'draft' check (status in ('draft','sent','partial','received','cancelled')),
  expected_on  date,
  note         text,
  total        numeric(12,2) not null default 0,
  created_by   uuid references public.profiles(id),
  created_at   timestamptz not null default now(),
  sent_at      timestamptz,
  received_at  timestamptz,
  is_demo      boolean not null default false
);
create index po_branch_idx on public.purchase_orders(branch_id, created_at desc);

create table public.purchase_order_lines (
  id            uuid primary key default gen_random_uuid(),
  po_id         uuid not null references public.purchase_orders(id) on delete cascade,
  item_id       uuid not null references public.inventory_items(id),
  qty           numeric(12,2) not null check (qty > 0),
  unit_cost     numeric(10,2) not null default 0 check (unit_cost >= 0),
  received_qty  numeric(12,2) not null default 0 check (received_qty >= 0),
  unique (po_id, item_id)
);

alter table public.laundry_batches      enable row level security;
alter table public.purchase_orders      enable row level security;
alter table public.purchase_order_lines enable row level security;
revoke all on public.laundry_batches, public.purchase_orders, public.purchase_order_lines from anon, authenticated;
grant select on public.laundry_batches, public.purchase_orders, public.purchase_order_lines to authenticated;
create policy laundry_read on public.laundry_batches for select to authenticated using (can_work_branch(branch_id));
create policy po_read on public.purchase_orders for select to authenticated using (can_work_branch(branch_id));
create policy po_lines_read on public.purchase_order_lines for select to authenticated using (
  exists (select 1 from purchase_orders p where p.id = po_id and can_work_branch(p.branch_id))
);

-- =========================== LAUNDRY ===========================
-- Reusable linen: clean on the shelf, at the laundry, and used since the last pick-up
create function public.laundry_summary(p_branch_id uuid)
returns table (item_id uuid, name text, unit text, on_shelf numeric, at_laundry numeric, used_since_last numeric, last_sent_at timestamptz, min_level numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_work_branch(p_branch_id) then perform _fail('Front-desk staff of this branch only'); end if;
  return query
  select i.id, i.name, i.unit, coalesce(st.quantity, 0), coalesce(lb.out, 0),
         coalesce((select sum(ss.quantity) from appointments a join service_supplies ss on ss.service_id = a.service_id and ss.item_id = i.id
                   where a.branch_id = p_branch_id and a.status = 'completed'
                     and a.completed_at > coalesce(lb.last_sent, now() - interval '1 day')), 0),
         lb.last_sent, coalesce(st.min_level, 0)
  from inventory_items i
  left join inventory_stock st on st.item_id = i.id and st.branch_id = p_branch_id
  left join lateral (select sum(sent_qty) filter (where status = 'at_laundry') as out, max(sent_at) as last_sent
                     from laundry_batches x where x.item_id = i.id and x.branch_id = p_branch_id) lb on true
  where i.is_active and i.is_reusable and i.category = 'Towels and linens'
  order by i.name;
end $$;

create function public.send_to_laundry(p_branch_id uuid, p_item_id uuid, p_qty numeric, p_note text default null) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid; i inventory_items;
begin
  if not can_work_branch(p_branch_id) then perform _fail('Front-desk staff of this branch only'); end if;
  select * into i from inventory_items where id = p_item_id;
  if not found or not i.is_reusable then perform _fail('Only reusable linen goes to the laundry'); end if;
  if coalesce(p_qty, 0) <= 0 then perform _fail('Enter how many'); end if;
  perform _stock_change(p_item_id, p_branch_id, 'laundry_out', -p_qty, 'Sent to laundry');
  insert into laundry_batches(branch_id, item_id, sent_qty, note, sent_by) values (p_branch_id, p_item_id, p_qty, nullif(trim(p_note), ''), auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create function public.receive_laundry(p_batch_id uuid, p_returned numeric, p_damaged numeric default 0, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lb laundry_batches; i inventory_items; v_missing numeric;
begin
  select * into lb from laundry_batches where id = p_batch_id for update;
  if not found then perform _fail('Batch not found'); end if;
  if not can_work_branch(lb.branch_id) then perform _fail('Front-desk staff of this branch only'); end if;
  if lb.status <> 'at_laundry' then perform _fail('This batch is already back'); end if;
  p_damaged := coalesce(p_damaged, 0);
  if coalesce(p_returned, -1) < 0 or p_damaged < 0 or p_returned + p_damaged > lb.sent_qty then
    perform _fail(format('Clean + damaged can be at most %s', _num(lb.sent_qty)));
  end if;
  v_missing := lb.sent_qty - p_returned - p_damaged;
  if (v_missing > 0 or p_damaged > 0) and nullif(trim(p_note), '') is null then perform _fail('Some are damaged or missing. Please add a note.'); end if;
  if p_returned > 0 then perform _stock_change(lb.item_id, lb.branch_id, 'laundry_in', p_returned, 'Back from laundry'); end if;
  update laundry_batches set status = 'returned', returned_qty = p_returned, damaged_qty = p_damaged, returned_at = now(), returned_by = auth.uid(),
         note = concat_ws(' · ', note, nullif(trim(p_note), '')) where id = lb.id;
  if v_missing > 0 or p_damaged > 0 then
    select * into i from inventory_items where id = lb.item_id;
    perform _notify_managers(lb.branch_id, 'laundry', 'Laundry: ' || i.name || ' short',
      format('Sent %s, back %s, damaged %s, missing %s.', _num(lb.sent_qty), _num(p_returned), _num(p_damaged), _num(v_missing)), '/inventory?tab=laundry');
  end if;
  return jsonb_build_object('missing', v_missing, 'damaged', p_damaged);
end $$;

-- =========================== PURCHASE ORDERS ===========================
-- What to order: items at or below their minimum, up to the maximum (or twice the minimum)
create function public.po_suggestions(p_branch_id uuid)
returns table (item_id uuid, name text, unit text, supplier_id uuid, supplier_name text, quantity numeric, min_level numeric,
               max_level numeric, suggested numeric, unit_cost numeric, on_order numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_manage_branch(p_branch_id) then perform _fail('Only the manager of this branch or the owner can order'); end if;
  return query
  select i.id, i.name, i.unit, i.supplier_id, s.name, st.quantity, st.min_level, st.max_level,
         greatest(0, coalesce(st.max_level, st.min_level * 2) - st.quantity - coalesce(oo.q, 0)), i.cost_per_unit, coalesce(oo.q, 0)
  from inventory_stock st join inventory_items i on i.id = st.item_id left join suppliers s on s.id = i.supplier_id
  left join lateral (select sum(l.qty - l.received_qty) q from purchase_order_lines l join purchase_orders p on p.id = l.po_id
                     where l.item_id = i.id and p.branch_id = p_branch_id and p.status in ('draft','sent','partial')) oo on true
  where st.branch_id = p_branch_id and i.is_active and st.quantity <= st.min_level and st.min_level > 0
  order by s.name nulls last, i.name;
end $$;

-- Create (p_id null) or update a draft order. p_lines: [{item_id, qty, unit_cost}]
create function public.save_purchase_order(p_id uuid, p_branch_id uuid, p_supplier_id uuid, p_expected_on date, p_note text, p_lines jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare po purchase_orders; l jsonb; b branches;
begin
  if p_id is not null then
    select * into po from purchase_orders where id = p_id for update;
    if not found then perform _fail('Order not found'); end if;
    if po.status <> 'draft' then perform _fail('Only a draft order can be changed'); end if;
    p_branch_id := po.branch_id;
  end if;
  if not can_manage_branch(p_branch_id) then perform _fail('Only the manager of this branch or the owner can order'); end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then perform _fail('Add at least one item'); end if;
  select * into b from branches where id = p_branch_id;
  if p_id is null then
    insert into purchase_orders(branch_id, po_no, supplier_id, expected_on, note, created_by)
    values (p_branch_id, b.code || '-PO-' || nextval('purchase_order_seq'), p_supplier_id, p_expected_on, nullif(trim(p_note), ''), auth.uid())
    returning * into po;
  else
    update purchase_orders set supplier_id = p_supplier_id, expected_on = p_expected_on, note = nullif(trim(p_note), '') where id = po.id;
    delete from purchase_order_lines where po_id = po.id;
  end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce((l->>'qty')::numeric, 0) <= 0 then perform _fail('Every line needs a quantity above zero'); end if;
    insert into purchase_order_lines(po_id, item_id, qty, unit_cost)
    values (po.id, (l->>'item_id')::uuid, (l->>'qty')::numeric, coalesce((l->>'unit_cost')::numeric, 0))
    on conflict (po_id, item_id) do update set qty = purchase_order_lines.qty + excluded.qty;
  end loop;
  update purchase_orders set total = (select coalesce(round(sum(qty * unit_cost), 2), 0) from purchase_order_lines where po_id = po.id) where id = po.id;
  perform _audit('po.save', 'purchase_order', po.id::text, p_branch_id, jsonb_build_object('lines', jsonb_array_length(p_lines)));
  return po.id;
end $$;

create function public.set_purchase_order_status(p_id uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare po purchase_orders;
begin
  select * into po from purchase_orders where id = p_id for update;
  if not found then perform _fail('Order not found'); end if;
  if not can_manage_branch(po.branch_id) then perform _fail('Only the manager of this branch or the owner can do this'); end if;
  if p_status = 'sent' and po.status <> 'draft' then perform _fail('Only a draft can be marked as sent'); end if;
  if p_status = 'cancelled' and po.status not in ('draft','sent') then perform _fail('This order can no longer be cancelled'); end if;
  if p_status not in ('sent','cancelled') then perform _fail('Unknown status'); end if;
  update purchase_orders set status = p_status, sent_at = case when p_status = 'sent' then now() else sent_at end where id = po.id;
  perform _audit('po.' || p_status, 'purchase_order', po.id::text, po.branch_id, '{}');
end $$;

-- Goods arrived. p_lines: [{line_id, qty, batch_no?, expiry_date?}]
create function public.receive_purchase_order(p_id uuid, p_lines jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare po purchase_orders; l jsonb; pl purchase_order_lines; v_q numeric; v_n integer := 0;
begin
  select * into po from purchase_orders where id = p_id for update;
  if not found then perform _fail('Order not found'); end if;
  if not can_manage_branch(po.branch_id) then perform _fail('Only the manager of this branch or the owner can receive'); end if;
  if po.status not in ('sent','partial','draft') then perform _fail('This order is ' || po.status); end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    v_q := coalesce((l->>'qty')::numeric, 0);
    continue when v_q <= 0;
    select * into pl from purchase_order_lines where id = (l->>'line_id')::uuid and po_id = po.id for update;
    if not found then perform _fail('Line not found on this order'); end if;
    perform _stock_change(pl.item_id, po.branch_id, 'receive', v_q, 'Received on ' || po.po_no);
    update inventory_stock set batch_no = coalesce(nullif(trim(l->>'batch_no'), ''), batch_no),
           expiry_date = coalesce(nullif(l->>'expiry_date', '')::date, expiry_date), purchase_date = current_date
    where item_id = pl.item_id and branch_id = po.branch_id;
    update purchase_order_lines set received_qty = received_qty + v_q where id = pl.id;
    v_n := v_n + 1;
  end loop;
  if v_n = 0 then perform _fail('Enter what arrived'); end if;
  update purchase_orders set
    status = case when exists (select 1 from purchase_order_lines where po_id = po.id and received_qty < qty) then 'partial' else 'received' end,
    received_at = now(), sent_at = coalesce(sent_at, now())
  where id = po.id returning * into po;
  perform _audit('po.receive', 'purchase_order', po.id::text, po.branch_id, jsonb_build_object('lines', v_n, 'status', po.status));
  return jsonb_build_object('status', po.status, 'lines', v_n);
end $$;

create function public.list_purchase_orders(p_branch_id uuid)
returns table (id uuid, po_no text, status text, supplier_id uuid, supplier_name text, supplier_email text, supplier_phone text,
               expected_on date, note text, total numeric, created_at timestamptz, sent_at timestamptz, received_at timestamptz,
               created_by_name text, lines jsonb)
language plpgsql stable security definer set search_path = public as $$
begin
  if not can_work_branch(p_branch_id) then perform _fail('Staff of this branch only'); end if;
  return query
  select p.id, p.po_no, p.status, p.supplier_id, s.name, s.email, s.phone, p.expected_on, p.note, p.total, p.created_at, p.sent_at, p.received_at,
         pr.full_name,
         coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'name', i.name, 'sku', i.sku, 'unit', i.unit,
                    'qty', l.qty, 'unit_cost', l.unit_cost, 'received_qty', l.received_qty) order by i.name)
                   from purchase_order_lines l join inventory_items i on i.id = l.item_id where l.po_id = p.id), '[]'::jsonb)
  from purchase_orders p left join suppliers s on s.id = p.supplier_id left join profiles pr on pr.id = p.created_by
  where p.branch_id = p_branch_id
  order by (p.status in ('draft','sent','partial')) desc, p.created_at desc
  limit 200;
end $$;

-- =========================== FORECAST & COUNT ===========================
-- How long each item lasts at the pace of the last 4 weeks
create function public.stock_forecast(p_branch_id uuid)
returns table (item_id uuid, name text, category text, unit text, quantity numeric, min_level numeric, per_day numeric,
               days_left numeric, runs_out_on date, reorder_by date)
language plpgsql stable security definer set search_path = public as $$
declare v_today date;
begin
  if not can_work_branch(p_branch_id) then perform _fail('Staff of this branch only'); end if;
  select (now() at time zone timezone)::date into v_today from branches where id = p_branch_id;
  return query
  select x.id, x.name, x.category, x.unit, x.quantity, x.min_level, round(x.per_day, 2),
         case when x.per_day > 0 then round(x.quantity / x.per_day, 1) end,
         case when x.per_day > 0 then v_today + floor(x.quantity / x.per_day)::integer end,
         case when x.per_day > 0 then v_today + floor(greatest(0, x.quantity - x.min_level) / x.per_day)::integer end
  from (
    select i.id, i.name, i.category, i.unit, st.quantity, st.min_level,
           coalesce((select -sum(tx.quantity) from inventory_transactions tx
                     where tx.item_id = i.id and tx.branch_id = p_branch_id and tx.type in ('consumption','issue')
                       and tx.created_at > now() - interval '28 days'), 0) / 28.0 as per_day
    from inventory_stock st join inventory_items i on i.id = st.item_id
    where st.branch_id = p_branch_id and i.is_active and not i.is_reusable
  ) x
  order by (x.per_day > 0) desc, case when x.per_day > 0 then x.quantity / x.per_day end nulls last, x.name;
end $$;

-- A full stock count at once. p_counts: [{item_id, counted}]. Only items that differ are changed.
create function public.stock_count(p_branch_id uuid, p_counts jsonb, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c jsonb; v_cur numeric; v_new numeric; v_n integer := 0; v_value numeric := 0; i inventory_items;
begin
  if not can_manage_branch(p_branch_id) then perform _fail('Only the manager of this branch or the owner can save a count'); end if;
  for c in select * from jsonb_array_elements(coalesce(p_counts, '[]'::jsonb)) loop
    continue when c->>'counted' is null or c->>'counted' = '';
    v_new := (c->>'counted')::numeric;
    if v_new < 0 then perform _fail('Counts cannot be below zero'); end if;
    select * into i from inventory_items where id = (c->>'item_id')::uuid;
    insert into inventory_stock(item_id, branch_id, quantity) values (i.id, p_branch_id, 0) on conflict (item_id, branch_id) do nothing;
    select quantity into v_cur from inventory_stock where item_id = i.id and branch_id = p_branch_id for update;
    if v_new <> v_cur then
      perform _stock_change(i.id, p_branch_id, 'adjust', v_new - v_cur, coalesce('Stock count: ' || nullif(trim(p_note), ''), 'Stock count'));
      v_n := v_n + 1;
      v_value := v_value + (v_new - v_cur) * i.cost_per_unit;
    end if;
  end loop;
  perform _audit('stock.count', 'branch', p_branch_id::text, p_branch_id, jsonb_build_object('changed', v_n, 'value_change', round(v_value, 2)));
  return jsonb_build_object('changed', v_n, 'value_change', round(v_value, 2));
end $$;
