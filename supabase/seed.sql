-- =====================================================================
-- Spa Manager · DEMO DATA  (fictional — not real people or businesses)
-- 3 branches · 15 therapists · 5 receptionists · 3 managers · 1 owner
-- 12 rooms · 100 customers · 20 services · 50 inventory items
-- plus ~5 weeks of bookings, leave requests, stock requests.
--
-- Every row is marked is_demo = true so it can be told apart from, and
-- removed without touching, real records (see README "Removing demo data").
-- Run once, after all migrations. Do NOT run on a production database.
-- =====================================================================
do $seed$
declare
  -- Shared password of all demo logins. Demo only. Change it here and in
  -- VITE_DEMO_PASSWORD (.env) together.
  v_pw constant text := 'Demo-Spa-2026';
  v_domain constant text := '@spa-demo.test';

  v_branch uuid[] := '{}';
  v_bid uuid; v_uid uuid; v_tid uuid; v_item uuid; v_sup uuid[] := '{}';
  v_owner uuid; v_mgr uuid[] := '{}'; v_ther_profile uuid[] := '{}'; v_ther uuid[] := '{}';
  i integer; k integer; d date; v_today date; v_lt uuid; r record;

  v_tnames text[] := array['Maria Santos','Ananya Rao','Li Wei','Fatima Noor','Joy Reyes',
                           'Siti Rahma','Grace Mwangi','Mai Linh','Elena Petrova','Rosa Delgado',
                           'Nok Suda','Priya Menon','Hana Sato','Carla Mendes','Amira Saleh'];
  v_specs text[] := array['{swedish,deep_tissue,aromatherapy,hot_stone}',
                          '{swedish,thai,reflexology,sports}',
                          '{swedish,deep_tissue,thai,reflexology}',
                          '{swedish,aromatherapy,hot_stone,prenatal}',
                          '{swedish,deep_tissue,sports,reflexology,aromatherapy}'];
  v_rnames text[] := array['Aisha Karim','Bianca Cruz','Chloe Tan','Dina Hassan','Emma Wright'];
  v_rbranch integer[] := array[1,1,2,2,3];
  v_mnames text[] := array['Omar Haddad','Nadia Farouk','Rahul Sharma'];
  v_first text[] := array['Layla','Noor','Sara','Mariam','Hessa','Reem','Dana','Yasmin','Lina','Rania',
                          'Ahmed','Khalid','Yousef','Hamad','Tariq','James','Sophie','Oliver','Emily','Daniel',
                          'Anjali','Rohan','Mei','Kenji','Isabella'];
  v_last text[] := array['Al Mansoori','Khan','Fernandez','Smith','Nair','Ibrahim','Chen','Garcia'];
begin
  if exists (select 1 from public.branches where is_demo) then
    raise notice 'Demo data already present, nothing to do.';
    return;
  end if;
  perform setseed(0.42);

  -- ------------------------------------------------------------------
  -- Branches
  -- ------------------------------------------------------------------
  for r in select * from (values
      ('MAR', 'Marina Branch (Demo)',   'Demo Tower, Marina Walk',    '+971 2 555 0101'),
      ('COR', 'Corniche Branch (Demo)', 'Demo Plaza, Corniche Road',  '+971 2 555 0102'),
      ('REM', 'Al Reem Branch (Demo)',  'Demo Mall, Al Reem Island',  '+971 2 555 0103')
    ) as v(code, name, address, phone) loop
    insert into public.branches(code, name, address, phone, is_demo)
    values (r.code, r.name, r.address, r.phone, true) returning id into v_bid;
    v_branch := v_branch || v_bid;
  end loop;

  update public.settings set value = '"Demo Spa Group"' where key = 'business_name';
  insert into public.settings(key, value) values ('demo_mode', 'true')
  on conflict (key) do update set value = 'true';

  -- ------------------------------------------------------------------
  -- Logins. Inserting into auth.users fires handle_new_user(), which makes
  -- each person a customer; staff are then promoted below.
  -- ------------------------------------------------------------------
  create temp table _demo_users(email text, full_name text, phone text, role text, branch_no integer, n integer) on commit drop;
  insert into _demo_users values ('owner' || v_domain, 'Jordan Blake', '+971 50 555 0001', 'owner', null, 1);
  for i in 1..3 loop
    insert into _demo_users values ('manager' || i || v_domain, v_mnames[i], '+971 50 555 001' || i, 'manager', i, i);
  end loop;
  for i in 1..5 loop
    insert into _demo_users values ('receptionist' || i || v_domain, v_rnames[i], '+971 50 555 002' || i, 'receptionist', v_rbranch[i], i);
  end loop;
  for i in 1..15 loop
    insert into _demo_users values ('therapist' || i || v_domain, v_tnames[i], '+971 50 555 01' || lpad(i::text, 2, '0'), 'therapist', (i - 1) / 5 + 1, i);
  end loop;
  insert into _demo_users values ('customer' || v_domain, 'Layla Al Mansoori', '+971 50 555 0200', 'customer', 1, 1);

  for r in select * from _demo_users order by role, n loop
    v_uid := gen_random_uuid();
    insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                            raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
                            confirmation_token, email_change, email_change_token_new, recovery_token)
    values ('00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated', r.email,
            extensions.crypt(v_pw, extensions.gen_salt('bf')), now(),
            '{"provider":"email","providers":["email"]}'::jsonb,
            jsonb_build_object('full_name', r.full_name, 'phone', r.phone), now(), now(), '', '', '', '');
    insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
    values (gen_random_uuid(), v_uid, v_uid::text,
            jsonb_build_object('sub', v_uid::text, 'email', r.email, 'email_verified', true),
            'email', now(), now(), now());

    update public.profiles set is_demo = true where id = v_uid;
    if r.role <> 'customer' then
      delete from public.customers where profile_id = v_uid;
      update public.profiles set role = r.role,
             branch_id = case when r.role = 'owner' then null else v_branch[r.branch_no] end
      where id = v_uid;
    else
      update public.customers set is_demo = true, home_branch_id = v_branch[1] where profile_id = v_uid;
    end if;

    if r.role = 'owner' then v_owner := v_uid; end if;
    if r.role = 'manager' then v_mgr := v_mgr || v_uid; end if;
    if r.role = 'therapist' then
      k := (r.n - 1) % 5 + 1;                          -- 1..5 inside the branch
      insert into public.therapists(profile_id, branch_id, employee_code, display_name, specializations, bio, hire_date, is_demo)
      values (v_uid, v_branch[r.branch_no], 'TH-' || lpad(r.n::text, 3, '0'), r.full_name, v_specs[k]::text[],
              'Certified massage therapist with ' || (2 + r.n % 9) || ' years of experience.',
              current_date - (200 + r.n * 97), true)
      returning id into v_tid;
      v_ther := v_ther || v_tid;
      v_ther_profile := v_ther_profile || v_uid;
      -- 3 morning shifts and 2 evening shifts per branch; each therapist has one weekday off
      for i in 0..6 loop
        continue when i = k;                           -- day off (Mon..Fri by position)
        if k <= 3 then
          insert into public.therapist_schedules(therapist_id, weekday, start_time, end_time, break_start, break_end)
          values (v_tid, i, '10:00', '19:00', '14:00', '15:00');
        else
          insert into public.therapist_schedules(therapist_id, weekday, start_time, end_time, break_start, break_end)
          values (v_tid, i, '13:00', '22:00', '17:00', '18:00');
        end if;
      end loop;
    end if;
  end loop;

  -- ------------------------------------------------------------------
  -- Rooms: 4 per branch = 12
  -- ------------------------------------------------------------------
  foreach v_bid in array v_branch loop
    insert into public.rooms(branch_id, name, room_type, equipment, is_demo) values
      (v_bid, 'Room 1', 'single', '{Massage bed,Towel warmer,Aroma diffuser}', true),
      (v_bid, 'Room 2', 'single', '{Massage bed,Towel warmer,Hot stone heater}', true),
      (v_bid, 'Room 3', 'couple', '{2 massage beds,Aroma diffuser,Hot stone heater}', true),
      (v_bid, 'Room 4', 'thai',   '{Thai floor mat,Cushions,Foot bath}', true);
  end loop;

  -- ------------------------------------------------------------------
  -- Services: 20
  -- ------------------------------------------------------------------
  insert into public.services(name, description, category, duration_min, price, required_specialization,
                              allowed_room_types, therapists_required, buffer_min, commission_type, commission_value, is_demo) values
    ('Swedish Massage · 60 min',        'Classic full-body relaxation with long, flowing strokes.',            'Relaxation', 60, 250, 'swedish',      '{single,couple}', 1, 15, 'percent', 10, true),
    ('Swedish Massage · 90 min',        'Extended full-body relaxation massage.',                              'Relaxation', 90, 350, 'swedish',      '{single,couple}', 1, 15, 'percent', 10, true),
    ('Deep Tissue Massage · 60 min',    'Firm pressure that works on deep muscle tension.',                    'Therapeutic', 60, 300, 'deep_tissue', '{single,couple}', 1, 15, 'percent', 12, true),
    ('Deep Tissue Massage · 90 min',    'Extended deep-pressure session for chronic tightness.',               'Therapeutic', 90, 420, 'deep_tissue', '{single,couple}', 1, 15, 'percent', 12, true),
    ('Thai Massage · 60 min',           'Traditional stretching and pressure-point massage on a floor mat.',   'Traditional', 60, 280, 'thai',        '{thai}',          1, 15, 'percent', 10, true),
    ('Thai Massage · 90 min',           'Longer traditional Thai session.',                                    'Traditional', 90, 390, 'thai',        '{thai}',          1, 15, 'percent', 10, true),
    ('Thai Massage · 120 min',          'Full traditional Thai ritual.',                                       'Traditional', 120, 480, 'thai',       '{thai}',          1, 15, 'percent', 10, true),
    ('Hot Stone Massage · 75 min',      'Warm basalt stones melt away muscle tension.',                        'Signature', 75, 380, 'hot_stone',     '{single,couple}', 1, 20, 'percent', 10, true),
    ('Hot Stone Massage · 90 min',      'Extended hot stone treatment.',                                       'Signature', 90, 440, 'hot_stone',     '{single,couple}', 1, 20, 'percent', 10, true),
    ('Aromatherapy Massage · 60 min',   'Gentle massage with a blend of essential oils.',                      'Relaxation', 60, 290, 'aromatherapy', '{single,couple}', 1, 15, 'percent', 10, true),
    ('Aromatherapy Massage · 90 min',   'Extended essential-oil massage.',                                     'Relaxation', 90, 400, 'aromatherapy', '{single,couple}', 1, 15, 'percent', 10, true),
    ('Foot Reflexology · 30 min',       'Pressure-point massage for tired feet.',                              'Express', 30, 120, 'reflexology',     '{thai,single,couple}', 1, 10, 'percent', 10, true),
    ('Foot Reflexology · 60 min',       'Full reflexology session with foot soak.',                            'Express', 60, 200, 'reflexology',     '{thai,single,couple}', 1, 10, 'percent', 10, true),
    ('Sports Massage · 60 min',         'Targeted work for active bodies and recovery.',                       'Therapeutic', 60, 320, 'sports',      '{single,couple}', 1, 15, 'percent', 12, true),
    ('Sports Massage · 90 min',         'Extended recovery and mobility session.',                             'Therapeutic', 90, 450, 'sports',      '{single,couple}', 1, 15, 'percent', 12, true),
    ('Couples Massage · 60 min',        'Side-by-side massage for two, with two therapists. Price is for both guests.', 'Couples', 60, 560, 'swedish', '{couple}', 2, 20, 'percent', 10, true),
    ('Couples Massage · 90 min',        'Extended side-by-side massage for two. Price is for both guests.',     'Couples', 90, 780, 'swedish',        '{couple}', 2, 20, 'percent', 10, true),
    ('Head, Neck & Shoulder · 30 min',  'Quick relief for desk-work tension.',                                 'Express', 30, 140, null,              '{single,thai,couple}', 1, 10, 'fixed', 15, true),
    ('Prenatal Massage · 60 min',       'Gentle, supportive massage for expectant mothers.',                   'Therapeutic', 60, 310, 'prenatal',    '{single,couple}', 1, 15, 'percent', 10, true),
    ('Signature Gold Ritual · 120 min', 'Our full ritual: aromatherapy massage, hot towels and scalp massage.', 'Signature', 120, 650, 'aromatherapy', '{single,couple}', 1, 20, 'percent', 12, true);

  -- ------------------------------------------------------------------
  -- Suppliers and 50 inventory items
  -- ------------------------------------------------------------------
  for r in select * from (values
      ('Gulf Spa Supplies (Demo)',     'Samir Aziz',  '+971 4 555 0301', 'orders@gulfspa-demo.test'),
      ('Pure Essence Trading (Demo)',  'Leena Varma', '+971 4 555 0302', 'sales@pureessence-demo.test'),
      ('CleanPro Hygiene (Demo)',      'Marco Silva', '+971 4 555 0303', 'hello@cleanpro-demo.test'),
      ('Linen House (Demo)',           'Huda Rashid', '+971 4 555 0304', 'care@linenhouse-demo.test')
    ) as v(name, contact, phone, email) loop
    insert into public.suppliers(name, contact_name, phone, email, is_demo)
    values (r.name, r.contact, r.phone, r.email, true) returning id into v_uid;
    v_sup := v_sup || v_uid;
  end loop;

  create temp table _demo_items(sku text, name text, category text, unit text, reusable boolean,
                                cost numeric, qty numeric, min_q numeric, max_q numeric, sup integer, loc text) on commit drop;
  insert into _demo_items values
    -- Massage oils
    ('OIL-ALM', 'Sweet Almond Massage Oil',   'Massage oils', 'ml', false, 0.06, 6000, 1500, 10000, 1, 'Store A · Shelf 1'),
    ('OIL-COC', 'Fractionated Coconut Oil',   'Massage oils', 'ml', false, 0.05, 4000, 1000, 8000,  1, 'Store A · Shelf 1'),
    ('OIL-GRP', 'Grapeseed Massage Oil',      'Massage oils', 'ml', false, 0.05, 3000, 1000, 6000,  1, 'Store A · Shelf 1'),
    ('OIL-JOJ', 'Jojoba Carrier Oil',         'Massage oils', 'ml', false, 0.12, 3500, 800,  6000,  2, 'Store A · Shelf 1'),
    ('OIL-THB', 'Thai Herbal Balm',           'Massage oils', 'g',  false, 0.09, 1800, 400,  3000,  2, 'Store A · Shelf 2'),
    -- Essential oils
    ('ESS-LAV', 'Lavender Essential Oil',     'Essential oils', 'ml', false, 0.90, 600, 150, 1000, 2, 'Store A · Cabinet'),
    ('ESS-EUC', 'Eucalyptus Essential Oil',   'Essential oils', 'ml', false, 0.80, 400, 100, 800,  2, 'Store A · Cabinet'),
    ('ESS-PEP', 'Peppermint Essential Oil',   'Essential oils', 'ml', false, 0.85, 300, 100, 800,  2, 'Store A · Cabinet'),
    ('ESS-YLG', 'Ylang-Ylang Essential Oil',  'Essential oils', 'ml', false, 1.40, 250, 80,  600,  2, 'Store A · Cabinet'),
    ('ESS-LEM', 'Lemongrass Essential Oil',   'Essential oils', 'ml', false, 0.70, 350, 100, 800,  2, 'Store A · Cabinet'),
    ('ESS-FRK', 'Frankincense Essential Oil', 'Essential oils', 'ml', false, 2.10, 200, 60,  500,  2, 'Store A · Cabinet'),
    -- Lotions and creams
    ('LOT-FOOT', 'Peppermint Foot Cream',     'Lotions and creams', 'ml', false, 0.08, 2500, 600, 5000, 1, 'Store A · Shelf 3'),
    ('LOT-BODY', 'Hydrating Body Lotion',     'Lotions and creams', 'ml', false, 0.07, 3000, 800, 6000, 1, 'Store A · Shelf 3'),
    ('LOT-COOL', 'Cooling Muscle Gel',        'Lotions and creams', 'ml', false, 0.11, 1200, 300, 2500, 1, 'Store A · Shelf 3'),
    ('LOT-SHEA', 'Shea Body Butter',          'Lotions and creams', 'g',  false, 0.10, 1500, 400, 3000, 2, 'Store A · Shelf 3'),
    -- Towels and linens (reusable: tracked, never "used up")
    ('LIN-BATH', 'Bath Towel',                'Towels and linens', 'piece', true, 28, 120, 60, 200, 4, 'Linen room'),
    ('LIN-HAND', 'Hand Towel',                'Towels and linens', 'piece', true, 12, 150, 70, 250, 4, 'Linen room'),
    ('LIN-FACE', 'Face Cradle Cover',         'Towels and linens', 'piece', true, 9,  90,  40, 150, 4, 'Linen room'),
    ('LIN-SHEET','Massage Bed Sheet',         'Towels and linens', 'piece', true, 35, 80,  40, 140, 4, 'Linen room'),
    ('LIN-ROBE', 'Guest Bathrobe',            'Towels and linens', 'piece', true, 85, 40,  20, 70,  4, 'Linen room'),
    ('LIN-SLIP', 'Disposable Slippers',       'Towels and linens', 'pair',  false, 1.8, 400, 120, 800, 4, 'Store B · Shelf 1'),
    -- Disposable underwear
    ('DSP-UND', 'Disposable Underwear',       'Disposable underwear', 'piece', false, 1.2, 500, 150, 1000, 3, 'Store B · Shelf 1'),
    ('DSP-BED', 'Disposable Bed Cover',       'Disposable underwear', 'piece', false, 1.5, 400, 120, 800,  3, 'Store B · Shelf 1'),
    -- Gloves
    ('GLV-M', 'Nitrile Gloves · Medium',      'Gloves', 'box', false, 22, 14, 5, 30, 3, 'Store B · Shelf 2'),
    ('GLV-L', 'Nitrile Gloves · Large',       'Gloves', 'box', false, 22, 9,  5, 30, 3, 'Store B · Shelf 2'),
    -- Sanitizers
    ('SAN-HND', 'Hand Sanitizer',             'Sanitizers', 'ml',   false, 0.03, 8000, 2000, 15000, 3, 'Store B · Shelf 2'),
    ('SAN-SRF', 'Surface Disinfectant',       'Sanitizers', 'ml',   false, 0.02, 9000, 2500, 15000, 3, 'Store B · Shelf 2'),
    ('SAN-WIP', 'Sanitizing Wipes',           'Sanitizers', 'pack', false, 9,    30,   10,   60,    3, 'Store B · Shelf 2'),
    -- Cleaning supplies
    ('CLN-FLR', 'Floor Cleaner',              'Cleaning supplies', 'l',      false, 11, 24, 8,  40, 3, 'Janitor room'),
    ('CLN-LDY', 'Laundry Detergent',          'Cleaning supplies', 'l',      false, 14, 30, 10, 50, 3, 'Janitor room'),
    ('CLN-GLS', 'Glass Cleaner',              'Cleaning supplies', 'bottle', false, 8,  12, 4,  24, 3, 'Janitor room'),
    ('CLN-BAG', 'Trash Bags',                 'Cleaning supplies', 'pack',   false, 6,  20, 6,  40, 3, 'Janitor room'),
    -- Candles and aromatherapy
    ('ARO-SOY', 'Soy Wax Candle',             'Candles and aromatherapy', 'piece', false, 14, 36, 12, 60, 2, 'Store A · Shelf 4'),
    ('ARO-TEA', 'Tea Light Candles',          'Candles and aromatherapy', 'box',   false, 18, 10, 4,  20, 2, 'Store A · Shelf 4'),
    ('ARO-INC', 'Incense Sticks',             'Candles and aromatherapy', 'pack',  false, 5,  25, 8,  50, 2, 'Store A · Shelf 4'),
    ('ARO-REED','Diffuser Reeds',             'Candles and aromatherapy', 'set',   false, 12, 15, 5,  30, 2, 'Store A · Shelf 4'),
    -- Massage tools (reusable)
    ('TOOL-STONE', 'Basalt Hot Stone Set',    'Massage tools', 'set',   true, 320, 4,  2, 6,  1, 'Tool cabinet'),
    ('TOOL-BAMB',  'Bamboo Massage Sticks',   'Massage tools', 'set',   true, 140, 3,  1, 5,  1, 'Tool cabinet'),
    ('TOOL-BALL',  'Massage Ball',            'Massage tools', 'piece', true, 25,  10, 4, 16, 1, 'Tool cabinet'),
    ('TOOL-GUA',   'Gua Sha Tool',            'Massage tools', 'piece', true, 45,  8,  3, 12, 1, 'Tool cabinet'),
    ('TOOL-CUP',   'Cupping Set',             'Massage tools', 'set',   true, 180, 3,  1, 5,  1, 'Tool cabinet'),
    -- Massage beds (reusable)
    ('BED-PORT', 'Portable Massage Bed',      'Massage beds', 'piece', true, 950,  2, 1, 3, 1, 'Equipment store'),
    ('BED-ELEC', 'Electric Massage Bed',      'Massage beds', 'piece', true, 4200, 4, 3, 5, 1, 'Treatment rooms'),
    ('BED-MAT',  'Thai Floor Mat',            'Massage beds', 'piece', true, 380,  2, 1, 3, 1, 'Treatment rooms'),
    -- Retail products
    ('RTL-LAV',  'Lavender Oil 30 ml (retail)',   'Retail products', 'bottle', false, 32, 24, 8,  40, 2, 'Reception display'),
    ('RTL-SCRB', 'Coconut Body Scrub (retail)',   'Retail products', 'piece',  false, 38, 18, 6,  30, 2, 'Reception display'),
    ('RTL-SALT', 'Dead Sea Bath Salts (retail)',  'Retail products', 'piece',  false, 26, 20, 6,  30, 2, 'Reception display'),
    ('RTL-CNDL', 'Scented Candle (retail)',       'Retail products', 'piece',  false, 30, 16, 6,  30, 2, 'Reception display'),
    ('RTL-GIFT', 'Spa Gift Set (retail)',         'Retail products', 'set',    false, 95, 6,  3,  15, 2, 'Reception display'),
    ('RTL-OIL',  'Massage Oil 100 ml (retail)',   'Retail products', 'bottle', false, 42, 14, 5,  25, 1, 'Reception display');

  for r in select * from _demo_items loop
    insert into public.inventory_items(sku, barcode, name, category, unit, is_reusable, supplier_id, cost_per_unit, is_demo)
    values (r.sku, '62910' || lpad((abs(hashtext(r.sku)) % 100000000)::text, 8, '0'), r.name, r.category, r.unit,
            r.reusable, v_sup[r.sup], r.cost, true)
    returning id into v_item;
    for i in 1..3 loop
      insert into public.inventory_stock(item_id, branch_id, quantity, min_level, max_level, storage_location,
                                         batch_no, purchase_date, expiry_date)
      values (v_item, v_branch[i],
              round(r.qty * (0.75 + 0.2 * i))::numeric, r.min_q, r.max_q, r.loc,
              case when r.reusable then null else 'B' || to_char(current_date - 40, 'YYMM') || '-' || (100 + i) end,
              current_date - (20 + i * 9),
              case when r.reusable or r.category in ('Disposable underwear','Gloves','Cleaning supplies') then null
                   else current_date + (150 + (abs(hashtext(r.sku)) % 300)) end);
    end loop;
  end loop;

  -- Low-stock, out-of-stock and expiry examples
  update public.inventory_stock st set quantity = 900
    from public.inventory_items i where i.id = st.item_id and i.sku = 'OIL-ALM' and st.branch_id = v_branch[1];
  update public.inventory_stock st set quantity = 110
    from public.inventory_items i where i.id = st.item_id and i.sku = 'DSP-UND' and st.branch_id = v_branch[1];
  update public.inventory_stock st set quantity = 3
    from public.inventory_items i where i.id = st.item_id and i.sku = 'GLV-L' and st.branch_id = v_branch[1];
  update public.inventory_stock st set quantity = 95
    from public.inventory_items i where i.id = st.item_id and i.sku = 'ESS-LAV' and st.branch_id = v_branch[2];
  update public.inventory_stock st set quantity = 0
    from public.inventory_items i where i.id = st.item_id and i.sku = 'RTL-GIFT' and st.branch_id = v_branch[2];
  update public.inventory_stock st set quantity = 1500
    from public.inventory_items i where i.id = st.item_id and i.sku = 'SAN-HND' and st.branch_id = v_branch[3];
  update public.inventory_stock st set quantity = 250
    from public.inventory_items i where i.id = st.item_id and i.sku = 'LOT-FOOT' and st.branch_id = v_branch[3];
  update public.inventory_stock st set expiry_date = current_date + 12
    from public.inventory_items i where i.id = st.item_id and i.sku = 'ESS-PEP' and st.branch_id = v_branch[1];
  update public.inventory_stock st set expiry_date = current_date + 25
    from public.inventory_items i where i.id = st.item_id and i.sku = 'LOT-BODY' and st.branch_id = v_branch[2];
  update public.inventory_stock st set expiry_date = current_date - 3
    from public.inventory_items i where i.id = st.item_id and i.sku = 'LOT-COOL' and st.branch_id = v_branch[2];

  -- opening balance in the movement history
  insert into public.inventory_transactions(item_id, branch_id, type, quantity, balance_after, reason, created_by, created_at)
  select st.item_id, st.branch_id, 'receive', st.quantity, st.quantity, 'Opening stock (demo)', v_owner, now() - interval '36 days'
  from public.inventory_stock st where st.quantity > 0;

  -- What each service uses up (per guest)
  insert into public.service_supplies(service_id, item_id, quantity)
  select s.id, i.id, x.qty
  from public.services s
  cross join lateral (
    -- main oil / balm / cream, scaled by length
    select case when s.name like 'Thai%' then 'OIL-THB'
                when s.name like 'Foot%' then 'LOT-FOOT'
                when s.name like 'Aromatherapy%' or s.name like 'Signature%' then 'OIL-JOJ'
                else 'OIL-ALM' end as sku,
           case when s.name like 'Thai%' then round(s.duration_min / 6.0)
                when s.name like 'Foot%' then round(s.duration_min / 2.4)
                else round(s.duration_min / 2.0) end as qty
    union all select 'ESS-LAV', 5 where s.name like 'Aromatherapy%' or s.name like 'Signature%'
    union all select 'SAN-HND', 5
    union all select 'DSP-UND', 1 where s.name not like 'Thai%' and s.name not like 'Foot%' and s.name not like 'Head%'
    union all select 'LIN-BATH', 2                      -- reusable: goes to laundry, not deducted
    union all select 'TOOL-STONE', 1 where s.name like 'Hot Stone%'
  ) x
  join public.inventory_items i on i.sku = x.sku
  where s.is_demo;

  -- ------------------------------------------------------------------
  -- Customers: 99 walk-in style records + the one with a login = 100
  -- ------------------------------------------------------------------
  insert into public.customers(full_name, phone, email, home_branch_id, preferred_therapist_id, loyalty_points, is_demo, created_at)
  select v_first[(g - 1) % 25 + 1] || ' ' || v_last[((g - 1) / 25 + (g - 1) % 8) % 8 + 1],
         '+971 5' || (g % 6) || ' 555 ' || lpad((1000 + g)::text, 4, '0'),
         lower(v_first[(g - 1) % 25 + 1]) || g || '@example.com',
         v_branch[(g - 1) % 3 + 1],
         case when g % 4 = 0 then v_ther[((g - 1) % 3) * 5 + (g / 4) % 5 + 1] end,
         (g * 37) % 800, true, now() - interval '1 day' * (30 + (g * 11) % 400)
  from generate_series(1, 99) g;

  -- ------------------------------------------------------------------
  -- Leave (before bookings, so approved leave keeps those days empty)
  -- ------------------------------------------------------------------
  select (now() at time zone 'Asia/Dubai')::date into v_today;
  select id into v_lt from public.leave_types where code = 'annual';

  insert into public.leave_requests(profile_id, branch_id, leave_type_id, start_date, end_date, days, reason, status,
                                    decided_by, decided_at, decision_note, is_demo, created_at) values
    (v_ther_profile[3],  v_branch[1], v_lt, v_today + 10, v_today + 13, 0, 'Family visit abroad', 'approved', v_mgr[1], now() - interval '6 days', 'Enjoy your trip', true, now() - interval '9 days'),
    (v_ther_profile[7],  v_branch[2], (select id from public.leave_types where code = 'sick'), v_today, v_today + 1, 0, 'Flu, doctor advised rest', 'approved', v_mgr[2], now() - interval '10 hours', null, true, now() - interval '14 hours'),
    (v_ther_profile[12], v_branch[3], v_lt, v_today - 20, v_today - 18, 0, 'Personal travel', 'approved', v_mgr[3], now() - interval '30 days', null, true, now() - interval '34 days'),
    (v_ther_profile[5],  v_branch[1], v_lt, v_today + 2, v_today + 3, 0, 'Family gathering', 'rejected', v_mgr[1], now() - interval '2 days', 'Two colleagues are already off on those days', true, now() - interval '4 days'),
    (v_ther_profile[2],  v_branch[1], v_lt, v_today + 3, v_today + 5, 0, 'Sister''s wedding', 'pending', null, null, null, true, now() - interval '20 hours'),
    (v_ther_profile[9],  v_branch[2], (select id from public.leave_types where code = 'emergency'), v_today + 1, v_today + 1, 0, 'Urgent family matter', 'pending', null, null, null, true, now() - interval '3 hours'),
    (v_ther_profile[14], v_branch[3], (select id from public.leave_types where code = 'unpaid'), v_today + 6, v_today + 8, 0, 'Extended personal leave', 'pending', null, null, null, true, now() - interval '2 days');

  update public.leave_requests lr set days = greatest(public._leave_days(lr.profile_id, lr.start_date, lr.end_date), 1) where lr.is_demo;

  -- yearly balances for all demo staff, with approved days counted as used
  insert into public.leave_balances(profile_id, leave_type_id, year, entitled, used)
  select p.id, lt.id, extract(year from v_today)::integer, lt.default_days,
         coalesce((select sum(lr.days) from public.leave_requests lr
                   where lr.profile_id = p.id and lr.leave_type_id = lt.id and lr.status = 'approved'
                     and extract(year from lr.start_date) = extract(year from v_today)), 0)
           + case when lt.code = 'annual' and p.role = 'therapist' then (abs(hashtext(p.id::text)) % 9) else 0 end
  from public.profiles p cross join public.leave_types lt
  where p.is_demo and p.role in ('manager','receptionist','therapist') and lt.default_days is not null;

  -- ------------------------------------------------------------------
  -- Bookings: the last 5 weeks through the next 7 days
  -- ------------------------------------------------------------------
  for d in select generate_series(v_today - 35, v_today + 7, interval '1 day')::date loop
    perform public._demo_generate_day(d);
  end loop;
  perform public._demo_finalize();

  -- ------------------------------------------------------------------
  -- Stock requests and a few notifications to start with
  -- ------------------------------------------------------------------
  insert into public.stock_requests(branch_id, requested_by, kind, item_id, quantity, note, status, decided_by, decided_at, is_demo, created_at) values
    (v_branch[1], v_ther_profile[1], 'supply', (select id from public.inventory_items where sku = 'OIL-ALM'), 500, 'Room 1 bottle is almost empty', 'pending', null, null, true, now() - interval '2 hours'),
    (v_branch[1], v_ther_profile[4], 'supply', (select id from public.inventory_items where sku = 'ESS-LAV'), 50, null, 'pending', null, null, true, now() - interval '5 hours'),
    (v_branch[2], v_ther_profile[6], 'damage', null, null, 'Towel warmer in Room 2 is not heating', 'pending', null, null, true, now() - interval '1 day'),
    (v_branch[3], v_ther_profile[11], 'missing', (select id from public.inventory_items where sku = 'LIN-FACE'), null, 'Only 2 face cradle covers left in Room 4', 'pending', null, null, true, now() - interval '6 hours'),
    (v_branch[1], v_ther_profile[2], 'supply', (select id from public.inventory_items where sku = 'OIL-THB'), 200, null, 'approved', v_mgr[1], now() - interval '3 days', true, now() - interval '4 days');

  insert into public.notifications(user_id, kind, title, body, link, created_at)
  select m, 'leave_request', 'Leave request from ' || v_tnames[2], 'Annual leave · 3 day(s) · needs your decision', '/leave', now() - interval '20 hours'
  from unnest(array[v_mgr[1], v_owner]) m;
  insert into public.notifications(user_id, kind, title, body, link, created_at) values
    (v_mgr[1], 'low_stock', 'Low stock: Sweet Almond Massage Oil', '900 ml left (minimum 1500).', '/inventory', now() - interval '1 day'),
    (v_owner,  'low_stock', 'Low stock: Sweet Almond Massage Oil', 'Marina Branch · 900 ml left (minimum 1500).', '/inventory', now() - interval '1 day'),
    (v_ther_profile[1], 'appointment_new', 'Welcome to your dashboard', 'Check in when you arrive, then start and complete sessions from My Sessions.', '/t/home', now() - interval '1 hour'),
    (v_ther_profile[5], 'leave_decision', 'Leave rejected', 'Annual leave · Two colleagues are already off on those days', '/t/leaves', now() - interval '2 days');

  raise notice 'Demo data loaded.';
end
$seed$;
