// CBH phone notifications (migration 0117). It only shows them and opens the Chart when one is tapped: no caching, so it
// can never keep an old version of the site.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
const APPLE = /iPhone|iPad|Macintosh.*Safari/.test(self.navigator.userAgent) && !/Chrome|Firefox/.test(self.navigator.userAgent);
self.addEventListener('push', (e) => e.waitUntil((async () => {
  let m = {}; try { m = e.data.json(); } catch { /* shown as a plain alert */ }
  // Looking at CBH already? The page has its own alert. Apple turns notifications off if a push shows nothing, so there it always shows.
  const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  if (!APPLE && open.some((c) => c.focused && c.visibilityState === 'visible')) return;
  const urgent = m.kind !== 'patient';
  await self.registration.showNotification(m.title || 'CareBeyond', { body: m.body || 'Open the Chart.', tag: m.tag || 'cbh', renotify: true, requireInteraction: urgent,
    icon: 'assets/icon-192.png', vibrate: urgent ? [300, 120, 300, 120, 300] : [200], timestamp: m.at });
})()));
self.addEventListener('notificationclick', (e) => { e.notification.close(); e.waitUntil((async () => {
  const url = new URL('./#chart', self.registration.scope).href, open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const w = open.find((c) => c.url.startsWith(self.registration.scope));
  if (!w) return self.clients.openWindow(url);
  w.postMessage({ cbh: 'chart' }); return w.focus();
})()); });
