-- 0.52.0: tickets can be moved to another team, and any staff member can be brought into a ticket (owner, 2 Dec 2026).
-- Additive: new columns, a new table, new functions; the ticket policies are widened to let people who were brought in
-- read and reply (the team's own rules are unchanged).
--
-- Moving: move_ticket() changes the team, keeps the claim (owner: "keep the claim"; the claimer is added to the ticket so
-- they keep access in the new team), records where it came from, and tells the member with a staff message. The bot then
-- archives the old Discord thread (old_thread_id) and opens a new one in the new team's channel with the conversation so far.
-- Bringing someone in: add_ticket_person() on the website, or @mentioning them in the Discord thread (the bot adds the row).
-- The bot adds them to the private thread and pings them (in_thread).

alter table public.tickets
  add column if not exists moved_from text,
  add column if not exists moved_at timestamptz,
  add column if not exists moved_by_name text,
  add column if not exists old_thread_id text;   -- the thread to archive after a move; the bot clears it

create table if not exists public.ticket_people (
  ticket_id            bigint not null references public.tickets (id) on delete cascade,
  discord_id           text not null,
  name                 text,
  added_by_discord_id  text,
  added_by_name        text,
  added_at             timestamptz not null default now(),
  in_thread            boolean not null default false,   -- the bot has added them to the current Discord thread
  primary key (ticket_id, discord_id)
);
create index if not exists ticket_people_pending on public.ticket_people (in_thread) where not in_thread;
create index if not exists ticket_people_person on public.ticket_people (discord_id);
alter table public.ticket_people enable row level security;
revoke all on public.ticket_people from anon, authenticated;
grant select on public.ticket_people to authenticated;

-- Staff = anyone holding a department rank, a leadership role or Executive.
create or replace function public.is_staff_id(d text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members m join public.roles r on r.id = any (m.role_ids::text[])
                 where m.discord_id = d and r.kind in ('rank', 'leadership', 'executive'))
$$;
create or replace function public.in_ticket(p bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.ticket_people tp where tp.ticket_id = p and tp.discord_id = public.my_discord_id())
$$;
create or replace function public.staffs_ticket(p bigint) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.in_ticket(p) or exists (select 1 from public.tickets t where t.id = p and public.leads_team(t.team))
$$;

drop policy if exists ticket_people_read on public.ticket_people;
create policy ticket_people_read on public.ticket_people for select to authenticated using (public.staffs_ticket(ticket_id));

drop policy if exists tickets_read on public.tickets;
create policy tickets_read on public.tickets for select to authenticated
  using (opener_discord_id = public.my_discord_id() or public.leads_team(team) or public.in_ticket(id));
drop policy if exists tickets_manage on public.tickets;
create policy tickets_manage on public.tickets for update to authenticated
  using (public.leads_team(team) or public.in_ticket(id)) with check (public.leads_team(team) or public.in_ticket(id));

drop policy if exists ticket_messages_read on public.ticket_messages;
create policy ticket_messages_read on public.ticket_messages for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = ticket_id
                 and (t.opener_discord_id = public.my_discord_id() or public.staffs_ticket(t.id))));
drop policy if exists ticket_messages_write on public.ticket_messages;
create policy ticket_messages_write on public.ticket_messages for insert to authenticated
  with check (author_discord_id = public.my_discord_id() and not relayed and exists (
    select 1 from public.tickets t where t.id = ticket_id and t.status <> 'closed' and (
      (t.opener_discord_id = public.my_discord_id() and not from_staff) or (public.staffs_ticket(t.id) and from_staff))));

create or replace function public.move_ticket(p_id bigint, p_team text) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.tickets; me text := public.my_discord_id(); myname text;
begin
  select * into t from public.tickets where id = p_id for update;
  if not found then raise exception 'Ticket not found.'; end if;
  if not public.staffs_ticket(p_id) then raise exception 'You can''t move this ticket.'; end if;
  if t.status = 'closed' then raise exception 'This ticket is closed.'; end if;
  if p_team = t.team then raise exception 'This ticket is already with the % team.', p_team; end if;
  if not exists (select 1 from public.departments d where d.name = p_team and d.active and d.tickets) then
    raise exception 'The % team doesn''t take tickets.', p_team; end if;
  myname := coalesce((select m.display_name from public.members m where m.discord_id = me), 'Staff');
  if t.claimed_by_discord_id is not null then   -- keep the claim: the claimer keeps access in the new team
    insert into public.ticket_people (ticket_id, discord_id, name, added_by_discord_id, added_by_name)
    values (p_id, t.claimed_by_discord_id, t.claimed_by_name, me, myname) on conflict do nothing;
  end if;
  update public.ticket_people set in_thread = false where ticket_id = p_id;   -- they go into the new thread too
  update public.tickets set team = p_team, moved_from = t.team, moved_at = now(), moved_by_name = myname,
    old_thread_id = coalesce(t.thread_id, t.old_thread_id), thread_id = null where id = p_id;
  insert into public.ticket_messages (ticket_id, author_discord_id, author_name, from_staff, body)
  values (p_id, me, myname, true, 'Your ticket has been moved to the ' || p_team || ' team, who will reply here.');
end $$;

create or replace function public.add_ticket_person(p_id bigint, p_discord_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare t public.tickets; me text := public.my_discord_id(); who text;
begin
  select * into t from public.tickets where id = p_id;
  if not found then raise exception 'Ticket not found.'; end if;
  if not public.staffs_ticket(p_id) then raise exception 'You can''t add people to this ticket.'; end if;
  if t.status = 'closed' then raise exception 'This ticket is closed.'; end if;
  if not public.is_staff_id(p_discord_id) then raise exception 'Only staff can be added to a ticket.'; end if;
  who := (select m.display_name from public.members m where m.discord_id = p_discord_id);
  insert into public.ticket_people (ticket_id, discord_id, name, added_by_discord_id, added_by_name)
  values (p_id, p_discord_id, who, me, (select m.display_name from public.members m where m.discord_id = me))
  on conflict (ticket_id, discord_id) do nothing;
  return who;
end $$;

-- Staff to pick from when adding someone (staff only; at most 8 matches).
create or replace function public.ticket_staff_search(q text) returns table (discord_id text, display_name text, avatar_url text)
language sql stable security definer set search_path = '' as $$
  select m.discord_id, m.display_name, m.avatar_url from public.members m
  where public.is_staff_id(public.my_discord_id()) and public.is_staff_id(m.discord_id)
    and (m.display_name ilike '%' || q || '%' or m.username ilike '%' || q || '%' or m.discord_id = q)
  order by m.display_name limit 8
$$;

revoke execute on function public.is_staff_id(text), public.in_ticket(bigint), public.staffs_ticket(bigint),
  public.move_ticket(bigint, text), public.add_ticket_person(bigint, text), public.ticket_staff_search(text) from public, anon;
grant execute on function public.is_staff_id(text), public.in_ticket(bigint), public.staffs_ticket(bigint),
  public.move_ticket(bigint, text), public.add_ticket_person(bigint, text), public.ticket_staff_search(text) to authenticated, service_role;
