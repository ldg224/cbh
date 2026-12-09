-- 0115 (owner, 9 Dec 2026, course v4): written feedback from markers, and explanations after a quick check.
--  * course_attempts.feedback: {question id: comment, "_overall": comment} written by the marker.
--  * course_mark_attempt gains feedback (optional).
--  * quiz_result gives each question's "why" (the explanation written into the course) and the marker's feedback.
alter table public.course_attempts add column if not exists feedback jsonb;
drop function if exists public.course_mark_attempt(bigint, jsonb);
CREATE OR REPLACE FUNCTION public.course_mark_attempt(attempt_id bigint, marks jsonb, feedback jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
    feedback = nullif(jsonb_strip_nulls(coalesce(course_mark_attempt.feedback, '{}')), '{}'),
    passed = total >= ceil(max_score * coalesce((i->>'pass_pct')::numeric, 80) / 100),
    marked_by = me, marked_by_name = (select display_name from public.members where discord_id = me), marked_at = now()
  where id = a.id;
  insert into public.course_notices (course_id, discord_id, kind, title, department, url, detail, ref)
  values (c.id, a.discord_id, 'result', c.content->>'title', c.department,
          'https://ldg224.github.io/cbh/#directors/' || public.dept_id_of(c.department) || '/courses/' || c.id,
          coalesce(i->>'title', 'Your exam') || ' has been marked', a.id::text) on conflict do nothing;
end $function$;
revoke all on function public.course_mark_attempt(bigint, jsonb, jsonb) from public, anon;
grant execute on function public.course_mark_attempt(bigint, jsonb, jsonb) to authenticated;
CREATE OR REPLACE FUNCTION public.quiz_result(attempt_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case when a.status = 'ended' then jsonb_build_object('status', 'ended', 'ended_reason', a.ended_reason)
    when a.status = 'marking' then jsonb_build_object('status', 'marking', 'results_in', i->>'results_in')
    else jsonb_build_object('status', a.status, 'score', a.score, 'max_score', a.max_score, 'passed', a.passed,
      'pass_pct', coalesce((i->>'pass_pct')::numeric, 80), 'feedback', a.feedback->>'_overall', 'marked_by', a.marked_by_name,
      'review', case when a.status = 'marked' and coalesce(i->>'reveal', 'after') in ('now', 'after') then (
        select jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id', q->>'id', 'type', q->>'type', 'text', q->>'text', 'points', coalesce((q->>'points')::numeric, 1),
          'options', q->'options', 'key', q->'key', 'accepted', q->'accepted', 'answer', a.answers->(q->>'id'), 'got', a.marks->(q->>'id'),
          'why', q->>'why', 'feedback', a.feedback->>(q->>'id'))))
        from jsonb_array_elements(coalesce(i->'questions', '[]')) q where q->>'type' <> 'section') end) end
  from public.course_attempts a, lateral (select public.course_item(a.course_id, a.item_id) i) x
  where a.id = quiz_result.attempt_id and a.discord_id = public.my_discord_id()
$function$;
