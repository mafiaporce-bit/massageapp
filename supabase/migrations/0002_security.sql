-- =====================================================================
-- Spa Manager · 0002 · Who can see and change what (enforced in the database)
-- Every table has Row Level Security on. The browser only ever holds the
-- public key, so these rules are the real protection.
-- =====================================================================

-- ---------- "Who am I" helpers (used by the rules below) ----------
create function public.app_role() returns text
language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and is_active
$$;

create function public.app_branch() returns uuid
language sql stable security definer set search_path = public as $$
  select branch_id from profiles where id = auth.uid() and is_active
$$;

create function public.app_therapist_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from therapists where profile_id = auth.uid()
$$;

create function public.app_customer_id() returns uuid
language sql stable security definer set search_path = public as $$
  select id from customers where profile_id = auth.uid()
$$;

-- owner anywhere, or manager / receptionist of that branch
create function public.can_work_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'owner' or (role in ('manager','receptionist') and branch_id = b)
                   from profiles where id = auth.uid() and is_active), false)
$$;

-- owner anywhere, or manager of that branch
create function public.can_manage_branch(b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'owner' or (role = 'manager' and branch_id = b)
                   from profiles where id = auth.uid() and is_active), false)
$$;

-- ---------- New sign-ups always start as a customer ----------
-- The role is never taken from what the browser sends, so nobody can
-- register themselves as owner or manager.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  v_name := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), split_part(new.email, '@', 1));
  insert into profiles (id, role, full_name, email, phone)
  values (new.id, 'customer', v_name, new.email, nullif(trim(new.raw_user_meta_data->>'phone'), ''));
  insert into customers (profile_id, full_name, email, phone)
  values (new.id, v_name, new.email, nullif(trim(new.raw_user_meta_data->>'phone'), ''));
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- Turn RLS on everywhere ----------
alter table public.branches               enable row level security;
alter table public.profiles               enable row level security;
alter table public.therapists             enable row level security;
alter table public.therapist_schedules    enable row level security;
alter table public.customers              enable row level security;
alter table public.rooms                  enable row level security;
alter table public.services               enable row level security;
alter table public.appointments           enable row level security;
alter table public.attendance             enable row level security;
alter table public.leave_types            enable row level security;
alter table public.leave_balances         enable row level security;
alter table public.leave_requests         enable row level security;
alter table public.suppliers              enable row level security;
alter table public.inventory_items        enable row level security;
alter table public.inventory_stock        enable row level security;
alter table public.inventory_transactions enable row level security;
alter table public.service_supplies       enable row level security;
alter table public.stock_requests         enable row level security;
alter table public.notifications          enable row level security;
alter table public.audit_logs             enable row level security;
alter table public.settings               enable row level security;

-- ---------- Table permissions: start from nothing, add only what is needed ----------
revoke all on all tables in schema public from anon, authenticated;

grant select on all tables in schema public to authenticated;   -- rows still filtered by RLS

grant insert, update on public.branches to authenticated;
grant insert (full_name, phone, email, home_branch_id, preferred_therapist_id, notes),
      update (full_name, phone, email, home_branch_id, preferred_therapist_id, notes)
      on public.customers to authenticated;
grant update (display_name, specializations, bio, photo_url, hire_date, is_active)
      on public.therapists to authenticated;
grant insert, update, delete on public.therapist_schedules to authenticated;
grant insert (branch_id, name, room_type, equipment, is_active),
      update (name, room_type, equipment, is_active)
      on public.rooms to authenticated;          -- room status only through set_room_status()
grant insert, update on public.services to authenticated;
grant insert, update, delete on public.service_supplies to authenticated;
grant insert, update on public.leave_types to authenticated;
grant update (entitled) on public.leave_balances to authenticated;
grant insert, update on public.suppliers to authenticated;
grant insert, update on public.inventory_items to authenticated;
grant update (min_level, max_level, storage_location, batch_no, purchase_date, expiry_date)
      on public.inventory_stock to authenticated; -- quantity only through inventory_move()
grant update (read_at) on public.notifications to authenticated;
-- appointments, attendance, leave_requests, stock_requests, inventory_transactions,
-- profiles, audit_logs and settings can only be changed through the functions in
-- 0003 / 0004, which check every rule first.

-- ---------- Row rules ----------
-- branches
create policy branches_read  on public.branches for select to authenticated using (true);
create policy branches_write on public.branches for insert to authenticated with check ((select app_role()) = 'owner');
create policy branches_edit  on public.branches for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');

-- profiles: yourself; owner sees all; manager/receptionist see people of their branch
-- and customer profiles are reached through the customers table instead.
create policy profiles_read on public.profiles for select to authenticated using (
  id = (select auth.uid())
  or (select app_role()) = 'owner'
  or ((select app_role()) in ('manager','receptionist') and branch_id = (select app_branch()))
);

-- therapists: everyone signed in can see active therapists (customers choose one)
create policy therapists_read on public.therapists for select to authenticated using (
  is_active or (select app_role()) in ('owner','manager')
);
create policy therapists_edit on public.therapists for update to authenticated
  using (can_manage_branch(branch_id)) with check (can_manage_branch(branch_id));

-- weekly schedules
create policy sched_read on public.therapist_schedules for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist')
  or therapist_id = (select app_therapist_id())
);
create policy sched_insert on public.therapist_schedules for insert to authenticated with check (
  exists (select 1 from therapists t where t.id = therapist_id and can_manage_branch(t.branch_id))
);
create policy sched_update on public.therapist_schedules for update to authenticated
  using (exists (select 1 from therapists t where t.id = therapist_id and can_manage_branch(t.branch_id)))
  with check (exists (select 1 from therapists t where t.id = therapist_id and can_manage_branch(t.branch_id)));
create policy sched_delete on public.therapist_schedules for delete to authenticated
  using (exists (select 1 from therapists t where t.id = therapist_id and can_manage_branch(t.branch_id)));

-- customers: front-desk staff see all; a customer sees only themselves.
-- Therapists cannot read this table at all: list_appointments() gives them
-- just the customer's name for their own sessions (no phone, email or notes).
create policy customers_read on public.customers for select to authenticated using (
  (select app_role()) in ('owner','manager','receptionist')
  or profile_id = (select auth.uid())
);
create policy customers_insert on public.customers for insert to authenticated
  with check ((select app_role()) in ('owner','manager','receptionist'));
create policy customers_update on public.customers for update to authenticated
  using ((select app_role()) in ('owner','manager','receptionist'))
  with check ((select app_role()) in ('owner','manager','receptionist'));

-- rooms
create policy rooms_read on public.rooms for select to authenticated using (
  (select app_role()) = 'owner'
  or ((select app_role()) in ('manager','receptionist','therapist') and branch_id = (select app_branch()))
);
create policy rooms_insert on public.rooms for insert to authenticated with check (can_manage_branch(branch_id));
create policy rooms_update on public.rooms for update to authenticated
  using (can_manage_branch(branch_id)) with check (can_manage_branch(branch_id));

-- services: everyone sees active ones; only the owner changes the menu
create policy services_read on public.services for select to authenticated using (
  is_active or (select app_role()) in ('owner','manager','receptionist')
);
create policy services_insert on public.services for insert to authenticated with check ((select app_role()) = 'owner');
create policy services_update on public.services for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');

create policy supplies_read on public.service_supplies for select to authenticated
  using ((select app_role()) in ('owner','manager','receptionist','therapist'));
create policy supplies_insert on public.service_supplies for insert to authenticated with check ((select app_role()) = 'owner');
create policy supplies_update on public.service_supplies for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');
create policy supplies_delete on public.service_supplies for delete to authenticated using ((select app_role()) = 'owner');

-- appointments: read-only here. Therapists see only their own; customers only their own.
create policy appt_read on public.appointments for select to authenticated using (
  (select app_role()) = 'owner'
  or ((select app_role()) in ('manager','receptionist') and branch_id = (select app_branch()))
  or therapist_id = (select app_therapist_id())
  or customer_id = (select app_customer_id())
);

-- attendance
create policy attendance_read on public.attendance for select to authenticated using (
  profile_id = (select auth.uid()) or can_manage_branch(branch_id)
);

-- leave
create policy leave_types_read on public.leave_types for select to authenticated
  using ((select app_role()) in ('owner','manager','receptionist','therapist'));
create policy leave_types_insert on public.leave_types for insert to authenticated with check ((select app_role()) = 'owner');
create policy leave_types_update on public.leave_types for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');

create policy leave_bal_read on public.leave_balances for select to authenticated using (
  profile_id = (select auth.uid())
  or (select app_role()) = 'owner'
  or ((select app_role()) = 'manager' and exists (
        select 1 from profiles p where p.id = leave_balances.profile_id and p.branch_id = (select app_branch())))
);
create policy leave_bal_update on public.leave_balances for update to authenticated
  using ((select app_role()) = 'owner') with check ((select app_role()) = 'owner');

create policy leave_req_read on public.leave_requests for select to authenticated using (
  profile_id = (select auth.uid()) or can_manage_branch(branch_id)
);

-- inventory
create policy suppliers_read on public.suppliers for select to authenticated
  using ((select app_role()) in ('owner','manager','receptionist'));
create policy suppliers_insert on public.suppliers for insert to authenticated with check ((select app_role()) in ('owner','manager'));
create policy suppliers_update on public.suppliers for update to authenticated
  using ((select app_role()) in ('owner','manager')) with check ((select app_role()) in ('owner','manager'));

create policy items_read on public.inventory_items for select to authenticated
  using ((select app_role()) in ('owner','manager','receptionist','therapist'));
create policy items_insert on public.inventory_items for insert to authenticated with check ((select app_role()) in ('owner','manager'));
create policy items_update on public.inventory_items for update to authenticated
  using ((select app_role()) in ('owner','manager')) with check ((select app_role()) in ('owner','manager'));

create policy stock_read on public.inventory_stock for select to authenticated using (
  (select app_role()) = 'owner'
  or ((select app_role()) in ('manager','receptionist','therapist') and branch_id = (select app_branch()))
);
create policy stock_update on public.inventory_stock for update to authenticated
  using (can_manage_branch(branch_id)) with check (can_manage_branch(branch_id));

create policy inv_tx_read on public.inventory_transactions for select to authenticated
  using (can_work_branch(branch_id));

create policy stock_req_read on public.stock_requests for select to authenticated using (
  requested_by = (select auth.uid()) or can_manage_branch(branch_id)
);

-- notifications: strictly your own
create policy notif_read on public.notifications for select to authenticated using (user_id = (select auth.uid()));
create policy notif_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- audit trail: owner sees all, a manager sees their branch
create policy audit_read on public.audit_logs for select to authenticated using (
  (select app_role()) = 'owner'
  or ((select app_role()) = 'manager' and branch_id = (select app_branch()))
);

-- settings: readable by anyone signed in; changed only through set_setting()
create policy settings_read on public.settings for select to authenticated using (true);
