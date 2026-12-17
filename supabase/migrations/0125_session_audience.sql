-- 0125: who a session is for (owner, 17 Dec 2026).
-- A session now has three separate answers: what it is (kind: regular, training, event), whose it is (department, or none
-- for the whole hospital; departments lists them all when several run it together) and who can come (audience). A department-only session is seen
-- by that department, its hosts and people who can run sessions: not on the front page, home banner, calendar or check-in.
-- The website note and the Discord message become one Notes box (sessions.note, up to 500 characters).
alter table public.sessions add column if not exists audience text not null default 'everyone'
  check (audience in ('everyone', 'department'));
alter table public.sessions add column if not exists departments text[] not null default '{}';
-- Bot: every post it made, {"channel id": "message id"}. A department-only session is posted in each department's channel.
alter table public.sessions add column if not exists live_posts jsonb;
alter table public.sessions add column if not exists scheduled_posts jsonb;
grant insert (audience, departments), update (audience, departments) on public.sessions to authenticated;

create or replace function public.session_title(p_kind text, p_departments text[]) returns text
language sql immutable set search_path = '' as $$
  select btrim(case when cardinality(p_departments) > 1 then array_to_string(p_departments[:cardinality(p_departments) - 1], ', ') || ' and ' || p_departments[cardinality(p_departments)]
                    else coalesce(p_departments[1], '') end || ' ' || case p_kind when 'training' then 'Training' when 'event' then 'Event' else 'Session' end)
$$;
create or replace function public.session_visible(p_id bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.sessions s where s.id = p_id and (s.audience = 'everyone'
      or s.host_discord_id = public.my_discord_id()
      or exists (select 1 from public.session_hosts h where h.session_id = s.id and h.discord_id = public.my_discord_id())
      or exists (select 1 from public.my_roles() r where r.kind in ('department', 'rank') and r.department = any (s.departments))
      or public.can_run_sessions()))
$$;
revoke execute on function public.session_visible(bigint) from public, anon;
grant execute on function public.session_visible(bigint) to authenticated;

CREATE OR REPLACE FUNCTION public.sessions_shape()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare bad text;
begin
  -- 0125: departments is the full list; department stays as the first of them, for anything that still reads one.
  if tg_op = 'INSERT' then
    if cardinality(new.departments) = 0 and new.department is not null then new.departments := array[new.department]; end if;
  elsif new.departments is not distinct from old.departments and new.department is distinct from old.department then
    new.departments := case when new.department is null then '{}' when old.department = any (old.departments) and new.department <> all (old.departments)
                            then array_replace(old.departments, old.department, new.department) else array[new.department] end;
  end if;
  select coalesce(array_agg(x.d order by x.i), '{}') into new.departments
    from (select u.d, min(u.i) i from unnest(new.departments) with ordinality u(d, i) where u.d is not null group by u.d) x;
  if tg_op = 'INSERT' or new.departments is distinct from old.departments then
    select u.d into bad from unnest(new.departments) u(d) where not exists (select 1 from public.departments x where x.name = u.d) limit 1;
    if bad is not null then raise exception 'There''s no department called %', bad; end if;
  end if;
  new.department := new.departments[1];
  -- Past sessions are history: their details can't change.
  if tg_op = 'UPDATE' and old.status in ('ended', 'cancelled')
     and (new.kind, new.department, new.note, new.host_discord_id, new.scheduled_for, new.announcement, new.ping, new.audience, new.departments)
         is distinct from (old.kind, old.department, old.note, old.host_discord_id, old.scheduled_for, old.announcement, old.ping, old.audience, old.departments) then
    raise exception 'Past sessions can''t be edited';
  end if;
  -- 0125: what it is (kind), whose it is (department, or none = whole hospital) and who can come (audience) are separate.
  if new.kind = 'department' then   -- sent by a page that was open before 0125, or an old row
    if new.department is null then raise exception 'Pick the department for a department session'; end if;
    if tg_op = 'INSERT' or old.status in ('scheduled', 'live') then new.kind := 'regular'; end if;
  end if;
  if new.department is null then
    if new.audience = 'department' then raise exception 'Pick the department this is for'; end if;
  end if;
  if tg_op = 'UPDATE' and old.status = 'live' and (new.audience, new.departments) is distinct from (old.audience, old.departments) then
    raise exception 'Who a session is for can''t change while it''s live. End it and start a new one.';
  end if;
  -- One notes box (0125): an old page's separate Discord message becomes the notes.
  if new.status = 'scheduled' or tg_op = 'INSERT' then
    new.note := nullif(btrim(coalesce(nullif(btrim(new.announcement), ''), new.note, '')), ''); new.announcement := null;
    if char_length(new.note) > 500 then raise exception 'Notes can be up to 500 characters'; end if;
  end if;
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
        new.host_name, new.host_discord_id, new.audience, new.departments) is distinct from (old.status, old.scheduled_for, old.kind, old.department, old.note, old.announcement,
        old.host_name, old.host_discord_id, old.audience, old.departments) then
    new.sched_dirty := true;
    new.sched_rev := old.sched_rev + 1;
  elsif new.status = 'live' and old.status = 'scheduled' and old.scheduled_message_id is not null then
    new.sched_dirty := true;
    new.sched_rev := old.sched_rev + 1;
  end if;
  if tg_op = 'UPDATE' and new.scheduled_for is distinct from old.scheduled_for then new.reminder_sent := false; end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.sessions_cohost_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if current_user <> 'authenticated' then return new; end if;              -- the bot and migrations
  if new.chart_map is distinct from old.chart_map and 'live' in (old.status, new.status) and not public.can_run_sessions() then
    raise exception 'Change the floor plan on the Chart during a session';
  end if;
  if public.can_run_sessions() or old.host_discord_id = public.my_discord_id() then return new; end if;
  if new.host_discord_id is distinct from old.host_discord_id or new.host_name is distinct from old.host_name
     or new.ping is distinct from old.ping or new.announcement is distinct from old.announcement
     or new.kind is distinct from old.kind or new.audience is distinct from old.audience or new.departments is distinct from old.departments or new.department is distinct from old.department
     or new.scheduled_for is distinct from old.scheduled_for or new.location_kind is distinct from old.location_kind
     or new.location_text is distinct from old.location_text or new.chart_map is distinct from old.chart_map then
    raise exception 'Only the lead host or a session runner can change that';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.ev_upsert_session(new sessions)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare st timestamptz := coalesce(new.started_at, new.scheduled_for, new.created_at);
begin
  insert into public.events as e (kind, title, department, audience, starts_at, ends_at, duration_minutes, status, location_kind,
                                  location_text, host_discord_id, host_name, ping, session_id, created_by, created_by_name, created_at)
  values ('session',
          left(coalesce(nullif(btrim(regexp_replace(new.note, '\s+', ' ', 'g')), ''), public.session_title(new.kind, new.departments)), 100),
          new.department,
          case when new.audience = 'department' and new.department is not null then 'department' else 'hospital' end,
          st, coalesce(new.ended_at, st + interval '2 hours'),
          greatest(5, least(720, coalesce(extract(epoch from (new.ended_at - st))::int / 60, 120))),
          new.status, new.location_kind, new.location_text, new.host_discord_id, new.host_name, coalesce(new.ping, true),
          new.id, new.host_discord_id, new.host_name, new.created_at)
  on conflict (session_id) do update set
    title = excluded.title, department = excluded.department, audience = excluded.audience, starts_at = excluded.starts_at,
    ends_at = excluded.ends_at, duration_minutes = excluded.duration_minutes, status = excluded.status,
    location_kind = excluded.location_kind, location_text = excluded.location_text, host_discord_id = excluded.host_discord_id,
    host_name = excluded.host_name, ping = excluded.ping, updated_at = now();
end $function$;

CREATE OR REPLACE FUNCTION public.event_save(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me text := public.my_discord_id(); nm text; e public.events; k public.event_kinds;
  v_id bigint := (p ->> 'id')::bigint; v_kind text := p ->> 'kind'; v_dept text := nullif(p ->> 'department', '');
  v_aud text := coalesce(nullif(p ->> 'audience', ''), case when nullif(p ->> 'department', '') is null then 'hospital' else 'department' end);
  v_title text := btrim(coalesce(p ->> 'title', '')); v_start timestamptz := (p ->> 'starts_at')::timestamptz;
  v_mins int; v_ranks text[]; sid bigint; m public.meetings;
begin
  if me is null then raise exception 'Sign in first.'; end if;
  select m2.display_name into nm from public.members m2 where m2.discord_id = me;
  if v_id is not null then
    select * into e from public.events x where x.id = v_id for update;
    if not found then raise exception 'That event isn''t there any more.'; end if;
    if not public.event_can_edit(v_id) then raise exception 'You can''t change this event.'; end if;
    v_kind := e.kind; v_dept := e.department; v_aud := e.audience;   -- kind, department and audience don't move
  elsif not public.event_can_create(v_kind, v_dept, v_aud) then
    raise exception 'You can''t make % events here.', coalesce((select x.label from public.event_kinds x where x.kind = v_kind), 'these');
  end if;
  select * into k from public.event_kinds x where x.kind = v_kind;
  if char_length(v_title) = 0 or char_length(v_title) > 100 then raise exception 'Give it a title (up to 100 characters).'; end if;
  if v_start is null then raise exception 'Pick a date and time.'; end if;
  v_mins := coalesce((p ->> 'duration_minutes')::int, case when v_id is not null then e.duration_minutes end, k.default_minutes);
  if v_aud = 'ranks' then
    v_ranks := array(select jsonb_array_elements_text(p -> 'audience_ranks'));
    if coalesce(cardinality(v_ranks), 0) = 0 then raise exception 'Pick at least one rank.'; end if;
    if exists (select 1 from unnest(v_ranks) x where not exists (select 1 from public.roles r where r.id = x and r.kind = 'rank' and r.department = v_dept)) then
      raise exception 'Only % ranks can be picked.', v_dept; end if;
  end if;

  if v_kind = 'session' then
    if v_id is null then
      insert into public.sessions (status, scheduled_for, host_discord_id, host_name, kind, department, audience, note, ping, location_kind, location_text)
      values ('scheduled', v_start, me, nm, 'regular', v_dept, case when v_dept is not null and v_aud <> 'hospital' then 'department' else 'everyone' end, left(v_title, 100),
              coalesce((p ->> 'ping')::boolean, true), case when nullif(btrim(coalesce(p ->> 'location_text', '')), '') is null then 'discord' else coalesce(nullif(p ->> 'location_kind', ''), 'in_game') end,
              nullif(left(btrim(coalesce(p ->> 'location_text', '')), 80), ''))
      returning id into sid;
    else
      update public.sessions x set scheduled_for = v_start, note = case when v_title = btrim(e.title) then x.note else left(v_title, 100) end,   -- 0125: a title nobody touched never cuts the notes short
        ping = coalesce((p ->> 'ping')::boolean, x.ping),
        location_text = coalesce(nullif(left(p ->> 'location_text', 80), ''), x.location_text)
      where x.id = e.session_id and x.status = 'scheduled' returning id into sid;
      if sid is null then raise exception 'Only a session that hasn''t started can be changed.'; end if;
    end if;
    select * into e from public.events x where x.session_id = sid;
  elsif v_kind = 'meeting' then
    m := public.meeting_save(case when v_id is not null then e.meeting_id end, v_dept, v_title, v_start, v_mins,
                             nullif(p ->> 'location_text', ''), nullif(p ->> 'description', ''), coalesce((p ->> 'ping')::boolean, true));
    select * into e from public.events x where x.meeting_id = m.id;
  elsif v_id is null then
    if v_start < now() - interval '5 minutes' then raise exception 'Pick a time in the future.'; end if;
    insert into public.events (kind, title, description, department, audience, audience_ranks, starts_at, ends_at, duration_minutes,
                               location_kind, location_text, host_discord_id, host_name, ping, post_dirty, post_rev, created_by, created_by_name)
    values (v_kind, v_title, nullif(p ->> 'description', ''), v_dept, v_aud, v_ranks, v_start, v_start + make_interval(mins => v_mins), v_mins,
            nullif(p ->> 'location_kind', ''), nullif(left(p ->> 'location_text', 120), ''), me, nm, coalesce((p ->> 'ping')::boolean, true),
            true, 1, me, nm)
    returning * into e;
    insert into public.event_log (event_id, department, what, by_discord_id, by_name) values (e.id, v_dept, 'Planned ' || k.label || ': ' || v_title, me, nm);
  else
    if e.status <> 'scheduled' then raise exception 'Only an event that hasn''t started can be changed.'; end if;
    update public.events x set title = v_title, description = nullif(p ->> 'description', ''), starts_at = v_start,
      ends_at = v_start + make_interval(mins => v_mins), duration_minutes = v_mins,
      audience_ranks = case when v_aud = 'ranks' then v_ranks else x.audience_ranks end,
      location_kind = nullif(p ->> 'location_kind', ''), location_text = nullif(left(p ->> 'location_text', 120), ''),
      ping = coalesce((p ->> 'ping')::boolean, x.ping), detached = x.series_id is not null,
      reminder_sent = case when v_start <> x.starts_at then false else x.reminder_sent end,
      post_dirty = true, post_rev = x.post_rev + 1, updated_at = now()
    where x.id = v_id returning * into e;
    insert into public.event_log (event_id, department, what, by_discord_id, by_name) values (e.id, v_dept, 'Changed ' || k.label || ': ' || v_title, me, nm);
  end if;
  if v_id is not null and e.series_id is not null then update public.events x set detached = true where x.id = e.id; end if;
  return public.event_json(e.id);
end $function$;

CREATE OR REPLACE FUNCTION public.event_series_materialize(p_days integer DEFAULT 14)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare s public.event_series; d date; at timestamptz; n int := 0; sid bigint; mid bigint;
begin
  for s in select * from public.event_series x where x.active loop
    for d in select g::date from generate_series(greatest(current_date, s.starts_on), current_date + least(greatest(p_days, 1), 31), interval '1 day') g loop
      continue when s.ends_on is not null and d > s.ends_on;
      continue when not (extract(dow from d)::int = any (s.weekdays));
      at := (d + s.local_time) at time zone s.timezone;
      continue when at <= now() or exists (select 1 from public.events e where e.series_id = s.id and e.starts_at = at);
      if s.kind = 'session' then
        insert into public.sessions (status, scheduled_for, host_discord_id, host_name, kind, department, audience, note, ping, location_kind, location_text)
        values ('scheduled', at, s.host_discord_id, s.host_name, 'regular', s.department,
                case when s.audience <> 'hospital' and s.department is not null then 'department' else 'everyone' end, s.title, s.ping,
                case when nullif(btrim(coalesce(s.location_text, '')), '') is null then 'discord' else coalesce(s.location_kind, 'in_game') end,
                nullif(left(btrim(coalesce(s.location_text, '')), 80), ''))
        returning id into sid;
        update public.events e set series_id = s.id where e.session_id = sid;
      elsif s.kind = 'meeting' then
        insert into public.meetings (department, title, scheduled_for, duration_minutes, location, agenda, ping, created_by, created_by_name)
        values (s.department, s.title, at, s.duration_minutes, left(s.location_text, 120), s.description, s.ping, s.created_by, s.created_by_name)
        returning id into mid;
        update public.events e set series_id = s.id where e.meeting_id = mid;
      else
        insert into public.events (kind, title, description, department, audience, audience_ranks, starts_at, ends_at, duration_minutes,
                                   location_kind, location_text, host_discord_id, host_name, ping, series_id, post_dirty, post_rev,
                                   created_by, created_by_name)
        values (s.kind, s.title, s.description, s.department, s.audience, s.audience_ranks, at, at + make_interval(mins => s.duration_minutes),
                s.duration_minutes, s.location_kind, s.location_text, s.host_discord_id, s.host_name, s.ping, s.id, true, 1,
                s.created_by, s.created_by_name);
      end if;
      n := n + 1;
    end loop;
  end loop;
  return n;
end $function$;

CREATE OR REPLACE FUNCTION public.checkin_live_session()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.id from public.sessions x where x.status = 'live' and x.audience = 'everyone' order by x.started_at desc nulls last limit 1
$function$;

CREATE OR REPLACE FUNCTION public.checkin_status(p_discord_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare who text := public.chart_actor(p_discord_id); sid bigint := public.checkin_live_session(); act bigint; reason text; n int; wait_min int;
begin
  if who is null then raise exception 'Sign in first.'; end if;
  select k.id into act from public.chart_checkins k where k.discord_id = who and k.state in ('waiting', 'claimed', 'in_room');
  if not exists (select 1 from public.members m where m.discord_id = who) then reason := 'You''re not in the CareBeyond server.';
  elsif act is not null then reason := 'You''re already checked in.';
  elsif sid is null then reason := 'There''s no session running right now. Check in when a session is live.';
  else
    select count(*), ceil(extract(epoch from min(k.created_at) + interval '2 hours' - now()) / 60) into n, wait_min
      from public.chart_checkins k where k.discord_id = who and k.created_at > now() - interval '2 hours';
    if n >= 4 then reason := format('You''ve checked in a lot recently. Try again in %s minutes.', greatest(wait_min, 1));
    else
      select ceil(extract(epoch from max(k.ended_at) + interval '2 minutes' - now()) / 60) into wait_min
        from public.chart_checkins k where k.discord_id = who and k.state in ('cancelled', 'left') and k.ended_at > now() - interval '2 minutes';
      if wait_min is not null then reason := format('Please wait %s minute%s before checking in again.', greatest(wait_min, 1), case when greatest(wait_min, 1) = 1 then '' else 's' end); end if;
    end if;
  end if;
  return jsonb_build_object('session_live', sid is not null,
    'session', (select jsonb_build_object('id', x.id, 'started_at', x.started_at) from public.sessions x where x.id = sid),
    'next_session', (select jsonb_build_object('id', x.id, 'scheduled_for', x.scheduled_for) from public.sessions x
                     where x.status = 'scheduled' and x.audience = 'everyone' and x.scheduled_for > now() order by x.scheduled_for limit 1),
    'est_wait_min', case when act is not null then public.checkin_est_wait(act) end,
    'can_check_in', reason is null, 'reason', reason,
    'active', case when act is null then null else public.checkin_json(act) end,
    'feedback_due', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'case_id', k.case_id, 'ended_at', k.ended_at, 'staff_name', k.claimed_by_name) order by k.ended_at desc)
                     from public.chart_checkins k where k.discord_id = who and k.state = 'discharged' and k.rating is null and k.ended_at > now() - interval '7 days'), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.chart_hospital()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with st as (select case when not (select launched from public.chart_ops where id = 1) or not public.chart_anyone_on()
                               or exists (select 1 from public.sessions s where s.status = 'live' and s.audience <> 'everyone') then 'closed'   -- 0125: a department-only session is never public
                          when (select online_mode from public.chart_ops where id = 1) = 'walk_ins_only' then 'walk_ins_only' else 'open' end s),
       live as (select s.join_code from public.sessions s where s.status = 'live' and s.audience = 'everyone' order by s.started_at desc nulls last limit 1)
  select jsonb_build_object(
    'launched', (select launched from public.chart_ops where id = 1),   -- v1.3: false = the Chart isn't open yet (state is then 'closed')
    'state', (select s from st),
    'session', case when exists (select 1 from live) then 'live' else 'none' end,
    'join_code', coalesce((select nullif(join_code, '') from live), (select x.value #>> '{}' from public.settings x where x.key = 'join_code')),
    'next_session_at', case when (select s from st) = 'closed' or not exists (select 1 from live) then
        (select min(s.scheduled_for) from public.sessions s where s.status = 'scheduled' and s.audience = 'everyone' and s.scheduled_for > now()) end,
    'wait_hint', case when (select s from st) <> 'closed' then ((public.chart_waits()->'adults'->>'wait_max')::int) end,
    'waits', case when (select s from st) <> 'closed' then public.chart_waits() end)
$function$;

CREATE OR REPLACE FUNCTION public.home_counts()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  me text := public.my_discord_id();
  is_mem boolean := public.is_member();
  staff boolean := public.is_team();
  adm boolean := public.is_admin();
  ex boolean := public.is_exec();
  week_start timestamptz := date_trunc('week', now() at time zone 'Australia/Sydney') at time zone 'Australia/Sydney';
  day_start timestamptz := date_trunc('day', now() at time zone 'Australia/Sydney') at time zone 'Australia/Sydney';
  code text := (select s.value #>> '{}' from public.settings s where s.key = 'join_code');
  out jsonb;
begin
  if not is_mem then return null; end if;
  out := jsonb_build_object(
    'session', jsonb_build_object(
      'live', (select jsonb_build_object('id', x.id, 'host_name', x.host_name, 'started_at', x.started_at,
                                         'join_code', coalesce(x.join_code, code), 'note', x.note,
                                         'kind', x.kind, 'department', x.department, 'departments', x.departments, 'audience', x.audience)
               from public.sessions x where x.status = 'live' and public.session_visible(x.id) order by x.started_at desc limit 1),
      'next', (select jsonb_build_object('id', x.id, 'scheduled_for', x.scheduled_for, 'host_name', x.host_name, 'note', x.note,
                                         'kind', x.kind, 'department', x.department, 'departments', x.departments, 'audience', x.audience)
               from public.sessions x where x.status = 'scheduled' and x.scheduled_for > now() and public.session_visible(x.id)
               order by x.scheduled_for limit 1),
      'code', code),
    'last_session_ended_at', (select max(x.ended_at) from public.sessions x where x.status = 'ended' and x.audience = 'everyone'),
    'members_total', (select count(*) from public.members),
    'my_shift', (select jsonb_build_object('id', s.id, 'status', s.status, 'department', s.department,
                                           'started_at', s.started_at, 'break_seconds', s.break_seconds,
                                           'break_started_at', s.break_started_at)
                 from public.shifts s where s.discord_id = me and s.status <> 'ended' limit 1),
    'my_week_hours', coalesce((select round(sum(public.shift_seconds(s)) / 3600.0, 2) from public.shifts s
                               where s.discord_id = me and s.started_at >= week_start), 0),
    'failed_mine', (select count(*) from public.mod_cases c where c.status = 'failed'
                    and c.moderator_discord_id = me and c.dismissed_at is null),
    'apps_waiting', (select count(*) from public.form_submissions f
                     where f.status = 'pending' and public.can_review_form(f.form_key)),
    'apps_oldest_at', (select min(f.created_at) from public.form_submissions f
                       where f.status = 'pending' and public.can_review_form(f.form_key)),
    'tickets_open', (select count(*) from public.tickets t where t.status <> 'closed' and public.leads_team(t.team)),
    'tickets_latest', (select jsonb_build_object('id', t.id, 'subject', t.subject, 'name', t.opener_name, 'team', t.team)
                       from public.tickets t where t.status <> 'closed' and public.leads_team(t.team)
                       order by t.created_at desc limit 1),
    -- staff and above
    'on_shift', case when staff then (
        select jsonb_build_object(
          'total', count(*),
          'on_break', count(*) filter (where s.status = 'break'),
          'by_dept', coalesce((select jsonb_object_agg(d.department, d.n) from (
                       select x.department, count(*) n from public.shifts x where x.status <> 'ended'
                       group by x.department) d), '{}'::jsonb),
          'people', coalesce((select jsonb_agg(p) from (
                       select coalesce(m.display_name, x.name) as name, m.avatar_url, x.department, x.status
                       from public.shifts x left join public.members m on m.discord_id = x.discord_id
                       where x.status <> 'ended' order by x.started_at limit 6) p), '[]'::jsonb))
        from public.shifts s where s.status <> 'ended') else null end,
    'dept_members', case when staff then coalesce((select jsonb_object_agg(d.department, d.n) from (
        select r.department, count(distinct m.discord_id) n from public.members m
        join public.roles r on r.id = any (m.role_ids)
        where r.kind in ('department', 'rank') and r.department is not null group by r.department) d), '{}'::jsonb)
      else null end,
    'dept_on_now', case when staff then coalesce((select jsonb_object_agg(d.department, d.n) from (
        select x.department, count(*) n from public.shifts x where x.status <> 'ended' group by x.department) d), '{}'::jsonb)
      else null end,
    -- admins
    'actions_week', case when adm then (select count(*) from public.mod_cases c
        where c.status = 'done' and c.revoked_at is null and c.created_at >= now() - interval '7 days') else null end,
    'active_warnings', case when adm then (select count(*) from public.mod_cases c
        where c.action = 'warn' and c.status = 'done' and c.revoked_at is null) else null end,
    'logs_today', case when adm then (select jsonb_build_object(
        'deleted', count(*) filter (where l.type = 'message_delete'),
        'edited', count(*) filter (where l.type = 'message_edit'),
        'joins_leaves', count(*) filter (where l.type in ('member_join', 'member_leave')),
        'roles', count(*) filter (where l.type in ('roles_change', 'nickname_change')))
        from public.discord_logs l where l.at >= day_start) else null end,
    -- execs
    'hospital_hours_week', case when ex then coalesce((select round(sum(public.shift_seconds(s)) / 3600.0, 2)
        from public.shifts s where s.started_at >= week_start), 0) else null end
  );
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.event_visible_to(p_id bigint, who text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare e public.events;
begin
  if who is null or not exists (select 1 from public.members m where m.discord_id = who) then return false; end if;
  select * into e from public.events x where x.id = p_id;
  if not found then return false; end if;
  if public.ev_is_owner(who) or e.host_discord_id = who
     or exists (select 1 from public.event_hosts h where h.event_id = p_id and h.discord_id = who)
     or exists (select 1 from public.event_attendance a where a.event_id = p_id and a.discord_id = who) then return true; end if;
  if e.audience = 'hospital' then return true; end if;
  if e.session_id is not null then   -- 0125: any of the session's departments; people who run sessions see them all
    return (who = public.my_discord_id() and public.session_visible(e.session_id))
      or exists (select 1 from public.sessions s, unnest(s.departments) d where s.id = e.session_id and (public.ev_in_dept(who, d) or public.ev_leads(who, d)));
  end if;
  if e.audience = 'department' then return public.ev_in_dept(who, e.department) or public.ev_leads(who, e.department); end if;
  return exists (select 1 from public.ev_roles(who) r where r.id = any (e.audience_ranks)) or public.ev_leads(who, e.department);
end $function$;

CREATE OR REPLACE FUNCTION public.event_json(p_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'id', e.id, 'kind', e.kind, 'kind_label', k.label, 'kind_icon', k.icon, 'kind_colour', k.colour,
    'title', e.title, 'description', e.description, 'department', e.department,
    'departments', coalesce((select to_jsonb(s.departments) from public.sessions s where s.id = e.session_id), case when e.department is null then '[]'::jsonb else jsonb_build_array(e.department) end),
    'audience', e.audience, 'audience_ranks', e.audience_ranks,
    'starts_at', e.starts_at, 'ends_at', coalesce(e.ends_at, e.starts_at + make_interval(mins => e.duration_minutes)),
    'duration_minutes', e.duration_minutes, 'status', e.status, 'cancel_reason', e.cancel_reason,
    'location_kind', e.location_kind, 'location_text', e.location_text, 'host_name', e.host_name, 'host_discord_id', e.host_discord_id,
    'series_id', e.series_id, 'session_id', e.session_id, 'meeting_id', e.meeting_id,
    'going', (select count(*) from public.event_rsvps r where r.event_id = e.id and r.response = 'going'),
    'maybe', (select count(*) from public.event_rsvps r where r.event_id = e.id and r.response = 'maybe'),
    'my_rsvp', (select r.response from public.event_rsvps r where r.event_id = e.id and r.discord_id = public.my_discord_id()),
    'attended', (select a.status from public.event_attendance a where a.event_id = e.id and a.discord_id = public.my_discord_id()),
    'rsvp', k.rsvp, 'attendance', k.attendance, 'counts_activity', k.counts_activity,
    'can_edit', public.event_can_edit(e.id),
    'can_rsvp', k.rsvp and e.status in ('scheduled', 'live'),
    'join_code', case when e.kind = 'session' and (e.status = 'live' or (e.status = 'scheduled' and e.starts_at <= now() + interval '30 minutes'))
                      then (select s.join_code from public.sessions s where s.id = e.session_id) end)
  from public.events e join public.event_kinds k on k.kind = e.kind
  where e.id = p_id
$function$;

CREATE OR REPLACE FUNCTION public.events_feed(p_from timestamp with time zone DEFAULT (now() - '02:00:00'::interval), p_to timestamp with time zone DEFAULT (now() + '14 days'::interval), p_department text DEFAULT NULL::text, p_kinds text[] DEFAULT NULL::text[], p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(public.event_json(x.id) order by x.starts_at, x.id), '[]'::jsonb)
  from (select e.id, e.starts_at from public.events e
        where coalesce(e.ends_at, e.starts_at + make_interval(mins => e.duration_minutes)) >= coalesce(p_from, now() - interval '2 hours')
          and e.starts_at <= coalesce(p_to, now() + interval '14 days')
          and (p_department is null or e.department = p_department or exists (select 1 from public.sessions s where s.id = e.session_id and p_department = any (s.departments)) or e.audience = 'hospital')
          and (case when p_kinds is null then e.status <> 'cancelled' else e.kind = any (p_kinds) end)
          and public.event_visible_to(e.id, public.my_discord_id())
        order by e.starts_at, e.id
        limit least(greatest(coalesce(p_limit, 50), 1), 200)) x
$function$;

drop function public.session_history(integer);
CREATE OR REPLACE FUNCTION public.session_history(max_rows integer DEFAULT 30)
 RETURNS TABLE(id bigint, kind text, department text, note text, host_name text, started_at timestamp with time zone, ended_at timestamp with time zone, minutes integer, staff_count integer, staff_hours numeric, staff jsonb, location_kind text, location_text text, hosts jsonb, audience text, departments text[])
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select x.id, x.kind, x.department, x.note, x.host_name, x.started_at, x.ended_at,
    (extract(epoch from (x.ended_at - x.started_at)) / 60)::integer,
    (select count(distinct s.discord_id)::integer from public.shifts s
      where s.started_at < x.ended_at and coalesce(s.ended_at, now()) > x.started_at),
    coalesce((select round(sum(
        greatest(0, extract(epoch from (least(coalesce(s.ended_at, now()), x.ended_at) - greatest(s.started_at, x.started_at)))
          * (1 - least(1, s.break_seconds / greatest(1, extract(epoch from (coalesce(s.ended_at, now()) - s.started_at))))))
      ) / 3600.0, 2)
      from public.shifts s where s.started_at < x.ended_at and coalesce(s.ended_at, now()) > x.started_at), 0),
    coalesce((select jsonb_agg(p) from (
      select distinct on (s.discord_id) coalesce(m.display_name, s.name) as name, m.avatar_url, s.department
      from public.shifts s left join public.members m on m.discord_id = s.discord_id
      where s.started_at < x.ended_at and coalesce(s.ended_at, now()) > x.started_at
      order by s.discord_id, s.started_at limit 8) p), '[]'::jsonb),
    x.location_kind, x.location_text,
    jsonb_build_array(jsonb_build_object('name', x.host_name, 'is_lead', true))
      || coalesce((select jsonb_agg(jsonb_build_object('name', h.name, 'is_lead', false) order by h.name)
                   from public.session_hosts h where h.session_id = x.id), '[]'::jsonb),
    x.audience, x.departments
  from public.sessions x
  where public.can_run_sessions() and x.status = 'ended' and x.started_at is not null and x.ended_at is not null
  order by x.started_at desc
  limit greatest(1, least(coalesce(max_rows, 30), 200))
$function$;
revoke all on function public.session_history(integer) from public, anon;
grant execute on function public.session_history(integer) to authenticated;

-- Every session so far: the list is its one department. (Triggers off: past sessions can't be edited, and nothing should post.)
alter table public.sessions disable trigger user;
update public.sessions set departments = array[department] where department is not null and cardinality(departments) = 0;
alter table public.sessions enable trigger user;

drop policy if exists sessions_read on public.sessions;
create policy sessions_read on public.sessions for select to authenticated
  using (public.is_member() and (audience = 'everyone' or host_discord_id = public.my_discord_id() or public.can_run_sessions() or public.session_visible(id)));
drop policy if exists session_hosts_read on public.session_hosts;
create policy session_hosts_read on public.session_hosts for select to authenticated using (public.is_member() and public.session_visible(session_id));

-- Planned sessions from before: the Discord message joins the notes, "department" becomes a session run by that department.
update public.sessions set kind = kind where status = 'scheduled';
