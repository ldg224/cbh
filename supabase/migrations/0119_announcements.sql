-- 0119 (15 Dec 2026): the announcement maker (Administration > Announcements; the user wants tidy posts in #announcements).
-- The website saves a draft or posts; the bot (cogs/announcements.py) claims post_dirty rows and posts, edits or deletes
-- the embed in Discord (the department_posts pattern, 0078). New permission hosp.announce: owners have it, and the role
-- editor can give it to others. No client access to the table: everything goes through the functions.
alter table public.role_permissions drop constraint if exists role_permissions_perm_check;
alter table public.role_permissions add constraint role_permissions_perm_check
  check (perm in ('hosp.mod', 'hosp.records', 'hosp.logs', 'hosp.incidents', 'hosp.sessions', 'hosp.supervise', 'hosp.announce'));
create or replace function public.my_hperms() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(p order by p), '[]'::jsonb)
  from unnest(array['hosp.mod', 'hosp.records', 'hosp.logs', 'hosp.incidents', 'hosp.sessions', 'hosp.supervise', 'hosp.announce']) p where public.has_hperm(p)
$$;

create table if not exists public.announcements (
  id          bigint generated always as identity primary key,
  status      text not null default 'draft' check (status in ('draft', 'posted', 'deleted')),
  channel_id  text not null,
  title       text not null default '',
  body        text not null default '',
  colour      int not null default 3068870 check (colour between 0 and 16777215),
  image_path  text,
  sections    jsonb not null default '[]'::jsonb,
  buttons     jsonb not null default '[]'::jsonb,
  ping        text not null default 'none' check (ping in ('none', 'news', 'events', 'session', 'everyone')),
  logo        boolean not null default true,
  signed      boolean not null default true,
  author_id   text not null,
  author_name text not null,
  edited_by_name text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  posted_at   timestamptz,
  post_dirty  boolean not null default false,
  post_rev    int not null default 0,
  pinged      boolean not null default false,
  discord_message_id text,
  post_error  text
);
create index if not exists announcements_dirty on public.announcements (id) where post_dirty;
alter table public.announcements enable row level security;
revoke all on table public.announcements from public, anon, authenticated;
grant all on table public.announcements to service_role;

-- Where an announcement may go: these channels only.
create or replace function public.announce_channels() returns jsonb
language sql immutable set search_path = '' as $$
  select '[{"id":"1464024405020770547","name":"announcements"},{"id":"1472818764952375428","name":"event-news"},
           {"id":"1464023583385845861","name":"admin-information"},{"id":"1472887809626079324","name":"nursing-announcements"},
           {"id":"1478682057927561347","name":"emt-announcements"},{"id":"1572467680764493907","name":"medical-announcements"},
           {"id":"1572467693121044620","name":"surgical-announcements"},{"id":"1472886532875489393","name":"ce-announcements"}]'::jsonb
$$;

create or replace function public.announce_list() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.has_hperm('hosp.announce') then raise exception 'You can''t make announcements.'; end if;
  return jsonb_build_object('channels', public.announce_channels(),
    'me', (select coalesce(m.display_name, m.username) from public.members m where m.discord_id = public.my_discord_id()), 'items', (select coalesce(jsonb_agg(to_jsonb(x) order by x.sort_at desc), '[]'::jsonb) from (
    select a.id, a.status, a.channel_id, a.title, a.body, a.colour, a.image_path, a.sections, a.buttons, a.ping, a.logo, a.signed, a.author_name, a.edited_by_name,
           a.updated_at, a.posted_at, a.post_dirty, a.pinged, a.discord_message_id, a.post_error, coalesce(a.posted_at, a.updated_at) sort_at
    from public.announcements a where a.status <> 'deleted' order by coalesce(a.posted_at, a.updated_at) desc limit 60) x));
end $$;

-- Save a draft, post it, or change one that's already in Discord (then p_post doesn't matter: it's edited in place, never
-- pinged again, and its channel can't change).
create or replace function public.announce_save(p_id bigint, p_data jsonb, p_post boolean default false) returns bigint
language plpgsql volatile security definer set search_path = '' as $$
declare me text := public.my_discord_id(); who text; a public.announcements; e jsonb; secs jsonb := '[]'; btns jsonb := '[]'; n int;
        ti text := btrim(coalesce(p_data ->> 'title', '')); bo text := btrim(coalesce(p_data ->> 'body', '')); ch text := p_data ->> 'channel_id';
        img text := nullif(p_data ->> 'image_path', ''); out_id bigint;
begin
  if not public.has_hperm('hosp.announce') then raise exception 'You can''t make announcements.'; end if;
  select coalesce(m.display_name, m.username) into who from public.members m where m.discord_id = me;
  if p_id is not null then
    select * into a from public.announcements x where x.id = p_id and x.status <> 'deleted' for update;
    if a.id is null then raise exception 'That announcement was deleted.'; end if;
    if a.status = 'posted' then ch := a.channel_id; end if;
  end if;
  if ch is null or not exists (select 1 from jsonb_array_elements(public.announce_channels()) c where c ->> 'id' = ch) then raise exception 'Pick a channel.'; end if;
  if char_length(ti) > 200 then raise exception 'The title is too long (200 characters at most).'; end if;
  if char_length(bo) > 3500 then raise exception 'The text is too long (3,500 characters at most).'; end if;
  if img is not null and img !~ '^[0-9a-f-]{36}\.(png|jpg|webp|gif)$' then raise exception 'That image can''t be used.'; end if;
  for e in select * from jsonb_array_elements(coalesce(p_data -> 'sections', '[]'::jsonb)) loop
    if btrim(coalesce(e ->> 'name', '')) = '' and btrim(coalesce(e ->> 'text', '')) = '' then continue; end if;
    if btrim(coalesce(e ->> 'name', '')) = '' or btrim(coalesce(e ->> 'text', '')) = '' then
      if p_post or a.status = 'posted' then raise exception 'Every section needs a heading and some text.'; end if;
    end if;
    if char_length(e ->> 'name') > 100 or char_length(e ->> 'text') > 1000 then raise exception 'A section is too long (heading 100, text 1,000 characters).'; end if;
    secs := secs || jsonb_build_object('name', btrim(coalesce(e ->> 'name', '')), 'text', btrim(coalesce(e ->> 'text', '')), 'inline', coalesce((e ->> 'inline')::boolean, false));
  end loop;
  if jsonb_array_length(secs) > 6 then raise exception 'Six sections at most.'; end if;
  for e in select * from jsonb_array_elements(coalesce(p_data -> 'buttons', '[]'::jsonb)) loop
    if btrim(coalesce(e ->> 'label', '')) = '' and btrim(coalesce(e ->> 'url', '')) = '' then continue; end if;
    if (p_post or a.status = 'posted') and (btrim(coalesce(e ->> 'label', '')) = '' or coalesce(e ->> 'url', '') !~ '^https://[^\s/]+\.[^\s]+$') then
      raise exception 'Every button needs a name and a link that starts with https://'; end if;
    if char_length(e ->> 'label') > 60 or char_length(e ->> 'url') > 500 then raise exception 'A button is too long.'; end if;
    btns := btns || jsonb_build_object('label', btrim(coalesce(e ->> 'label', '')), 'url', btrim(coalesce(e ->> 'url', '')));
  end loop;
  if jsonb_array_length(btns) > 3 then raise exception 'Three buttons at most.'; end if;
  select char_length(ti) + char_length(bo) + coalesce(sum(char_length(s ->> 'name') + char_length(s ->> 'text')), 0) into n from jsonb_array_elements(secs) s;
  if n > 5700 then raise exception 'That''s too long for one Discord message. Shorten it a little.'; end if;
  if (p_post or a.status = 'posted') and (ti = '' or (bo = '' and jsonb_array_length(secs) = 0)) then raise exception 'Add a title and some text first.'; end if;

  if a.id is null then
    insert into public.announcements (channel_id, author_id, author_name) values (ch, me, coalesce(who, 'CareBeyond')) returning id into out_id;
  else out_id := a.id; end if;
  update public.announcements x set channel_id = ch, title = ti, body = bo, colour = coalesce((p_data ->> 'colour')::int, 3068870), image_path = img, sections = secs, buttons = btns,
    ping = case when a.status = 'posted' then x.ping else coalesce(p_data ->> 'ping', 'none') end,
    logo = coalesce((p_data ->> 'logo')::boolean, true), signed = coalesce((p_data ->> 'signed')::boolean, true), updated_at = now(),
    edited_by_name = case when a.status = 'posted' then who end,
    status = case when p_post then 'posted' else x.status end, posted_at = case when p_post then coalesce(x.posted_at, now()) else x.posted_at end,
    post_dirty = x.post_dirty or p_post or x.status = 'posted', post_rev = x.post_rev + 1, post_error = null
  where x.id = out_id;
  return out_id;
end $$;

-- Delete: a draft goes at once; a posted one is also removed from Discord by the bot.
create or replace function public.announce_delete(p_id bigint) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
begin
  if not public.has_hperm('hosp.announce') then raise exception 'You can''t make announcements.'; end if;
  update public.announcements x set status = 'deleted', post_dirty = (x.status = 'posted'), post_rev = x.post_rev + 1, updated_at = now() where x.id = p_id and x.status <> 'deleted';
  return found;
end $$;
revoke all on function public.announce_channels(), public.announce_list(), public.announce_save(bigint, jsonb, boolean), public.announce_delete(bigint) from public, anon;
grant execute on function public.announce_channels(), public.announce_list(), public.announce_save(bigint, jsonb, boolean), public.announce_delete(bigint) to authenticated;

-- Banner images: public to read (Discord has to load them), only people who can announce can add one.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('announcements', 'announcements', true, 8388608, array['image/png', 'image/jpeg', 'image/webp', 'image/gif']) on conflict (id) do nothing;
drop policy if exists announcements_insert on storage.objects;
create policy announcements_insert on storage.objects for insert to authenticated with check (bucket_id = 'announcements' and public.has_hperm('hosp.announce'));
-- The upload service may read the new row back, so the same people need to see it here (as course_files_read, 0051).
drop policy if exists announcements_read on storage.objects;
create policy announcements_read on storage.objects for select to authenticated using (bucket_id = 'announcements' and public.has_hperm('hosp.announce'));

drop trigger if exists zz_bot_ping on public.announcements;
create trigger zz_bot_ping after insert or update on public.announcements for each statement execute function public.bot_ping_trigger();
