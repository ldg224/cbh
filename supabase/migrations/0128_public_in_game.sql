-- 0128: the in-game player count on the public front page (chart_hospital gains in_game). Additive: one new key.
CREATE OR REPLACE FUNCTION public.chart_hospital()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with st as (select case when not (select launched from public.chart_ops where id = 1) or not public.chart_anyone_on()
                               or exists (select 1 from public.sessions s where s.status = 'live' and s.audience <> 'everyone') then 'closed'   -- 0125: a department-only session is never public
                          when (select online_mode from public.chart_ops where id = 1) = 'walk_ins_only' then 'walk_ins_only' else 'open' end s),
       live as (select s.join_code from public.sessions s where s.status = 'live' and s.audience = 'everyone' order by s.started_at desc nulls last limit 1)
  select jsonb_build_object(
    'launched', (select launched from public.chart_ops where id = 1),   -- v1.3: false = the Chart isn't open yet (state is then 'closed')
    'state', (select s from st),
    'session', case when exists (select 1 from live) then 'live' else 'none' end,
    'join_code', coalesce((select nullif(join_code, '') from live), (select x.value #>> '{}' from public.settings x where x.key = 'join_code')),
    'next_session_at', case when (select s from st) = 'closed' or not exists (select 1 from live) then
        (select min(s.scheduled_for) from public.sessions s where s.status = 'scheduled' and s.audience = 'everyone' and s.scheduled_for > now()) end,
    'wait_hint', case when (select s from st) <> 'closed' then ((public.chart_waits()->'adults'->>'wait_max')::int) end,
    'waits', case when (select s from st) <> 'closed' then public.chart_waits() end,
    -- 0128: players in the Maple Hospital server right now (the bot saves it every 5 minutes); null once it's 15 minutes old
    'in_game', (select case when (x.value->>'at')::timestamptz > now() - interval '15 minutes' then jsonb_build_object('count', x.value->'count', 'max', x.value->'max') end
                from public.settings x where x.key = 'in_game'))
$function$;
