-- 0112: fix quiz submissions. quiz_submit_core (0055) read the answers as quiz_submit.answers, which isn't in scope
-- there, so every submit failed with 'missing FROM-clause entry for table "quiz_submit"'. Found 9 Dec 2026, the first
-- time anyone submitted a quiz. Same function otherwise.
CREATE OR REPLACE FUNCTION public.quiz_submit_core(attempt_id bigint, answers jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.course_attempts; i jsonb; q jsonb; m jsonb := '{}'; held boolean := false; total numeric := 0; maxs numeric := 0; p numeric;
begin
  select * into a from public.course_attempts x where x.id = attempt_id and x.discord_id = public.my_discord_id() for update;
  if a.id is null or a.status <> 'in_progress' then raise exception 'This try has already been sent.'; end if;
  i := public.course_item(a.course_id, a.item_id);
  if i->>'time_limit_min' is not null and now() > a.started_at + make_interval(mins => (i->>'time_limit_min')::int + 2) then
    answers := coalesce(a.answers, '{}');   -- over time: what was saved counts
  end if;
  for q in select * from jsonb_array_elements(coalesce(i->'questions', '[]')) loop
    continue when q->>'type' = 'section';
    maxs := maxs + coalesce((q->>'points')::numeric, 1);
    p := public.quiz_auto_mark(q, answers->(q->>'id'));
    if p is null then held := true; else m := m || jsonb_build_object(q->>'id', p); total := total + p; end if;
  end loop;
  update public.course_attempts set answers = quiz_submit_core.answers, submitted_at = now(), marks = m, max_score = maxs,
    score = case when held then null else total end, status = case when held then 'marking' else 'marked' end,
    passed = case when held then null else total >= ceil(maxs * coalesce((i->>'pass_pct')::numeric, 80) / 100) end,
    marked_at = case when held then null else now() end
  where id = a.id;
  return public.quiz_result(a.id);
end $function$;

revoke execute on function public.quiz_submit_core(attempt_id bigint, answers jsonb) from public, anon, authenticated;
