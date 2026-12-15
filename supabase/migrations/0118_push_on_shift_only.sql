-- 0118 (15 Dec 2026, the user): phone notifications only ever go to people who are on shift. One check here covers every
-- alert, whatever asked for it.
create or replace function public.push_queue(p_people text[], p_kind text, p_title text, p_body text, p_tag text, p_ttl int) returns void
language plpgsql volatile security definer set search_path = '' as $$
declare who text[]; oid uuid;
begin
  select array_agg(distinct s.discord_id) into who from public.push_subs s
  where s.discord_id = any (p_people) and (public.chart_shift_of(s.discord_id)).id is not null;
  if who is null then return; end if;
  delete from public.push_outbox o where o.made_at < now() - interval '1 day';
  insert into public.push_outbox (people, kind, title, body, tag, ttl) values (who, p_kind, p_title, p_body, p_tag, p_ttl) returning id into oid;
  perform net.http_post(url := 'https://ycrwcwfknqikezynzgyv.supabase.co/functions/v1/push-send', body := jsonb_build_object('id', oid),
                        headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 10000);
end $$;
