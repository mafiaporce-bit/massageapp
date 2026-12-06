-- =====================================================================
-- Spa Manager · 9999 · Function permissions (safe to run again at any time; always runs last)
-- Run this last, and again whenever functions are added.
-- =====================================================================
-- Nothing is callable without signing in; internal helpers (_name) are never callable from the app.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f'
             and pg_get_userbyid(p.proowner) = current_user
             and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon', f.sig);
    if left(f.proname, 1) <> '_' and f.proname <> 'handle_new_user' then
      execute format('grant execute on function %s to authenticated', f.sig);
    else
      execute format('revoke all on function %s from authenticated', f.sig);
    end if;
  end loop;
end $$;
