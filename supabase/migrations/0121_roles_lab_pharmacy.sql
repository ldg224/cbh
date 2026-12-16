-- 0121: role changes (owner, 16 Dec 2026). Hospital Director is now Hospital Owner (same role ID). Paramedicine has Director,
-- Paramedic and Junior Paramedic; Surgical has Director, Y3 Attending Surgeon, Y2 Surgical Resident, Y1 Surgical Assistant.
-- New departments Lab and Pharmacy (Director, Technician / Pharmacist, Trainee). Ranks are labelled by the bot (roles.py).
-- clinical stays false for both until the Chart has Orders, so someone on a Lab shift doesn't open patient check-in.
insert into public.departments (name, id, color, icon, sort, clinical, meeting_channel_id, team_channel_id) values
  ('Lab', 'lab', x'9AA21F'::int, 'microscope', 70, false, '1582664753002582060', '1582664755212976219'),
  ('Pharmacy', 'pharmacy', x'B87345'::int, 'pill', 80, false, '1582664760883937382', '1582664762855002172')
on conflict (name) do nothing;

insert into public.forms (key, title, description, kind, audience, review_team, open, questions, sort, department, stages,
                          accept_rank_role_id, accept_role_ids, cooldown_days, section, rank_set_at, rank_set_by_name) values
  ('lab-application', 'Lab Application', 'Apply to join the Lab department.', 'application', 'member', 'Lab', false,
   '[{"id": "roblox", "type": "text", "label": "Roblox username", "required": true}, {"id": "age", "type": "number", "label": "How old are you?", "required": true}, {"id": "timezone", "type": "text", "label": "Your time zone", "required": true}, {"id": "why", "type": "long", "label": "Why do you want to join Lab?", "required": true}, {"id": "experience", "type": "long", "label": "Any roleplay hospital experience?", "required": false}]'::jsonb,
   coalesce((select max(sort) from public.forms), 0) + 1, 'Lab', '["In review"]'::jsonb, '1582664737173405758', '{}', 14, 'General', now(), 'Set up with the department'),
  ('pharmacy-application', 'Pharmacy Application', 'Apply to join the Pharmacy department.', 'application', 'member', 'Pharmacy', false,
   '[{"id": "roblox", "type": "text", "label": "Roblox username", "required": true}, {"id": "age", "type": "number", "label": "How old are you?", "required": true}, {"id": "timezone", "type": "text", "label": "Your time zone", "required": true}, {"id": "why", "type": "long", "label": "Why do you want to join Pharmacy?", "required": true}, {"id": "experience", "type": "long", "label": "Any roleplay hospital experience?", "required": false}]'::jsonb,
   coalesce((select max(sort) from public.forms), 0) + 2, 'Pharmacy', '["In review"]'::jsonb, '1582664744442269716', '{}', 14, 'General', now(), 'Set up with the department')
on conflict (key) do nothing;

-- The forms that gave out a removed rank now give the new lowest one.
update public.forms set accept_rank_role_id = '1478678191588773939' where accept_rank_role_id = '1478678191127400570';
update public.forms set accept_rank_role_id = '1572467346042388490' where accept_rank_role_id = '1572467347841622036';

-- Course wording (the Administration course names the role).
update public.courses set content = replace(content::text, 'Hospital Director', 'Hospital Owner')::jsonb where content::text like '%Hospital Director%';

CREATE OR REPLACE FUNCTION public.chart_launch(p_on boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform public.chart_lock();
  if not public.is_exec() then perform public.chart_err('not_supervisor', 'Only a Hospital Owner or the COO can launch the Chart.'); end if;
  update public.chart_ops set launched = p_on, launched_by = public.my_discord_id(), launched_at = now() where id = 1;
  insert into public.chart_log (actor, actor_name, action, detail) values (public.my_discord_id(), public.chart_short(public.my_discord_id()), 'launch', jsonb_build_object('on', p_on));
  return jsonb_build_object('ok', true, 'rev', public.chart_bump(), 'launched', p_on);
end $function$;

CREATE OR REPLACE FUNCTION public.set_role_cmd(role_id text, command text, allow boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.roles;
begin
  if not public.is_exec() then raise exception 'Only a Hospital Owner or the Chief Operations Officer can change bot commands'; end if;
  select * into r from public.roles x where x.id = set_role_cmd.role_id;
  if not found then raise exception 'That role doesn''t exist'; end if;
  if r.id in ('1464007138882883725', '1472796994316534005') then raise exception 'Hospital Owners and the Chief Operations Officer can always use every command'; end if;
  if r.kind in ('bot', 'community') or r.managed then raise exception 'Bot and booster roles can''t be given commands'; end if;
  if allow then
    insert into public.role_cmd_perms (role_id, command, granted_by) values (set_role_cmd.role_id, set_role_cmd.command, public.my_discord_id())
    on conflict do nothing;
  else
    delete from public.role_cmd_perms p where p.role_id = set_role_cmd.role_id and p.command = set_role_cmd.command;
  end if;
  return allow;
end $function$;

CREATE OR REPLACE FUNCTION public.set_role_hperm(role_id text, perm text, allow boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.roles;
begin
  if not public.is_exec() then raise exception 'Only a Hospital Owner or the Chief Operations Officer can change hospital permissions'; end if;
  select * into r from public.roles x where x.id = set_role_hperm.role_id;
  if not found then raise exception 'That role doesn''t exist'; end if;
  if r.id in ('1464007138882883725', '1472796994316534005') then raise exception 'Hospital Owners and the Chief Operations Officer always have every permission'; end if;
  if r.kind in ('bot', 'community') then raise exception 'Bot and booster roles can''t be given permissions'; end if;
  if allow then
    insert into public.role_permissions (role_id, perm, granted_by) values (set_role_hperm.role_id, set_role_hperm.perm, public.my_discord_id())
    on conflict do nothing;
  else
    delete from public.role_permissions p where p.role_id = set_role_hperm.role_id and p.perm = set_role_hperm.perm;
  end if;
  return allow;
end $function$;

CREATE OR REPLACE FUNCTION public.is_owner_role(role_id text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select role_id in ('1464007138882883725', '1472796994316534005')   -- Hospital Owner, Chief Operations Officer
$function$;

CREATE OR REPLACE FUNCTION public.announce_channels()
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO ''
AS $function$
  select '[{"id":"1464024405020770547","name":"announcements"},{"id":"1472818764952375428","name":"event-news"},
           {"id":"1464023583385845861","name":"admin-information"},{"id":"1472887809626079324","name":"nursing-announcements"},
           {"id":"1478682057927561347","name":"emt-announcements"},{"id":"1572467680764493907","name":"medical-announcements"},
           {"id":"1572467693121044620","name":"surgical-announcements"},{"id":"1582664753002582060","name":"lab-announcements"},{"id":"1582664760883937382","name":"pharmacy-announcements"},
           {"id":"1472886532875489393","name":"ce-announcements"}]'::jsonb
$function$;

-- Attending Surgeon is Year 3 now (was Year 5): still one of Surgical's leads.
CREATE OR REPLACE FUNCTION public.leads_team(t text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select public.is_exec() or exists (
    select 1 from public.my_roles() r
    where r.kind = 'rank' and r.department = t
      and ((r.rank_label in ('Director', 'Leader', 'Year 5', 'Year 4') or (r.department = 'Surgical' and r.rank_label = 'Year 3')) or (t = 'Administration' and r.rank_label = 'Team Member')))
$function$;

CREATE OR REPLACE FUNCTION public.my_access()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'member', public.is_member(),
    'team',   public.is_team(),
    'admin',  public.is_admin(),
    'exec',   public.is_exec(),
    'teams',  coalesce((select jsonb_agg(distinct r.department) from public.my_roles() r
                         where r.kind in ('department', 'rank')), '[]'::jsonb),
    'leads',  coalesce((select jsonb_agg(distinct r.department) from public.my_roles() r
                         where r.kind = 'rank' and (r.rank_label in ('Director', 'Leader', 'Year 5', 'Year 4') or (r.department = 'Surgical' and r.rank_label = 'Year 3'))), '[]'::jsonb),
    'shift_teams', case when public.is_exec()
                        then (select coalesce(jsonb_agg(dx.name order by dx.name), '[]'::jsonb) from public.departments dx where dx.active)
                        else coalesce((select jsonb_agg(distinct r.department) from public.my_roles() r
                                       where r.kind in ('department', 'rank')), '[]'::jsonb) end,
    'directs', case when public.is_exec()
                    then (select coalesce(jsonb_agg(dx.name order by dx.name), '[]'::jsonb) from public.departments dx where dx.active)
                    else coalesce((select jsonb_agg(distinct r.department) from public.my_roles() r
                                   where r.kind = 'rank' and r.rank_label = 'Director'), '[]'::jsonb) end,
    'run_sessions', public.can_run_sessions()
  )
$function$;
