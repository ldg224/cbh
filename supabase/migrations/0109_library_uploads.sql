-- 0109: Library uploads. Course steps (File, Slides or document) no longer upload files straight into the step: the
-- editor opens the Library, which lists the official CBH documents (doc_library, 0108) and files staff uploaded into it.
-- Uploads go to course-files/library/<dept id or general>/<6 chars>-<name> and get one library_files row (library_add).
-- Anyone who can edit courses in a department can add to its library (General: executives); any course can use any
-- library file. Once registered, an upload can't be replaced or deleted through Storage. course_publish accepts library
-- files for File and Slides or document steps; course_file_ok lets courses that use them read them.
-- Down: 0109_library_uploads.down.sql.

create table if not exists public.library_files (
  id uuid primary key default gen_random_uuid(),
  department text not null check (department ~ '^[a-z]{2,40}$'),
  title text not null check (char_length(btrim(title)) between 1 and 160),
  path text not null unique check (path ~ ('^library/' || department || '/[a-z0-9]{6}-[A-Za-z0-9._-]{1,140}$') and path !~ '\.\.'),
  mime text not null,
  name text not null check (char_length(name) between 1 and 200),
  slides_path text unique check (slides_path is null or (slides_path ~ ('^library/' || department || '/[a-z0-9]{6}-[A-Za-z0-9._-]{1,140}\.pdf$') and slides_path !~ '\.\.')),
  uploaded_by text,
  created_at timestamptz not null default now()
);
alter table public.library_files enable row level security;
drop policy if exists library_files_read on public.library_files;
create policy library_files_read on public.library_files for select to authenticated using (true);
revoke all on public.library_files from anon;
revoke insert, update, delete, truncate on public.library_files from authenticated;
grant select on public.library_files to authenticated;

-- A well-formed upload path: library/<dept id or general>/<6 chars>-<name>.
create or replace function public.library_upload_path(path text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(path ~ '^library/[a-z]{2,40}/[a-z0-9]{6}-[A-Za-z0-9._-]{1,140}$' and path !~ '\.\.', false)
$$;

-- May the signed-in person add files to this department's library? (General: executives only.)
create or replace function public.library_can_add(dept_id text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when dept_id = 'general' then public.is_exec()
    else coalesce((select public.course_can_edit(d.name) from public.departments d where d.id = dept_id), false) end
$$;

-- Uploads into the library may be written only before they're registered (no replacing or deleting files in use).
create or replace function public.course_file_write_ok(path text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when public.library_upload_path(path) then
      public.library_can_add(split_part(path, '/', 2))
      and not exists (select 1 from public.library_files l where l.path = course_file_write_ok.path or l.slides_path = course_file_write_ok.path)
    else coalesce((select public.course_can_edit(c.department) from public.courses c where c.id = public.course_file_course(path)), false) end
$$;

-- Register an uploaded file (and, for Slides or document, its slides PDF) in the library.
create or replace function public.library_add(p_dept text, p_title text, p_path text, p_slides_path text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m text; sm text; nid uuid;
begin
  if not public.library_can_add(p_dept) then raise exception 'You can''t add files to this library.'; end if;
  if char_length(btrim(coalesce(p_title, ''))) not between 1 and 160 then raise exception 'Give the file a name.'; end if;
  if split_part(p_path, '/', 2) <> p_dept or not public.library_upload_path(p_path) then raise exception 'Upload the file again.'; end if;
  select o.metadata->>'mimetype' into m from storage.objects o where o.bucket_id = 'course-files' and o.name = p_path;
  if m is null then raise exception 'Upload the file again.'; end if;
  if exists (select 1 from public.library_files l where l.path in (p_path, p_slides_path) or l.slides_path in (p_path, p_slides_path)) then
    raise exception 'That file is already in the Library.'; end if;
  if p_slides_path is not null then
    if split_part(p_slides_path, '/', 2) <> p_dept or not public.library_upload_path(p_slides_path) then raise exception 'Upload the slides again.'; end if;
    select o.metadata->>'mimetype' into sm from storage.objects o where o.bucket_id = 'course-files' and o.name = p_slides_path;
    if sm is distinct from 'application/pdf' then raise exception 'The slides must be a PDF.'; end if;
    if m <> 'application/pdf' then raise exception 'The document must be a PDF.'; end if;
  end if;
  insert into public.library_files (department, title, path, mime, name, slides_path, uploaded_by)
  values (p_dept, btrim(p_title), p_path, m, left(regexp_replace(p_path, '^.*/[a-z0-9]{6}-', ''), 200), p_slides_path, public.my_discord_id())
  returning id into nid;
  return nid;
end $$;

revoke execute on function public.library_upload_path(text), public.library_can_add(text), public.library_add(text, text, text, text) from public, anon;
grant execute on function public.library_upload_path(text), public.library_can_add(text), public.library_add(text, text, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.course_file_ok(path text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  -- Library files: official CBH documents (library/CBH-XXX-000.pdf, -slides.pdf) and uploads (library/<dept>/<file>, 0109),
  -- readable by anyone who could read a course that uses them; uploads also by whoever may add to that department's library.
  select case when path ~ '^library/CBH-[A-Z]{3}-[0-9]{3}(-slides)?\.pdf$' or public.library_upload_path(path) then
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
      if k not in ('lesson', 'slides', 'link', 'video', 'file', 'choice', 'quiz', 'eval') then raise exception 'Unknown step type.'; end if;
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
