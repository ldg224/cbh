-- The bot notices within 15 minutes and goes back to checking every minute.
do $$
declare t text;
begin
  foreach t in array array['tickets', 'ticket_messages', 'ticket_people', 'events', 'meetings', 'sessions', 'mod_cases',
    'form_submissions', 'shifts', 'role_edits', 'role_log', 'role_changes', 'department_posts', 'settings'] loop
    execute format('drop trigger if exists zz_bot_ping on public.%I', t);
  end loop;
end $$;
drop function if exists public.bot_ping();
drop function if exists public.bot_ping_trigger();
