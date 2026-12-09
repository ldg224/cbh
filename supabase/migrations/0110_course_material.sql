-- 0110: Course material (user, 9 Dec 2026). Documents (CBH-XXX-000) and course material are separate things. Course
-- material = slide decks made for one course, each covering one part of the job and drawing on several documents, labelled
-- with the course code + number (ADM-C0126-12). Claude's pipeline (make-slides.js -> library.py) puts each deck's PDF at
-- course-files/library/<code>.pdf with a doc_library row of kind 'course'. A new step type 'deck' ("Course slides") shows
-- only the slides, and reaching the last slide finishes it. Needs 0109. Down: 0110_course_material.down.sql.

alter table public.doc_library add column if not exists kind text not null default 'document';
alter table public.doc_library drop constraint if exists doc_library_kind_check;
alter table public.doc_library add constraint doc_library_kind_check check (kind in ('document', 'course'));
alter table public.doc_library drop constraint if exists doc_library_code_check;
alter table public.doc_library add constraint doc_library_code_check check (
  (kind = 'document' and code ~ '^CBH-[A-Z]{3}-[0-9]{3}$') or (kind = 'course' and code ~ '^[A-Z]{3}-C[0-9]{4}-[0-9]{2}$'));
-- Course material has one PDF (the slides), kept in doc_path; documents keep their optional -slides.pdf.
alter table public.doc_library drop constraint if exists doc_library_check1;
alter table public.doc_library add constraint doc_library_check1 check (slides_path is null or (kind = 'document' and slides_path = 'library/' || code || '-slides.pdf'));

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
                     or (public.course_in_audience(c.id, public.my_discord_id()) and public.course_lock(c.id, public.my_discord_id()) is null))
      from public.courses c
      where c.status <> 'archived'
        and (jsonb_path_exists(coalesce(c.content, '{}'), '$.modules[*].items[*] ? (@.slides_path == $p || @.doc_path == $p || @.path == $p)', jsonb_build_object('p', path))
          or jsonb_path_exists(coalesce(c.draft, '{}'), '$.modules[*].items[*] ? (@.slides_path == $p || @.doc_path == $p || @.path == $p)', jsonb_build_object('p', path)))), false)
  else coalesce((select public.course_can_edit(c.department) or public.course_can_assess(c.department)
                     or (public.course_in_audience(c.id, public.my_discord_id()) and public.course_lock(c.id, public.my_discord_id()) is null)
                   from public.courses c where c.id = public.course_file_course(path)), false) end
$function$;

CREATE OR REPLACE FUNCTION public.course_publish(cid uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare c public.courses; d jsonb; m jsonb; i jsonb; q jsonb; ids text[] := '{}'; ranks text[]; pre uuid; k text; u text; o jsonb; nq int;
begin
  select * into c from public.courses where id = cid for update;
  if c.id is null or c.status = 'archived' or not public.course_can_edit(c.department) then raise exception 'You can''t edit this course.'; end if;
  d := c.draft;
  if d is null then return; end if;
  if char_length(btrim(coalesce(d->>'title', ''))) not between 1 and 100 then raise exception 'Give the course a title.'; end if;
  if char_length(coalesce(d->>'description', '')) > 1000 then raise exception 'Keep the description under 1000 characters.'; end if;
  if coalesce(d->>'color', '#2ED3C6') !~ '^#[0-9A-Fa-f]{6}$' then raise exception 'Pick a colour.'; end if;
  ranks := array(select jsonb_array_elements_text(coalesce(d->'audience_ranks', '[]')));
  if exists (select 1 from unnest(ranks) a where not exists (select 1 from public.roles where id = a and kind = 'rank' and department = c.department)) then
    raise exception 'Who it''s for must be % ranks.', c.department; end if;
  pre := nullif(d->>'prereq', '')::uuid;
  if pre is not null and (pre = cid or not exists (select 1 from public.courses p where p.id = pre and p.department = c.department and p.status = 'published')) then
    raise exception 'The course to finish first must be another published % course.', c.department; end if;
  if coalesce((d->>'due_days')::int, 1) not between 1 and 365 then raise exception 'Due must be 1 to 365 days after it opens.'; end if;
  if jsonb_typeof(d->'modules') <> 'array' or jsonb_array_length(d->'modules') = 0 then raise exception 'Add at least one module.'; end if;
  for m in select * from jsonb_array_elements(d->'modules') loop
    if coalesce(m->>'id', '') = '' or m->>'id' = any (ids) then raise exception 'Module ids must be unique.'; end if;
    ids := ids || (m->>'id');
    if char_length(btrim(coalesce(m->>'title', ''))) not between 1 and 120 then raise exception 'Every module needs a title.'; end if;
    for i in select * from jsonb_array_elements(coalesce(m->'items', '[]')) loop
      if coalesce(i->>'id', '') = '' or i->>'id' = any (ids) then raise exception 'Step ids must be unique.'; end if;
      ids := ids || (i->>'id');
      k := i->>'kind';
      if char_length(btrim(coalesce(i->>'title', ''))) not between 1 and 160 then raise exception 'Every step needs a title.'; end if;
      if k not in ('lesson', 'slides', 'link', 'video', 'file', 'choice', 'deck', 'quiz', 'eval') then raise exception 'Unknown step type.'; end if;
      u := coalesce(i->>'url', '');
      if k = 'lesson' and char_length(coalesce(i->>'body', '')) > 60000 then raise exception '"%" is too long.', i->>'title'; end if;
      if k = 'slides' and u !~ '^https://docs\.google\.com/presentation/d/[A-Za-z0-9_-]+' then raise exception '"%": paste a Google Slides link.', i->>'title'; end if;
      if k = 'video' and u !~ '^https://(www\.)?(youtube\.com/(watch\?v=|embed/|shorts/)|youtu\.be/)[A-Za-z0-9_-]{6,}' then raise exception '"%": paste a YouTube link.', i->>'title'; end if;
      if k = 'link' and u !~ '^https://[^\s<>"]+$' then raise exception '"%": paste an https:// link.', i->>'title'; end if;
      if k = 'choice' then
        if not (coalesce(i->>'slides_path', '') ~ ('^' || public.dept_id_of(c.department) || '/' || cid::text || '/[A-Za-z0-9._-]{1,140}\.pdf$')
             or exists (select 1 from public.doc_library l where l.slides_path = i->>'slides_path')
             or exists (select 1 from public.library_files l where l.slides_path = i->>'slides_path')) then
          raise exception '"%": pick the slides from the Library.', i->>'title'; end if;
        if not (coalesce(i->>'doc_path', '') ~ ('^' || public.dept_id_of(c.department) || '/' || cid::text || '/[A-Za-z0-9._-]{1,140}\.pdf$')
             or exists (select 1 from public.doc_library l where l.doc_path = i->>'doc_path')
             or exists (select 1 from public.library_files l where l.path = i->>'doc_path' and l.mime = 'application/pdf')) then
          raise exception '"%": pick a document from the Library.', i->>'title'; end if;
      end if;
      if k = 'file' and coalesce(i->>'path', '') !~ ('^' || public.dept_id_of(c.department) || '/' || cid::text || '/[A-Za-z0-9._-]{1,140}$')
         and not exists (select 1 from public.doc_library l where l.doc_path = i->>'path')
         and not exists (select 1 from public.library_files l where l.path = i->>'path') then
        raise exception '"%": pick a file from the Library.', i->>'title'; end if;
      if k = 'deck' and not exists (select 1 from public.doc_library l where l.kind = 'course' and l.doc_path = i->>'path') then
        raise exception '"%": pick the course slides from the Library.', i->>'title'; end if;
      if k = 'quiz' then
        if jsonb_typeof(i->'questions') <> 'array' then raise exception '"%" has no questions.', i->>'title'; end if;
        nq := 0;
        for q in select * from jsonb_array_elements(i->'questions') loop
          continue when q->>'type' = 'section';
          nq := nq + 1;
          if coalesce(q->>'id', '') = '' or q->>'id' = any (ids) then raise exception 'Question ids must be unique.'; end if;
          ids := ids || (q->>'id');
          if q->>'type' not in ('single', 'multi', 'truefalse', 'short', 'long') then raise exception 'Unknown question type in "%".', i->>'title'; end if;
          if char_length(btrim(coalesce(q->>'text', ''))) not between 1 and 2000 then raise exception 'Every question in "%" needs text.', i->>'title'; end if;
          if coalesce((q->>'points')::numeric, 1) not between 0 and 100 then raise exception 'Points must be 0 to 100.'; end if;
          if q->>'type' in ('single', 'multi', 'truefalse') then
            if coalesce(jsonb_array_length(q->'options'), 0) < 2 then raise exception '"%" needs at least two choices.', q->>'text'; end if;
            if coalesce(jsonb_array_length(q->'key'), 0) = 0 then raise exception 'Mark the right answer for "%".', q->>'text'; end if;
            for o in select * from jsonb_array_elements(q->'key') loop
              if not exists (select 1 from jsonb_array_elements(q->'options') x where x->>'id' = o #>> '{}') then raise exception 'The answer key for "%" is wrong.', q->>'text'; end if;
            end loop;
          end if;
        end loop;
        if nq = 0 then raise exception '"%" has no questions.', i->>'title'; end if;
        if coalesce((i->>'pass_pct')::int, 80) not between 0 and 100 or coalesce((i->>'tries')::int, 3) not between 1 and 20
           or coalesce((i->>'wait_hours')::int, 0) not between 0 and 720 or coalesce(i->>'reveal', 'after') not in ('now', 'after', 'never') then
          raise exception 'Check the settings of "%".', i->>'title'; end if;
      end if;
      if k = 'eval' and (jsonb_typeof(i->'competencies') <> 'array' or jsonb_array_length(i->'competencies') = 0) then
        raise exception '"%" needs at least one competency.', i->>'title'; end if;
    end loop;
  end loop;
  update public.courses set content = d, title = btrim(d->>'title'), status = 'published',
    audience_ranks = case when cardinality(ranks) = 0 then null else ranks end,
    opens_at = nullif(d->>'opens_at', '')::timestamptz, due_days = nullif(d->>'due_days', '')::int, prereq_id = pre,
    published_at = coalesce(published_at, now()), draft = null, draft_saved_at = null, draft_by_name = null
  where id = cid;
end $function$;

revoke execute on function public.course_file_ok(text), public.course_publish(uuid) from public, anon;
grant execute on function public.course_file_ok(text), public.course_publish(uuid) to authenticated;
