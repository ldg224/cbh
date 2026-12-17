-- 0127: the voice channel status the bot set for a meeting (bot cogs/meetings.py, 0.74.0). The bot writes "<Department>
-- Meeting starting soon · <title>" / "... in progress · <title>" on the meeting's voice channel, and saves here what it
-- set and where, so it can clear exactly that after a restart. Additive; nothing on the website reads these.
alter table public.meetings add column if not exists vc_status text;
alter table public.meetings add column if not exists vc_status_channel text;
