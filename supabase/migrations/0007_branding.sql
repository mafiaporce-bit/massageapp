-- =====================================================================
-- Spa Manager · 0007 · Brand settings (Séréna look)
-- Adds an editable tagline shown under the business name.
-- =====================================================================
insert into public.settings(key, value) values ('tagline', '"Massage & Wellness"')
on conflict (key) do nothing;

create or replace function public.set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare v_old jsonb;
begin
  if app_role() <> 'owner' or app_role() is null then perform _fail('Only the owner can change settings'); end if;
  if p_key not in ('business_name','tagline','currency','cancellation_hours','online_lead_minutes','late_grace_minutes',
                   'reserved_window_minutes','slot_interval_minutes','demo_mode') then
    perform _fail('Unknown setting');
  end if;
  if p_key in ('cancellation_hours','online_lead_minutes','late_grace_minutes','reserved_window_minutes','slot_interval_minutes')
     and (jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}')::numeric < 0 or (p_value #>> '{}')::numeric > 10080) then
    perform _fail('Enter a whole number of 0 or more');
  end if;
  select value into v_old from settings where key = p_key;
  insert into settings(key, value, updated_by, updated_at) values (p_key, p_value, auth.uid(), now())
  on conflict (key) do update set value = excluded.value, updated_by = excluded.updated_by, updated_at = now();
  perform _audit('settings.update', 'setting', p_key, null, jsonb_build_object('from', v_old, 'to', p_value));
end $$;
