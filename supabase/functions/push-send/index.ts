// Sends one phone notification (migration 0117). The database posts {id}, the random id of a push_outbox row; push_claim
// hands it over once, so nobody else can make this send anything. Needs the secrets VAPID_PUBLIC, VAPID_PRIVATE.
import webpush from 'npm:web-push@3.6.7';

const URL_ = Deno.env.get('SUPABASE_URL')!, KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const H = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' };
webpush.setVapidDetails('https://ldg224.github.io/cbh/', Deno.env.get('VAPID_PUBLIC')!, Deno.env.get('VAPID_PRIVATE')!);

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('', { status: 405 });
  const { id } = await req.json().catch(() => ({}));
  if (!/^[0-9a-f-]{36}$/.test(String(id))) return new Response('', { status: 400 });
  const r = await fetch(`${URL_}/rest/v1/rpc/push_claim`, { method: 'POST', headers: H, body: JSON.stringify({ p_id: id }) });
  const m = r.ok ? await r.json() : null;
  if (!m) return new Response('', { status: 404 });
  const { subs, ttl, ...show } = m, data = JSON.stringify({ ...show, at: Date.now() });
  const gone: string[] = []; let sent = 0;
  await Promise.all(subs.map(async (s: { endpoint: string; p256dh: string; auth: string }) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, data, { TTL: ttl, urgency: 'high', timeout: 8000 });
      sent++;
    } catch (e) {   // 404 or 410: the person turned it off or removed the app
      if ([404, 410].includes(e?.statusCode)) gone.push(s.endpoint); else console.error('push', e?.statusCode, new URL(s.endpoint).host);
    }
  }));
  for (const e of gone) await fetch(`${URL_}/rest/v1/push_subs?endpoint=eq.${encodeURIComponent(e)}`, { method: 'DELETE', headers: H });
  return Response.json({ sent, gone: gone.length });
});
