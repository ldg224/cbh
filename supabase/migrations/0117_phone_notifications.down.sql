-- Undo 0117. pg_net stays installed (harmless); saved devices are lost.
drop trigger if exists zz_push on public.chart_call_members;
drop trigger if exists zz_push on public.chart_calls;
drop trigger if exists zz_push on public.chart_requests;
drop trigger if exists zz_push on public.chart_cases;
drop function if exists public.push_on_member(), public.push_on_call(), public.push_on_code(), public.push_on_assign();
drop function if exists public.push_queue(text[], text, text, text, text, int), public.push_room(text), public.push_claim(uuid);
drop function if exists public.push_save(text, text, text), public.push_remove(text);
drop table if exists public.push_outbox, public.push_subs;
