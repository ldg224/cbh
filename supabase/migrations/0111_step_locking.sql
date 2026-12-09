-- 0111: step locking. A step with "after_all": true ("Opens once every step before it is done") can't be started
-- (quiz_start) or ticked (course_item_done) until every step before it in the course is done for that person.
-- Used for the ADM-C0126 Final Exam, which opens only after the Practical Assessment is passed (user, 9 Dec 2026).

create or replace function public.course_item_ready(cid uuid, iid text, who text)
returns boolean language sql stable security definer set search_path to '' as $$
  with items as (
    select i, mo * 100000 + io n from public.courses c, jsonb_array_elements(coalesce(c.content->'modules', '[]')) with ordinality m(m, mo),
      jsonb_array_elements(coalesce(m->'items', '[]')) with ordinality s(i, io) where c.id = cid),
  me as (select n, i from items where i->>'id' = iid)
  select not coalesce(((select i from me)->>'after_all')::boolean, false) or not exists (
    select 1 from items x where x.n < (select n from me) and not case x.i->>'kind'
      when 'quiz' then exists (select 1 from public.course_attempts a where a.course_id = cid and a.item_id = x.i->>'id' and a.discord_id = who and a.status = 'marked' and a.passed)
      when 'eval' then exists (select 1 from public.course_evaluations e where e.course_id = cid and e.item_id = x.i->>'id' and e.discord_id = who and e.status = 'submitted' and e.passed)
      else exists (select 1 from public.course_progress p where p.course_id = cid and p.item_id = x.i->>'id' and p.discord_id = who) end)
$$;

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
  if not public.course_item_ready(cid, iid, me) then raise exception 'This opens once every step before it is done.'; end if;
  if i->>'kind' in ('quiz', 'eval') then raise exception 'Quizzes and evaluations are marked, not ticked.'; end if;
  insert into public.course_progress (course_id, discord_id, item_id) values (cid, me, iid) on conflict do nothing;
end $function$;

revoke execute on function public.course_item_ready(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.quiz_start(uuid, text) from public, anon;
revoke execute on function public.course_item_done(uuid, text) from public, anon;
grant execute on function public.quiz_start(uuid, text) to authenticated;
grant execute on function public.course_item_done(uuid, text) to authenticated;
