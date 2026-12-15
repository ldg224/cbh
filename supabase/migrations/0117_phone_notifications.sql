-- 0117 (15 Dec 2026): phone notifications (web push), also with CBH closed. The user asked for Trauma calls, Code Blue
-- and new patients. A device's subscription is saved by its owner; the triggers below write one push_outbox row per
-- alert and ask the push-send Edge Function (by that row's random id, after commit) to send it. The function claims the
-- row once, so calling it without a fresh id does nothing and no shared secret is needed. Nothing here can stop the
-- Chart change that caused it. Messages carry the room, never a patient's name: they show on lock screens.
create extension if not exists pg_net;

create table if not exists public.push_subs (
  endpoint    text primary key check (char_length(endpoint) <= 1000),
  discord_id  text not null,
  p256dh      text not null check (char_length(p256dh) between 80 and 100),
  auth        text not null check (char_length(auth) between 20 and 30),
  created_at  timestamptz not null default now()
);
create index if not exists push_subs_person on public.push_subs (discord_id);
create table if not exists public.push_outbox (
  id       uuid primary key default gen_random_uuid(),
  people   text[] not null,
  kind     text not null,
  title    text not null,
  body     text not null,
  tag      text not null,
  ttl      int not null,
  made_at  timestamptz not null default now(),
  sent_at  timestamptz
);
alter table public.push_subs enable row level security;
alter table public.push_outbox enable row level security;
revoke all on table public.push_subs, public.push_outbox from public, anon, authenticated;
grant all on table public.push_subs, public.push_outbox to service_role;

-- ---------- the person's own devices ----------
-- Only the browsers' own push services, so the sender can't be pointed anywhere else.
create or replace function public.push_save(p_endpoint text, p_p256dh text, p_auth text) returns boolean
language plpgsql volatile security definer set search_path = '' as $$
declare me text := public.my_discord_id();
begin
  if me is null or not exists (select 1 from public.members m where m.discord_id = me) then raise exception 'Log in first.'; end if;
  if coalesce(p_endpoint, '') !~ '^https://([a-z0-9-]+\.)*(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)/' then
    raise exception 'This browser''s notifications aren''t supported.';
  end if;
  insert into public.push_subs as s (endpoint, discord_id, p256dh, auth) values (p_endpoint, me, p_p256dh, p_auth)
  on conflict (endpoint) do update set discord_id = excluded.discord_id, p256dh = excluded.p256dh, auth = excluded.auth, created_at = now();
  delete from public.push_subs s where s.discord_id = me
    and s.endpoint not in (select x.endpoint from public.push_subs x where x.discord_id = me order by x.created_at desc limit 8);
  return true;
end $$;
create or replace function public.push_remove(p_endpoint text) returns boolean
language sql volatile security definer set search_path = '' as $$
  delete from public.push_subs s where s.endpoint = p_endpoint and s.discord_id = public.my_discord_id();
  select true;
$$;
revoke all on function public.push_save(text, text, text), public.push_remove(text) from public, anon;
grant execute on function public.push_save(text, text, text), public.push_remove(text) to authenticated;

-- ---------- sending ----------
create or replace function public.push_queue(p_people text[], p_kind text, p_title text, p_body text, p_tag text, p_ttl int) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare who text[]; oid uuid;
begin
  select array_agg(distinct s.discord_id) into who from public.push_subs s where s.discord_id = any (p_people);
  if who is null then return; end if;
  delete from public.push_outbox o where o.made_at < now() - interval '1 day';
  insert into public.push_outbox (people, kind, title, body, tag, ttl) values (who, p_kind, p_title, p_body, p_tag, p_ttl) returning id into oid;
  perform net.http_post(url := 'https://ycrwcwfknqikezynzgyv.supabase.co/functions/v1/push-send', body := jsonb_build_object('id', oid),
                        headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 10000);
end $$;
-- Where a case is, for a lock screen: "Room 104", or nothing for a patient without a bed.
create or replace function public.push_room(p_bed text) returns text
language sql stable security definer set search_path = '' as $$
  select public.chart_room_name(b.room_id) from public.chart_beds b where b.id = p_bed
$$;
-- The sender takes a message once, with the devices to send it to.
create or replace function public.push_claim(p_id uuid) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare o public.push_outbox;
begin
  update public.push_outbox x set sent_at = now() where x.id = p_id and x.sent_at is null and x.made_at > now() - interval '5 minutes' returning * into o;
  if o.id is null then return null; end if;
  return jsonb_build_object('kind', o.kind, 'title', o.title, 'body', o.body, 'tag', o.tag, 'ttl', o.ttl, 'subs',
    (select coalesce(jsonb_agg(jsonb_build_object('endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth)), '[]'::jsonb)
     from public.push_subs s where s.discord_id = any (o.people)));
end $$;
revoke all on function public.push_queue(text[], text, text, text, text, int), public.push_room(text), public.push_claim(uuid) from public, anon, authenticated;
grant execute on function public.push_claim(uuid) to service_role;

-- ---------- what sends one ----------
create or replace function public.push_on_member() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    if new.state = 'called' and (tg_op = 'INSERT' or old.state is distinct from 'called') then
      perform public.push_queue(array[new.discord_id], 'trauma', 'TRAUMA CALL',
        coalesce((select public.push_room(coalesce(c.bed_id, x.bed_id)) from public.chart_calls c left join public.chart_cases x on x.id = c.case_id where c.id = new.call_id), 'On the Chart')
        || '. You''re called for ' || new.department || '.', 'trauma-' || new.call_id, 180);
    end if;
  exception when others then null; end;
  return null;
end $$;
-- Deferred to the end of the transaction: the places wanted and the people named are set after the call's row.
create or replace function public.push_on_call() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text[];
begin
  begin
    select array_agg(st.discord_id) into who from public.chart_staff st
    where st.discord_id is distinct from new.started_by and (public.chart_shift_of(st.discord_id)).id is not null
      and public.chart_calls_joinable(st.discord_id) @> to_jsonb(new.id);
    if who is not null then
      perform public.push_queue(who, 'tcjoin', 'Trauma call',
        coalesce((select public.push_room(coalesce(new.bed_id, x.bed_id)) from (select 1) one left join public.chart_cases x on x.id = new.case_id), 'On the Chart')
        || '. Your department is needed.', 'trauma-' || new.id, 180);
    end if;
  exception when others then null; end;
  return null;
end $$;
create or replace function public.push_on_code() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text[];
begin
  begin
    select array_agg(st.discord_id) into who from public.chart_staff st
    where st.discord_id is distinct from new.asked_by and (public.chart_shift_of(st.discord_id)).id is not null and not public.chart_on_break(st.discord_id);
    perform public.push_queue(who, 'code', 'CODE BLUE',
      coalesce((select public.push_room(c.bed_id) from public.chart_cases c where c.id = new.case_id), 'On the Chart'), 'code-' || new.case_id, 180);
  exception when others then null; end;
  return null;
end $$;
create or replace function public.push_on_assign() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  begin
    perform public.push_queue(array[new.owner_id], 'patient', 'New patient', coalesce(public.push_room(new.bed_id), 'On the Chart') || '. Accept within a minute.', 'patient-' || new.id, 60);
  exception when others then null; end;
  return null;
end $$;
revoke all on function public.push_on_member(), public.push_on_call(), public.push_on_code(), public.push_on_assign() from public, anon, authenticated;

drop trigger if exists zz_push on public.chart_call_members;
create trigger zz_push after insert or update of state on public.chart_call_members for each row execute function public.push_on_member();
drop trigger if exists zz_push on public.chart_calls;
create constraint trigger zz_push after insert on public.chart_calls deferrable initially deferred for each row execute function public.push_on_call();
drop trigger if exists zz_push on public.chart_requests;
create trigger zz_push after insert on public.chart_requests for each row when (new.kind = 'code') execute function public.push_on_code();
drop trigger if exists zz_push on public.chart_cases;
create trigger zz_push after update on public.chart_cases for each row
  when (new.state = 'assigned' and new.owner_id is not null and (old.state is distinct from new.state or old.owner_id is distinct from new.owner_id))
  execute function public.push_on_assign();
