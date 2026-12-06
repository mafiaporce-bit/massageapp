-- =====================================================================
-- Spa Manager · 0006 · Live updates and private document storage
-- Supabase-specific. On a plain Postgres (tests) each part quietly skips.
-- =====================================================================

-- Live updates: screens refresh by themselves when these tables change.
-- Row Level Security still applies, so people only hear about rows they may see.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['appointments','attendance','leave_requests','rooms','inventory_stock','notifications','stock_requests'] loop
      if not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- Private bucket for leave documents (medical notes etc.). 5 MB, PDF or image only.
-- Files live under a folder named after the uploader's user id.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('leave-docs', 'leave-docs', false, 5242880,
            array['application/pdf','image/jpeg','image/png','image/webp'])
    on conflict (id) do nothing;

    execute $p$
      create policy "leave docs: upload into own folder" on storage.objects
      for insert to authenticated
      with check (bucket_id = 'leave-docs' and (storage.foldername(name))[1] = (select auth.uid())::text)
    $p$;

    execute $p$
      create policy "leave docs: read own, managers read their branch" on storage.objects
      for select to authenticated
      using (bucket_id = 'leave-docs' and (
        (storage.foldername(name))[1] = (select auth.uid())::text
        or (select public.app_role()) = 'owner'
        or ((select public.app_role()) = 'manager' and exists (
              select 1 from public.profiles p
              where p.id::text = (storage.foldername(name))[1] and p.branch_id = (select public.app_branch())))
      ))
    $p$;
  end if;
end $$;
