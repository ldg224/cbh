-- 0124: editing a scheduled session's Discord message updates its post (the bot now shows that message on it).
-- Only change from before: announcement is in the list of details that mark the post for an update.
CREATE OR REPLACE FUNCTION public.sessions_shape()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Past sessions are history: their details can't change.
  if tg_op = 'UPDATE' and old.status in ('ended', 'cancelled')
     and (new.kind, new.department, new.note, new.host_discord_id, new.scheduled_for, new.announcement, new.ping)
         is distinct from (old.kind, old.department, old.note, old.host_discord_id, old.scheduled_for, old.announcement, old.ping) then
    raise exception 'Past sessions can''t be edited';
  end if;
  if new.kind = 'department' and new.department is null then raise exception 'Pick the department for a department session'; end if;
  if new.kind <> 'department' then new.department := null; end if;
  -- The host's name always comes from the members list, never from what the website sends.
  if tg_op = 'INSERT' or new.host_discord_id is distinct from old.host_discord_id or new.host_name is distinct from old.host_name then
    if public.member_display_name(new.host_discord_id) is null then
      if tg_op = 'INSERT' and new.host_discord_id is not null then
        null;   -- e.g. the bot or an old row: keep what was given
      else
        raise exception 'The host must be in the server';
      end if;
    else
      new.host_name := public.member_display_name(new.host_discord_id);
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.sched_dirty := new.status = 'scheduled';
  elsif new.status in ('scheduled', 'cancelled') and (new.status, new.scheduled_for, new.kind, new.department, new.note, new.announcement,
        new.host_name, new.host_discord_id) is distinct from (old.status, old.scheduled_for, old.kind, old.department, old.note, old.announcement,
        old.host_name, old.host_discord_id) then
    new.sched_dirty := true;
    new.sched_rev := old.sched_rev + 1;
  elsif new.status = 'live' and old.status = 'scheduled' and old.scheduled_message_id is not null then
    new.sched_dirty := true;
    new.sched_rev := old.sched_rev + 1;
  end if;
  if tg_op = 'UPDATE' and new.scheduled_for is distinct from old.scheduled_for then new.reminder_sent := false; end if;
  return new;
end $function$;
