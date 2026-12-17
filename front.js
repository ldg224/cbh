// Public front page (0.38.0, Alpha): the logged-out screen. Static content lives in index.html so Google can read it;
// this file only wires the buttons. Loaded after app.js (uses robloxJoinUrl and the login buttons app.js wires up).
(() => {
  const $ = (id) => document.getElementById(id);
  // The join code: config.js (publicJoinCode) first, then the live one from the database (chart_public_status below), so
  // changing it in Settings changes it here too. No code at all: hide the server card.
  const card = $('fp-join'), game = $('fp-join-game'), slot = $('fp-code');
  const showCode = (raw) => {
    const code = String(raw || '').trim();
    if (card) card.hidden = !code;
    if (!code) return;
    if (slot) slot.textContent = code;
    if (game && typeof robloxJoinUrl === 'function') game.href = robloxJoinUrl(code);
  };
  showCode(window.CBH_CONFIG?.publicJoinCode);
  // "Check in online" is launching soon: the big button opens a short note (Discord to hear first, walk in meanwhile).
  const ci = $('fp-checkin'), note = $('fp-soon-note');
  // Launched? The DATABASE switch decides (chart_public_status → hospital.launched, anon-safe), so an owner's Launch
  // turns the patient side on with no release. config.patientCheckinLive = false is an emergency kill. Until the answer
  // arrives (or if the call fails) the page keeps "Launching soon".
  let launched = false;
  if (window.CBH_CONFIG?.patientCheckinLive !== false && typeof sb !== 'undefined') {
    sb.rpc('chart_public_status').then(({ data }) => {
      const h = data && (data.hospital || data);
      if (h && h.join_code) showCode(h.join_code);
      // Players in the server right now (0.78.0; null when the bot's count is stale)
      const pl = $('fp-players'), ig = h && h.in_game;
      if (pl && ig && Number.isInteger(ig.count)) { pl.textContent = `${ig.count} in game`; pl.hidden = false; }
      if (h && h.launched) { launched = true; document.querySelectorAll('#signed-out .fp-soon').forEach((b) => b.remove()); if (note) note.hidden = true; }
    }, () => { /* not deployed yet: stay "Launching soon" */ });
  }
  ci?.addEventListener('click', () => {
    if (launched) { location.hash = '#visit'; return; }   // launched: the check-in page (visit.js)
    if (!note) return;
    note.hidden = !note.hidden;
    ci.setAttribute('aria-expanded', String(!note.hidden));
  });

  // Members (0.38.1): "Log in with Discord" in the hero goes straight to Discord. When this device remembers the
  // last account, it becomes "Continue as <name>" (app.js's own login-again button decides, so the logic stays there).
  const again = $('login-again'), go = $('fp-member-go');
  const mirror = () => {
    if (!go || !again) return;
    const on = !again.hidden, img = $('login-again-img'), mimg = $('fp-member-img');
    $('fp-member-label').textContent = on ? `Continue as ${$('login-again-name').textContent}` : 'Log in with Discord';
    mimg.hidden = !(on && img && !img.hidden && img.src);
    if (!mimg.hidden) mimg.src = img.src;
  };
  if (again) { mirror(); new MutationObserver(mirror).observe(again, { attributes: true, attributeFilter: ['hidden'], subtree: false }); }
  go?.addEventListener('click', () => ((again && !again.hidden) ? again : $('login'))?.click());

  // The login card opens in place, in a dialog (top-bar "Log in", "Use a login code"). The card itself is moved into
  // the dialog while it's open and back afterwards, so app.js keeps its ids and handlers.
  const dlg = $('fp-login-dlg'), box = $('log-in');
  const home = box && { parent: box.parentNode, next: box.nextSibling };
  const openLogin = (withCode) => {
    if (!dlg || !box) return;
    if (typeof dlg.showModal !== 'function') { box.scrollIntoView({ block: 'center' }); return; }   // very old browsers
    $('fp-dlg-slot').appendChild(box);
    if (!dlg.open) dlg.showModal();
    if (withCode && $('login-code')?.hidden) $('code-login')?.click();
  };
  dlg?.addEventListener('close', () => {
    if ($('login-code') && !$('login-code').hidden) $('code-back')?.click();   // stop the code login's polling
    if (home) home.parent.insertBefore(box, home.next);
  });
  dlg?.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-fp-close]')) dlg.close(); });
  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-fp-dialog]')) { e.preventDefault(); openLogin(false); return; }
    if (e.target.closest('[data-fp-code]')) { e.preventDefault(); openLogin(true); }
  });
})();
