// Hospital Policy (0.73.0): the server rules, the same ones as the #hospital-policy post in Discord.
//   #rules           logged in: the Rules & Info page (deptviews.js LIVE.rules draws cbhRules.html() + the commands)
//                    logged out: a public page over the front page, so anyone can read them (and Google can link them)
//   #rules/HP-203    the same, scrolled to that rule and marked
// Keep RULES in step with the Discord post (Plans/CareBeyond/embeds/rules.json): same codes, titles and lines.
(() => {
  const RULES = [
    { id: 'discord', title: 'Discord Rules', icon: 'chat', rules: [
      ['HP-101', 'Be Kind and Respectful', 'Treat everyone the way you’d like to be treated.'],
      ['HP-102', 'No Spamming', 'Go easy on messages, emojis and pings.'],
      ['HP-103', 'Keep It Family-Friendly', 'Share only what’s suitable for all ages.'],
      ['HP-104', 'No Advertising', 'Keep other servers and groups out of channels and DMs.'],
      ['HP-105', 'Listen to Staff', 'If staff ask you to stop something, stop straight away.'],
      ['HP-106', 'Protect Everyone’s Privacy', 'Keep personal details private, yours and other people’s.'],
      ['HP-107', 'Follow Discord’s and Roblox’s Terms', 'Their rules apply here too, including age limits.'],
    ] },
    { id: 'game', title: 'In-Game Rules', icon: 'controller', rules: [
      ['HP-201', 'No Trolling', 'Let people roleplay, keep hallways clear and wear a realistic avatar.'],
      ['HP-202', 'Act Realistically (FearRP)', 'If you’re hurt, stay in the scene and play along.'],
      ['HP-203', 'Work With Hospital Staff', 'Follow instructions from staff and admins.'],
      ['HP-204', 'No Chat Bypassing', 'Don’t try to get around Roblox’s chat filter.'],
      ['HP-205', 'No Exploiting', 'Exploiting or glitching into staff-only areas gets you kicked.'],
    ] },
  ];
  const e = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const signedIn = () => typeof currentUserId !== 'undefined' && !!currentUserId;

  // The rules themselves, the same on both pages. The ticket button needs an account: logged out, it opens the login.
  function html() {
    const secs = RULES.map((s) => `
      <section class="ru-sec ru-${s.id}" aria-labelledby="ru-h-${s.id}">
        <header class="ru-head"><span class="ru-ico" style="--icon:url('assets/icons/${s.icon}.png')" aria-hidden="true"></span><h2 id="ru-h-${s.id}">${e(s.title)}</h2></header>
        <ol class="ru-list">${s.rules.map(([code, title, line]) => `
          <li class="ru-rule" id="ru-${code}"><span class="ru-code">${code}</span><div class="ru-t"><h3>${e(title)}</h3><p>${e(line)}</p></div></li>`).join('')}
        </ol>
      </section>`).join('');
    const btn = signedIn()
      ? '<a class="ru-btn" href="#contact">Open a Support Ticket</a>'
      : '<button type="button" class="ru-btn" data-fp-dialog>Log in to open a ticket</button>';
    return `<div class="ru">${secs}
      <section class="ru-foot"><div class="ru-foot-t"><p>Breaking a rule can mean a warning, timeout, kick or ban.</p>
        <p>Seen something wrong? Open a Support Ticket and choose Administration.</p></div>${btn}</section></div>`;
  }
  // #rules/HP-203: bring that rule into view and mark it.
  function mark(root) {
    const code = (location.hash.match(/^#rules\/(HP-\d{3})$/i) || [])[1];
    root.querySelectorAll('.ru-rule.on').forEach((x) => x.classList.remove('on'));
    const li = code && root.querySelector('#ru-' + code.toUpperCase());
    if (!li) return;
    li.classList.add('on');
    // The logged-in page can still be hidden while it loads: try again until the rule is on screen (up to ~3 s).
    const go = (n) => {
      if (!li.isConnected) return;
      if (!li.getClientRects().length) { if (n < 20) setTimeout(() => go(n + 1), 150); return; }
      li.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    };
    requestAnimationFrame(() => go(0));
  }
  window.cbhRules = { html, mark, sections: RULES };   // sections: Mod actions' quick reasons (cases.js)

  // The public page (logged out only). While the login is still being checked (html.has-session), wait for app.js.
  const host = document.getElementById('rules-page');
  function sync() {
    if (!host) return;
    const on = /^#rules(\/|$)/.test(location.hash) && !signedIn() && !document.documentElement.classList.contains('has-session');
    const was = !host.hidden;
    document.documentElement.classList.toggle('rules-on', on);
    host.hidden = !on;
    if (!on) { if (was) host.innerHTML = ''; return; }
    if (!was) {
      host.innerHTML = `<div class="ru-wrap"><a class="vp-back" href="#">CareBeyond Hospital</a><h1 class="ru-title">Hospital Policy</h1>${html()}</div>`;
      window.scrollTo(0, 0);
    }
    document.title = 'Hospital Policy · CareBeyond Hospital';
    mark(host);
  }
  window.rulesSync = sync;
  window.addEventListener('hashchange', sync);
  sync();
})();
