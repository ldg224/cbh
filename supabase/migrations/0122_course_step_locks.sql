-- 0122: lock or unlock single course steps, live, without republishing. For classes: the PowerPoints and activities stay
-- locked while someone presents them in a voice channel, then are unlocked for revision. Whoever can edit or assess the
-- department's courses sets the locks and can always open a locked step. Everyone else gets only its title: the file,
-- text and questions are never sent, and it can't be started or finished.
create table if not exists public.course_step_locks (
  course_id uuid not null references public.courses (id) on delete cascade,
  item_id text not null,
  locked_by text, locked_by_name text, locked_at timestamptz not null default now(),
  primary key (course_id, item_id));
alter table public.course_step_locks enable row level security;
revoke all on public.course_step_locks from public, anon, authenticated;

create or replace function public.course_step_staff(cid uuid) returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce((select public.course_can_edit(c.department) or public.course_can_assess(c.department) from public.courses c where c.id = cid), false) $$;

-- Is this step shut for the person asking?
create or replace function public.course_step_shut(cid uuid, iid text) returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.course_step_locks l where l.course_id = cid and l.item_id = iid) and not public.course_step_staff(cid) $$;

-- A step as course_view sends it.
create or replace function public.course_step_show(cid uuid, i jsonb, staff boolean) returns jsonb language sql stable security definer set search_path to '' as $$
  select case when not exists (select 1 from public.course_step_locks l where l.course_id = cid and l.item_id = i->>'id') then public.course_strip(i)
    when staff then public.course_strip(i) || '{"step_locked": true}'::jsonb
    else jsonb_build_object('id', i->>'id', 'kind', i->>'kind', 'title', i->>'title', 'step_locked', true) end $$;

-- A file is shut when a locked step uses it and no open step of the same course does.
create or replace function public.course_path_shut(cid uuid, p text) returns boolean language sql stable security definer set search_path to '' as $$
  with uses as (
    select exists (select 1 from public.course_step_locks l where l.course_id = cid and l.item_id = i->>'id') shut
    from public.courses c, jsonb_array_elements(coalesce(c.content->'modules', '[]')) m, jsonb_array_elements(coalesce(m->'items', '[]')) i
    where c.id = cid and p in (i->>'path', i->>'slides_path', i->>'doc_path'))
  select coalesce((select bool_and(shut) from uses), false) $$;

create or replace function public.course_locks(cid uuid) returns text[] language sql stable security definer set search_path to '' as $$
  select case when public.course_step_staff(cid) then
    coalesce((select array_agg(l.item_id order by l.item_id) from public.course_step_locks l where l.course_id = cid), '{}') end $$;

create or replace function public.course_set_locks(cid uuid, iids text[], locked boolean) returns text[] language plpgsql security definer set search_path to '' as $$
declare c public.courses; me text := public.my_discord_id();
begin
  select * into c from public.courses where id = cid;
  if c.id is null or c.status = 'archived' or not public.course_step_staff(cid) then raise exception 'You can''t lock steps on this course.'; end if;
  if course_set_locks.locked is null then raise exception 'Choose locked or unlocked.'; end if;
  if exists (select 1 from unnest(iids) x where not exists (
      select 1 from (values (c.content), (c.draft)) v(d), jsonb_array_elements(coalesce(v.d->'modules', '[]')) m, jsonb_array_elements(coalesce(m->'items', '[]')) i
      where i->>'id' = x)) then raise exception 'That step isn''t on this course any more. Refresh and try again.'; end if;
  if course_set_locks.locked then
    insert into public.course_step_locks (course_id, item_id, locked_by, locked_by_name)
    select distinct cid, x, me, (select display_name from public.members where discord_id = me) from unnest(iids) x on conflict do nothing;
  else delete from public.course_step_locks l where l.course_id = cid and l.item_id = any (iids); end if;
  return public.course_locks(cid);
end $$;

revoke all on function public.course_step_staff(uuid), public.course_step_shut(uuid, text), public.course_step_show(uuid, jsonb, boolean),
  public.course_path_shut(uuid, text), public.course_locks(uuid), public.course_set_locks(uuid, text[], boolean) from public, anon, authenticated;
grant execute on function public.course_locks(uuid), public.course_set_locks(uuid, text[], boolean) to authenticated;

-- The existing functions below are unchanged apart from the lock check.
CREATE OR REPLACE FUNCTION public.course_view_base(cid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.courses; me text := public.my_discord_id(); lock text; staff boolean;
begin
  select * into c from public.courses where id = cid;
  if c.id is null or c.status <> 'published' or not public.course_can_see(cid) then return null; end if;
  lock := public.course_lock(cid, me);
  staff := public.course_can_edit(c.department) or public.course_can_assess(c.department);
  return jsonb_build_object('id', c.id, 'department', c.department,
    'title', c.content->>'title', 'description', c.content->>'description', 'kind', c.content->>'kind',
    'color', c.content->>'color', 'audience_ranks', c.audience_ranks, 'opens_at', c.opens_at, 'due_at', public.course_due_at(cid),
    'prereq', (select jsonb_build_object('id', p.id, 'title', p.content->>'title') from public.courses p where p.id = c.prereq_id),
    'lock', lock, 'mine', public.course_in_audience(cid, me), 'complete', public.course_complete(cid, me),
    'counts', public.course_counts(cid, me), 'can_edit', public.course_can_edit(c.department), 'can_assess', public.course_can_assess(c.department),
    'modules', case when lock is null or staff then (
      select coalesce(jsonb_agg(jsonb_build_object('id', m->>'id', 'title', m->>'title',
        'items', (select coalesce(jsonb_agg(public.course_step_show(cid, i, staff)), '[]'::jsonb) from jsonb_array_elements(coalesce(m->'items', '[]')) i))), '[]'::jsonb)
      from jsonb_array_elements(coalesce(c.content->'modules', '[]')) m) else null end,
    'done', (select coalesce(jsonb_agg(p.item_id), '[]'::jsonb) from public.course_progress p where p.course_id = cid and p.discord_id = me),
    'attempts', (select coalesce(jsonb_agg(jsonb_build_object('item_id', a.item_id, 'id', a.id, 'status', a.status,
                   'submitted_at', a.submitted_at, 'score', case when a.status = 'marked' then a.score end,
                   'max_score', case when a.status = 'marked' then a.max_score end, 'ended_reason', a.ended_reason,
                   'passed', case when a.status = 'marked' then a.passed end) order by a.started_at), '[]'::jsonb)
                 from public.course_attempts a where a.course_id = cid and a.discord_id = me),
    'evaluations', (select coalesce(jsonb_agg(jsonb_build_object('item_id', e.item_id, 'levels', e.levels, 'comments', e.comments,
                      'passed', e.passed, 'assessor', e.assessor_name, 'submitted_at', e.submitted_at, 'id', e.id, 'purpose', e.purpose, 'observed_at', coalesce(e.observed_at, e.observed_on::timestamptz)) order by e.submitted_at), '[]'::jsonb)
                    from public.course_evaluations e where e.course_id = cid and e.discord_id = me and e.status = 'submitted'));
end $function$;

CREATE OR REPLACE FUNCTION public.course_file_ok(path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Library files: official CBH documents and course material decks (ADM-C0126-01.pdf, 0110) (library/CBH-XXX-000.pdf, -slides.pdf) and uploads (library/<dept>/<file>, 0109),
  -- readable by anyone who could read a course that uses them; uploads also by whoever may add to that department's library.
  select case when path ~ '^library/(CBH-[A-Z]{3}-[0-9]{3}(-slides)?|[A-Z]{3}-C[0-9]{4}-[0-9]{2})\.pdf$' or public.library_upload_path(path) then
    (public.library_upload_path(path) and public.library_can_add(split_part(path, '/', 2))) or coalesce((
      select bool_or(public.course_can_edit(c.department) or public.course_can_assess(c.department)
                     or (public.course_in_audience(c.id, public.my_discord_id()) and public.course_lock(c.id, public.my_discord_id()) is null and not public.course_path_shut(c.id, path)))
      from public.courses c
      where c.status <> 'archived'
        and (jsonb_path_exists(coalesce(c.content, '{}'), '$.modules[*].items[*] ? (@.slides_path == $p || @.doc_path == $p || @.path == $p)', jsonb_build_object('p', path))
          or jsonb_path_exists(coalesce(c.draft, '{}'), '$.modules[*].items[*] ? (@.slides_path == $p || @.doc_path == $p || @.path == $p)', jsonb_build_object('p', path)))), false)
  else coalesce((select public.course_can_edit(c.department) or public.course_can_assess(c.department)
                     or (public.course_in_audience(c.id, public.my_discord_id()) and public.course_lock(c.id, public.my_discord_id()) is null and not public.course_path_shut(c.id, path))
                   from public.courses c where c.id = public.course_file_course(path)), false) end
$function$;

CREATE OR REPLACE FUNCTION public.course_item_done(cid uuid, iid text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me text := public.my_discord_id(); i jsonb := public.course_item(cid, iid);
begin
  if i is null or not public.course_in_audience(cid, me) then raise exception 'This course isn''t open to you.'; end if;
  if public.course_lock(cid, me) is not null then raise exception 'This course isn''t open yet.'; end if;
  if public.course_step_shut(cid, iid) then raise exception 'This step is locked for now.'; end if;
  if not public.course_item_ready(cid, iid, me) then raise exception 'This opens once every step before it is done.'; end if;
  if i->>'kind' in ('quiz', 'eval') then raise exception 'Quizzes and evaluations are marked, not ticked.'; end if;
  insert into public.course_progress (course_id, discord_id, item_id) values (cid, me, iid) on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.quiz_start(cid uuid, iid text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me text := public.my_discord_id(); i jsonb := public.course_item(cid, iid); a public.course_attempts; t jsonb; resumed boolean := false; st jsonb;
begin
  if i is null or i->>'kind' <> 'quiz' then raise exception 'Unknown quiz.'; end if;
  if not public.course_in_audience(cid, me) then raise exception 'This course isn''t open to you.'; end if;
  if public.course_lock(cid, me) is not null then raise exception 'This course isn''t open yet.'; end if;
  if public.course_step_shut(cid, iid) then raise exception 'This step is locked for now.'; end if;
  if not public.course_item_ready(cid, iid, me) then raise exception 'This opens once every step before it is done.'; end if;
  if exists (select 1 from public.course_attempts x where x.course_id = cid and x.item_id = iid and x.discord_id = me and x.status = 'marking') then
    raise exception 'Your last try is still being marked.'; end if;
  if exists (select 1 from public.course_attempts x where x.course_id = cid and x.item_id = iid and x.discord_id = me and x.status = 'marked' and x.passed) then
    raise exception 'You''ve already passed this.'; end if;
  select * into a from public.course_attempts x where x.course_id = cid and x.item_id = iid and x.discord_id = me and x.status = 'in_progress';
  if a.id is not null then
    perform public.quiz_lock_check(a.id);
    select * into a from public.course_attempts where id = a.id;
    if a.status = 'in_progress' and a.lock_mode <> 'off' then
      insert into public.course_attempt_events (attempt_id, kind) values (a.id, 'resume');
      st := public.quiz_lock_event(a.id, 'exit', 'Came back to the exam (reload or another device)');
      select * into a from public.course_attempts where id = a.id;
    end if;
    if a.status = 'ended' then
      return jsonb_build_object('attempt_id', a.id, 'ended', true, 'ended_reason', a.ended_reason);
    end if;
    resumed := true;
  end if;
  if a.id is null then
    t := public.quiz_tries(cid, iid, me);
    if (t->>'used')::int >= (t->>'allowed')::int then raise exception 'You''ve used all your tries. Ask the department for another.'; end if;
    if (t->>'next_at') is not null and (t->>'next_at')::timestamptz > now() then
      raise exception 'You can try again on %.', to_char((t->>'next_at')::timestamptz at time zone 'Australia/Sydney', 'FMDD Mon "at" FMHH12:MI am'); end if;
    insert into public.course_attempts (course_id, item_id, discord_id, lock_mode)
    values (cid, iid, me, case when coalesce(i->>'lock', 'off') in ('fullscreen', 'phones') then i->>'lock' else 'off' end) returning * into a;
  end if;
  return jsonb_build_object('attempt_id', a.id, 'started_at', a.started_at, 'answers', coalesce(a.answers, '{}'::jsonb), 'resumed', resumed,
    'lock', a.lock_mode, 'exits', a.exits, 'out_since', a.out_since,
    'seconds_left', case when a.out_since is null then null else greatest(0, 30 - extract(epoch from now() - a.out_since))::int end,
    'title', i->>'title', 'exam', coalesce((i->>'exam')::boolean, false), 'time_limit_min', i->'time_limit_min',
    'questions', (select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', q->>'id', 'type', q->>'type', 'text', q->>'text',
                    'points', coalesce((q->>'points')::numeric, 1),
                    'options', (select jsonb_agg(jsonb_build_object('id', o->>'id', 'text', o->>'text')) from jsonb_array_elements(coalesce(q->'options', '[]')) o)))), '[]'::jsonb)
                  from jsonb_array_elements(coalesce(i->'questions', '[]')) q));
end $function$;
