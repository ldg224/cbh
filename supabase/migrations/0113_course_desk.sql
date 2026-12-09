-- 0113: course updates and the markers' to-do list (owner, 9 Dec 2026).
-- * course_notices.read_at: when the person saw the update on the website (the bot still DMs them as before).
-- * course_updates(dept) / course_updates_read(dept): my recent course updates (results, practical reports, new and due
--   courses) and marking them seen.
-- * course_desk(dept): for assessors, exams waiting to be marked and people ready for a practical evaluation (every
--   step before it done, no pass yet, not themselves). course_desk_counts(dept) gives the numbers for my_todo().
-- * course_progress_report: adds 'done' (ticked step ids) and 'last_active' for the Trainee progress page.
-- * my_todo: adds courses_mark, courses_assess (red) and courses_updates (orange) per department.

alter table public.course_notices add column if not exists read_at timestamptz;
create index if not exists course_notices_mine on public.course_notices (discord_id, created_at desc);

-- Every step before iid is done for who (passed quizzes and evaluations, ticked steps).
create or replace function public.course_before_done(cid uuid, iid text, who text)
returns boolean language sql stable security definer set search_path to '' as $$
  with items as (
    select i, mo * 100000 + io n from public.courses c, jsonb_array_elements(coalesce(c.content->'modules', '[]')) with ordinality m(m, mo),
      jsonb_array_elements(coalesce(m->'items', '[]')) with ordinality s(i, io) where c.id = cid),
  me as (select n from items where i->>'id' = iid)
  select exists (select 1 from me) and not exists (
    select 1 from items x where x.n < (select n from me) and not case x.i->>'kind'
      when 'quiz' then exists (select 1 from public.course_attempts a where a.course_id = cid and a.item_id = x.i->>'id' and a.discord_id = who and a.status = 'marked' and a.passed)
      when 'eval' then exists (select 1 from public.course_evaluations e where e.course_id = cid and e.item_id = x.i->>'id' and e.discord_id = who and e.status = 'submitted' and e.passed)
      else exists (select 1 from public.course_progress p where p.course_id = cid and p.item_id = x.i->>'id' and p.discord_id = who) end)
$$;

create or replace function public.course_updates(dept text default null)
returns jsonb language sql stable security definer set search_path to '' as $$
  with mine as (
    select n.* from public.course_notices n
    where n.discord_id = public.my_discord_id() and (dept is null or n.department = dept) and n.created_at > now() - interval '60 days')
  select jsonb_build_object('unread', (select count(*) from mine where read_at is null),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'course_id', x.course_id, 'course', x.title,
                'department', x.department, 'detail', x.detail, 'at', x.created_at, 'read', x.read_at is not null) order by x.created_at desc), '[]'::jsonb)
              from (select * from mine order by created_at desc limit 20) x))
$$;

create or replace function public.course_updates_read(dept text default null)
returns integer language plpgsql security definer set search_path to '' as $$
declare k int;
begin
  update public.course_notices n set read_at = now()
  where n.discord_id = public.my_discord_id() and n.read_at is null and (dept is null or n.department = dept);
  get diagnostics k = row_count; return k;
end $$;

create or replace function public.course_desk(dept text)
returns jsonb language sql stable security definer set search_path to '' as $$
  with me as (select public.my_discord_id() id),
  ok as (select public.course_can_assess(dept) yes),
  evals as (
    select c.id course_id, c.content->>'title' course, i->>'id' item_id, i->>'title' title
    from public.courses c, jsonb_array_elements(coalesce(c.content->'modules', '[]')) m, jsonb_array_elements(coalesce(m->'items', '[]')) i
    where c.department = dept and c.status = 'published' and i->>'kind' = 'eval' and (select yes from ok)),
  ready as (
    select e.*, p.discord_id, p.display_name name, p.avatar_url,
      exists (select 1 from public.course_evaluations v where v.course_id = e.course_id and v.item_id = e.item_id and v.discord_id = p.discord_id and v.status = 'submitted') again,
      (select max(v.created_at) from public.course_evaluations v where v.course_id = e.course_id and v.item_id = e.item_id and v.discord_id = p.discord_id and v.status = 'draft') draft_at
    from evals e join public.members p on public.course_in_audience(e.course_id, p.discord_id)
    where p.discord_id <> (select id from me)
      and not exists (select 1 from public.course_evaluations v where v.course_id = e.course_id and v.item_id = e.item_id and v.discord_id = p.discord_id and v.status = 'submitted' and v.passed)
      and public.course_before_done(e.course_id, e.item_id, p.discord_id))
  select jsonb_build_object(
    'to_mark', (select coalesce(jsonb_agg(jsonb_build_object('attempt_id', a.id, 'course_id', a.course_id, 'course', c.content->>'title', 'item_id', a.item_id,
                  'title', public.course_item(a.course_id, a.item_id)->>'title', 'discord_id', a.discord_id, 'name', coalesce(m.display_name, a.discord_id),
                  'avatar_url', m.avatar_url, 'submitted_at', a.submitted_at) order by a.submitted_at), '[]'::jsonb)
                from public.course_attempts a join public.courses c on c.id = a.course_id left join public.members m on m.discord_id = a.discord_id
                where c.department = dept and a.status = 'marking' and a.discord_id <> (select id from me) and (select yes from ok)),
    'practicals', (select coalesce(jsonb_agg(jsonb_build_object('course_id', r.course_id, 'course', r.course, 'item_id', r.item_id, 'title', r.title,
                  'discord_id', r.discord_id, 'name', r.name, 'avatar_url', r.avatar_url, 'again', r.again, 'draft_at', r.draft_at) order by r.again, r.name), '[]'::jsonb)
                from ready r))
$$;

create or replace function public.course_desk_counts(dept text)
returns jsonb language sql stable security definer set search_path to '' as $$
  select jsonb_build_object(
    'mark', case when public.course_can_assess(dept) then jsonb_array_length(public.course_desk(dept)->'to_mark') else 0 end,
    'assess', case when public.course_can_assess(dept) then jsonb_array_length(public.course_desk(dept)->'practicals') else 0 end,
    'updates', (select count(*) from public.course_notices n where n.discord_id = public.my_discord_id() and n.department = dept
                and n.read_at is null and n.created_at > now() - interval '60 days'))
$$;

CREATE OR REPLACE FUNCTION public.course_progress_report(cid uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('discord_id', m.discord_id, 'name', m.display_name, 'avatar_url', m.avatar_url,
      'rank', (select r.rank_label from public.roles r where r.id = any (m.role_ids) and r.kind = 'rank' and r.department = c.department order by r.rank_order desc limit 1),
      'counts', public.course_counts(cid, m.discord_id), 'done', (select coalesce(jsonb_agg(p.item_id), '[]'::jsonb) from public.course_progress p where p.course_id = cid and p.discord_id = m.discord_id),
      'last_active', greatest((select max(p.done_at) from public.course_progress p where p.course_id = cid and p.discord_id = m.discord_id),
                              (select max(coalesce(a.submitted_at, a.started_at)) from public.course_attempts a where a.course_id = cid and a.discord_id = m.discord_id)),
      'complete', public.course_complete(cid, m.discord_id),
      'quizzes', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'item_id', a.item_id, 'status', a.status, 'score', a.score, 'max_score', a.max_score,
                    'passed', a.passed, 'exits', a.exits, 'lock', a.lock_mode, 'ended_reason', a.ended_reason) order by a.started_at), '[]'::jsonb)
                  from public.course_attempts a where a.course_id = cid and a.discord_id = m.discord_id),
      'evaluations', (select coalesce(jsonb_agg(jsonb_build_object('item_id', e.item_id, 'status', e.status, 'passed', e.passed, 'levels', e.levels, 'assessor', e.assessor_name)), '[]'::jsonb)
                      from public.course_evaluations e where e.course_id = cid and e.discord_id = m.discord_id))
      order by m.display_name), '[]'::jsonb)
  from public.courses c join public.members m on public.course_in_audience(c.id, m.discord_id)
  where c.id = cid and (public.course_can_edit(c.department) or public.course_can_assess(c.department))
$function$;

CREATE OR REPLACE FUNCTION public.my_todo()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me text := public.my_discord_id(); d text; out jsonb := '{}'::jsonb; x jsonb;
  -- Inactivity thresholds (owner, 18 Nov 2026; adjust here): an orange note from NOTE_DAYS, red from ALERT_DAYS.
  note_days constant int := 14; alert_days constant int := 60;
  n_note int; n_alert int;
  quiet_on boolean := coalesce((select p.quiet_notes from public.user_prefs p where p.discord_id = me), true);
  n_apps int; n_att int; n_inact int; n_fail int; oldest timestamptz; att jsonb; inact jsonb;
begin
  if me is null then return out; end if;
  foreach d in array array(select dx.name from public.departments dx where dx.active order by dx.name) loop
    n_apps := 0; n_att := 0; n_inact := 0; n_fail := 0; n_note := 0; n_alert := 0; oldest := null; att := '[]'; inact := '[]';
    select count(*), min(s.created_at) into n_apps, oldest
      from public.form_submissions s join public.forms f on f.key = s.form_key
      where coalesce(f.department, f.review_team) = d and s.status = 'pending' and public.app_is_reviewer(f.key, me);
    if public.has_perm('meetings.attendance', d) or public.has_perm('meetings.manage', d) then
      select count(*), coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'at', m.scheduled_for) order by m.scheduled_for desc), '[]')
        into n_att, att
        from public.meetings m
        where m.department = d and m.status = 'ended' and coalesce(m.ended_at, m.scheduled_for) > now() - interval '14 days'
          and not exists (select 1 from public.meeting_attendance a where a.meeting_id = m.id);
    end if;
    if quiet_on and public.has_perm('activity.view', d) then
      with people as (
        select p.discord_id, p.display_name, p.joined_at from public.members p
        where exists (select 1 from public.roles r where r.id = any (p.role_ids) and r.department = d and r.kind in ('department', 'rank'))
          and p.discord_id <> me
      ), last_seen as (
        select p.*,
          (select max(s.started_at) from public.shifts s where s.discord_id = p.discord_id) last_shift,
          (select max(m.scheduled_for) from public.meeting_attendance a join public.meetings m on m.id = a.meeting_id
            where a.discord_id = p.discord_id and m.department = d and not a.guest and a.status in ('present', 'late')) last_meeting,
          exists (select 1 from public.shifts s where s.discord_id = p.discord_id and s.status <> 'ended') on_now
        from people p
      ), idle as (
        -- Days since they were last active: their last shift or meeting, or when they joined if neither.
        select l.*, extract(day from now() - greatest(l.last_shift, l.last_meeting, coalesce(l.joined_at, '-infinity'::timestamptz)))::int days
        from last_seen l where not l.on_now
      ), flagged as (
        -- Not if someone dealt with it and they haven't been active since (Dealt with), or it's snoozed / they're on
        -- leave until a date that hasn't passed (0049).
        select i.* from idle i where i.days >= note_days and not exists (
          select 1 from public.todo_dismissals x
          where x.department = d and x.kind = 'inactive' and x.target = i.discord_id
            and coalesce(greatest(i.last_shift, i.last_meeting), '-infinity'::timestamptz) <= coalesce(x.last_active, '-infinity'::timestamptz)
            and (x.until is null or x.until > now())))
      select count(*), count(*) filter (where days < alert_days), count(*) filter (where days >= alert_days),
             coalesce((select jsonb_agg(jsonb_build_object('discord_id', f.discord_id, 'name', f.display_name, 'days', f.days, 'last_shift', f.last_shift))
                       from (select * from flagged order by days desc limit 8) f), '[]')
        into n_inact, n_note, n_alert, inact from flagged;
    end if;
    if public.has_perm('history.view', d) or public.has_perm('members.edit', d) then
      select count(*) into n_fail from public.role_changes c where c.department = d and c.status = 'failed' and c.created_at > now() - interval '7 days'
        and not exists (select 1 from public.todo_dismissals x where x.kind = 'failed_change' and x.target = c.id::text);
    end if;
    if public.has_perm('dept.view', d) or n_apps > 0 or n_att > 0 or n_inact > 0 or n_fail > 0 then
      -- red = needs action now; orange = a note (inactivity under ALERT_DAYS)
      x := jsonb_build_object('apps', n_apps, 'apps_oldest', oldest, 'attendance', n_att, 'attendance_list', att,
                              'inactive', n_inact, 'inactive_note', n_note, 'inactive_alert', n_alert, 'inactive_list', inact,
                              'failed', n_fail, 'note_days', note_days, 'alert_days', alert_days,
                              'red', n_apps + n_att + n_fail + n_alert, 'orange', n_note,
                              'total', n_apps + n_att + n_inact + n_fail);
      out := out || jsonb_build_object(d, x);
    end if;
  end loop;
  -- Assigned courses (Alpha's course_my_todo(), 0056): the caller's own unfinished assigned courses, per department.
  -- red += overdue ('courses'), orange += not yet due ('courses_note'). A plain member gets just these.
  for d, x in select key, value from jsonb_each(coalesce(public.course_my_todo(), '{}'::jsonb)) loop
    out := out || jsonb_build_object(d, coalesce(out -> d, '{}'::jsonb) || jsonb_build_object(
      'courses', coalesce((x ->> 'courses')::int, 0), 'courses_note', coalesce((x ->> 'courses_note')::int, 0),
      'courses_list', coalesce(x -> 'courses_list', '[]'::jsonb),
      'red', coalesce((out -> d ->> 'red')::int, 0) + coalesce((x ->> 'courses')::int, 0),
      'orange', coalesce((out -> d ->> 'orange')::int, 0) + coalesce((x ->> 'courses_note')::int, 0),
      'total', coalesce((out -> d ->> 'total')::int, 0) + coalesce((x ->> 'courses')::int, 0) + coalesce((x ->> 'courses_note')::int, 0)));
  end loop;
  -- Course work for markers and updates for everyone (0113, owner 9 Dec 2026: "make it easier so I don't have to go
  -- into some hidden menu"). red += exams to mark + practicals ready to assess; orange += unread course updates.
  for d in select dx.name from public.departments dx where dx.active loop
    x := public.course_desk_counts(d);
    continue when coalesce((x->>'mark')::int, 0) + coalesce((x->>'assess')::int, 0) + coalesce((x->>'updates')::int, 0) = 0;
    out := out || jsonb_build_object(d, coalesce(out -> d, '{}'::jsonb) || jsonb_build_object(
      'courses_mark', (x->>'mark')::int, 'courses_assess', (x->>'assess')::int, 'courses_updates', (x->>'updates')::int,
      'red', coalesce((out -> d ->> 'red')::int, 0) + (x->>'mark')::int + (x->>'assess')::int,
      'orange', coalesce((out -> d ->> 'orange')::int, 0) + (x->>'updates')::int,
      'total', coalesce((out -> d ->> 'total')::int, 0) + (x->>'mark')::int + (x->>'assess')::int + (x->>'updates')::int));
  end loop;
  return out;
end $function$;

revoke execute on function public.course_before_done(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.course_desk_counts(text) from public, anon, authenticated;
revoke execute on function public.course_updates(text) from public, anon;
revoke execute on function public.course_updates_read(text) from public, anon;
revoke execute on function public.course_desk(text) from public, anon;
revoke execute on function public.course_progress_report(uuid) from public, anon;
revoke execute on function public.my_todo() from public, anon;
grant execute on function public.course_updates(text), public.course_updates_read(text), public.course_desk(text),
  public.course_progress_report(uuid), public.my_todo() to authenticated;
