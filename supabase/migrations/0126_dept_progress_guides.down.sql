-- Undo 0126. Deletes stars, sign-offs, requirements, guides and forum questions.
delete from public.rank_permissions where perm in ('chart.history_view', 'progress.sign', 'progress.manage', 'guides.manage', 'forum.manage');
alter table public.rank_permissions drop constraint if exists rank_permissions_perm_check;
alter table public.rank_permissions add constraint rank_permissions_perm_check check (perm in ('dept.view', 'activity.view', 'members.edit', 'history.view',
  'meetings.manage', 'meetings.attendance', 'applications.review', 'applications.settings', 'courses.manage', 'courses.assess', 'posts.manage',
  'chart.history_edit'));

create or replace function public.my_perms() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d.department, d.perms), '{}'::jsonb) from (
    select x.department, to_jsonb(array_agg(distinct x.perm order by x.perm)) as perms from (
      select dd.department, pp.perm
      from (select dx.name from public.departments dx where dx.active) dd(department)
      cross join (values ('dept.view'), ('activity.view'), ('members.edit'), ('history.view'), ('meetings.manage'),
                         ('meetings.attendance'), ('applications.review'), ('applications.settings'), ('courses.manage'),
                         ('courses.assess'), ('posts.manage'), ('chart.history_edit')) pp(perm)
      where public.has_perm(pp.perm, dd.department)
    ) x group by x.department
  ) d
$$;

create or replace function public.chart_case_access(c public.chart_cases, uid text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when c.status = 'void' then case when public.is_exec() then 'full' end
    when c.status = 'open' and (coalesce(c.owner_id = uid, false) or coalesce(c.pair_id = uid, false) or uid = any (c.worked_by) or public.chart_is_sup()
         or exists (select 1 from public.chart_requests q where q.case_id = c.id and (q.asked_by = uid or q.accepted_by = uid))) then 'full'
    when c.status = 'open' and exists (select 1 from public.chart_staff s where s.discord_id = uid and s.role = 'reception') then 'desk'
    when c.status <> 'open' and (public.is_exec() or uid = any (c.worked_by) or exists (select 1 from unnest(c.departments) d where public.directs_dept(d))) then 'full'
    when c.status <> 'open' and c.state = 'discharged' and c.discharged_at > now() - interval '2 hours'
         and exists (select 1 from public.chart_staff s where s.discord_id = uid and s.role = 'reception') then 'desk'
    else null end
$$;

drop function if exists public.my_charts(text), public.chart_star(bigint, boolean), public.dept_progress(text), public.progress_sign(text, text, text, boolean),
  public.progress_rules_save(text, integer, jsonb, text), public.dept_guides(text), public.dept_guide_save(text, jsonb), public.dept_guide_delete(bigint),
  public.dept_scope_save(text, integer, jsonb, jsonb), public.guide_lines(jsonb, integer), public.progress_state(text, text, integer, boolean),
  public.progress_since(text, text), public.progress_next(text, integer), public.progress_rank(text, text);
drop function if exists public.forum_list(text), public.forum_question(bigint), public.forum_ask(text, bigint, text, text), public.forum_answer(bigint, bigint, text),
  public.forum_best(bigint, bigint), public.forum_delete(bigint, bigint), public.forum_member(text);
drop table if exists public.forum_answers, public.forum_questions, public.chart_stars, public.progress_signs, public.dept_rank_info, public.dept_guides;
