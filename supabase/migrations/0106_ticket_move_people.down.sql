-- Undo 0106: put the 0005 ticket policies back and drop the move / bring-in additions.
drop function if exists public.ticket_staff_search(text);
drop function if exists public.add_ticket_person(bigint, text);
drop function if exists public.move_ticket(bigint, text);
drop policy if exists tickets_read on public.tickets;
create policy tickets_read on public.tickets for select to authenticated
  using (opener_discord_id = public.my_discord_id() or public.leads_team(team));
drop policy if exists tickets_manage on public.tickets;
create policy tickets_manage on public.tickets for update to authenticated
  using (public.leads_team(team)) with check (public.leads_team(team));
drop policy if exists ticket_messages_read on public.ticket_messages;
create policy ticket_messages_read on public.ticket_messages for select to authenticated
  using (exists (select 1 from public.tickets t where t.id = ticket_id
                 and (t.opener_discord_id = public.my_discord_id() or public.leads_team(t.team))));
drop policy if exists ticket_messages_write on public.ticket_messages;
create policy ticket_messages_write on public.ticket_messages for insert to authenticated
  with check (author_discord_id = public.my_discord_id() and not relayed and exists (
    select 1 from public.tickets t where t.id = ticket_id and t.status <> 'closed' and (
      (t.opener_discord_id = public.my_discord_id() and not from_staff) or (public.leads_team(t.team) and from_staff))));
drop table if exists public.ticket_people;
drop function if exists public.staffs_ticket(bigint);
drop function if exists public.in_ticket(bigint);
drop function if exists public.is_staff_id(text);
alter table public.tickets drop column if exists old_thread_id, drop column if exists moved_by_name,
  drop column if exists moved_at, drop column if exists moved_from;
