-- =====================================================================
-- In-browser mode only: a private place for leave documents, standing in for
-- Supabase Storage. Same rule as the real bucket: you read your own files;
-- a manager reads their branch's; the owner reads all.
-- =====================================================================
create table public._local_files (
  path        text primary key,
  owner_id    uuid not null default auth.uid(),
  mime        text not null,
  size_bytes  integer not null check (size_bytes <= 5242880),
  data        bytea not null,
  created_at  timestamptz not null default now(),
  check (split_part(path, '/', 1) = owner_id::text)
);
alter table public._local_files enable row level security;
grant select, insert on public._local_files to authenticated;
create policy local_files_insert on public._local_files for insert to authenticated
  with check (owner_id = (select auth.uid()) and mime in ('application/pdf','image/jpeg','image/png','image/webp'));
create policy local_files_read on public._local_files for select to authenticated using (
  owner_id = (select auth.uid())
  or (select public.app_role()) = 'owner'
  or ((select public.app_role()) = 'manager' and exists (
        select 1 from public.profiles p where p.id = _local_files.owner_id and p.branch_id = (select public.app_branch())))
);
