-- 0123: Orders on the Chart (owner, 16 Dec 2026). A Request > Orders goes to the Lab or the Pharmacy.
-- Each order is a chart_requests row (kind lab | pharmacy) tied to a chart_entries 'order' (entry_id), so it shows in the
-- patient's Orders and keeps its result. Lab and Pharmacy staff work the new Chart role 'orders' (their department says
-- which). A separate role, so every check for beds, patients, transfers and visits already refuses them.
-- departments.clinical stays false for both: they don't take patients, teams or trauma places.
-- If nobody from the Lab or Pharmacy is on, anyone on the patient can mark the order done (chart_order_done).
alter table public.chart_requests add column if not exists entry_id bigint references public.chart_entries (id) on delete set null;
create index if not exists chart_requests_entry on public.chart_requests (entry_id) where entry_id is not null;
alter table public.chart_requests drop constraint if exists chart_requests_kind_check;
alter table public.chart_requests add constraint chart_requests_kind_check check (kind in ('doctor', 'surgery', 'imaging', 'help', 'code', 'lab', 'pharmacy'));
alter table public.chart_staff drop constraint if exists chart_staff_role_check;
alter table public.chart_staff add constraint chart_staff_role_check check (role in ('reception', 'room', 'on_call', 'road', 'orders', 'supervisor'));

-- Which of Lab and Pharmacy someone is in.
create or replace function public.chart_order_depts(who text) returns text[]
language sql stable security definer set search_path to '' as $$
  select coalesce(array_agg(distinct r.department order by r.department), '{}')
  from public.members m join public.roles r on r.id = any (m.role_ids)
  join public.departments d on d.name = r.department and d.active
  where m.discord_id = who and r.kind in ('department', 'rank') and r.department in ('Lab', 'Pharmacy')
$$;

-- Orders someone took go back on the list (they changed role).
create or replace function public.chart_orders_release(who text) returns void
language sql security definer set search_path to '' as $$
  update public.chart_requests set accepted_by = null, accepted_at = null, reopened = reopened + 1
  where accepted_by = who and kind in ('lab', 'pharmacy') and done_at is null and cancelled_at is null
$$;

-- The Lab sends a result back, or the Pharmacy marks it ready. Called by chart_request_done after its checks.
create or replace function public.chart_order_finish(p_id bigint, p_result text) returns void
language plpgsql security definer set search_path to '' as $$
declare me text := public.my_discord_id(); q public.chart_requests; c public.chart_cases; res text := nullif(btrim(coalesce(p_result, '')), ''); who text; what text;
begin
  select * into q from public.chart_requests x where x.id = p_id for update;
  select * into c from public.chart_cases x where x.id = q.case_id;
  if q.kind = 'lab' and res is null then perform public.chart_err('bad_input', 'Type the result first.'); end if;
  if char_length(coalesce(res, '')) > 300 then perform public.chart_err('too_long', 'Keep it under 300 characters.'); end if;
  update public.chart_requests set done_at = now(), done_note = res where id = q.id;
  update public.chart_entries set done_at = coalesce(done_at, now()), done_by = me, done_by_name = public.chart_short(me), result = coalesce(res, result) where id = q.entry_id;
  if q.kind = 'lab' then perform public.chart_suggest_learn('result', res); end if;
  what := case q.kind when 'lab' then format('Lab result for %s: %s', public.checkin_short_name(c.patient_name), left(res, 120))
                      else format('Ready from the Pharmacy for %s: %s', public.checkin_short_name(c.patient_name), left(q.note, 120)) end;
  for who in select distinct x from unnest(array[q.asked_by, c.owner_id]) x where x is not null and x <> me loop
    perform public.chart_notice(who, what);
  end loop;
  perform public.chart_worked(q.case_id, me);
  perform public.chart_act('request_done', q.case_id, jsonb_build_object('kind', q.kind), null, q.id);
end $$;

-- Order something for a patient. Several can be open at once, but not the same thing twice.
create or replace function public.chart_order_send(p_case bigint, p_team text, p_text text) returns jsonb
language plpgsql security definer set search_path to '' as $$
declare me public.chart_staff := public.chart_begin(); c public.chart_cases := public.chart_case_row(p_case); txt text := nullif(btrim(coalesce(p_text, '')), ''); eid bigint; rid bigint;
begin
  if c.status <> 'open' then perform public.chart_err('bad_state', 'That visit has ended.'); end if;
  if coalesce(p_team, '') not in ('lab', 'pharmacy') then perform public.chart_err('bad_input', 'Pick the Lab or the Pharmacy.'); end if;
  if not public.chart_can_chart(c, me.discord_id) then perform public.chart_err('no_access', 'Only someone on this patient can order.'); end if;
  if txt is null then perform public.chart_err('bad_input', 'Type what you need first.'); end if;
  if char_length(txt) > 200 then perform public.chart_err('too_long', 'Keep it under 200 characters.'); end if;
  if exists (select 1 from public.chart_requests q where q.case_id = c.id and q.kind = p_team and lower(q.note) = lower(txt) and q.done_at is null and q.cancelled_at is null) then
    perform public.chart_err('bad_state', 'That''s already ordered.');
  end if;
  eid := public.chart_add_entry(c.id, 'order', jsonb_build_object('text', txt, 'who', initcap(p_team)), null);
  insert into public.chart_requests (case_id, kind, note, red, asked_by, entry_id) values (c.id, p_team, txt, c.esi = 1, me.discord_id, eid) returning id into rid;
  perform public.chart_act('request', c.id, jsonb_build_object('kind', p_team, 'note', txt), null, rid);
  return public.chart_done(jsonb_build_object('request_id', rid, 'entry_id', eid));
end $$;

revoke execute on function public.chart_order_depts(text), public.chart_orders_release(text), public.chart_order_finish(bigint, text), public.chart_order_send(bigint, text, text) from public, anon, authenticated;
grant execute on function public.chart_order_send(bigint, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.chart_req_view(q chart_requests)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object('id', q.id, 'case_id', q.case_id, 'kind', q.kind, 'surgery_mode', q.surgery_mode, 'note', q.note, 'red', q.red,
    'room', (select b.room_id from public.chart_cases c join public.chart_beds b on b.id = c.bed_id where c.id = q.case_id),
    'bed', (select c.bed_id from public.chart_cases c where c.id = q.case_id),
    'asked_by', q.asked_by, 'asked_by_name', public.chart_short(q.asked_by), 'asked_at', q.asked_at, 'sent_to', q.sent_to,
    'accepted_by', q.accepted_by, 'accepted_by_name', case when q.accepted_by is not null then public.chart_short(q.accepted_by) end,
    'accepted_at', q.accepted_at, 'here_at', q.here_at, 'done_at', q.done_at, 'done_note', q.done_note, 'cancelled_at', q.cancelled_at,
    'cancel_reason', q.cancel_reason, 'reopened', q.reopened, 'chased', q.chased, 'chased_at', q.chased_at, 'auto', q.auto, 'entry_id', q.entry_id)
$function$;

CREATE OR REPLACE FUNCTION public.chart_tags(p_case bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'doctor', (select case when q.done_at is not null then 'done' when q.here_at is not null then 'here' when q.accepted_at is not null then 'accepted' else 'requested' end
               from public.chart_requests q where q.case_id = p_case and q.kind = 'doctor' and q.cancelled_at is null order by q.id desc limit 1),
    'surgery', (select case when q.done_at is not null then 'done' when q.here_at is not null then 'here' when q.accepted_at is not null then 'accepted' else 'requested' end
               from public.chart_requests q where q.case_id = p_case and q.kind = 'surgery' and q.cancelled_at is null order by q.id desc limit 1),
    'imaging', (select case when q.done_at is not null then 'done' when q.here_at is not null then 'here' when q.accepted_at is not null then 'accepted' else 'requested' end
               from public.chart_requests q where q.case_id = p_case and q.kind = 'imaging' and q.cancelled_at is null order by q.id desc limit 1),
    'help', (select case when q.done_at is not null then 'done' when q.here_at is not null then 'here' when q.accepted_at is not null then 'accepted' else 'requested' end
               from public.chart_requests q where q.case_id = p_case and q.kind = 'help' and q.cancelled_at is null order by q.id desc limit 1),
    'lab', (select case when q.done_at is not null then 'done' when q.here_at is not null then 'here' when q.accepted_at is not null then 'accepted' else 'requested' end
               from public.chart_requests q where q.case_id = p_case and q.kind = 'lab' and q.cancelled_at is null order by (q.done_at is null) desc, q.id desc limit 1),
    'pharmacy', (select case when q.done_at is not null then 'done' when q.here_at is not null then 'here' when q.accepted_at is not null then 'accepted' else 'requested' end
               from public.chart_requests q where q.case_id = p_case and q.kind = 'pharmacy' and q.cancelled_at is null order by (q.done_at is null) desc, q.id desc limit 1))
$function$;

CREATE OR REPLACE FUNCTION public.chart_title(who text)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case (select s.department from public.chart_staff s where s.discord_id = who)
           when 'Medical' then 'Dr.' when 'Surgical' then 'Dr.' when 'Paramedicine' then 'Paramedic' when 'Lab' then 'Lab' when 'Pharmacy' then 'Pharmacy' else 'Nurse' end
         || ' ' || split_part(regexp_replace(btrim(public.chart_pname(who)), '^(dr|doctor|prof|professor|nurse|mr|mrs|ms|miss|mx|sir|dame)\.?\s+', '', 'i'), ' ', 1)
$function$;

CREATE OR REPLACE FUNCTION public.chart_is_desk(me chart_staff)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select coalesce(coalesce(me.role, '') in ('reception', 'supervisor')
      or (me.role is not null and me.role <> 'orders' and not exists (select 1 from public.chart_staff x where x.role = 'reception')), false)
$function$;

CREATE OR REPLACE FUNCTION public.chart_anyone_on()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (select 1 from public.shifts s join public.departments d on d.name = s.department where s.status <> 'ended' and d.clinical)
      or exists (select 1 from public.chart_staff x where x.role is not null and x.role <> 'orders' and (public.chart_shift_of(x.discord_id)).id is not null)
$function$;

CREATE OR REPLACE FUNCTION public.chart_poll(p_since_rev bigint DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare odepts text[]; uid text := public.my_discord_id(); sh public.shifts; me public.chart_staff; rv bigint; role text; sup boolean; desk boolean; full_all boolean;
  out jsonb; depts text[]; shd jsonb;
begin
  if uid is null then perform public.chart_err('no_access', 'Log in to use the Chart.'); end if;
  -- 0103: a poll never waits for the Chart lock. It ticks only when a tick is due (they're 2 s apart) and nobody else holds
  -- the lock; otherwise it skips the tick (the next poll or write does it). Writes still take the lock.
  if coalesce((select o.last_tick_at from public.chart_ops o where o.id = 1), '-infinity'::timestamptz) <= now() - interval '2 seconds'
     and pg_try_advisory_xact_lock(hashtext('cbh_chart_ops')) then
    perform public.chart_tick();
  end if;
  sh := public.chart_shift_of(uid);
  if sh.id is not null then me := public.chart_whoami(); else delete from public.chart_staff where discord_id = uid; end if;
  -- notices are shown for 60 s
  update public.chart_staff set notices = coalesce((select jsonb_agg(n) from jsonb_array_elements(notices) n where (n->>'at')::timestamptz > now() - interval '60 seconds'), '[]'::jsonb)
  where discord_id = uid and notices <> '[]'::jsonb;
  rv := public.chart_rev();
  if p_since_rev is not null and p_since_rev = rv then return jsonb_build_object('rev', rv, 'unchanged', true); end if;
  role := me.role; sup := role = 'supervisor'; desk := coalesce(role in ('reception', 'supervisor'), false);
  depts := public.chart_person_depts(uid); odepts := public.chart_order_depts(uid);
  -- 0103: everything the same for every viewer comes from the per-revision cache
  shd := public.chart_poll_cached(rv);
  rv := (shd->>'rev')::bigint;
  out := jsonb_build_object('rev', rv, 'server_now', now(),
    'ops', shd->'ops',
    'rooms', shd->'rooms');
  if sh.id is null then
    return out || jsonb_build_object('me', jsonb_build_object('discord_id', uid, 'name', public.chart_pname(uid), 'on_shift', false, 'can_supervise', public.chart_can_supervise()));
  end if;
  out := out || jsonb_build_object('me', jsonb_build_object('discord_id', uid, 'name', public.chart_pname(uid), 'on_shift', true, 'shift_department', sh.department,
      'departments', to_jsonb(depts || odepts), 'role', role, 'department', me.department,
      'can_pick', to_jsonb(array_remove(array[
          case when (select reception_open from public.chart_ops where id = 1) then 'reception' end,
          case when cardinality(depts) > 0 then 'room' end,
          case when depts && array['Medical', 'Surgical'] then 'on_call' end,
          case when 'Paramedicine' = any (depts) then 'road' end,
          case when cardinality(odepts) > 0 then 'orders' end,
          case when public.chart_can_supervise() then 'supervisor' end], null)),
      'can_supervise', public.chart_can_supervise(), 'call', public.chart_call_state(uid), 'can_join', public.chart_calls_joinable(uid), 'order', public.chart_order_mine(uid), 'visit', public.chart_visit_state(uid),
      'partner_ask', public.chart_partner_for(uid), 'partner_wait', public.chart_partner_waiting(uid), 'rank', public.chart_rank_label(uid),
      'shift_started_at', sh.started_at, 'admin', public.chart_admin_kind(uid) is not null, 'ready', me.ready, 'ready_since', me.ready_since,
      'ready_expires_at', case when me.ready then me.last_active_at + interval '10 minutes' end,
      'status', public.chart_staff_status(uid),
      'beds', coalesce((select jsonb_agg(b.id order by b.id) from public.chart_beds b where b.owner_id = uid), '[]'),
      'load', public.chart_load(uid), 'limit', 2,
      'offer', case when me.offer_room_id is not null then jsonb_build_object('room', me.offer_room_id,
          'beds', (select jsonb_agg(y.id) from (select b.id from public.chart_beds b where b.room_id = me.offer_room_id and b.available and b.owner_id is null order by b.id limit 1) y),
          'waiting', (select count(*) from public.chart_cases c join public.chart_beds b on b.id = c.bed_id where b.room_id = me.offer_room_id and c.status = 'open')) end,
      'notices', (select x.notices from public.chart_staff x where x.discord_id = uid)));
  out := out || jsonb_build_object(
    'beds', shd->'beds',
    'cases', coalesce((select jsonb_agg(coalesce(
          case when desk or c.owner_id = uid or exists (select 1 from public.chart_requests q where q.case_id = c.id and q.accepted_by = uid)
               then shd->'cases_full'->(c.id::text) else shd->'cases_lite'->(c.id::text) end,
          public.chart_case_board(c, desk or c.owner_id = uid or exists (select 1 from public.chart_requests q where q.case_id = c.id and q.accepted_by = uid)))
          order by c.id)
        from public.chart_cases c where c.status = 'open' and c.state is not null), '[]'),
    'queue', shd->'queue',
    'codes', shd->'codes',
    'calls', shd->'calls', 'visits', shd->'visits', 'admins', shd->'admins');
  if role is not null then
    out := out || jsonb_build_object('staff', shd->'staff');
  end if;
  if desk then
    out := out || jsonb_build_object(
      'to_confirm', shd->'to_confirm',
      'recent_discharged', shd->'recent_discharged');
  end if;
  if desk or role = 'road' then
    out := out || jsonb_build_object('incoming', shd->'incoming');
  end if;
  if role is not null and role <> 'reception' then
    out := out || jsonb_build_object('requests', coalesce((select jsonb_agg(public.chart_req_view(q) order by q.red desc, q.asked_at)
        from public.chart_requests q join public.chart_cases c on c.id = q.case_id
        where q.done_at is null and q.cancelled_at is null and c.status = 'open'
          and (sup or role = 'on_call' or (role = 'orders' and q.kind = lower(me.department)) or q.kind in ('help', 'code') or q.asked_by = uid or q.accepted_by = uid or c.owner_id = uid or q.sent_to = uid)), '[]'));
  end if;
  return out;
end $function$;

CREATE OR REPLACE FUNCTION public.chart_role_set(p_role text, p_department text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me public.chart_staff := public.chart_begin(); depts text[] := public.chart_person_depts(me.discord_id); d text;
begin
  if p_role is not null and p_role not in ('reception', 'room', 'on_call', 'road', 'orders', 'supervisor') then perform public.chart_err('bad_input', 'Pick a role.'); end if;
  if p_role is not null and not (select launched from public.chart_ops where id = 1) and not (public.is_exec() or public.has_hperm('hosp.supervise')) then
    perform public.chart_err('not_launched', 'The Chart isn''t open yet.');
  end if;
  if public.chart_load(me.discord_id) > 0 and p_role is distinct from me.role then perform public.chart_err('hold_patients', 'Hand your patients back first.'); end if;
  d := coalesce(p_department, me.department);
  if p_role = 'orders' then
    depts := public.chart_order_depts(me.discord_id);
    if cardinality(depts) = 0 then perform public.chart_err('cant_pick_role', 'Orders are for the Lab and the Pharmacy.'); end if;
    if p_department is null and not coalesce(d = any (depts), false) then d := depts[1]; end if;
  end if;
  if p_role in ('room', 'on_call', 'road') and not d = any (depts) then d := depts[1]; end if;
  if p_department is not null and not p_department = any (depts) then perform public.chart_err('cant_pick_role', format('You aren''t in %s.', p_department)); end if;
  if p_role = 'room' and cardinality(depts) = 0 then perform public.chart_err('cant_pick_role', 'Patient Care is for clinical departments.'); end if;
  if p_role = 'on_call' and not (d in ('Medical', 'Surgical')) then perform public.chart_err('cant_pick_role', 'On call is for Medical and Surgical.'); end if;
  if p_role = 'road' and not ('Paramedicine' = any (depts)) then perform public.chart_err('cant_pick_role', 'The Road role is for Paramedicine.'); d := 'Paramedicine'; end if;
  if p_role = 'road' then d := 'Paramedicine'; end if;
  if p_role = 'supervisor' and not public.chart_can_supervise() then perform public.chart_err('cant_pick_role', 'Supervising needs the Supervise sessions permission, or hosting the live session.'); end if;
  if p_role = 'reception' and not (select reception_open from public.chart_ops where id = 1) then perform public.chart_err('cant_pick_role', 'Reception is closed for this session.'); end if;
  if me.role = 'orders' and (p_role is distinct from 'orders' or d is distinct from me.department) then perform public.chart_orders_release(me.discord_id); end if;
  if p_role is distinct from 'room' and p_role is distinct from 'on_call' then
    update public.chart_beds set owner_id = null, owner_since = null where owner_id = me.discord_id;
  end if;
  update public.chart_staff set role = p_role, department = d, ready = false, ready_since = null, offer_room_id = null where discord_id = me.discord_id;
  perform public.chart_act('role_set', null, jsonb_build_object('role', p_role, 'department', d));
  return public.chart_done(jsonb_build_object('need_room', p_role = 'room' and not exists (select 1 from public.chart_beds b where b.owner_id = me.discord_id)));
end $function$;

CREATE OR REPLACE FUNCTION public.chart_set_role_for(p_person text, p_role text, p_hand_back_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare note text := nullif(btrim(coalesce(p_hand_back_note, '')), '');
begin
  perform public.chart_begin(); perform public.chart_need_sup();
  if not exists (select 1 from public.chart_staff x where x.discord_id = p_person) then perform public.chart_err('not_on_shift', 'They aren''t on the Chart.'); end if;
  if p_role is not null and p_role not in ('reception', 'room', 'on_call', 'road', 'supervisor') then perform public.chart_err('bad_input', 'Pick a role.'); end if;
  if public.chart_load(p_person) > 0 then
    if note is null then perform public.chart_err('hold_patients', 'They hold patients: add a hand-back note.'); end if;
    perform public.chart_hand_back_all(p_person, note, false);
  end if;
  if p_role is distinct from 'room' and p_role is distinct from 'on_call' then update public.chart_beds set owner_id = null, owner_since = null where owner_id = p_person; end if;
  perform public.chart_orders_release(p_person);
  update public.chart_staff set role = p_role, ready = false, ready_since = null where discord_id = p_person;
  perform public.chart_notice(p_person, format('%s changed your role to %s.', public.chart_short(public.my_discord_id()), coalesce(replace(p_role, '_', ' '), 'none')));
  perform public.chart_act('role_set_for', null, jsonb_build_object('role', p_role), null, null, p_person);
  return public.chart_done();
end $function$;

CREATE OR REPLACE FUNCTION public.chart_request_accept(p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me public.chart_staff := public.chart_begin(); q public.chart_requests := public.chart_req_row(p_id); n int;
begin
  if q.kind = 'imaging' then perform public.chart_err('wrong_role', 'The nurse does imaging: it''s only a marker.'); end if;
  if q.kind = 'doctor' and not ((coalesce(me.role, '') = 'on_call' and coalesce(me.department, '') = 'Medical') or coalesce(me.role, '') = 'supervisor') then
    perform public.chart_err('wrong_role', 'Doctor requests are for Medical on call.'); end if;
  if q.kind = 'surgery' and not (coalesce(me.role, '') = 'on_call' and coalesce(me.department, '') = 'Surgical') then perform public.chart_err('wrong_role', 'Surgery requests are for Surgical on call.'); end if;
  if q.kind in ('lab', 'pharmacy') and not (coalesce(me.role, '') = 'orders' and lower(coalesce(me.department, '')) = q.kind) then
    perform public.chart_err('wrong_role', case q.kind when 'lab' then 'Lab orders are for the Lab.' else 'Pharmacy orders are for the Pharmacy.' end); end if;
  if q.kind = 'help' and (coalesce(me.role, '') = 'orders' or me.role is null or coalesce(me.role, '') = 'reception') then perform public.chart_err('wrong_role', 'Help is for Patient Care.'); end if;
  if q.kind = 'code' and me.role is null then perform public.chart_err('wrong_role', 'Pick a role first.'); end if;
  if q.asked_by = me.discord_id and q.kind <> 'code' then perform public.chart_err('wrong_role', 'You asked for this one.'); end if;
  update public.chart_requests set accepted_by = me.discord_id, accepted_at = now()
  where id = q.id and accepted_by is null and done_at is null and cancelled_at is null;
  get diagnostics n = row_count;
  if n = 0 then
    select * into q from public.chart_requests where id = p_id;
    if q.accepted_by is not null then perform public.chart_err('taken', format('%s took it.', rtrim(public.chart_short(q.accepted_by), '.'))); end if;
    perform public.chart_err('bad_state', 'That request is closed.');
  end if;
  perform public.chart_worked(q.case_id, me.discord_id);
  perform public.chart_notice(q.asked_by, format(case when q.kind in ('lab', 'pharmacy') then '%s has the ' || q.kind || ' order for %s.' else '%s is coming for %s.' end, rtrim(public.chart_short(me.discord_id), '.'),
          (select public.checkin_short_name(c.patient_name) from public.chart_cases c where c.id = q.case_id)));
  perform public.chart_act('request_accept', q.case_id, jsonb_build_object('kind', q.kind), null, q.id);
  return public.chart_done();
end $function$;

CREATE OR REPLACE FUNCTION public.chart_request_done(p_id bigint, p_note text DEFAULT NULL::text, p_entries jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me public.chart_staff := public.chart_begin(); q public.chart_requests := public.chart_req_row(p_id); e jsonb;
begin
  if q.accepted_by is distinct from me.discord_id and not public.chart_is_sup() then perform public.chart_err('bad_state', 'That isn''t your request.'); end if;
  if q.done_at is not null or q.cancelled_at is not null then perform public.chart_err('bad_state', 'That request is closed.'); end if;
  if char_length(coalesce(p_note, '')) > 500 then perform public.chart_err('too_long', 'Keep the note under 500 characters.'); end if;
  if q.kind in ('lab', 'pharmacy') then
    perform public.chart_order_finish(q.id, p_note);
    return public.chart_done();
  end if;
  if p_entries is not null and jsonb_typeof(p_entries) = 'array' then
    if jsonb_array_length(p_entries) > 12 then perform public.chart_err('bad_input', 'Up to 12 entries at once.'); end if;
    for e in select * from jsonb_array_elements(p_entries) loop
      perform public.chart_add_entry(q.case_id, e->>'kind', e->'data', null);
    end loop;
  end if;
  update public.chart_requests set done_at = now(), done_note = nullif(btrim(coalesce(p_note, '')), ''), here_at = coalesce(here_at, now()) where id = q.id;
  if q.kind = 'imaging' then update public.chart_cases set off_ward = null where id = q.case_id and off_ward = 'Radiology'; end if;
  perform public.chart_act('request_done', q.case_id, jsonb_build_object('kind', q.kind), null, q.id);
  return public.chart_done();
end $function$;

CREATE OR REPLACE FUNCTION public.chart_request_cancel(p_id bigint, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me public.chart_staff := public.chart_begin(); q public.chart_requests := public.chart_req_row(p_id);
begin
  if q.asked_by is distinct from me.discord_id and not public.chart_is_sup() then perform public.chart_err('no_access', 'Only who asked, or the Supervisor, can cancel it.'); end if;
  if q.done_at is not null or q.cancelled_at is not null then perform public.chart_err('bad_state', 'That request is closed.'); end if;
  update public.chart_requests set cancelled_at = now(), cancelled_by = me.discord_id, cancel_reason = coalesce(left(nullif(btrim(p_reason), ''), 120), 'Cancelled') where id = q.id;
  if q.kind = 'imaging' then update public.chart_cases set off_ward = null where id = q.case_id and off_ward = 'Radiology'; end if;
  if q.entry_id is not null then
    update public.chart_entries set error_at = now(), error_by = me.discord_id, error_by_name = public.chart_short(me.discord_id), error_reason = 'Order cancelled'
    where id = q.entry_id and error_at is null and done_at is null;
  end if;
  if q.accepted_by is not null and q.accepted_by <> me.discord_id then perform public.chart_notice(q.accepted_by, 'A request you took was cancelled.'); end if;
  perform public.chart_act('request_cancel', q.case_id, jsonb_build_object('reason', p_reason), null, q.id);
  return public.chart_done();
end $function$;

CREATE OR REPLACE FUNCTION public.chart_order_done(p_entry bigint, p_result text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me public.chart_staff := public.chart_begin(); e public.chart_entries; c public.chart_cases; q public.chart_requests;
begin
  select * into e from public.chart_entries x where x.id = p_entry;
  if e.id is null or e.kind <> 'order' then perform public.chart_err('bad_input', 'That isn''t an order.'); end if;
  c := public.chart_case_row(e.case_id);
  if not public.chart_can_chart(c, me.discord_id) then perform public.chart_err('no_access', 'Only someone on this patient can do that.'); end if;
  if char_length(coalesce(p_result, '')) > 300 then perform public.chart_err('too_long', 'Keep the result under 300 characters.'); end if;
  update public.chart_entries set done_at = coalesce(done_at, now()), done_by = me.discord_id, done_by_name = public.chart_short(me.discord_id),
         result = coalesce(nullif(btrim(coalesce(p_result, '')), ''), result) where id = e.id;
  select * into q from public.chart_requests x where x.entry_id = e.id and x.done_at is null and x.cancelled_at is null;
  if q.id is not null then   -- the ward did it without waiting: the order leaves the Lab's or the Pharmacy's list
    update public.chart_requests set done_at = now(), done_note = nullif(btrim(coalesce(p_result, '')), '') where id = q.id;
    if q.accepted_by is not null and q.accepted_by <> me.discord_id then
      perform public.chart_notice(q.accepted_by, format('%s marked the order for %s done.', rtrim(public.chart_short(me.discord_id), '.'), public.checkin_short_name(c.patient_name)));
    end if;
  end if;
  perform public.chart_suggest_learn('result', p_result);
  perform public.chart_worked(c.id, me.discord_id);
  perform public.chart_act('order_done', c.id, jsonb_build_object('entry', e.id));
  return public.chart_done();
end $function$;

CREATE OR REPLACE FUNCTION public.chart_entry_error(p_entry bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me public.chart_staff := public.chart_begin(); e public.chart_entries;
begin
  select * into e from public.chart_entries x where x.id = p_entry;
  if e.id is null then perform public.chart_err('bad_input', 'That entry doesn''t exist.'); end if;
  if e.author is distinct from me.discord_id and not public.chart_is_sup() then perform public.chart_err('no_access', 'Only who wrote it, or the Supervisor, can strike it.'); end if;
  if e.error_at is not null then perform public.chart_err('bad_state', 'Already struck.'); end if;
  if nullif(btrim(coalesce(p_reason, '')), '') is null then perform public.chart_err('reason_needed', 'Say why it''s wrong.'); end if;
  update public.chart_entries set error_at = now(), error_by = me.discord_id, error_by_name = public.chart_short(me.discord_id), error_reason = left(btrim(p_reason), 200)
  where id = e.id;
  perform public.chart_notice(q.accepted_by, 'An order you took was cancelled.') from public.chart_requests q
  where q.entry_id = e.id and q.done_at is null and q.cancelled_at is null and q.accepted_by is not null and q.accepted_by <> me.discord_id;
  update public.chart_requests set cancelled_at = now(), cancelled_by = me.discord_id, cancel_reason = left(btrim(p_reason), 120)
  where entry_id = e.id and done_at is null and cancelled_at is null;
  perform public.chart_act('entry_error', e.case_id, jsonb_build_object('entry', e.id, 'reason', p_reason));
  return public.chart_done();
end $function$;

CREATE OR REPLACE FUNCTION public.chart_close_case(p_case bigint, p_state text, p_outcome text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.chart_notice(q.accepted_by, format('%s left: their %s order is cancelled.', (select public.checkin_short_name(c.patient_name) from public.chart_cases c where c.id = p_case), q.kind))
  from public.chart_requests q where q.case_id = p_case and q.kind in ('lab', 'pharmacy') and q.done_at is null and q.cancelled_at is null and q.accepted_by is not null;
  update public.chart_requests set cancelled_at = now(), cancelled_by = public.my_discord_id(), cancel_reason = 'Patient left'
  where case_id = p_case and done_at is null and cancelled_at is null;
  update public.chart_cases set status = 'closed', state = p_state, outcome = p_outcome, closed_at = now(), closed_by = public.my_discord_id(),
         bed_id = null, owner_id = null, assign_expires_at = null, code_at = null, visit_expires_at = now() + interval '24 hours', last_at = now(),
         disposition = case p_outcome when 'home' then 'discharged' when 'follow_up' then 'discharged' when 'admitted' then 'admitted'
                                      when 'transferred' then 'transferred' when 'died' then 'deceased' when 'left_before_seen' then 'lwbs'
                                      when 'left_during_care' then 'ama' else disposition end
  where id = p_case
$function$;
