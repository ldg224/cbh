-- The bot listens for pings instead of reading every table every 10-30 seconds (187,000 API requests a day).
-- A change to a watched table sends {"t": "<table>"} on the private Realtime channel "bot". The bot then reads the
-- table itself, so a ping carries no data. Statement-level, and it never blocks the write that caused it.

create or replace function public.bot_ping_trigger() returns trigger
language plpgsql security definer set search_path to '' as $$
begin
  begin
    perform realtime.send(jsonb_build_object('t', tg_table_name), 'ping', 'bot', true);
  exception when others then null;
  end;
  return null;
end $$;
revoke all on function public.bot_ping_trigger() from public, anon, authenticated;

-- The bot asks for a ping to prove they're arriving.
create or replace function public.bot_ping() returns boolean
language sql security definer set search_path to '' as $$
  select realtime.send('{"t": "hello"}'::jsonb, 'ping', 'bot', true);
  select true;
$$;
revoke all on function public.bot_ping() from public, anon, authenticated;
grant execute on function public.bot_ping() to service_role;

do $$
declare t text;
begin
  foreach t in array array['tickets', 'ticket_messages', 'ticket_people', 'events', 'meetings', 'sessions', 'mod_cases',
    'form_submissions', 'shifts', 'role_edits', 'role_log', 'role_changes', 'department_posts', 'settings'] loop
    execute format('drop trigger if exists zz_bot_ping on public.%I', t);
    execute format('create trigger zz_bot_ping after insert or update on public.%I for each statement execute function public.bot_ping_trigger()', t);
  end loop;
end $$;
