-- 0114 (owner, 9 Dec 2026): practical reports from a "New practical report" button, extra-feedback reports, and exam
-- marks an assessor can change (half marks allowed).
--  * course_evaluations.purpose: 'assessment' (counts towards passing, as before) or 'feedback' (extra feedback only:
--    passed stays null, so it never counts as done or as not passed). observed_at: when the practical happened.
--  * course_eval_save gains purpose and observed_at.
--  * course_mark_attempt: marks given for any question replace the automatic mark; marks go in halves.
--  * course_view_base / course_progress_report give purpose, id, observed and submitted times; course_desk and
--    course_eval_get look at assessments only.
alter table public.course_evaluations add column if not exists purpose text not null default 'assessment'
  check (purpose in ('assessment', 'feedback'));
alter table public.course_evaluations add column if not exists observed_at timestamptz;

drop function if exists public.course_eval_save(uuid, text, text, jsonb, jsonb, boolean, date);
create function public.course_eval_save(cid uuid, iid text, who text, levels jsonb, comments jsonb, submit boolean,
    observed_on date default null, purpose text default 'assessment', observed_at timestamptz default null)
 returns bigint language plpgsql security definer set search_path to ''
as $function$
declare c public.courses; i jsonb := public.course_item(cid, iid); me text := public.my_discord_id(); e public.course_evaluations;
        need int; ok boolean := true; comp jsonb; v int; fb boolean := coalesce(course_eval_save.purpose, 'assessment') = 'feedback';
begin
  if coalesce(course_eval_save.purpose, 'assessment') not in ('assessment', 'feedback') then raise exception 'Unknown report type.'; end if;
  select * into c from public.courses where id = cid;
  if c.id is null or i is null or i->>'kind' <> 'eval' then raise exception 'Unknown evaluation.'; end if;
  if not public.course_can_assess(c.department) then raise exception 'You can''t carry out % evaluations.', c.department; end if;
  if who = me then raise exception 'You can''t evaluate yourself.'; end if;
  if not public.course_in_audience(cid, who) then raise exception 'That person isn''t on this course.'; end if;
  need := coalesce((i->>'pass_level')::int, 3);
  for comp in select * from jsonb_array_elements(coalesce(i->'competencies', '[]')) loop
    v := (levels->>(comp->>'id'))::int;
    if submit and not fb and (v is null or v not between 1 and 4) then raise exception 'Mark every competency before submitting.'; end if;
    if v is null or v < need then ok := false; end if;
  end loop;
  select * into e from public.course_evaluations x where x.course_id = cid and x.item_id = iid and x.discord_id = who and x.status = 'draft'
    and x.assessor_id = me and x.purpose = coalesce(course_eval_save.purpose, 'assessment');
  if e.id is null then
    insert into public.course_evaluations (course_id, item_id, discord_id, assessor_id, assessor_name, levels, comments, observed_on, purpose, observed_at)
    values (cid, iid, who, me, (select display_name from public.members where discord_id = me), coalesce(levels, '{}'), coalesce(comments, '{}'),
            coalesce(observed_on, observed_at::date), coalesce(course_eval_save.purpose, 'assessment'), observed_at)
    returning * into e;
  else
    update public.course_evaluations set levels = coalesce(course_eval_save.levels, '{}'), comments = coalesce(course_eval_save.comments, '{}'),
      observed_on = coalesce(course_eval_save.observed_on, course_eval_save.observed_at::date, observed_on),
      observed_at = coalesce(course_eval_save.observed_at, observed_at) where id = e.id;
  end if;
  if submit then
    update public.course_evaluations set status = 'submitted', submitted_at = now(), passed = case when fb then null else ok end where id = e.id;
    insert into public.course_notices (course_id, discord_id, kind, title, department, url, detail, ref)
    values (cid, who, 'result', c.content->>'title', c.department,
            'https://ldg224.github.io/cbh/#directors/' || public.dept_id_of(c.department) || '/courses/' || cid,
            coalesce(i->>'title', 'Your evaluation') || (case when fb then ': extra feedback from your assessor' when ok then ': passed' else ': not passed yet' end),
            'eval-' || e.id) on conflict do nothing;
  end if;
  return e.id;
end $function$;
revoke all on function public.course_eval_save(uuid, text, text, jsonb, jsonb, boolean, date, text, timestamptz) from public, anon;
grant execute on function public.course_eval_save(uuid, text, text, jsonb, jsonb, boolean, date, text, timestamptz) to authenticated;

create or replace function public.course_mark_attempt(attempt_id bigint, marks jsonb)
 returns void language plpgsql security definer set search_path to ''
as $function$
declare a public.course_attempts; c public.courses; i jsonb; q jsonb; mm jsonb; total numeric := 0; p numeric; pts numeric; me text := public.my_discord_id();
begin
  select * into a from public.course_attempts where id = attempt_id for update;
  select * into c from public.courses where id = a.course_id;
  if a.id is null or not public.course_can_assess(c.department) then raise exception 'You can''t mark this.'; end if;
  if a.discord_id = me then raise exception 'You can''t mark your own try.'; end if;
  if a.status <> 'marking' then raise exception 'This try has already been marked.'; end if;
  i := public.course_item(a.course_id, a.item_id); mm := coalesce(a.marks, '{}');
  for q in select * from jsonb_array_elements(coalesce(i->'questions', '[]')) loop
    continue when q->>'type' = 'section';
    pts := coalesce((q->>'points')::numeric, 1);
    -- A mark sent for a question replaces the automatic one; otherwise the automatic mark stands.
    p := coalesce((marks->>(q->>'id'))::numeric, (mm->>(q->>'id'))::numeric);
    if p is null then raise exception 'Give every written answer a mark.'; end if;
    if p < 0 or p > pts or p * 2 <> floor(p * 2) then raise exception 'Marks go from 0 to the question''s points, in halves.'; end if;
    mm := mm || jsonb_build_object(q->>'id', p); total := total + p;
  end loop;
  update public.course_attempts set marks = mm, score = total, status = 'marked',
    passed = total >= ceil(max_score * coalesce((i->>'pass_pct')::numeric, 80) / 100),
    marked_by = me, marked_by_name = (select display_name from public.members where discord_id = me), marked_at = now()
  where id = a.id;
  insert into public.course_notices (course_id, discord_id, kind, title, department, url, detail, ref)
  values (c.id, a.discord_id, 'result', c.content->>'title', c.department,
          'https://ldg224.github.io/cbh/#directors/' || public.dept_id_of(c.department) || '/courses/' || c.id,
          coalesce(i->>'title', 'Your exam') || ' has been marked', a.id::text) on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.course_desk(dept text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with me as (select public.my_discord_id() id),
  ok as (select public.course_can_assess(dept) yes),
  evals as (
    select c.id course_id, c.content->>'title' course, i->>'id' item_id, i->>'title' title
    from public.courses c, jsonb_array_elements(coalesce(c.content->'modules', '[]')) m, jsonb_array_elements(coalesce(m->'items', '[]')) i
    where c.department = dept and c.status = 'published' and i->>'kind' = 'eval' and (select yes from ok)),
  ready as (
    select e.*, p.discord_id, p.display_name name, p.avatar_url,
      exists (select 1 from public.course_evaluations v where v.course_id = e.course_id and v.item_id = e.item_id and v.discord_id = p.discord_id and v.status = 'submitted' and v.purpose = 'assessment') again,
      (select max(v.created_at) from public.course_evaluations v where v.course_id = e.course_id and v.item_id = e.item_id and v.discord_id = p.discord_id and v.status = 'draft' and v.purpose = 'assessment') draft_at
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
$function$;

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
      'evaluations', (select coalesce(jsonb_agg(jsonb_build_object('item_id', e.item_id, 'status', e.status, 'passed', e.passed, 'levels', e.levels, 'assessor', e.assessor_name, 'id', e.id, 'purpose', e.purpose, 'submitted_at', e.submitted_at) order by e.created_at), '[]'::jsonb)
                      from public.course_evaluations e where e.course_id = cid and e.discord_id = m.discord_id))
      order by m.display_name), '[]'::jsonb)
  from public.courses c join public.members m on public.course_in_audience(c.id, m.discord_id)
  where c.id = cid and (public.course_can_edit(c.department) or public.course_can_assess(c.department))
$function$;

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
        'items', (select coalesce(jsonb_agg(public.course_strip(i)), '[]'::jsonb) from jsonb_array_elements(coalesce(m->'items', '[]')) i))), '[]'::jsonb)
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

CREATE OR REPLACE FUNCTION public.course_eval_get(cid uuid, iid text, who text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select to_jsonb(e) from public.course_evaluations e where e.course_id = cid and e.item_id = iid and e.discord_id = who and e.purpose = 'assessment'
          order by (e.status = 'draft' and e.assessor_id = public.my_discord_id()) desc, e.created_at desc limit 1)
  from public.courses c where c.id = cid and public.course_can_assess(c.department)
$function$;

CREATE OR REPLACE FUNCTION public.course_marking(dept text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'course_id', a.course_id, 'course', c.content->>'title',
    'item_id', a.item_id, 'quiz', i->>'title', 'discord_id', a.discord_id, 'name', coalesce(m.display_name, a.discord_id),
    'avatar_url', m.avatar_url, 'submitted_at', a.submitted_at, 'answers', a.answers, 'marks', a.marks, 'questions', i->'questions', 'max_score', a.max_score, 'pass_pct', coalesce((i->>'pass_pct')::numeric, 80))
    order by a.submitted_at), '[]'::jsonb)
  from public.course_attempts a join public.courses c on c.id = a.course_id
  left join public.members m on m.discord_id = a.discord_id
  cross join lateral (select public.course_item(a.course_id, a.item_id) i) x
  where c.department = dept and a.status = 'marking' and public.course_can_assess(dept) and a.discord_id <> public.my_discord_id()
$function$;
