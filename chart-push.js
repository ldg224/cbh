// Phone notifications (migration 0117, sw.js): Trauma calls, Code Blue and new patients, also when CBH is closed.
// The person turns them on for each device. On iPhone and iPad they only exist inside the home-screen app.
window.CBHPush = (() => {
  const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  const can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!CBH_CONFIG.pushKey;
  const P = { state: can ? 'off' : apple && !installed ? 'install' : 'none', covers: { trauma: 1, tcjoin: 1, code: 1, patient: 1, handback: 1 } };
  const changed = () => document.dispatchEvent(new Event('cbh-push'));
  const key = () => Uint8Array.from(atob(CBH_CONFIG.pushKey.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const reg = () => navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready);
  async function keep(sub) { const j = sub.toJSON(); const { error } = await sb.rpc('push_save', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth }); if (error) throw error; }
  // Called from a tap: the permission question has to come first, or iPhones refuse to show it.
  P.on = async () => {
    const r = await Notification.requestPermission(); if (r !== 'granted') { changed(); return r; }
    const go = (async () => { const g = await reg(); await keep(await g.pushManager.getSubscription() || await g.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key() })); P.state = 'on'; changed(); })();
    await Promise.race([go, new Promise((_, no) => setTimeout(() => no(new Error('The browser took too long.')), 30000))]);   // if it finishes later, the switch still turns on
    return 'on';
  };
  P.off = async () => {
    const g = can && await navigator.serviceWorker.getRegistration(), sub = g && await g.pushManager.getSubscription();
    if (sub) { await sb.rpc('push_remove', { p_endpoint: sub.endpoint }); await sub.unsubscribe(); }
    if (P.state === 'on') { P.state = 'off'; changed(); }
  };
  // Once per visit, logged in: a device that has them on is saved again (its address can change, or someone else logged in).
  let checked = false;
  P.check = async () => {
    if (checked || !can || Notification.permission !== 'granted') return; checked = true;
    try { const g = await navigator.serviceWorker.getRegistration(), sub = g && await g.pushManager.getSubscription(); if (sub) { await keep(sub); P.state = 'on'; changed(); } }
    catch (e) { checked = false; console.warn('CBH notifications:', e); }
  };
  if (can) navigator.serviceWorker.addEventListener('message', (e) => { if (e.data && e.data.cbh === 'chart') location.hash = '#chart'; });
  return P;
})();
