-- Undo 0119. Posts already in Discord stay there. The image bucket is left (delete it in the dashboard if it's empty).
drop policy if exists announcements_insert on storage.objects;
drop policy if exists announcements_read on storage.objects;
drop function if exists public.announce_list(), public.announce_save(bigint, jsonb, boolean), public.announce_delete(bigint), public.announce_channels();
drop table if exists public.announcements;
delete from public.role_permissions where perm = 'hosp.announce';
alter table public.role_permissions drop constraint if exists role_permissions_perm_check;
alter table public.role_permissions add constraint role_permissions_perm_check
  check (perm in ('hosp.mod', 'hosp.records', 'hosp.logs', 'hosp.incidents', 'hosp.sessions', 'hosp.supervise'));
create or replace function public.my_hperms() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(p order by p), '[]'::jsonb)
  from unnest(array['hosp.mod', 'hosp.records', 'hosp.logs', 'hosp.incidents', 'hosp.sessions', 'hosp.supervise']) p where public.has_hperm(p)
$$;
