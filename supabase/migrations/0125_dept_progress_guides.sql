-- 0125: My Charts, My Progress and Guides (department tabs, deptmine.js).
-- 1. Five rank permissions, set per rank in Ranks & Permissions (Directors and owners have them through has_perm):
--      chart.history_view  open Chart History: every closed case in the department (members keep their own, in My Charts)
--      progress.sign       see the team's progress and sign requirements off, for people below their own rank
--      progress.manage     set what each rank needs
--      guides.manage       add, edit and delete guides and notes
--      forum.manage        choose the best answer and delete anyone's questions and answers
-- 2. My Charts: the caller's own closed cases in any department, with private stars.
-- 3. Progress: what each rank needs, counted by the website or signed off by a senior. It never changes anyone's rank.
-- 4. Guides: notes, how-tos, example patients and what each rank can do.
-- 5. Questions: a forum for each department; the bot posts new questions in the department's chat.
-- Warnings stay private: someone who can't see Records gets 'private' instead of whether a member has one.

-- ---------- 1. permissions ----------
alter table public.rank_permissions drop constraint if exists rank_permissions_perm_check;
alter table public.rank_permissions add constraint rank_permissions_perm_check check (perm in ('dept.view', 'activity.view', 'members.edit', 'history.view',
  'meetings.manage', 'meetings.attendance', 'applications.review', 'applications.settings', 'courses.manage', 'courses.assess', 'posts.manage',
  'chart.history_edit', 'chart.history_view', 'progress.sign', 'progress.manage', 'guides.manage', 'forum.manage'));

create or replace function public.my_perms() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(d.department, d.perms), '{}'::jsonb) from (
    select x.department, to_jsonb(array_agg(distinct x.perm order by x.perm)) as perms from (
      select dd.department, pp.perm
      from (select dx.name from public.departments dx where dx.active) dd(department)
      cross join (values ('dept.view'), ('activity.view'), ('members.edit'), ('history.view'), ('meetings.manage'),
                         ('meetings.attendance'), ('applications.review'), ('applications.settings'), ('courses.manage'),
                         ('courses.assess'), ('posts.manage'), ('chart.history_edit'), ('chart.history_view'),
                         ('progress.sign'), ('progress.manage'), ('guides.manage'), ('forum.manage')) pp(perm)
      where public.has_perm(pp.perm, dd.department)
    ) x group by x.department
  ) d
$$;

-- Starting ranks; each Director can change them.
insert into public.rank_permissions (role_id, perm)
select r.id, 'chart.history_view' from public.roles r where r.kind = 'rank'
  and ((r.department in ('Nursing', 'Medical') and r.rank_label in ('Year 4', 'Year 5')) or (r.department = 'Surgical' and r.rank_label = 'Year 3'))
union all
select r.id, p.perm from public.roles r cross join (values ('progress.sign'), ('forum.manage')) p(perm) where r.kind = 'rank'
  and ((r.department in ('Nursing', 'Medical') and r.rank_label in ('Year 3', 'Year 4', 'Year 5')) or (r.department = 'Surgical' and r.rank_label = 'Year 3')
    or (r.department in ('Paramedicine', 'Lab', 'Pharmacy') and r.rank_label = 'Year 2') or (r.department in ('Administration', 'Community Engagement') and r.rank_label = 'Leader'))
on conflict do nothing;

-- Closed cases: also open to ranks with chart.history_view in one of the case's departments. Open cases are unchanged.
create or replace function public.chart_case_access(c public.chart_cases, uid text) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when c.status = 'void' then case when public.is_exec() then 'full' end
    when c.status = 'open' and (coalesce(c.owner_id = uid, false) or coalesce(c.pair_id = uid, false) or uid = any (c.worked_by) or public.chart_is_sup()
         or exists (select 1 from public.chart_requests q where q.case_id = c.id and (q.asked_by = uid or q.accepted_by = uid))) then 'full'
    when c.status = 'open' and exists (select 1 from public.chart_staff s where s.discord_id = uid and s.role = 'reception') then 'desk'
    when c.status <> 'open' and (public.is_exec() or uid = any (c.worked_by)
         or exists (select 1 from unnest(c.departments) d where public.has_perm('chart.history_view', d))) then 'full'
    when c.status <> 'open' and c.state = 'discharged' and c.discharged_at > now() - interval '2 hours'
         and exists (select 1 from public.chart_staff s where s.discord_id = uid and s.role = 'reception') then 'desk'
    else null end
$$;

-- ---------- tables (read and written only through the functions below) ----------
create table if not exists public.chart_stars (
  discord_id text not null,
  case_id    bigint not null references public.chart_cases (id) on delete cascade,
  at         timestamptz not null default now(),
  primary key (discord_id, case_id));

-- One row per rank: what it takes to reach it, who decides, and what it can do.
create table if not exists public.dept_rank_info (
  department text not null references public.departments (name) on update cascade on delete cascade,
  rank_order integer not null,
  rules      jsonb not null default '[]' check (jsonb_typeof(rules) = 'array' and jsonb_array_length(rules) <= 20),
  decides    text check (char_length(decides) <= 120),
  alone      text[] not null default '{}',
  ask        text[] not null default '{}',
  updated_by text, updated_at timestamptz not null default now(),
  primary key (department, rank_order));

create table if not exists public.progress_signs (
  id         bigint generated always as identity primary key,
  department text not null references public.departments (name) on update cascade on delete cascade,
  discord_id text not null,
  rule_id    text not null,
  label      text not null,
  signed_by  text not null, signed_by_name text,
  at         timestamptz not null default now());
create index if not exists progress_signs_who on public.progress_signs (discord_id, department, rule_id);

create table if not exists public.dept_guides (
  id         bigint generated always as identity primary key,
  department text not null references public.departments (name) on update cascade on delete cascade,
  section    text not null check (section in ('Notes', 'How To', 'Example Patients')),
  title      text not null check (char_length(btrim(title)) between 1 and 80),
  sub        text check (char_length(sub) <= 120),
  steps      text[] not null check (cardinality(steps) between 1 and 30),
  avoid      text check (char_length(avoid) <= 200),
  updated_by text, updated_at timestamptz not null default now());
create index if not exists dept_guides_dept on public.dept_guides (department, id);

alter table public.chart_stars enable row level security;
alter table public.dept_rank_info enable row level security;
alter table public.progress_signs enable row level security;
alter table public.dept_guides enable row level security;
revoke all on public.chart_stars, public.dept_rank_info, public.progress_signs, public.dept_guides from public, anon, authenticated;

-- ---------- 2. My Charts ----------
create or replace function public.my_charts(p_department text) returns jsonb
language sql stable security definer set search_path = '' as $$
  with me as (select public.my_discord_id() id),
  mine as (
    select c.*, coalesce(c.discharged_at, c.closed_at) ended, exists (select 1 from public.chart_stars s where s.discord_id = me.id and s.case_id = c.id) starred
    from public.chart_cases c, me where c.state is not null and c.status = 'closed' and me.id = any (c.worked_by)),
  month as (select * from mine where date_trunc('month', ended at time zone 'America/New_York') = date_trunc('month', now() at time zone 'America/New_York')),
  top as (select min(btrim(diagnosis)) d, count(*) n from mine where nullif(btrim(diagnosis), '') is not null group by lower(btrim(diagnosis)) order by n desc, 1 limit 1),
  latest as (select id from mine order by ended desc nulls last, id desc limit 200)
  select jsonb_build_object(
    'month', jsonb_build_object('patients', (select count(*) from month)),
    'rating', (select round(avg(rating), 1) from mine), 'rated', (select count(rating) from mine),
    'top', (select d from top), 'top_n', (select n from top), 'total', (select count(*) from mine),
    'rows', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'patient_name', m.patient_name, 'age', m.age, 'diagnosis', nullif(btrim(m.diagnosis), ''), 'esi', m.esi,
        'outcome', m.outcome, 'closed_at', m.ended, 'rating', m.rating, 'team', nullif(m.team, 'Any'), 'starred', m.starred) order by m.ended desc nulls last, m.id desc)
      from mine m where m.starred or m.id in (select id from latest)), '[]'))
  from me where me.id is not null
$$;

create or replace function public.chart_star(p_case bigint, p_on boolean) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare me text := public.my_discord_id();
begin
  if me is null or not exists (select 1 from public.chart_cases c where c.id = p_case and c.status = 'closed' and me = any (c.worked_by)) then
    raise exception 'You can only star patients you looked after.'; end if;
  if p_on then insert into public.chart_stars (discord_id, case_id) values (me, p_case) on conflict do nothing;
  else delete from public.chart_stars s where s.discord_id = me and s.case_id = p_case; end if;
  return coalesce(p_on, false);
end $$;

-- ---------- 3. Progress ----------
-- Someone's highest rank in a department (null: none).
create or replace function public.progress_rank(p_who text, p_department text) returns integer
language sql stable security definer set search_path = '' as $$
  select max(r.rank_order) from public.members m join public.roles r on r.id = any (m.role_ids)
  where m.discord_id = p_who and r.kind = 'rank' and r.department = p_department
$$;
-- The next rank up, below Director (null: none).
create or replace function public.progress_next(p_department text, p_order integer) returns integer
language sql stable security definer set search_path = '' as $$
  select min(r.rank_order) from public.roles r where r.kind = 'rank' and r.department = p_department and r.rank_label <> 'Director' and r.rank_order > p_order
$$;
-- When they reached their rank, if a change made on the website recorded it.
create or replace function public.progress_since(p_who text, p_department text) returns timestamptz
language sql stable security definer set search_path = '' as $$
  select max(h.done_at) from public.role_changes h join public.roles r on r.id = h.rank_role_id
  where h.target_discord_id = p_who and h.department = p_department and h.status = 'done' and h.action in ('add', 'set_rank')
    and r.rank_order = public.progress_rank(p_who, p_department)
$$;

-- The rules for one person's next rank, with where they stand on each. p_warn: may the reader know about warnings?
create or replace function public.progress_state(p_who text, p_department text, p_order integer, p_warn boolean) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_strip_nulls(x.rule || case x.kind
      when 'course' then case when x.cs is distinct from 'published' then jsonb_build_object('soon', true) else jsonb_build_object('done', coalesce(public.course_complete(x.cid, p_who), false)) end
      when 'clear' then case when p_warn then jsonb_build_object('done', not exists (select 1 from public.mod_cases w where w.target_discord_id = p_who and w.action = 'warn' and w.status = 'done' and w.revoked_at is null))
                             else jsonb_build_object('private', true) end
      when 'patients' then jsonb_build_object('have', x.n, 'done', x.n >= x.need)
      when 'shifts' then jsonb_build_object('have', x.n, 'done', x.n >= x.need)
      when 'weeks' then case when x.since is not null then jsonb_build_object('have', x.n, 'done', x.n >= x.need)
                             else jsonb_build_object('need', 1, 'sign', true, 'have', least(x.signs, 1), 'done', x.signs >= 1, 'done_at', x.last_at, 'by', x.last_by) end
      else jsonb_build_object('sign', true, 'have', least(x.signs, x.need), 'done', x.signs >= x.need, 'done_at', case when x.signs >= x.need then x.last_at end, 'by', case when x.signs >= x.need then x.last_by end) end) order by x.n_rule), '[]')
  from (
    select t.rule, t.n_rule, t.rule->>'kind' kind, coalesce((t.rule->>'need')::int, 1) need, c.id cid, c.status cs, s.signs, s.last_at, s.last_by, z.since,
      case t.rule->>'kind'
        when 'patients' then (select count(*) from public.chart_cases k where k.state is not null and k.status = 'closed' and p_who = any (k.worked_by) and p_department = any (k.departments))
        when 'shifts' then (select count(*) from public.shifts k where k.discord_id = p_who and k.department = p_department and k.status = 'ended')
        when 'weeks' then floor(extract(epoch from now() - z.since) / 604800) end::int n
    from public.dept_rank_info i
    cross join lateral jsonb_array_elements(i.rules) with ordinality t(rule, n_rule)
    left join public.courses c on c.id = (t.rule->>'course_id')::uuid
    cross join lateral (select count(*)::int signs, max(g.at) last_at, (array_agg(g.signed_by_name order by g.at desc))[1] last_by
      from public.progress_signs g where g.discord_id = p_who and g.department = p_department and g.rule_id = t.rule->>'id') s
    cross join lateral (select case when t.rule->>'kind' = 'weeks' then public.progress_since(p_who, p_department) end since) z
    where i.department = p_department and i.rank_order = p_order) x
$$;

create or replace function public.dept_progress(p_department text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare me text := public.my_discord_id(); mine integer; nxt integer; boss boolean := public.directs_dept(p_department);
  sign boolean := public.has_perm('progress.sign', p_department); manage boolean := public.has_perm('progress.manage', p_department);
  warn boolean := public.has_hperm('hosp.records'); out jsonb;
begin
  if me is null or not (public.in_dept(p_department) or sign or manage or public.has_perm('dept.view', p_department)) then raise exception 'You''re not in %.', p_department; end if;
  mine := public.progress_rank(me, p_department); nxt := public.progress_next(p_department, mine);
  select jsonb_build_object(
    'can', jsonb_build_object('sign', sign, 'manage', manage),
    'ranks', (select coalesce(jsonb_agg(jsonb_build_object('order', r.rank_order, 'label', r.rank_label, 'title', case when r.name ~ '^Y\d' then btrim(regexp_replace(r.name, '^Y\d+\W+', '')) end, 'decides', i.decides) order by r.rank_order), '[]')
      from public.roles r left join public.dept_rank_info i on i.department = r.department and i.rank_order = r.rank_order
      where r.kind = 'rank' and r.department = p_department and r.rank_label <> 'Director'),
    'rules', (select coalesce(jsonb_object_agg(i.rank_order, i.rules), '{}') from public.dept_rank_info i where i.department = p_department),
    'courses', case when manage then (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'title', coalesce(c.content->>'title', c.title)) order by c.sort, c.title), '[]')
      from public.courses c where c.department = p_department and c.status = 'published') end,
    'me', case when mine is not null then jsonb_build_object('order', mine, 'next', nxt, 'rules', case when nxt is null then '[]'::jsonb else public.progress_state(me, p_department, nxt, true) end,
      'history', (select coalesce(jsonb_agg(jsonb_build_object('at', h.at, 'text', h.t) order by h.at desc), '[]') from (
        select * from (
          select k.done_at at, case k.action when 'add' then 'Joined ' || p_department || coalesce(' as ' || k.rank_label, '') else 'Became ' || k.rank_label end t
            from public.role_changes k where k.target_discord_id = me and k.department = p_department and k.status = 'done' and k.action in ('add', 'set_rank') and (k.action = 'add' or k.rank_label is not null)
          union all select g.at, 'Signed off: ' || g.label from public.progress_signs g where g.discord_id = me and g.department = p_department
          union all select (select max(p.at) from (select done_at at from public.course_progress where course_id = c.id and discord_id = me union all select marked_at from public.course_attempts where course_id = c.id and discord_id = me and passed
              union all select submitted_at from public.course_evaluations where course_id = c.id and discord_id = me and passed) p), 'Passed ' || coalesce(c.content->>'title', c.title)
            from public.courses c where c.department = p_department and c.status = 'published' and public.course_complete(c.id, me)) u
        where u.at is not null order by u.at desc limit 8) h)) end)
    into out;
  -- The team: everyone below the reader's own rank (Directors and owners: everyone below Director). Never the reader.
  if sign then
    out := out || jsonb_build_object('team', (select coalesce(jsonb_agg(jsonb_build_object('discord_id', t.discord_id, 'name', t.display_name, 'avatar_url', t.avatar_url, 'order', t.o, 'next', t.nx,
        'rules', case when t.nx is null then '[]'::jsonb else public.progress_state(t.discord_id, p_department, t.nx, warn) end) order by t.o desc, t.display_name), '[]')
      from (select m.discord_id, m.display_name, m.avatar_url, q.o, public.progress_next(p_department, q.o) nx
            from public.members m cross join lateral (select max(r.rank_order) o, bool_or(r.rank_label = 'Director') dir from public.roles r where r.kind = 'rank' and r.department = p_department and r.id = any (m.role_ids)) q
            where q.o is not null and not q.dir and m.discord_id <> me and (boss or q.o < mine)) t));
  end if;
  return out;
end $$;

-- Sign one off, or take the last one back. Returns the rule as it now stands.
create or replace function public.progress_sign(p_department text, p_person text, p_rule text, p_on boolean) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare me text := public.my_discord_id(); boss boolean := public.directs_dept(p_department); theirs integer; nxt integer; r jsonb; s public.progress_signs; warn boolean := public.has_hperm('hosp.records');
begin
  if me is null or not public.has_perm('progress.sign', p_department) then raise exception 'You can''t sign off progress in %.', p_department; end if;
  if p_person = me then raise exception 'Someone else needs to sign this off for you.'; end if;
  perform pg_advisory_xact_lock(hashtext('progress:' || p_person || ':' || p_department));
  theirs := public.progress_rank(p_person, p_department); nxt := public.progress_next(p_department, theirs);
  if theirs is null or nxt is null then raise exception 'They don''t have a rank to work towards in %.', p_department; end if;
  if not boss and theirs >= public.progress_rank(me, p_department) then raise exception 'You can only sign off people below your own rank.'; end if;
  select x into r from jsonb_array_elements(public.progress_state(p_person, p_department, nxt, warn)) x where x->>'id' = p_rule;
  if r is null then raise exception 'That requirement has changed. Refresh and try again.'; end if;
  if not coalesce((r->>'sign')::boolean, false) then raise exception 'The website counts this one by itself.'; end if;
  if p_on then
    if (r->>'done')::boolean then raise exception 'That''s already signed off.'; end if;
    insert into public.progress_signs (department, discord_id, rule_id, label, signed_by, signed_by_name)
    values (p_department, p_person, p_rule, r->>'label', me, public.member_display_name(me));
  else
    select * into s from public.progress_signs g where g.department = p_department and g.discord_id = p_person and g.rule_id = p_rule order by g.at desc, g.id desc limit 1;
    if s.id is null then raise exception 'There''s nothing to undo.'; end if;
    if s.signed_by <> me and not boss then raise exception 'Only % or the Director can undo this.', coalesce(s.signed_by_name, 'the person who signed it'); end if;
    delete from public.progress_signs g where g.id = s.id;
  end if;
  select x into r from jsonb_array_elements(public.progress_state(p_person, p_department, nxt, warn)) x where x->>'id' = p_rule;
  return r;
end $$;

-- What a rank needs, and who decides. Rule ids are kept, so sign-offs stay with their requirement.
create or replace function public.progress_rules_save(p_department text, p_rank integer, p_rules jsonb, p_decides text) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare x jsonb; clean jsonb := '[]'; k text; l text; n integer; cid uuid; rid text; ids text[] := '{}';
begin
  if public.my_discord_id() is null or not public.has_perm('progress.manage', p_department) then raise exception 'You can''t change the requirements for %.', p_department; end if;
  if not exists (select 1 from public.roles r where r.kind = 'rank' and r.department = p_department and r.rank_order = p_rank and r.rank_label <> 'Director') then raise exception 'That rank isn''t in %.', p_department; end if;
  if jsonb_typeof(p_rules) is distinct from 'array' then raise exception 'Those requirements didn''t come through. Try again.'; end if;
  if jsonb_array_length(p_rules) > 20 then raise exception 'A rank can have up to 20 requirements.'; end if;
  for x in select * from jsonb_array_elements(p_rules) loop
    k := x->>'kind'; l := btrim(coalesce(x->>'label', '')); n := 1; cid := null;
    if k is null or k not in ('course', 'patients', 'shifts', 'weeks', 'clear', 'signed') then raise exception 'Choose a type for each requirement.'; end if;
    if char_length(l) not between 1 and 120 then raise exception 'Each requirement needs a name of up to 120 characters.'; end if;
    if k in ('patients', 'shifts', 'weeks', 'signed') then
      if coalesce(x->>'need', '1') !~ '^\d{1,3}$' or (coalesce(x->>'need', '1'))::int < 1 then raise exception 'Choose a number from 1 to 999.'; end if;
      n := coalesce(x->>'need', '1')::int;
    end if;
    if k = 'course' and nullif(x->>'course_id', '') is not null then
      select c.id into cid from public.courses c where c.id::text = x->>'course_id' and c.department = p_department;
      if cid is null then raise exception 'That course isn''t in %.', p_department; end if;
    end if;
    rid := x->>'id';
    if rid is null or rid !~ '^[a-z0-9-]{1,40}$' or rid = any (ids) then rid := gen_random_uuid()::text; end if;
    ids := ids || rid;
    clean := clean || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('id', rid, 'kind', k, 'label', l, 'need', n, 'course_id', cid)));
  end loop;
  insert into public.dept_rank_info (department, rank_order, rules, decides, updated_by) values (p_department, p_rank, clean, nullif(btrim(p_decides), ''), public.my_discord_id())
  on conflict (department, rank_order) do update set rules = excluded.rules, decides = excluded.decides, updated_by = excluded.updated_by, updated_at = now();
  return clean;
end $$;

-- ---------- 4. Guides ----------
create or replace function public.dept_guides(p_department text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.my_discord_id() is null or not (public.in_dept(p_department) or public.has_perm('dept.view', p_department) or public.has_perm('guides.manage', p_department)) then raise exception 'You''re not in %.', p_department; end if;
  return jsonb_build_object(
    'scope', (select coalesce(jsonb_agg(jsonb_build_object('order', r.rank_order, 'label', r.rank_label, 'title', case when r.name ~ '^Y\d' then btrim(regexp_replace(r.name, '^Y\d+\W+', '')) end,
        'alone', coalesce(i.alone, '{}'), 'ask', coalesce(i.ask, '{}')) order by r.rank_order), '[]')
      from public.roles r left join public.dept_rank_info i on i.department = r.department and i.rank_order = r.rank_order where r.kind = 'rank' and r.department = p_department and r.rank_label <> 'Director'),
    'guides', (select coalesce(jsonb_agg(jsonb_build_object('id', g.id, 'section', g.section, 'title', g.title, 'sub', g.sub, 'steps', g.steps, 'avoid', g.avoid) order by g.id), '[]') from public.dept_guides g where g.department = p_department));
end $$;

-- A list of short lines from the page: trimmed, empty ones dropped.
create or replace function public.guide_lines(p jsonb, p_max integer) returns text[]
language plpgsql immutable set search_path = '' as $$
declare out text[];
begin
  if p is null or jsonb_typeof(p) <> 'array' then return '{}'; end if;
  select coalesce(array_agg(btrim(v) order by n), '{}') into out from jsonb_array_elements_text(p) with ordinality t(v, n) where btrim(v) <> '';
  if cardinality(out) > p_max then raise exception 'Keep it to % lines.', p_max; end if;
  if exists (select 1 from unnest(out) v where char_length(v) > 300) then raise exception 'Keep each line under 300 characters.'; end if;
  return out;
end $$;

create or replace function public.dept_guide_save(p_department text, p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare g public.dept_guides; t text := btrim(coalesce(p->>'title', '')); s text[] := public.guide_lines(p->'steps', 30);
begin
  if public.my_discord_id() is null or not public.has_perm('guides.manage', p_department) then raise exception 'You can''t change guides in %.', p_department; end if;
  if char_length(t) not between 1 and 80 then raise exception 'Give the guide a title of up to 80 characters.'; end if;
  if cardinality(s) = 0 then raise exception 'Add at least one step.'; end if;
  if coalesce(p->>'section', '') not in ('Notes', 'How To', 'Example Patients') then raise exception 'Choose a section.'; end if;
  if char_length(p->>'sub') > 120 or char_length(p->>'avoid') > 200 then raise exception 'One of those boxes is too long.'; end if;
  if nullif(p->>'id', '') is null then
    if (select count(*) from public.dept_guides x where x.department = p_department) >= 100 then raise exception 'A department can have up to 100 guides.'; end if;
    insert into public.dept_guides (department, section, title, sub, steps, avoid, updated_by)
    values (p_department, p->>'section', t, nullif(btrim(p->>'sub'), ''), s, nullif(btrim(p->>'avoid'), ''), public.my_discord_id()) returning * into g;
  else
    update public.dept_guides x set section = p->>'section', title = t, sub = nullif(btrim(p->>'sub'), ''), steps = s, avoid = nullif(btrim(p->>'avoid'), ''), updated_by = public.my_discord_id(), updated_at = now()
    where x.id::text = p->>'id' and x.department = p_department returning * into g;
    if g.id is null then raise exception 'That guide was deleted.'; end if;
  end if;
  return jsonb_build_object('id', g.id, 'section', g.section, 'title', g.title, 'sub', g.sub, 'steps', g.steps, 'avoid', g.avoid);
end $$;

create or replace function public.dept_guide_delete(p_id bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare d text;
begin
  select g.department into d from public.dept_guides g where g.id = p_id;
  if d is null then return true; end if;
  if public.my_discord_id() is null or not public.has_perm('guides.manage', d) then raise exception 'You can''t change guides in %.', d; end if;
  delete from public.dept_guides g where g.id = p_id;
  return true;
end $$;

-- What a rank can do on its own, and what needs a senior.
create or replace function public.dept_scope_save(p_department text, p_rank integer, p_alone jsonb, p_ask jsonb) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if public.my_discord_id() is null or not public.has_perm('guides.manage', p_department) then raise exception 'You can''t change guides in %.', p_department; end if;
  if not exists (select 1 from public.roles r where r.kind = 'rank' and r.department = p_department and r.rank_order = p_rank and r.rank_label <> 'Director') then raise exception 'That rank isn''t in %.', p_department; end if;
  insert into public.dept_rank_info (department, rank_order, alone, ask, updated_by) values (p_department, p_rank, public.guide_lines(p_alone, 20), public.guide_lines(p_ask, 20), public.my_discord_id())
  on conflict (department, rank_order) do update set alone = excluded.alone, ask = excluded.ask, updated_by = excluded.updated_by, updated_at = now();
  return true;
end $$;

-- ---------- 5. Questions: a forum for each department ----------
-- New questions are posted in the department's chat (departments.team_channel_id) by the bot (cogs/forum.py): post_dirty
-- and post_rev are the department_posts pattern (0078). Deleting a question deletes its post.
create table if not exists public.forum_questions (
  id          bigint generated always as identity primary key,
  department  text not null references public.departments (name) on update cascade on delete cascade,
  title       text not null check (char_length(title) between 1 and 120),
  body        text not null default '' check (char_length(body) <= 2000),
  author_id   text not null, author_name text not null,
  best_id     bigint,
  created_at  timestamptz not null default now(), edited_at timestamptz,
  deleted_at  timestamptz, deleted_by text,
  post_dirty  boolean not null default true, post_rev integer not null default 0, discord_message_id text);
create index if not exists forum_questions_dept on public.forum_questions (department, created_at desc) where deleted_at is null;
create index if not exists forum_questions_dirty on public.forum_questions (id) where post_dirty;
create table if not exists public.forum_answers (
  id          bigint generated always as identity primary key,
  question_id bigint not null references public.forum_questions (id) on delete cascade,
  body        text not null check (char_length(body) between 1 and 2000),
  author_id   text not null, author_name text not null,
  created_at  timestamptz not null default now(), edited_at timestamptz,
  deleted_at  timestamptz, deleted_by text);
create index if not exists forum_answers_q on public.forum_answers (question_id, id) where deleted_at is null;
alter table public.forum_questions enable row level security;
alter table public.forum_answers enable row level security;
revoke all on public.forum_questions, public.forum_answers from public, anon, authenticated;
grant all on public.forum_questions, public.forum_answers to service_role;
drop trigger if exists zz_bot_ping on public.forum_questions;
create trigger zz_bot_ping after insert or update on public.forum_questions for each statement execute function public.bot_ping_trigger();

create or replace function public.forum_member(p_department text) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.my_discord_id() is not null and (public.in_dept(p_department) or public.has_perm('dept.view', p_department) or public.has_perm('forum.manage', p_department))
$$;

create or replace function public.forum_list(p_department text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.forum_member(p_department) then raise exception 'You''re not in %.', p_department; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'title', q.title, 'body', q.body, 'author_name', public.member_display_name(q.author_id), 'mine', q.author_id = public.my_discord_id(),
      'created_at', q.created_at, 'answered', q.best_id is not null, 'answers', (select count(*) from public.forum_answers a where a.question_id = q.id and a.deleted_at is null)) order by q.created_at desc, q.id desc), '[]')
    from (select * from public.forum_questions x where x.department = p_department and x.deleted_at is null order by x.created_at desc, x.id desc limit 200) q);
end $$;

create or replace function public.forum_question(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare q public.forum_questions; me text := public.my_discord_id(); boss boolean;
begin
  select * into q from public.forum_questions x where x.id = p_id and x.deleted_at is null;
  if q.id is null or not public.forum_member(q.department) then raise exception 'That question isn''t here. It may have been deleted.'; end if;
  boss := public.has_perm('forum.manage', q.department);
  return jsonb_build_object('id', q.id, 'department', q.department, 'title', q.title, 'body', q.body, 'author_id', q.author_id, 'author_name', public.member_display_name(q.author_id),
    'avatar_url', (select m.avatar_url from public.members m where m.discord_id = q.author_id), 'created_at', q.created_at, 'edited', q.edited_at is not null, 'best_id', q.best_id,
    'can_edit', q.author_id = me, 'can_delete', q.author_id = me or boss, 'can_best', q.author_id = me or boss,
    'answers', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'body', a.body, 'author_id', a.author_id, 'author_name', public.member_display_name(a.author_id),
        'avatar_url', m.avatar_url, 'rank', (select r.rank_label from public.roles r where r.id = any (m.role_ids) and r.kind = 'rank' and r.department = q.department order by r.rank_order desc limit 1),
        'created_at', a.created_at, 'edited', a.edited_at is not null, 'can_edit', a.author_id = me, 'can_delete', a.author_id = me or boss) order by (a.id = q.best_id) desc nulls last, a.id), '[]')
      from public.forum_answers a left join public.members m on m.discord_id = a.author_id where a.question_id = q.id and a.deleted_at is null));
end $$;

-- Ask (p_id null) or edit your own question. Returns its id.
create or replace function public.forum_ask(p_department text, p_id bigint, p_title text, p_body text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare me text := public.my_discord_id(); t text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g')); b text := btrim(coalesce(p_body, '')); out bigint;
begin
  if not public.forum_member(p_department) then raise exception 'You''re not in %.', p_department; end if;
  if char_length(t) not between 1 and 120 then raise exception 'Write your question in up to 120 characters.'; end if;
  if char_length(b) > 2000 then raise exception 'Keep the details under 2,000 characters.'; end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('forum:' || me));
    if (select count(*) from public.forum_questions q where q.author_id = me and q.created_at > now() - interval '1 hour') >= 5 then
      raise exception 'You can ask 5 questions an hour. Try again a little later.'; end if;
    insert into public.forum_questions (department, title, body, author_id, author_name) values (p_department, t, b, me, public.member_display_name(me)) returning id into out;
  else
    update public.forum_questions q set title = t, body = b, edited_at = now(), post_dirty = true, post_rev = q.post_rev + 1
    where q.id = p_id and q.department = p_department and q.author_id = me and q.deleted_at is null returning q.id into out;
    if out is null then raise exception 'You can only edit your own questions.'; end if;
  end if;
  return out;
end $$;

create or replace function public.forum_answer(p_question bigint, p_id bigint, p_body text) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare me text := public.my_discord_id(); b text := btrim(coalesce(p_body, '')); d text; out bigint;
begin
  select q.department into d from public.forum_questions q where q.id = p_question and q.deleted_at is null;
  if d is null or not public.forum_member(d) then raise exception 'That question isn''t here. It may have been deleted.'; end if;
  if char_length(b) not between 1 and 2000 then raise exception 'Write an answer of up to 2,000 characters.'; end if;
  if p_id is null then
    perform pg_advisory_xact_lock(hashtext('forum:' || me));
    if (select count(*) from public.forum_answers a where a.author_id = me and a.created_at > now() - interval '1 hour') >= 40 then raise exception 'That''s a lot of answers in an hour. Try again a little later.'; end if;
    insert into public.forum_answers (question_id, body, author_id, author_name) values (p_question, b, me, public.member_display_name(me)) returning id into out;
  else
    update public.forum_answers a set body = b, edited_at = now() where a.id = p_id and a.question_id = p_question and a.author_id = me and a.deleted_at is null returning a.id into out;
    if out is null then raise exception 'You can only edit your own answers.'; end if;
  end if;
  return out;
end $$;

-- Mark the best answer (null takes the mark off): the person who asked, or someone who looks after questions.
create or replace function public.forum_best(p_question bigint, p_answer bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare q public.forum_questions; me text := public.my_discord_id();
begin
  select * into q from public.forum_questions x where x.id = p_question and x.deleted_at is null for update;
  if q.id is null or not public.forum_member(q.department) then raise exception 'That question isn''t here. It may have been deleted.'; end if;
  if q.author_id <> me and not public.has_perm('forum.manage', q.department) then raise exception 'Only the person who asked, or a senior, can choose the best answer.'; end if;
  if p_answer is not null and not exists (select 1 from public.forum_answers a where a.id = p_answer and a.question_id = q.id and a.deleted_at is null) then raise exception 'That answer was deleted.'; end if;
  update public.forum_questions x set best_id = p_answer, post_dirty = true, post_rev = x.post_rev + 1 where x.id = q.id;
  return true;
end $$;

create or replace function public.forum_delete(p_question bigint, p_answer bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare q public.forum_questions; me text := public.my_discord_id(); boss boolean; who text;
begin
  select * into q from public.forum_questions x where x.id = p_question and x.deleted_at is null for update;
  if q.id is null or not public.forum_member(q.department) then raise exception 'That question isn''t here. It may have been deleted.'; end if;
  boss := public.has_perm('forum.manage', q.department);
  if p_answer is null then
    if q.author_id <> me and not boss then raise exception 'You can only delete your own questions.'; end if;
    update public.forum_questions x set deleted_at = now(), deleted_by = me, post_dirty = true, post_rev = x.post_rev + 1 where x.id = q.id;
  else
    select a.author_id into who from public.forum_answers a where a.id = p_answer and a.question_id = q.id and a.deleted_at is null;
    if who is null then return true; end if;
    if who <> me and not boss then raise exception 'You can only delete your own answers.'; end if;
    update public.forum_answers a set deleted_at = now(), deleted_by = me where a.id = p_answer;
    if q.best_id = p_answer then update public.forum_questions x set best_id = null, post_dirty = true, post_rev = x.post_rev + 1 where x.id = q.id; end if;
  end if;
  return true;
end $$;

-- ---------- grants ----------
do $$
declare f record;
begin
  for f in select p.oid::regprocedure::text sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.proname in ('my_perms', 'chart_case_access', 'my_charts', 'chart_star', 'progress_rank', 'progress_next', 'progress_since', 'progress_state',
             'dept_progress', 'progress_sign', 'progress_rules_save', 'dept_guides', 'guide_lines', 'dept_guide_save', 'dept_guide_delete', 'dept_scope_save', 'forum_member', 'forum_list', 'forum_question', 'forum_ask', 'forum_answer', 'forum_best', 'forum_delete') loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
    if f.proname in ('my_perms', 'my_charts', 'chart_star', 'dept_progress', 'progress_sign', 'progress_rules_save', 'dept_guides', 'dept_guide_save', 'dept_guide_delete', 'dept_scope_save', 'forum_list', 'forum_question', 'forum_ask', 'forum_answer', 'forum_best', 'forum_delete') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
