// CareBeyond frame + window (0.32.0, Delta; replaces the Desk sidebar, which Bravo built for phase 1 of the rebuild).
// The owner approved this layout on 18 Nov 2026 (https://claude.ai/artifact/VZZbeBkH6uZZBPKmtfhPhN, version C):
//   FRAME (bright pale blue, never changes): a top bar (logo, search, the live session, Start shift, you) and a left menu
//     (Home, your own pages, your departments as plain links, Help).
//   WINDOW (white, raised): <main>. A department opens in it with ITS OWN menu down the left (#win-sub), built here
//     from the same pages dept.js shows as tabs; the tabs stay for phones.
// Phones: the frame shrinks to a top bar with a menu button; the left menu slides out as a drawer.
// Nothing here grants access: it only builds navigation from what the person can use (canSee / hasPerm / myDirects in
// app.js), and the database decides what each page shows. Every hash route is unchanged.
(() => {
  let data = null, shift = null, endArmed = 0;
  window.deskTodo = {};   // my_todo() (migration 0045): per department, what's waiting on me
  const icon = (name) => `--icon:${iconUrl(name)}`;

  // ---------- skeleton (built once) ----------
  const side = document.createElement('aside');
  side.className = 'desk-side'; side.id = 'desk-side'; side.setAttribute('aria-label', 'Menu');
  const top = document.createElement('header');
  top.className = 'desk-top';
  const scrim = document.createElement('div');
  scrim.className = 'desk-scrim'; scrim.dataset.desk = 'close';
  document.body.prepend(scrim, top, side);
  const sub = document.createElement('nav');   // the department's own menu, inside the window
  sub.className = 'win-sub'; sub.id = 'win-sub';
  // Folded outer menu (Bravo, 21 Nov 2026; the user: "make the outer menu ... collapse down nicely like the inner menu
  // does"): computers can fold the left menu to an icon rail like the Chart's, which opens over the page on hover.
  // Remembered per device. Phones keep the drawer (desk.css scopes it all to wider screens).
  const MINI_KEY = 'cbh.desk.mini';
  let mini = (() => { try { return localStorage.getItem(MINI_KEY) === '1'; } catch { return false; } })();
  document.body.classList.toggle('desk-mini', mini);

  // ---------- what this person can use ----------
  const hash = () => location.hash || '#';
  // The OUTER MENU (owner, 0.32.2): only what's yours wherever you are. Sessions, Courses and Tickets live in each
  // department's INNER MENU now; Commands is part of Rules & Info; Help (Rules & Info, Support Tickets) sits at the bottom.
  function myStuff() {
    return [
      canSee('staff') && myDepartments.length && { href: '#shifts', label: 'Shift Manager', icon: 'clock' },
      { href: '#apply', label: 'Apply', icon: 'resume' },
    ].filter(Boolean);
  }
  const HELP = [{ href: '#rules', label: 'Rules & Info', icon: 'book' }, { href: '#contact', label: 'Support Tickets', icon: 'chat' }];
  // What each department page has waiting (my_todo, migration 0046): red = needs action now, orange = a note.
  function pageCounts(d) {
    const t = window.deskTodo[d.name] || {}, n = (v) => Number(v || 0);
    return {
      roster: n(t.inactive_alert) ? { n: n(t.inactive_alert), sev: 'red' } : n(t.inactive_note) ? { n: n(t.inactive_note), sev: 'orange' } : null,
      events: n(t.attendance) ? { n: n(t.attendance), sev: 'red' } : null,
      applications: n(t.apps) ? { n: n(t.apps), sev: 'red' } : null,
      manage: n(t.failed) ? { n: n(t.failed), sev: 'red' } : null,
      // Courses: overdue courses, exams to mark and practicals to assess are red; courses not yet due and unread course
      // updates (0113) are orange.
      courses: (() => { const r = n(t.courses) + n(t.courses_mark) + n(t.courses_assess), o = n(t.courses_note) + n(t.courses_updates);
        return r ? { n: r + o, sev: 'red' } : o ? { n: o, sev: 'orange' } : null; })(),
    };
  }
  // A department's badge in the frame menu: its red count, or an orange count if there are only notes.
  function deptBadge(d) {
    const t = window.deskTodo[d.name] || {};
    const red = Number(t.red ?? (Number(t.apps || 0) + Number(t.attendance || 0) + Number(t.failed || 0))), orange = Number(t.orange || 0);
    return red ? { n: red, sev: 'red' } : orange ? { n: orange, sev: 'orange' } : null;
  }
  // The department window's menu (0.33.0, owner). `grp`: 'main' (Overview, Roster, Shifts, Events, Courses), 'lead'
  // (Applications, Sessions, Tickets, Manage), 'tool' (the Administration Hospital Tools, admin-tools.js). The same
  // pages, order and permissions as dept.js's tabs (the phone menu): change both together.
  function deptPages(d) {
    const can = (p) => hasPerm(p, d.name), director = !!access.exec || myDirects.includes(d.name);
    const member = director || inMyDept(d.name);
    const seeDept = can('dept.view'), editM = can('members.edit'), seeAct = can('activity.view'), seeHist = can('history.view');
    const meet = seeDept || can('meetings.manage') || can('meetings.attendance');
    // Not in this department and not an executive: only what a permission here opens (no Overview, Roster or Shifts).
    const outsider = !access.exec && !inMyDept(d.name);
    const base = `#directors/${d.id}`, pc = pageCounts(d), cnt = (k) => pc[k] || {};
    const ext = (window.DEPT_TABS || []).filter((x) => { try { return x.show(d.name); } catch { return false; } });
    const extItem = (x, grp) => ({ href: `${base}/${x.id}`, label: x.labelFor?.(d.name) || x.label, icon: x.icon || (x.id === 'applications' ? 'resume' : x.id === 'courses' ? 'graduation-cap' : 'clipboard'), tab: x.id, grp, ...cnt(x.id) });
    const one = (id, grp) => ext.filter((x) => x.id === id && !x.tool).map((x) => extItem(x, grp));
    const has = (id) => ext.some((x) => x.id === id && !x.tool);
    const KNOWN = ['my-charts', 'progress', 'guides', 'roster', 'shifts', 'events', 'courses', 'applications', 'sessions', 'tickets'];
    return [
      !outsider && (member || seeDept) && { href: base, label: 'Overview', icon: 'home', tab: 'overview', grp: 'main' },
      ...(outsider ? [] : [...one('my-charts', 'main'), ...one('progress', 'main')]),
      !outsider && (has('roster') || seeDept || editM || seeAct) && { href: base + '/roster', label: 'Roster', icon: 'people', tab: 'roster', grp: 'main', ...cnt('roster') },
      ...(outsider ? [] : one('shifts', 'main')),
      (has('events') || meet) && { href: base + '/events', label: 'Events', icon: 'calendar', tab: 'events', grp: 'main', ...cnt('events') },
      ...one('courses', 'main'),
      ...one('guides', 'main'),
      (seeDept || can('courses.manage') || can('courses.assess')) && !ext.some((x) => x.id === 'courses') && { href: base + '/courses', label: 'Courses', icon: 'graduation-cap', tab: 'courses', grp: 'main', tag: 'Soon' },
      ...one('applications', 'lead'), ...one('sessions', 'lead'), ...one('tickets', 'lead'),
      ...ext.filter((x) => !x.tool && !KNOWN.includes(x.id)).map((x) => extItem(x, 'lead')),
      (seeHist || editM || director) && { href: base + '/manage', label: 'Manage', icon: 'shield', tab: 'manage', grp: 'lead', ...cnt('manage') },
      ...ext.filter((x) => x.tool).map((x) => ({ ...extItem(x, 'tool'), n: undefined })),
    ].filter(Boolean);
  }
  function rankIn(d) {
    if (access.exec) return 'Executive';
    if (myDirects.includes(d.name)) return 'Director';
    const r = (data?.roles || []).filter((x) => x.kind === 'rank' && x.department === d.name).sort((a, b) => b.rank_order - a.rank_order)[0];
    return r ? r.rank_label : '';
  }
  const myDepts = () => DEPARTMENTS.filter((d) => canSee('dir:' + d.name) && deptPages(d).length);
  // The department the window is showing (#directors/<id>[/<tab>]), or null.
  function deptHere() {
    const [a, b] = hash().slice(1).split('/');
    return a === 'directors' && b ? myDepts().find((d) => d.id === b) || null : null;
  }

  // ---------- drawing ----------
  const count = (it) => (it.n ? `<span class="ds-n${it.sev === 'orange' ? ' orange' : ''}" title="${it.sev === 'orange' ? 'A note' : 'Needs you'}">${it.n}</span>` : '');
  const link = (it) => `<a class="ds-link" href="${it.href}"${isHere(it) ? ' aria-current="page"' : ''}><span class="ds-i" style="${icon(it.icon)}"></span><span class="ds-lab">${esc(it.label)}</span>${it.tag ? `<span class="ds-tag">${esc(it.tag)}</span>` : ''}${count(it)}</a>`;
  function isHere(it) {
    const h = hash();
    if (it.tab) {   // department page: #directors/<id>[/<tab>[/<sub>]]
      const [a, b, c] = h.slice(1).split('/'), [, id] = it.href.slice(1).split('/');
      const old = { members: 'roster', meetings: 'events', history: 'manage', ranks: 'manage' };   // old links (0.33.0)
      return a === 'directors' && b === id && (old[c] || c || 'overview') === it.tab;
    }
    if (it.dept) return h.startsWith(it.href + '/') || h === it.href;
    if (it.href === '#') return h === '#' || h === '';
    return h === it.href || h.startsWith(it.href + '/');
  }
  function deptLink(d) {
    const b = deptBadge(d), here = isHere({ href: `#directors/${d.id}`, dept: true });
    return `<a class="ds-link ds-dept" href="#directors/${d.id}"${here ? ' aria-current="page"' : ''} style="--c:${d.color}"><span class="ds-dot" aria-hidden="true"></span><span class="ds-lab">${esc(d.name)}</span>${b ? count(b) : ''}</a>`;
  }
  const foldBtn = () => `<button class="ds-link ds-fold" type="button" data-desk="fold" aria-expanded="${!mini}" aria-controls="desk-side" title="${mini ? 'Expand the menu' : 'Collapse the menu'}"><span class="ds-i" style="${icon('double-left')}" aria-hidden="true"></span><span class="ds-lab">${mini ? 'Expand menu' : 'Collapse menu'}</span></button>`;
  const brand = `<a class="ds-brand" href="#"><img src="assets/cbh-icon.svg" alt="" width="30" height="30"><span class="ds-wm"><span class="wm-care">Care</span><span class="wm-beyond">Beyond</span></span></a>`;
  function drawSide() {
    const depts = myDepts();
    // Redrawing on every page change used to reset the menu to the top (user, 18 Nov 2026): keep its scroll position.
    const before = side.querySelector('.ds-nav'), keepTop = before ? before.scrollTop : 0;
    side.innerHTML = `
      <div class="ds-drawer-head">${brand}<button class="dt-btn" type="button" data-desk="close" aria-label="Close the menu"><span aria-hidden="true">×</span></button></div>
      <nav class="ds-nav" aria-label="Pages">
        ${link({ href: '#', label: 'Home', icon: 'home' })}
        ${window.chartNav ? window.chartNav(link) : ''}
        ${window.checkinNav ? window.checkinNav(link) : ''}
        ${myStuff().map((it) => link(it)).join('')}
        ${depts.length ? `<div class="ds-cat">${depts.length === 1 ? 'Your Department' : 'Your Departments'}</div>${depts.map(deptLink).join('')}` : ''}
        <div class="ds-grow"></div>
        <div class="ds-cat">Help</div>
        ${HELP.map((it) => link(it)).join('')}
      </nav>
      <div class="ds-foot">${foldBtn()}</div>
      <div class="ds-phone-only">${sessionCard()}</div>`;
    const nav = side.querySelector('.ds-nav');
    nav.scrollTop = keepTop;
    const cur = nav.querySelector('[aria-current="page"]');
    if (cur) { const n = nav.getBoundingClientRect(), c = cur.getBoundingClientRect(); if (c.top < n.top || c.bottom > n.bottom) cur.scrollIntoView({ block: 'nearest' }); }
  }
  // The top bar: menu button (phones), logo, search, the live session (computers), Start shift / Clock out, you.
  function drawTop() {
    const s = typeof currentSession !== 'undefined' ? currentSession : null, live = s && s.live;
    const code = (typeof joinCode !== 'undefined' && joinCode) || (s && s.code) || '';
    const waiting = myDepts().reduce((a, d) => a + ((deptBadge(d) || {}).sev === 'red' ? deptBadge(d).n : 0), 0);
    const canShift = canSee('staff') && myDepartments.length;
    const me = data?.me, name = me ? cleanName(me.display_name) : $('name').textContent;
    const photo = $('avatar') && !$('avatar').hidden ? $('avatar').src : '';
    const state = shift ? (shift.status === 'break' ? 'brk' : 'on') : '';
    const ini = (name.trim()[0] || '?').toUpperCase();
    const role = (data && buildBadges(data.roles, data.departments)[0]?.label) || '';
    const youSub = shift ? (shift.status === 'break' ? 'On break' : 'On shift · ' + shift.department) : role;
    const wasOpen = !!top.querySelector('.dt-menu:not([hidden])');
    top.innerHTML = `
      <button class="dt-btn dt-drawer" type="button" data-desk="drawer" aria-label="Open the menu" aria-controls="desk-side" aria-expanded="${document.body.classList.contains('desk-open')}"><span style="${icon('menu')}"></span>${waiting ? `<span class="ds-n dt-dot">${waiting}</span>` : ''}</button>
      ${brand}
      <button class="dt-search" type="button" data-desk="search" aria-label="Search"><span class="dt-si" style="${icon('search')}" aria-hidden="true"></span><span class="dt-st">Search or do anything</span><kbd>/</kbd></button>
      ${live || (s && s.next) ? `<div class="dt-live${live ? ' on' : ''}"><span class="dt-ld" aria-hidden="true"></span><span class="dt-lt">${esc(live ? sessName(live) + ' live' : `Next ${sessDepts(s.next).length ? sessName(s.next) : sessName(s.next).toLowerCase()} ` + whenAhead(s.next.scheduled_for))}${code ? ` · <b>${esc(code)}</b>` : ''}</span>${live && code && typeof joinGameBtn === 'function' ? joinGameBtn(code, 'dt-join') : ''}</div>` : ''}
      ${canShift ? `<button class="dt-clock${shift ? ' end' : ''}" type="button" data-desk="clock"><span class="dt-cd" aria-hidden="true"></span>${shift ? `<span class="dt-time" data-dt-time aria-label="Time on shift">${shiftTimeTxt()}</span>${Date.now() < endArmed ? 'Tap again to end' : 'End shift'}` : 'Start shift'}</button>` : ''}
      ${window.execReal ? `<button class="dt-exec${window.execViewOn() ? ' on' : ''}" type="button" role="switch" data-desk="exec" aria-checked="${window.execViewOn()}" title="${window.execViewOn() ? 'Executive view is on: you see everything. Turn it off to see the site as your own ranks.' : 'Executive view is off: you see the site as your own ranks. Turn it on to see everything.'}"><span class="dt-exsw" aria-hidden="true"></span><span class="dt-exl">Exec</span></button>` : ''}
      <button class="dt-you" type="button" data-desk="you" aria-label="You: ${esc(name)}" aria-expanded="${wasOpen}" aria-haspopup="true"><span class="ds-av ${state}">${photo ? `<img src="${esc(photo)}" alt="">` : `<span class="ds-ini">${esc(ini)}</span>`}</span></button>
      <div class="dt-menu" role="menu"${wasOpen ? '' : ' hidden'}>
        <div class="dt-who"><b>${esc(name)}</b><span>${esc(youSub)}</span></div>
        ${shift ? `<button class="dt-mi plain" type="button" role="menuitem" data-desk="break"><span style="${icon('clock')}" aria-hidden="true"></span>${shift.status === 'break' ? 'End break' : 'Take a break'}</button>` : ''}
        ${shift && window.chartLogBtn ? window.chartLogBtn('ds') : ''}
        <label class="ds-switch"><input type="checkbox" data-desk="quiet"${quietNotes ? ' checked' : ''}><span class="ds-sw" aria-hidden="true"></span>
          <span>Show quiet-member notes<small>Pings when people in your departments haven’t been active</small></span></label>
        <button class="dt-mi" type="button" role="menuitem" data-desk="logout"><span style="${icon('logout')}" aria-hidden="true"></span>Log out</button>
      </div>`;
  }
  function sessionCard() {
    const s = typeof currentSession !== 'undefined' ? currentSession : null, live = s && s.live, next = s && s.next;
    const code = (typeof joinCode !== 'undefined' && joinCode) || (s && s.code) || '';
    const head = live ? esc(sessName(live)) + ' live' : next ? 'Next ' + esc(sessDepts(next).length ? sessName(next) : sessName(next).toLowerCase()) : 'Maple Hospital';
    const meta = live ? (live.host_name ? 'Hosted by ' + cleanName(live.host_name) : '') : next ? whenAhead(next.scheduled_for) : '';
    return `<div class="ds-session${live ? ' live' : ''}"><div class="ds-srow"><span class="ds-live">${head}</span>${meta ? `<span class="ds-smeta" style="margin-left:auto">${esc(meta)}</span>` : ''}</div>
      ${code ? `<div class="ds-srow"><span class="ds-smeta">Join code</span><span class="ds-code">${esc(code)}</span><button class="ds-mini" type="button" data-desk="copy">Copy</button></div>
        ${typeof joinGameBtn === 'function' ? joinGameBtn(code, 'ds-join') : ''}` : ''}</div>`;
  }
  // The department's own menu inside the window (computers; phones keep dept.js's tabs).
  // It lives at the start of the window for good (0.32.1): leaving a department just drops body.in-dept, so the menu
  // slides out (desk.css) still showing the department you left, instead of vanishing.
  function drawSub() {
    const d = deptHere(), page = $('page'), main = document.querySelector('main');
    if (sub.parentNode !== main) main.prepend(sub);
    document.body.classList.toggle('in-dept', !!d && !page.hidden);
    sub.inert = !d || page.hidden;   // out of view: not focusable
    if (!d || page.hidden) return;
    const pages = deptPages(d), rank = rankIn(d);
    const group = (g) => pages.filter((p) => p.grp === g).map(link).join('');
    sub.style.setProperty('--c', d.color);
    sub.setAttribute('aria-label', d.name);
    sub.innerHTML = `<div class="ws-in">
      <a class="ws-head" href="#directors/${d.id}"><span class="ws-tile" style="${icon(d.icon)}" aria-hidden="true"></span><span class="ws-name"><b>${esc(d.name)}</b>${rank ? `<small>${esc(rank === 'Director' ? 'You’re the Director' : rank === 'Executive' ? 'Executive View' : rank)}</small>` : ''}</span></a>
      ${group('main')}
      ${pages.some((p) => p.grp === 'lead') ? `<div class="ds-cat">Leaders</div>${group('lead')}` : ''}
      ${pages.some((p) => p.grp === 'tool') ? `<div class="ds-cat">Hospital Tools</div>${group('tool')}` : ''}</div>`;
  }
  function drawAll() { if (!document.body.classList.contains('desk')) return; drawTop(); drawSide(); drawSub(); }

  // ---------- my shift (for Start shift / End shift) ----------
  async function loadShift() {
    if (!myDiscordId || !canSee('staff')) { shift = null; return; }
    const { data: rows } = await sb.from('shifts').select('id, status, department, started_at, break_seconds, break_started_at').eq('discord_id', myDiscordId)
      .neq('status', 'ended').order('started_at', { ascending: false }).limit(1);
    shift = (rows || [])[0] || null;
  }
  // The running time on the top-bar shift button (0.39.1): the same sum as Shift Manager (shiftSecs in app.js), ticking every second.
  const shiftTimeTxt = () => { if (!shift) return ''; if (shift.status === 'break') return 'On break';
    const t = Math.floor(typeof shiftSecs === 'function' ? shiftSecs(shift) : (Date.now() - new Date(shift.started_at)) / 1000), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), x = t % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
  setInterval(() => { if (!shift) return; const v = shiftTimeTxt(); document.querySelectorAll('[data-dt-time]').forEach((el) => { if (el.textContent !== v) el.textContent = v; }); }, 1000);
  // A shift started, paused or ended on another device (the user, 20 Nov 2026): checked every 20 seconds and when the tab
  // comes back, so the top bar's timer and End shift show on every device. Only the top bar (and Shift Manager, which
  // shows the same thing) is redrawn, and only when the shift actually changed.
  const shiftSig = () => (shift ? [shift.id, shift.status, shift.break_seconds, shift.break_started_at || ''].join('|') : '');
  let syncing = false;
  async function syncShift() {
    if (!data || syncing || document.hidden || !document.body.classList.contains('desk')) return;
    syncing = true; const was = shiftSig();
    try { await loadShift(); } catch { syncing = false; return; }
    syncing = false;
    if (shiftSig() === was) return;
    drawTop(); document.dispatchEvent(new CustomEvent('cbh-shift-change'));
    if (location.hash === '#shifts' && typeof route === 'function') route();
  }
  setInterval(syncShift, 20000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncShift(); });
  window.addEventListener('focus', syncShift);
  async function clock(btn) {
    if (!shift && myDepartments.length > 1) { location.hash = '#shifts'; return; }   // pick the department there
    if (shift && Date.now() > endArmed) { endArmed = Date.now() + 4000; drawTop(); setTimeout(drawTop, 4100); return; }
    btn.disabled = true;
    const { error } = shift ? await sb.rpc('shift_end') : await sb.rpc('shift_start', { department: myDepartments[0] });
    endArmed = 0;
    if (error) { btn.disabled = false; btn.textContent = 'Try again'; btn.title = error.message; return; }
    await loadShift(); drawAll();
    if (hash() === '#shifts' || hash() === '#') route();
  }

  // ---------- events ----------
  function setDrawer(on) {
    document.body.classList.toggle('desk-open', on);
    top.querySelector('[data-desk="drawer"]')?.setAttribute('aria-expanded', on);
    if (on) side.querySelector('a, button')?.focus();
  }
  function setMini(on) {
    mini = on;
    const b = document.body;
    b.classList.add('desk-folding');   // the window and the logo animate only while folding, not on page load
    clearTimeout(setMini.t); setMini.t = setTimeout(() => b.classList.remove('desk-folding'), 260);
    b.classList.toggle('desk-mini', on);
    // just folded with the pointer still on the menu: don't open it again over the page until the pointer leaves
    b.classList.toggle('desk-nopeek', on);
    try { localStorage.setItem(MINI_KEY, on ? '1' : '0'); } catch { /* remembered for this visit only */ }
    // update the button in place (redrawing it and focusing it from code would count as keyboard focus and open the rail)
    const btn = side.querySelector('[data-desk="fold"]');
    if (btn) {
      btn.setAttribute('aria-expanded', !on); btn.title = on ? 'Expand the menu' : 'Collapse the menu';
      btn.querySelector('.ds-lab').textContent = on ? 'Expand menu' : 'Collapse menu';
    }
  }
  side.addEventListener('mouseleave', () => document.body.classList.remove('desk-nopeek'));
  function setYou(on) {
    const m = top.querySelector('.dt-menu'), b = top.querySelector('.dt-you');
    if (!m) return;
    m.hidden = !on; b.setAttribute('aria-expanded', on);
  }
  document.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-desk]');
    if (!e.target.closest('.dt-menu, .dt-you')) setYou(false);
    if (act) {
      const a = act.dataset.desk;
      if (a === 'drawer') return setDrawer(!document.body.classList.contains('desk-open'));
      if (a === 'close') return setDrawer(false);
      if (a === 'fold') return setMini(!mini);
      if (a === 'you') return setYou(act.getAttribute('aria-expanded') !== 'true');
      if (a === 'logout') return $('logout').click();
      if (a === 'quiet') { act.disabled = true; await window.deskSetQuietNotes(act.checked); setYou(true); return; }
      if (a === 'clock') return clock(act);
      if (a === 'exec') { act.disabled = true; await window.execViewSet?.(!window.execViewOn()); top.querySelector('[data-desk="exec"]')?.focus(); return; }
      if (a === 'break') {
        act.disabled = true;
        const { error } = await sb.rpc('shift_break');
        if (error) { act.disabled = false; act.title = error.message; act.lastChild.textContent = 'Try again'; return; }
        await loadShift(); drawAll(); if (hash() === '#shifts' || hash() === '#') route(); return;
      }
      if (a === 'copy') { try { await navigator.clipboard.writeText(joinCode); act.textContent = 'Copied'; } catch { act.textContent = joinCode; } setTimeout(() => { act.textContent = 'Copy'; }, 1500); return; }
      if (a === 'search') { setDrawer(false); if (hash() !== '#') location.hash = ''; setTimeout(() => $('h-q')?.focus(), 60); return; }
    }
    if (e.target.closest('.ds-link, .ds-brand')) setDrawer(false);
    if (e.target.closest('.dp-tabs [data-tab]')) setTimeout(drawAll, 0);   // dept.js changes the hash with replaceState
    // The window menu: dept.js re-renders on the hash change; keep the page from jumping to its old tab.
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { if (document.body.classList.contains('desk-open')) setDrawer(false); if (top.querySelector('.dt-menu:not([hidden])')) { setYou(false); top.querySelector('.dt-you')?.focus(); } }
    if (e.key === '/' && document.body.classList.contains('desk') && !/input|textarea|select/i.test(document.activeElement?.tagName || '') && !document.activeElement?.isContentEditable) {
      e.preventDefault(); if (hash() !== '#') location.hash = ''; setTimeout(() => $('h-q')?.focus(), 60);
    }
  });
  window.addEventListener('hashchange', () => setTimeout(drawAll, 0));

  // ---------- hooks for app.js ----------
  async function loadTodo() {
    const { data: t } = await sb.rpc('my_todo');
    window.deskTodo = window.execViewOff?.() ? asSelfTodo(t || {}) : (t || {});
  }
  // my_todo() answers as an owner; with the exec view off, keep only what the person's own ranks would get there.
  window.deskAsSelf = (t) => asSelfTodo(t || {});   // dept.js and home.js call my_todo() themselves too
  function asSelfTodo(t) {
    const out = {}, n = (v) => Number(v || 0);
    for (const [dept, x0] of Object.entries(t)) {
      if (!canSee('dir:' + dept)) continue;
      const can = (p) => hasPerm(p, dept), x = { ...x0 };
      if (!can('applications.review')) Object.assign(x, { apps: 0, apps_oldest: null });
      if (!can('meetings.attendance') && !can('meetings.manage')) Object.assign(x, { attendance: 0, attendance_list: [] });
      if (!can('activity.view')) Object.assign(x, { inactive: 0, inactive_note: 0, inactive_alert: 0, inactive_list: [] });
      if (!can('history.view') && !can('members.edit')) x.failed = 0;
      if (!can('courses.assess')) Object.assign(x, { courses_mark: 0, courses_assess: 0 });
      x.red = n(x.apps) + n(x.attendance) + n(x.failed) + n(x.inactive_alert) + n(x.courses) + n(x.courses_mark) + n(x.courses_assess);
      x.orange = n(x.inactive_note) + n(x.courses_note) + n(x.courses_updates);
      x.total = n(x.apps) + n(x.attendance) + n(x.inactive) + n(x.failed) + n(x.courses) + n(x.courses_note) + n(x.courses_mark) + n(x.courses_assess) + n(x.courses_updates);
      out[dept] = x;
    }
    return out;
  }
  let quietNotes = true;   // user_prefs.quiet_notes (0049): show quiet-member notes
  async function loadPrefs() { const { data: p } = await sb.rpc('get_my_prefs'); quietNotes = !(p && p.quiet_notes === false); }
  async function refreshTodo() {
    await loadTodo().catch(() => {});
    drawAll();
    if (!$('home').hidden && typeof drawNeeds === 'function' && $('h-need-sec')) drawNeeds();
  }
  // Clear a To do item (todo_dismiss checks who may). Returns an error message, or '' when saved.
  window.deskDismiss = async (dept, kind, target, until = null, reason = null) => {
    const { error } = await sb.rpc('todo_dismiss', { department: dept, kind, target: String(target), until, reason });
    if (error) return error.message;
    await refreshTodo();
    if (location.hash.startsWith('#directors/') && typeof route === 'function') route();
    return '';
  };
  window.deskUndismiss = async (dept, kind, target) => {
    const { error } = await sb.rpc('todo_undismiss', { department: dept, kind, target: String(target) });
    if (error) return error.message;
    await refreshTodo(); return '';
  };
  window.deskSetQuietNotes = async (show) => {
    const { error } = await sb.rpc('set_my_quiet_notes', { show });
    if (error) return error.message;
    quietNotes = show; await refreshTodo(); return '';
  };
  window.deskDraw = async (d) => {
    data = d;
    document.body.classList.add('desk');
    drawAll();
    await Promise.all([loadShift().catch(() => {}), loadTodo().catch(() => {}), loadPrefs().catch(() => {})]);
    drawAll();
    if (!$('home').hidden && typeof drawNeeds === 'function' && $('h-need-sec')) drawNeeds();
  };
  window.deskRefresh = drawAll;   // after the session banner or access changes
  window.deskReloadTodo = () => refreshTodo().catch(() => {});   // after marking, assessing or reading course updates (0113)
  window.deskSub = drawSub;       // app.js route(): the window's department menu follows the page
  window.deskShift = () => shift;   // the current shift (or null), for chart.js
  window.deskOff = () => { data = null; shift = null; sub.remove(); document.body.classList.remove('desk', 'desk-open', 'in-dept', 'desk-nopeek'); };
})();
