// Department pages (#directors/<dept>), redesigned 0.17.x (Bravo; owner's choices in chat, 18 Nov 2026).
// 0.33.0 (owner): Overview, Roster, Shifts, Events, Courses; Leaders: Applications, Sessions, Tickets, Manage. Members lives
// on Roster, Meetings on Events, History + Ranks & Permissions on Manage (toggles at the top). Was (0.17.x) tabs
// Overview, Members, Courses, Meetings, History. Courses comes in a later stage and shows as "being built" for
// now. Meetings (stage 2, migration 0025) are scheduled here and posted by CareBeyond Helper (meetings cog). Every change (year/rank, add, remove) takes an optional reason, shown in History.
// Back end: dept_roster, dept_weekly_hours, member_search, dept_set_rank / dept_add / dept_remove (reason
// optional, migration 0023), role_changes. CareBeyond Helper carries changes out in Discord: Pending, then Done
// or Failed. The page polls only while something is Pending, and stops when you leave.

const DP_STATUS = { pending: 'Pending', done: 'Done', failed: 'Failed' };
const DP_ST_CLASS = { pending: 'sub-pending', done: 'sub-accepted', failed: 'sub-denied' };
const DP_INACTIVE_DAYS = 14;
// A tab to reopen on the page's OWN next redraw (after saving a meeting, adding someone...), used once. A link with no
// tab (#directors/<dept>, the Overview link) always opens Overview (0.33.1: it used to reopen the last tab you'd seen).
const dpTab = {};
// Extra tabs other pages add to every department page (e.g. Applications, applications.js):
//   window.DEPT_TABS.push({ id, label, show(dept) -> boolean, render(el, dept), count?(dept) -> Promise<number> })
// They appear after History (before Ranks & permissions). Deep link: #directors/<dept id>/<tab id>.
window.DEPT_TABS = window.DEPT_TABS || [];
const dpShows = (x, dept) => { try { return !!x.show(dept); } catch { return false; } };
// Extra cells on each Members row from other pages (e.g. course progress, courses.js):
//   window.DEPT_MEMBER_EXTRAS.push({ id, label, load: async (dept) => Map(discord_id -> { html, sort, title }) })
// `html` is drawn as a small chip before the rank (it must be safe HTML built by that page); `sort` (a number,
// higher first) adds a "label" choice to the Sort menu. A failing load just leaves its chips out.
window.DEPT_MEMBER_EXTRAS = window.DEPT_MEMBER_EXTRAS || [];
let dpWatch = null;

const dpDay = 864e5;
const dpLastActive = (p) => Math.max(p.last_shift_at ? new Date(p.last_shift_at).getTime() : 0, p.last_meeting_at ? new Date(p.last_meeting_at).getTime() : 0);
const dpInactive = (p) => !p.on_shift && Date.now() - dpLastActive(p) > DP_INACTIVE_DAYS * dpDay;
const dpHours = (h) => { const n = Number(h || 0); return n >= 10 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, ''); };
// Discord channel names carry emoji and a "・" separator ("🌸・Nursing Voice"): show just the words.
const dpChan = (n) => cleanName((n || '').normalize('NFKC')).replace(/^[\s・|┃-]+/, '').trim() || n;
const dpWhenShort = (iso) => { const d = new Date(iso); return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };
const dpDayShort = (iso) => new Date(iso).toLocaleDateString([], { weekday: 'short', day: 'numeric' });
function dpRel(iso) {
  const ms = new Date(iso) - Date.now(), m = Math.round(ms / 6e4);
  if (m < 1) return 'Starting';
  if (m < 60) return `In ${m} min`;
  const h = Math.round(m / 60);
  if (h < 24) return `In ${h} hour${h === 1 ? '' : 's'}`;
  const d = Math.round(h / 24);
  return `In ${d} day${d === 1 ? '' : 's'}`;
}
const dpH = (h) => { const s = Math.round(Number(h || 0) * 3600); return s ? hrs(s) : '0m'; };

async function renderDept(body, tool) {
  const dept = tool.dept, exec = access.exec;
  // Rank permissions (0027/0029): the Director and execs can do everything; other ranks only what they're given.
  const director = exec || myDirects.includes(dept);
  const can = (perm) => hasPerm(perm, dept);
  const seeAct = can('activity.view'), editM = can('members.edit'), manageMt = can('meetings.manage');
  // "See this page" = Overview and Members; History has its own permission (0033). Anyone with a permission here can
  // open the page, but only sees the tabs their permissions allow (Charlie, 18 Nov 2026).
  const seeDept = can('dept.view'), seeHist = can('history.view');
  const attMt = manageMt || can('meetings.attendance');
  // 0.32.0: everyone in the department opens its window (Overview, Roster, Events, Courses); the leader data below
  // only loads for people with a leader permission here.
  const member = inMyDept(dept) || director;
  const lead = director || seeDept || seeHist || editM || manageMt || attMt || seeAct;
  const none = Promise.resolve({ data: [] });
  const dep = DEPARTMENTS.find((d) => d.name === dept) || { name: dept, color: '#3a82d0', icon: 'clock' };
  const route = `#directors/${tool.id}`;
  const here = () => location.hash.split('/').slice(0, 2).join('/') === route;   // a tab may follow: #directors/<id>/<tab>
  let linked = location.hash.split('/')[2];
  let linkedSub = location.hash.split('/').slice(3).join('/');   // e.g. one application: #directors/<dept>/applications/<id>
  $('page-title').hidden = true;
  body.style.setProperty('--dept-tab', dep.color);
  // The banner is known before anything loads, so it draws once in its final form; the tabs and the Overview show
  // still outlines of their own shape while the data arrives (no "Loading…" flash, 0.32.4).
  const bannerHtml = `<section class="dp-banner" style="--dept:${dep.color};--icon:${iconUrl(dep.icon)}">
      <span class="dp-big" aria-hidden="true"></span>
      <div class="dp-b-row"><span class="dp-sq" aria-hidden="true"></span>
        <div><h1 class="dp-name">${esc(dept)}</h1>
          <span class="dp-pill">${exec ? 'Executive View' : director ? 'You direct this department' : esc((window.myRanks || []).filter((r) => r.department === dept).sort((a, b) => b.rank_order - a.rank_order)[0]?.rank_label || 'Team view')}</span></div></div>
    </section>`;
  // Overview's own data starts now, alongside the department's, instead of after it.
  // Overview is the tab about to open (one test for the prefetch and the first paint; outsiders never get Overview).
  // Overview draws its own header (0.34.0), so the banner stays out of its first paint and is hidden while it shows.
  const ovFirst = (seeDept || member) && (exec || inMyDept(dept)) && (!linked || linked === 'overview') && !dpTab[dept];
  if (ovFirst && window.dvPrefetch) window.dvPrefetch(dept);
  body.classList.toggle('dp-ov', !!ovFirst);
  body.innerHTML = `${ovFirst ? '' : bannerHtml}
    <div class="dp-tabwrap" aria-hidden="true"><div class="dp-tabs dp-tabs-sk">${['70px', '58px', '54px', '64px'].map((w) => `<span class="dp-tsk">${sk(w, 12)}</span>`).join('')}</div></div>
    <div aria-busy="true" aria-label="Loading ${esc(dept)}">${window.dvOvSkel ? window.dvOvSkel() : `<div class="card">${lines('40%', '70%', '55%')}</div>`}</div>`;

  const [roster, ranksQ, changes, weekly, meetQ, lastMeet, chanQ, winQ, permQ, disQ, todoQ] = await Promise.all([
    lead ? sb.rpc('dept_roster', { department: dept }) : none,
    sb.from('roles').select('id, name, rank_label, rank_order, badge_color').eq('kind', 'rank').eq('department', dept).order('rank_order', { ascending: false }),
    seeHist || seeDept || editM ? sb.from('role_changes').select('*').eq('department', dept).order('created_at', { ascending: false }).limit(100) : none,
    seeAct ? sb.rpc('dept_weekly_hours', { department: dept }) : none,
    lead ? sb.from('meetings').select('*').eq('department', dept).order('scheduled_for', { ascending: false }).limit(60) : none,
    lead ? sb.rpc('dept_last_meeting', { department: dept }) : none,
    lead ? sb.from('discord_channels').select('id, name, kind, category, position').order('position') : none,
    director || !editM ? Promise.resolve({ data: null }) : sb.rpc('my_members_window', { department: dept }),
    director ? sb.from('rank_permissions').select('role_id, perm, window_lo, window_hi') : Promise.resolve({ data: [] }),
    // Cleared To do items (0049): quiet members dealt with / snoozed / on leave, and dismissed failed rank changes.
    sb.from('todo_dismissals').select('kind, target, until, last_active, reason, dismissed_by_name, created_at').eq('department', dept),
    // What's waiting on me here, the same my_todo() as the sidebar badge and Home (Desk sweep D6, 0.21.5).
    window.deskTodo && window.deskTodo[dept] ? Promise.resolve({ data: window.deskTodo })
      : sb.rpc('my_todo').then((r) => (window.execViewOff?.() && window.deskAsSelf ? { data: window.deskAsSelf(r.data) } : r), () => ({ data: null })),
  ]);
  if (!body.isConnected || !here()) return;
  if (roster.error) { body.innerHTML = ''; return liveError(body, roster.error); }

  const ranks = (ranksQ.data || []).sort((a, b) => b.rank_order - a.rank_order);
  const rankById = Object.fromEntries(ranks.map((r) => [r.id, r]));
  // Change window (0029): a non-Director with Change members may only move people, and give ranks, inside it.
  const win = director ? null : ((winQ.data || [])[0] || null);
  const inWin = (order) => director || !!(win && win.lo != null && order != null && order >= win.lo && order <= win.hi);
  const canGive = ranks.filter((r) => (exec || r.rank_label !== 'Director') && (director || inWin(r.rank_order)));
  const word = ranks.some((r) => /^Year/.test(r.rank_label)) ? 'year' : 'rank';
  const Word = word === 'year' ? 'Year' : 'Rank';
  const people = (roster.data || []).sort((a, b) => (b.rank_order || 0) - (a.rank_order || 0) || cleanName(a.display_name).localeCompare(cleanName(b.display_name)));
  const byId = Object.fromEntries(people.map((p) => [p.discord_id, p]));
  (lastMeet.data || []).forEach((r) => { if (byId[r.discord_id]) byId[r.discord_id].last_meeting_at = r.last_meeting_at; });
  const meetings = meetQ.data || [];
  // Voice channels from Discord (synced by CareBeyond Helper, migration 0026), grouped by category in the picker.
  const chans = chanQ.data || [];
  const chanName = (id) => { const c = chans.find((x) => x.id === id); return c ? dpChan(c.name) : null; };
  const upcoming = meetings.filter((m) => m.status === 'scheduled' || m.status === 'live').sort((a, b) => (a.status === 'live' ? -1 : 0) - (b.status === 'live' ? -1 : 0) || new Date(a.scheduled_for) - new Date(b.scheduled_for));
  const past = meetings.filter((m) => m.status === 'ended' || m.status === 'cancelled');
  const nextMeet = upcoming[0] || null;
  const nameOf = (id, fallback) => cleanName(byId[id]?.display_name || fallback || 'Someone');
  const hist = changes.data || [];
  const pending = Object.fromEntries(hist.filter((c) => c.status === 'pending').map((c) => [c.target_discord_id, c]));
  const weeks = Object.fromEntries((weekly.data || []).map((w) => [w.discord_id, (w.weeks || []).map(Number)]));
  // A Director can't change themselves or another Director (execs can); the database checks this too.
  const locked = (p) => !editM || (!exec && (p.discord_id === myDiscordId || p.rank_label === 'Director'))
    || (!director && p.rank_order != null && !inWin(p.rank_order));
  const onNow = people.filter((p) => p.on_shift);
  const dismissed = Object.fromEntries((disQ.data || []).map((x) => [x.kind + ':' + x.target, x]));
  // A quiet member someone has dealt with stays cleared until they're active again; snooze / leave until the date.
  const cleared = (p) => { const x = dismissed['inactive:' + p.discord_id]; if (!x) return null;
    const last = dpLastActive(p), stillQuiet = !last || !x.last_active || last <= new Date(x.last_active).getTime();
    return stillQuiet && (!x.until || new Date(x.until) > new Date()) ? x : null; };
  const inactive = seeAct ? people.filter((p) => dpInactive(p) && !cleared(p)) : [];
  const todo = (todoQ && todoQ.data && todoQ.data[dept]) || null;

  const rankBadge = (p) => {
    const r = rankById[p.rank_role_id];
    return `<span class="rbadge dp-rank-badge" style="--c:${r && r.badge_color ? hex(r.badge_color) : '#9aa9c4'}"><span class="rl">${esc(p.rank_label || 'No ' + word)}</span></span>`;
  };
  const spark = (id) => {
    const w = weeks[id] || [0, 0, 0, 0], max = Math.max(4, ...w);
    return `<span class="dp-spark" title="Hours, last 4 weeks: ${w.map(dpHours).join(', ')}" aria-label="Hours, last 4 weeks: ${w.map(dpHours).join(', ')}">${w.map((h, i) => `<i style="height:${Math.max(8, Math.round((h / max) * 100))}%"${i === 3 ? ' class="now"' : ''}></i>`).join('')}</span>`;
  };
  const lastSeen = (p) => (p.on_shift ? 'On shift now' : p.last_shift_at ? 'Last shift ' + when(p.last_shift_at) : 'No shifts yet');
  const changeText = (c) => {
    const n = esc(nameOf(c.target_discord_id, c.target_name));
    if (c.action === 'remove') return `${n} removed`;
    const label = esc(c.rank_label || rankById[c.rank_role_id]?.rank_label || '');
    return c.action === 'add' ? `${n} added as ${label}` : `${n} now ${label}`;
  };
  const changeRow = (c, full) => `<div class="dp-hrow">
      <div class="dp-hmain"><strong>${changeText(c)}</strong>
        ${c.reason ? `<span class="dp-reason">“${esc(c.reason)}”</span>` : ''}
        <span class="muted small-meta">${full && c.requested_by_name ? 'By ' + esc(cleanName(c.requested_by_name)) + ' · ' : ''}${esc(when(c.created_at))}${c.status === 'failed' && c.error ? ' · ' + esc(c.error) : ''}</span></div>
      ${c.status === 'failed' && (seeHist || editM) ? (dismissed['failed_change:' + c.id]
        ? `<span class="muted small-meta dp-dism">Dismissed${dismissed['failed_change:' + c.id].dismissed_by_name ? ' by ' + esc(cleanName(dismissed['failed_change:' + c.id].dismissed_by_name)) : ''}</span>`
        : `<button type="button" class="ghost small-btn dp-dismiss" data-dismiss="${c.id}">Dismiss</button>`) : ''}
      <span class="st ${DP_ST_CLASS[c.status] || ''}">${esc(DP_STATUS[c.status] || c.status)}</span></div>`;

  // ---------- banner + tabs ----------
  const ext = (id) => window.DEPT_TABS.filter((x) => !x.tool && x.id === id && dpShows(x, dept)).map((x) => ({ id: x.id, label: x.labelFor?.(dept) || x.label, ext: x }));
  // 0.33.0 (owner): one inner menu, the same on phones (these tabs) and computers (desk.js deptPages).
  //   Main: Overview, Roster, Shifts, Events, Courses. Leaders: Applications, Sessions, Tickets, Manage. Then the
  //   Administration Hospital Tools. Members folded into Roster (leaders get its edit controls there), Meetings into
  //   Events, History + Ranks & Permissions into Manage: each folded page is a toggle at the top, never its own page.
  const memberList = seeDept || editM || seeAct;   // leaders get the full member list (and its edit controls) on Roster
  const rosterExt = window.DEPT_TABS.find((x) => !x.tool && x.id === 'roster' && dpShows(x, dept));
  const eventsExt = window.DEPT_TABS.find((x) => !x.tool && x.id === 'events' && dpShows(x, dept));
  const SECS = {
    events: [...(eventsExt ? [['upcoming', 'Upcoming']] : []), ...(seeDept || manageMt || attMt ? [['meetings', 'Meetings']] : [])],
    // History for history.view, and for members.edit (they clear failed changes there); the rest for the Director.
    manage: [...(seeHist || editM ? [['history', 'History']] : []), ...(director ? [['ranks', 'Ranks & Permissions']] : [])],
  };
  const KNOWN = ['my-charts', 'progress', 'guides', 'roster', 'shifts', 'events', 'courses', 'applications', 'sessions', 'tickets'];
  // Nobody gets a department they're not in (owner, 0.33.0); executives see every department. Someone outside it who
  // holds a permission there keeps the department, but only the pages that permission opens (no Overview, Roster or
  // Shifts): Hospital Tools for hosp.*, Courses for courses.assess, and so on (Charlie, 19 Nov 2026).
  const outsider = !exec && !inMyDept(dept);
  const leadTabs = [
    ...ext('applications'), ...ext('sessions'), ...ext('tickets'),
    ...window.DEPT_TABS.filter((x) => !x.tool && !KNOWN.includes(x.id) && dpShows(x, dept)).map((x) => ({ id: x.id, label: x.label, ext: x })),
    ...(SECS.manage.length ? [{ id: 'manage', label: 'Manage' }] : []),
  ];
  const tools = window.DEPT_TABS.filter((x) => x.tool && dpShows(x, dept)).map((x) => ({ id: x.id, label: x.label, ext: x }));
  const mainTabs = [
    ...(outsider ? [] : [
      ...(seeDept || member ? [{ id: 'overview', label: 'Overview' }] : []),
      ...ext('my-charts'), ...ext('progress'),
      ...(memberList || rosterExt ? [{ id: 'roster', label: 'Roster' }] : []),
      ...ext('shifts'),
    ]),
    ...(SECS.events.length ? [{ id: 'events', label: 'Events' }] : []),
    // Courses: a placeholder until a page registers DEPT_TABS id 'courses' (courses.js), which then replaces it.
    ...ext('courses'),
    ...ext('guides'),
    ...((seeDept || can('courses.manage') || can('courses.assess')) && !window.DEPT_TABS.some((x) => x.id === 'courses') ? [{ id: 'courses', label: 'Courses', soon: true }] : []),
  ];
  const TABS = [
    ...mainTabs,
    ...leadTabs.map((t, i) => (i === 0 && mainTabs.length ? { ...t, sep: true } : t)),
    ...tools.map((t, i) => (i === 0 && (mainTabs.length || leadTabs.length) ? { ...t, sep: true } : t)),
  ];
  // Old links and remembered tabs land on the page that took them over (0.33.0).
  const ALIAS = { members: ['roster', ''], meetings: ['events', 'meetings'], history: ['manage', 'history'], ranks: ['manage', 'ranks'] };
  const resolve = (id, sub) => (id === 'chart-history' && !TABS.some((t) => t.id === id) ? ['my-charts', sub] : ALIAS[id] ? [ALIAS[id][0], sub || ALIAS[id][1]]
    : id === 'roster' && /^(most_minutes|top)$/.test(sub || '') && TABS.some((t) => t.id === 'shifts') ? ['shifts', sub === 'top' ? 'leaderboard/top' : 'leaderboard'] : [id, sub]);
  const secOf = {};   // the open toggle on Events and Manage
  if (linked) [linked, linkedSub] = resolve(linked, linkedSub);
  if (!TABS.length) { body.classList.remove('dp-ov'); body.innerHTML = `${bannerHtml}<div class="card"><p class="muted small">${outsider ? `You’re not in ${esc(dept)}.` : `You don’t have anything to see in ${esc(dept)} yet.`}</p></div>`; return; }
  const reopen = dpTab[dept]; delete dpTab[dept];
  if (reopen && ALIAS[reopen]) secOf[ALIAS[reopen][0]] = ALIAS[reopen][1];   // e.g. back to Meetings after saving one
  let tab = (linked && TABS.some((t) => t.id === linked) ? linked : null) || (reopen && resolve(reopen)[0]) || TABS[0].id;
  if (!TABS.some((t) => t.id === tab)) tab = TABS[0].id;
  body.innerHTML = `
    ${bannerHtml}
    <div class="dp-tabwrap"><button type="button" class="dp-tabarrow l" data-tabscroll="-1" aria-label="Scroll the tabs left" hidden><span aria-hidden="true"></span></button>
    <div class="dp-tabs" role="tablist" aria-label="${esc(dept)}">${TABS.map((t) => `${t.sep ? '<span class="dp-tsep" aria-hidden="true"></span>' : ''}<button type="button" role="tab" id="dpt-${t.id}" data-tab="${t.id}" aria-selected="${t.id === tab}" tabindex="${t.id === tab ? 0 : -1}"${t.ext && t.ext.tool ? ' class="dp-tooltab"' : ''}>${esc(t.label)}${t.n ? ` <span class="n">${t.n}</span>` : ''}${t.soon ? ' <span class="dp-soon">Soon</span>' : ''}</button>`).join('')}</div>
    <button type="button" class="dp-tabarrow r" data-tabscroll="1" aria-label="Scroll the tabs right" hidden><span aria-hidden="true"></span></button></div>
    <p class="error" id="dp-err" hidden></p>
    <div id="dp-pane" role="tabpanel"></div>`;
  const pane = body.querySelector('#dp-pane'), tabsEl = body.querySelector('.dp-tabs');
  dpTabScroll(body.querySelector('.dp-tabwrap'));
  // Extra tabs' optional badge counts (e.g. applications waiting), filled in when they arrive.
  TABS.filter((t) => t.ext && typeof t.ext.count === 'function').forEach((t) => {
    Promise.resolve().then(() => t.ext.count(dept)).then((n) => {
      const b = tabsEl.querySelector(`[data-tab="${t.id}"]`);
      if (b && Number(n) > 0) b.insertAdjacentHTML('beforeend', ` <span class="n">${Number(n)}</span>`);
    }, () => {});
  });
  const fail = (msg) => { const e = body.querySelector('#dp-err'); e.textContent = msg; e.hidden = !msg; };

  function show(id0, focus, sub0) {
    // The deep-linked tab keeps its sub-path (and hands it to an extra tab's render) on its first show only.
    let [id, sub] = resolve(id0, sub0 ?? (id0 === linked ? linkedSub : ''));
    if (id0 === linked) linkedSub = '';
    if (!TABS.some((t) => t.id === id)) id = TABS[0].id;
    tab = id;
    body.classList.toggle('dp-ov', id === 'overview');   // the Overview has its own header: hide the banner (0.34.0)
    if (SECS[id]) {
      const has = (k) => SECS[id].some(([x]) => x === k);
      sub = has(sub) ? sub : has(secOf[id]) ? secOf[id] : SECS[id][0][0];
      secOf[id] = sub;
    }
    const tail = sub && !(SECS[id] && sub === SECS[id][0][0]) ? '/' + sub : '';
    try { history.replaceState(null, '', `${route}${id === 'overview' ? '' : '/' + id}${tail}`); } catch { /* fine without it */ }
    tabsEl.querySelectorAll('[role=tab]').forEach((b) => { const on = b.dataset.tab === id; b.setAttribute('aria-selected', on); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    const cur = tabsEl.querySelector('[aria-selected="true"]');   // keep the chosen tab in view on narrow screens
    if (cur && (cur.offsetLeft < tabsEl.scrollLeft || cur.offsetLeft + cur.offsetWidth > tabsEl.scrollLeft + tabsEl.clientWidth)) tabsEl.scrollLeft = cur.offsetLeft - 12;
    pane.setAttribute('aria-labelledby', 'dpt-' + id);
    fail('');
    const extOf = (x) => {
      pane.innerHTML = toggles();
      const el = pane.querySelector('.dp-secbody') || pane;
      try { x.render(el, dept, sub); } catch (e) { el.innerHTML = `<p class="error">${esc(e.message || String(e))}</p>`; }
    };
    const tx = TABS.find((t) => t.id === id)?.ext;
    if (tx) extOf(tx);
    else if (id === 'roster') { if (memberList) drawMembers(sub); else extOf(rosterExt); }
    else if (id === 'events') { if (sub === 'meetings') drawMeetings(); else extOf(eventsExt); }
    else if (id === 'manage') { if (sub === 'ranks') drawRanks(); else drawHistory(); }
    else ({ overview: drawOverview, courses: drawCourses })[id]();
    loadFaces(pane);
  }
  // The toggles at the top of a page that took others in (Events: Upcoming | Meetings; Manage: History | Ranks &
  // Permissions): one page, its parts as toggles (owner, 0.33.0). Only when there are two or more to pick from.
  function toggles() {
    const list = SECS[tab] || [];
    return list.length > 1 ? `<div class="dp-toggles" role="group" aria-label="${esc(TABS.find((t) => t.id === tab)?.label || '')}">${list.map(([k, l]) => `<button type="button" data-sec="${k}" aria-pressed="${secOf[tab] === k}">${esc(l)}</button>`).join('')}</div><div class="dp-secbody"></div>` : '';
  }
  pane.addEventListener('click', (e) => {
    const b = e.target.closest('.dp-toggles [data-sec]');
    if (b && b.getAttribute('aria-pressed') !== 'true') show(tab, false, b.dataset.sec);
  });
  tabsEl.onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); };
  tabsEl.onkeydown = (e) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    const ids = TABS.map((t) => t.id), i = ids.indexOf(tab);
    const j = e.key === 'Home' ? 0 : e.key === 'End' ? ids.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length;
    show(ids[j], true);
  };

  // ---------- Overview ----------
  function drawOverview() {
    const attention = [
      // Applications and attendance come from my_todo(), so this card agrees with the sidebar badge and Home.
      ...(todo && Number(todo.apps) ? [{ ico: 'resume', name: plural(Number(todo.apps), 'application') + ' to review', why: todo.apps_oldest ? 'Oldest ' + when(todo.apps_oldest) : 'Waiting for a decision', go: 'applications', btn: 'Review' }] : []),
      ...(todo ? (todo.attendance_list || []).slice(0, 3).map((m) => ({ ico: 'calendar', name: 'Take attendance for ' + m.title, why: when(m.at), go: 'events', sub: 'meetings', btn: 'Take attendance' })) : []),
      // Failed rank changes: like my_todo(), the last 7 days and not dismissed.
      ...hist.filter((c) => c.status === 'failed' && !dismissed['failed_change:' + c.id] && (!todo || Date.now() - new Date(c.created_at) < 7 * 864e5)).slice(0, 3).map((c) => ({ id: c.target_discord_id, name: nameOf(c.target_discord_id, c.target_name), why: 'Change failed: ' + (c.error || 'try again'), flag: ['bad', 'Failed'] })),
      ...inactive.slice(0, 6).map((p) => ({ id: p.discord_id, name: cleanName(p.display_name), why: dpLastActive(p) ? 'Not active since ' + new Date(dpLastActive(p)).toLocaleDateString([], { day: 'numeric', month: 'short' }) : 'No shifts or meetings yet', flag: ['warn', 'Inactive'], av: p.avatar_url })),
    ];
    const attnHtml = seeAct || editM || attention.length ? `<section class="card dp-card dv-attn"><div class="dp-head"><h2>Needs Your Attention</h2>${inactive.length > 6 ? `<button class="linkish" data-go="roster" data-filter="inactive">All ${inactive.length} inactive</button>` : ''}</div>
          ${attention.length ? `<div class="dp-list">${attention.map((a) => `<div class="dp-mini">${a.ico ? `<span class="hd-ico" style="--c:${dep.color};--icon:${iconUrl(a.ico)}" aria-hidden="true"></span>` : face({ name: a.name, discordId: a.id, avatarUrl: a.av || byId[a.id]?.avatar_url || '', size: 'm' })}
              <div class="dp-m"><strong>${esc(a.name)}</strong><span>${esc(a.why)}</span></div>${a.go ? `<button type="button" class="ghost small-btn" data-go="${a.go}"${a.sub ? ` data-sub="${a.sub}"` : ''}>${a.btn}</button>` : `<span class="dp-flag ${a.flag[0]}">${a.flag[1]}</span>`}</div>`).join('')}</div>`
            : `<p class="muted small">${seeAct ? `Nothing needs you right now. Everyone has had a shift or come to a meeting in the last ${DP_INACTIVE_DAYS} days.` : 'Nothing needs you right now.'}</p>`}
        </section>` : '';
    const wire = (root) => root.querySelectorAll('[data-go]').forEach((b) => b.onclick = () => { if (b.dataset.filter) memState.filter = b.dataset.filter; show(b.dataset.go, false, b.dataset.sub || ''); });
    window.dvOverview(pane, dept, attnHtml, wire);
  }

  // ---------- Members ----------
  const memState = { q: '', filter: 'all', sort: 'rank', rank: 'all' };
  const SORTS = seeAct ? { rank: 'Year', hours: 'Hours', recent: 'Last shift', name: 'Name' } : { rank: 'Year', name: 'Name' };
  const extras = {};   // DEPT_MEMBER_EXTRAS results for this render: id -> Map(discord_id -> { html, sort, title })
  let extrasLoaded = null;
  function loadExtras() {
    if (!extrasLoaded) extrasLoaded = Promise.all(window.DEPT_MEMBER_EXTRAS.map(async (x) => {
      try { const m = await x.load(dept); if (m && typeof m.get === 'function') { extras[x.id] = m; if (x.label) SORTS['x:' + x.id] = x.label; } } catch { /* leave it out */ }
    }));
    return extrasLoaded;
  }
  if (word === 'rank') SORTS.rank = 'Rank';
  // The rank toggles at the top of Roster (owner, 0.33.0: they replace the saved Views in the side menu).
  const rankTabs = () => ranks.slice().reverse().filter((r) => people.some((p) => p.rank_role_id === r.id));
  function drawMembers(sub) {
    if (sub && /^year:/.test(sub)) memState.rank = sub.slice(5);
    if (memState.rank !== 'all' && !rankTabs().some((r) => r.id === memState.rank)) memState.rank = 'all';
    const rt = rankTabs();
    pane.innerHTML = `
      ${rt.length > 1 ? `<div class="dp-toggles dp-ranktog" role="group" aria-label="${Word}">${[['all', 'Everyone', people.length], ...rt.map((r) => [r.id, r.rank_label, people.filter((p) => p.rank_role_id === r.id).length])].map(([k, l, n]) => `<button type="button" data-rank="${esc(k)}" aria-pressed="${memState.rank === k}">${esc(l)} <span class="count">${n}</span></button>`).join('')}</div>` : ''}
      <div class="dp-mtools">
        <label class="ma-search dp-q"><span class="h-glass" aria-hidden="true"></span><input type="search" id="dp-q" placeholder="Find a member" autocomplete="off" aria-label="Find a member" value="${esc(memState.q)}"></label>
        <div class="chips dp-filters" role="group" aria-label="Show">
          ${[['all', 'All', people.length], ['on', 'On shift', onNow.length], ...(seeAct ? [['inactive', 'Inactive', inactive.length]] : [])].map(([k, l, n]) => `<button type="button" class="chip${memState.filter === k ? ' on' : ''}" data-f="${k}" aria-pressed="${memState.filter === k}">${l} <span class="count">${n}</span></button>`).join('')}
        </div>
        <label class="dp-sort"><span>Sort</span><select id="dp-sort">${Object.entries(SORTS).map(([k, l]) => `<option value="${k}"${memState.sort === k ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
        ${editM ? '<button class="refresh dp-addbtn" id="dp-add-open" type="button">Add someone</button>' : ''}
      </div>
      <div id="dp-add-box"></div>
      <div class="card dp-members" id="dp-list"></div>`;
    pane.querySelector('.dp-ranktog')?.addEventListener('click', (e) => {
      const b = e.target.closest('[data-rank]'); if (!b) return;
      memState.rank = b.dataset.rank;
      pane.querySelectorAll('.dp-ranktog [data-rank]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      try { history.replaceState(null, '', `${route}/roster${memState.rank === 'all' ? '' : '/year:' + memState.rank}`); } catch { /* fine */ }
      drawRows();
    });
    const q = pane.querySelector('#dp-q');
    q.oninput = () => { memState.q = q.value; drawRows(); };
    pane.querySelector('.dp-filters').onclick = (e) => {
      const b = e.target.closest('[data-f]'); if (!b) return;
      memState.filter = b.dataset.f;
      pane.querySelectorAll('.dp-filters .chip').forEach((x) => { const on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
      drawRows();
    };
    pane.querySelector('#dp-sort').onchange = (e) => { memState.sort = e.target.value; drawRows(); };
    if (editM) pane.querySelector('#dp-add-open').onclick = openAdd;
    drawRows();
    if (window.DEPT_MEMBER_EXTRAS.length && !extrasLoaded) loadExtras().then(() => {
      if (!pane.isConnected || tab !== 'roster') return;
      const sel = pane.querySelector('#dp-sort');
      if (sel) sel.innerHTML = Object.entries(SORTS).map(([k, l]) => `<option value="${k}"${memState.sort === k ? ' selected' : ''}>${esc(l)}</option>`).join('');
      drawRows();
    });
  }
  function drawRows() {
    const list = pane.querySelector('#dp-list');
    const term = memState.q.trim().toLowerCase();
    let rows = people.filter((p) => (memState.rank === 'all' || p.rank_role_id === memState.rank) && (!term || cleanName(p.display_name).toLowerCase().includes(term))
      && (memState.filter === 'all' || (memState.filter === 'on' ? p.on_shift : dpInactive(p))));
    const last = (p) => (p.on_shift ? Infinity : p.last_shift_at ? new Date(p.last_shift_at).getTime() : 0);
    if (memState.sort === 'hours') rows = rows.slice().sort((a, b) => Number(b.week_hours || 0) - Number(a.week_hours || 0));
    if (memState.sort === 'recent') rows = rows.slice().sort((a, b) => last(b) - last(a));
    if (memState.sort.startsWith('x:') && extras[memState.sort.slice(2)]) {
      const m = extras[memState.sort.slice(2)], v = (p) => Number(m.get(p.discord_id)?.sort ?? -Infinity);
      rows = rows.slice().sort((a, b) => v(b) - v(a));
    }
    if (memState.sort === 'name') rows = rows.slice().sort((a, b) => cleanName(a.display_name).localeCompare(cleanName(b.display_name)));
    if (!people.length) { list.innerHTML = `<p class="muted small">Nobody is in ${esc(dept)} yet. Use Add someone to bring people in.</p>`; return; }
    if (!rows.length) { list.innerHTML = `<p class="muted small">${term ? 'Nobody matches that name.' : memState.filter === 'on' ? 'Nobody is on shift.' : memState.filter === 'inactive' ? 'Nobody is inactive.' : 'Nobody here yet.'}</p>`; return; }
    list.innerHTML = rows.map((p) => {
      const pend = pending[p.discord_id], name = cleanName(p.display_name);
      return `<div class="dp-row" data-id="${esc(p.discord_id)}">
        <div class="dp-row-main">
          <span class="dp-face${p.on_shift ? ' on' : ''}">${face({ name: p.display_name, discordId: p.discord_id, avatarUrl: p.avatar_url, size: 'm' })}</span>
          <div class="dp-m"><strong>${esc(name)}</strong>
            <span>${seeAct ? `${esc(dpH(p.week_hours))} this week · ${Number(p.shifts_30d || 0)} shift${p.shifts_30d == 1 ? '' : 's'} in 30 days · ${esc(lastSeen(p))}${p.last_meeting_at ? ' · last meeting ' + esc(dpDayShort(p.last_meeting_at)) : ''}` : (p.on_shift ? 'On shift now' : '')}</span></div>
          ${seeAct ? spark(p.discord_id) : ''}
          <span class="dp-tags">${pend ? `<span class="st sub-pending">Pending</span>` : seeAct && dpInactive(p) ? (cleared(p) ? `<span class="dp-flag dp-cleared" title="${esc((cleared(p).reason || 'Dealt with') + (cleared(p).dismissed_by_name ? ' by ' + cleanName(cleared(p).dismissed_by_name) : ''))}">${cleared(p).until ? esc((cleared(p).reason || 'Snoozed') + ' until ' + dpDayShort(cleared(p).until)) : 'Dealt with'}</span>` : `<button type="button" class="dp-flag warn dp-quiet" data-quiet="${esc(p.discord_id)}" title="Dealt with, snooze or on leave">Inactive</button>`) : ''}${Object.entries(extras).map(([id, m]) => { const e = m.get(p.discord_id); return e && e.html ? `<span class="dp-extra" data-extra="${esc(id)}"${e.title ? ` title="${esc(e.title)}"` : ''}>${e.html}</span>` : ''; }).join('')}${rankBadge(p)}</span>
          <div class="ma-side dp-side">${locked(p) || pend ? '<span class="dp-dots-gap"></span>' : `<button type="button" class="ma-dots" aria-label="More for ${esc(name)}" aria-haspopup="menu" aria-expanded="false" data-menu="${esc(p.discord_id)}"><span></span></button>`}</div>
        </div>
        <div class="dp-inline" hidden></div></div>`;
    }).join('');
    loadFaces(list);
  }
  // Quiet members and failed rank changes (0049): clear them from the To do.
  pane.addEventListener('click', async (e) => {
    const q = e.target.closest('[data-quiet]');
    if (q) {
      const box = q.closest('.dp-row').querySelector('.dp-inline');
      box.hidden = false;
      box.innerHTML = `<div class="dp-iform dp-quietform"><strong>Inactive: what would you like to do?</strong>
        <div class="f-actions" style="justify-content:flex-start;flex-wrap:wrap">
          <button type="button" class="refresh" data-qa="dealt">Dealt with</button><button type="button" class="ghost" data-qa="snooze">Snooze 30 days</button>
          <label class="hd-leave">On leave until <input type="date" data-qa="date" min="${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}"></label>
          <button type="button" class="ghost" data-qa="leave">Save</button><button type="button" class="linkish" data-qa="close">Close</button></div><p class="error" hidden></p></div>`;
      box.dataset.who = q.dataset.quiet;
      return;
    }
    const qa = e.target.closest('[data-qa]');
    if (qa && qa.dataset.qa !== 'date') {
      const box = qa.closest('.dp-inline');
      if (qa.dataset.qa === 'close') { box.hidden = true; box.innerHTML = ''; return; }
      const d = box.querySelector('[data-qa="date"]').value;
      if (qa.dataset.qa === 'leave' && !d) { const er = box.querySelector('.error'); er.textContent = 'Pick the date they\u2019re back.'; er.hidden = false; return; }
      const until = qa.dataset.qa === 'snooze' ? new Date(Date.now() + 30 * 864e5).toISOString() : qa.dataset.qa === 'leave' ? new Date(d + 'T23:59:00').toISOString() : null;
      box.querySelectorAll('button').forEach((x) => { x.disabled = true; });
      const err = await window.deskDismiss?.(dept, 'inactive', box.dataset.who, until, { dealt: null, snooze: 'Snoozed', leave: 'On leave' }[qa.dataset.qa]);
      if (err) { const er = box.querySelector('.error'); er.textContent = err; er.hidden = false; box.querySelectorAll('button').forEach((x) => { x.disabled = false; }); }
      return;
    }
    const dm = e.target.closest('[data-dismiss]');
    if (dm) { dm.disabled = true; const err = await window.deskDismiss?.(dept, 'failed_change', dm.dataset.dismiss); if (err) { dm.disabled = false; fail(err); } }
  });
  // row menu
  pane.addEventListener('click', (e) => {
    const dots = e.target.closest('.dp-row [data-menu]');
    if (dots) openMenu(dots, byId[dots.dataset.menu]);
  });
  function closeMenus() {
    pane.querySelectorAll('.ma-menu').forEach((x) => x.remove());
    pane.querySelectorAll('.ma-dots[aria-expanded="true"]').forEach((x) => x.setAttribute('aria-expanded', 'false'));
  }
  const outside = (e) => { if (!body.isConnected) return document.removeEventListener('click', outside); if (!e.target.closest('.ma-menu') && !e.target.closest('.ma-dots')) closeMenus(); };
  document.addEventListener('click', outside);
  function openMenu(btn, p) {
    const wasOpen = btn.getAttribute('aria-expanded') === 'true';
    closeMenus();
    if (wasOpen) return;
    const items = [['rank', `Change ${word}`], ['remove', `Remove from ${dept}`]];
    if (access.admin && typeof openRecord === 'function') items.push(['record', 'Open record']);
    const m = document.createElement('div');
    m.className = 'ma-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = items.map(([k, l]) => `<button type="button" role="menuitem" data-do="${k}"${k === 'remove' ? ' class="warnish"' : ''}>${l}</button>`).join('');
    btn.setAttribute('aria-expanded', 'true');
    btn.closest('.ma-side').append(m);
    m.querySelector('button').focus();
    m.onclick = (e) => { const b = e.target.closest('[data-do]'); if (!b) return; closeMenus(); doRow(b.dataset.do, p, btn); };
    m.onkeydown = (e) => {
      const bs = [...m.querySelectorAll('button')], i = bs.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') { e.preventDefault(); bs[(i + 1) % bs.length].focus(); }
      if (e.key === 'ArrowUp') { e.preventDefault(); bs[(i - 1 + bs.length) % bs.length].focus(); }
      if (e.key === 'Escape') { closeMenus(); btn.focus(); }
      if (e.key === 'Tab') closeMenus();
    };
  }
  const reasonField = (ph) => `<label class="f"><span>Reason <em class="dp-opt">optional</em></span><textarea rows="2" maxlength="500" placeholder="${esc(ph)}"></textarea></label>`;
  function doRow(k, p, btn) {
    const name = cleanName(p.display_name);
    if (k === 'record') { if (typeof rememberRecord === 'function') rememberRecord(p.discord_id, name); openRecord(p.discord_id); return; }
    const box = pane.querySelector(`.dp-row[data-id="${CSS.escape(p.discord_id)}"] .dp-inline`);
    pane.querySelectorAll('.dp-inline').forEach((x) => { if (x !== box) { x.hidden = true; x.innerHTML = ''; } });
    box.hidden = false;
    if (k === 'rank') {
      const current = p.rank_role_id;
      box.innerHTML = `<form class="dp-iform"><strong>Change ${esc(name)}’s ${word}</strong>
        <div class="dp-seg" role="radiogroup" aria-label="${Word}">${canGive.slice().reverse().map((r) => `<button type="button" role="radio" data-r="${esc(r.id)}" aria-checked="${r.id === current}" style="--c:${r.badge_color ? hex(r.badge_color) : '#9aa9c4'}"${r.id === current ? ' class="cur"' : ''}>${esc(r.rank_label)}${r.id === current ? ' <em>now</em>' : ''}</button>`).join('')}</div>
        ${reasonField(word === 'year' ? 'e.g. Finished Year 2 training and 20 hours' : 'e.g. Ran three events well')}
        <p class="error" hidden></p>
        <div class="f-actions"><button type="button" class="linkish" data-x>Cancel</button><button type="submit" class="refresh" disabled>Save</button></div></form>`;
      const f = box.querySelector('form'), save = f.querySelector('[type=submit]');
      let pick = null;
      f.querySelector('.dp-seg').onclick = (e) => {
        const b = e.target.closest('[data-r]'); if (!b) return;
        pick = b.dataset.r;
        f.querySelectorAll('[data-r]').forEach((x) => x.setAttribute('aria-checked', x === b));
        const r = rankById[pick];
        save.disabled = pick === current;
        save.textContent = pick === current ? 'Save' : `${(rankById[current]?.rank_order ?? -1) < r.rank_order ? 'Promote' : 'Move'} to ${r.rank_label}`;
      };
      wire(f, box, btn, (reason) => sb.rpc('dept_set_rank', { target: p.discord_id, department: dept, rank_role_id: pick, reason: reason || null }));
    }
    if (k === 'remove') {
      box.innerHTML = `<form class="dp-iform"><strong>Remove ${esc(name)} from ${esc(dept)}?</strong>
        <span class="muted small-meta">They lose the ${esc(dept)} role and their ${word}. CareBeyond Helper updates Discord.</span>
        ${reasonField('e.g. Left the hospital')}
        <p class="error" hidden></p>
        <div class="f-actions"><button type="button" class="linkish" data-x>Cancel</button><button type="submit" class="refresh danger-fill">Remove</button></div></form>`;
      wire(box.querySelector('form'), box, btn, (reason) => sb.rpc('dept_remove', { target: p.discord_id, department: dept, reason: reason || null }));
    }
    box.querySelector('[role=radio], textarea')?.focus();
  }
  function wire(f, box, btn, call) {
    f.querySelector('[data-x]').onclick = () => { box.hidden = true; box.innerHTML = ''; btn?.focus(); };
    f.onkeydown = (e) => { if (e.key === 'Escape') f.querySelector('[data-x]').click(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const er = f.querySelector('.error'), sbm = f.querySelector('[type=submit]');
      sbm.disabled = true; er.hidden = true;
      const { error } = await call(f.querySelector('textarea').value.trim());
      if (error) { er.textContent = error.message; er.hidden = false; sbm.disabled = false; return; }
      renderDept(body, tool);
    };
  }

  // Add someone: search server members, pick one, pick a starting year/rank, optional reason.
  function openAdd() {
    const box = pane.querySelector('#dp-add-box');
    if (box.innerHTML) { box.innerHTML = ''; return; }
    box.innerHTML = `<form class="card dp-add">
      <div class="dp-head"><h2>Add Someone to ${esc(dept)}</h2></div>
      <label class="f"><span>Find a server member</span><input id="dp-aq" autocomplete="off" placeholder="Start typing a name"></label>
      <div id="dp-results" class="dp-results" role="listbox" aria-label="Server members"></div>
      <div class="f"><span>Starting ${word}</span><div class="dp-seg" role="radiogroup" aria-label="Starting ${word}">${canGive.slice().reverse().map((r, i) => `<button type="button" role="radio" data-r="${esc(r.id)}" aria-checked="${i === 0}" style="--c:${r.badge_color ? hex(r.badge_color) : '#9aa9c4'}">${esc(r.rank_label)}</button>`).join('')}</div></div>
      ${reasonField('e.g. Passed their interview')}
      <p class="error" hidden></p>
      <div class="f-actions"><button type="button" class="linkish" data-x>Cancel</button><button class="refresh" type="submit" disabled>Add to ${esc(dept)}</button></div></form>`;
    const f = box.querySelector('form'), q = f.querySelector('#dp-aq'), res = f.querySelector('#dp-results'), go = f.querySelector('[type=submit]');
    let picked = null, timer = null, rank = canGive[canGive.length - 1]?.id;
    q.focus();
    q.oninput = () => {
      clearTimeout(timer); picked = null; go.disabled = true;
      const term = q.value.trim();
      if (term.length < 2) { res.innerHTML = ''; return; }
      timer = setTimeout(async () => {
        const { data, error } = await sb.rpc('member_search', { q: term });
        if (q.value.trim() !== term) return;
        if (error) { res.innerHTML = `<p class="error">${esc(error.message)}</p>`; return; }
        const list = (data || []).filter((m) => !byId[m.discord_id]);
        res.innerHTML = list.length ? list.map((m) => `<button type="button" class="dp-pick" role="option" aria-selected="false" data-id="${esc(m.discord_id)}">
            ${face({ name: m.display_name, discordId: m.discord_id, avatarUrl: m.avatar_url, size: 's' })}<span>${esc(cleanName(m.display_name))}</span></button>`).join('')
          : `<p class="muted small">Nobody found who isn't already in ${esc(dept)}.</p>`;
        loadFaces(res);
      }, 250);
    };
    res.onclick = (e) => {
      const b = e.target.closest('.dp-pick'); if (!b) return;
      res.querySelectorAll('.dp-pick').forEach((x) => { x.classList.toggle('on', x === b); x.setAttribute('aria-selected', x === b); });
      picked = b.dataset.id; go.disabled = !rank;
    };
    f.querySelector('.dp-seg').onclick = (e) => {
      const b = e.target.closest('[data-r]'); if (!b) return;
      rank = b.dataset.r;
      f.querySelectorAll('.dp-seg [data-r]').forEach((x) => x.setAttribute('aria-checked', x === b));
    };
    f.querySelector('[data-x]').onclick = () => { box.innerHTML = ''; pane.querySelector('#dp-add-open').focus(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      if (!picked) return;
      const er = f.querySelector('.error'); go.disabled = true; er.hidden = true;
      const { error } = await sb.rpc('dept_add', { target: picked, department: dept, rank_role_id: rank, reason: f.querySelector('textarea').value.trim() || null });
      if (error) { er.textContent = error.message; er.hidden = false; go.disabled = false; return; }
      dpTab[dept] = 'roster';
      renderDept(body, tool);
    };
  }

  // ---------- Courses / Meetings (later stages) ----------
  function drawCourses() {
    pane.innerHTML = `<div class="is-building">${BUILDING_NOTE('Courses')}
      <div class="dp-cblocks">${['General Skills', 'Evaluation', 'Induction'].map((k) => `<div class="dp-cb"><span>${k}</span><b></b><i></i></div>`).join('')}</div></div>`;
  }
  // ---------- Meetings (stage 2, migration 0025) ----------
  // Upcoming and past meetings. The Director (or an exec) schedules, edits, starts, ends or cancels them, marks
  // attendance and keeps notes. CareBeyond Helper posts each one in the department's channel (meetings cog).
  const meetState = { open: null };   // 'new' | 'edit:<id>' | 'att:<id>' | 'notes:<id>' | 'cancel:<id>'
  // A voice channel deleted in Discord leaves a dead id on the meeting: flag it so the Director picks another.
  const chanGone = (m) => !!(m.voice_channel_id && chans.length && !chanName(m.voice_channel_id));
  const meetWhere = (m) => (m.voice_channel_id ? (chanName(m.voice_channel_id) || 'Deleted channel') : m.location || 'Discord');
  // Where picker: voice channels by category, or somewhere else (in game, etc.) as text.
  function wherePicker(m) {
    const groups = {};
    chans.forEach((c) => { (groups[c.category ? dpChan(c.category) : 'Other'] ||= []).push(c); });
    const other = !!(m && !m.voice_channel_id && m.location);
    return `<div class="dp-where"><label class="f"><span>Where</span><select name="vc">
        ${Object.entries(groups).map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((c) => `<option value="${esc(c.id)}"${m && m.voice_channel_id === c.id ? ' selected' : ''}>${esc(dpChan(c.name))}</option>`).join('')}</optgroup>`).join('')}
        ${m && chanGone(m) ? '<option value="__gone" selected disabled>Channel deleted: pick another</option>' : ''}
        <option value=""${other || (!m && !chans.length) || (m && !m.voice_channel_id && !m.location) ? ' selected' : ''}>Somewhere else</option></select></label>
      <label class="f dp-else"${other ? '' : ' hidden'}><span>Where exactly</span><input name="loc" maxlength="120" placeholder="e.g. In game, Ward 3" value="${esc(m?.location || '')}"></label></div>`;
  }
  function wireWhere(f) {
    const sel = f.querySelector('[name=vc]'), alt = f.querySelector('.dp-else');
    const sync = () => { alt.hidden = !!sel.value && sel.value !== '__gone'; if (sel.value === '__gone') alt.hidden = true; };
    if (!f.dataset.edit && !sel.value && chans.length) {   // a new meeting starts in the department's own voice channel if there is one
      const own = chans.find((c) => new RegExp(dept.split(' ')[0], 'i').test(c.name) && c.kind === 'voice') || chans[0];
      sel.value = own.id;
    }
    sel.onchange = sync; sync();
    return () => (sel.value === '__gone' ? { gone: true } : { voice_channel_id: sel.value || null, location: sel.value ? null : (f.querySelector('[name=loc]').value.trim() || null) });
  }
  function meetLine(m) {
    const d = new Date(m.scheduled_for);
    const st = m.status === 'live' ? '<span class="st dp-live">On now</span>' : m.status === 'cancelled' ? '<span class="st">Cancelled</span>'
      : m.status === 'ended' ? '' : `<span class="st sub-pending">${esc(dpRel(m.scheduled_for))}</span>`;
    return `<div class="dp-meet${m.status === 'cancelled' ? ' off' : ''}">
      <span class="dp-date" aria-hidden="true"><b>${esc(d.toLocaleDateString([], { month: 'short' }).toUpperCase())}</b><span>${d.getDate()}</span></span>
      <div class="dp-m"><strong>${esc(m.title)}</strong>
        <span>${esc(d.toLocaleDateString([], { weekday: 'short' }))} ${esc(d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))} · ${esc(meetWhere(m))} · ${m.duration_minutes || 60} min</span>
        ${m.status === 'scheduled' && chanGone(m) ? `<span class="dp-moved dp-gone">${manageMt ? 'Channel deleted, pick another' : 'Channel deleted'}</span>` : ''}
        ${m.moved_at && m.status === 'scheduled' ? `<span class="dp-moved">Moved${m.moved_from_at ? ' from ' + esc(dpWhenShort(m.moved_from_at)) : ''}${m.moved_from_channel_id && m.moved_from_channel_id !== m.voice_channel_id ? (m.moved_from_at ? ', ' : ' from ') + esc(chanName(m.moved_from_channel_id) || 'another channel') : ''}</span>` : ''}</div>${st}</div>`;
  }
  function drawMeetings() {
    pane.innerHTML = `${toggles().replace('<div class="dp-secbody"></div>', '')}
      <div class="dp-head dp-mhead"><h2>Upcoming</h2>${manageMt ? '<button class="refresh" type="button" id="dp-new-meet">Schedule a meeting</button>' : ''}</div>
      <div id="dp-mt-form"></div>
      <div class="card dp-mlist">${upcoming.length ? upcoming.map((m) => meetRow(m)).join('') : `<p class="muted small">No meetings planned. Schedule one and CareBeyond Helper posts it in the ${esc(dept)} channel.</p>`}</div>
      ${past.length ? `<div class="dp-head dp-mhead"><h2>Past</h2></div><div class="card dp-mlist">${past.map((m) => meetRow(m)).join('')}</div>` : ''}`;
    if (manageMt) pane.querySelector('#dp-new-meet').onclick = () => { meetState.open = meetState.open === 'new' ? null : 'new'; drawMeetForm(); };
    pane.querySelectorAll('[data-mact]').forEach((b) => b.onclick = () => meetAct(b.dataset.mact, meetings.find((x) => x.id === +b.dataset.mid)));
    if (meetState.open === 'new') drawMeetForm();
    else if (meetState.open) { const [k, id] = meetState.open.split(':'); const m = meetings.find((x) => x.id === +id); meetState.open = null; if (m) meetAct(k, m); }
  }
  function meetRow(m) {
    const acts = (m.status === 'scheduled' ? [['start', 'Start now'], ['move', 'Reschedule or move'], ['edit', 'Edit'], ['cancel', 'Cancel']]
      : m.status === 'live' ? [['end', 'End meeting'], ['att', 'Attendance'], ['notes', 'Notes']]
      : m.status === 'ended' ? [['att', 'Attendance'], ['notes', m.notes ? 'Notes' : 'Add notes']] : [])
      .filter(([k]) => (['att', 'notes'].includes(k) ? attMt : manageMt));
    return `<div class="dp-mrow" data-mrow="${m.id}">
      <div class="dp-mrow-main">${meetLine(m)}
        <div class="dp-macts">${acts.map(([k, l]) => `<button type="button" class="${k === 'start' || k === 'end' ? 'refresh' : 'ghost'} small-btn${k === 'cancel' ? ' danger' : ''}" data-mact="${k}" data-mid="${m.id}">${l}</button>`).join('')}</div></div>
      ${m.agenda && m.status !== 'ended' ? `<p class="dp-agenda">${esc(m.agenda)}</p>` : ''}
      ${m.status === 'ended' && m.notes ? `<p class="dp-agenda dp-notes-peek">${esc(m.notes.length > 220 ? m.notes.slice(0, 220) + '…' : m.notes)}</p>` : ''}
      <div class="dp-inline dp-minline" hidden></div></div>`;
  }
  function drawMeetForm(m) {
    const box = pane.querySelector('#dp-mt-form');
    if (!m && meetState.open !== 'new') { box.innerHTML = ''; return; }
    const d = m ? new Date(m.scheduled_for) : null;
    const sydDate = (x) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(x);
    const sydTime = (x) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit', hour12: false }).format(x);
    const target = m ? pane.querySelector(`[data-mrow="${m.id}"] .dp-minline`) : box;
    if (m) { target.hidden = false; }
    target.innerHTML = `<form class="${m ? 'dp-iform' : 'card dp-add'} dp-mform">
      ${m ? `<strong>Edit meeting</strong>` : `<div class="dp-head"><h2>Schedule a ${esc(dept)} meeting</h2></div>`}
      <label class="f"><span>Title</span><input name="title" maxlength="100" required placeholder="e.g. Monthly ${esc(dept)} meeting" value="${esc(m?.title || '')}"></label>
      <div class="dp-f3">
        <label class="f"><span>Date</span><input type="date" name="date" required value="${d ? sydDate(d) : sydneyToday()}"></label>
        <label class="f"><span>Time <em>Sydney</em></span><input type="time" name="time" required value="${d ? sydTime(d) : '19:00'}"></label>
        <label class="f"><span>Length</span><select name="len">${[30, 45, 60, 90, 120].map((n) => `<option value="${n}"${(m?.duration_minutes || 60) === n ? ' selected' : ''}>${n < 60 ? n + ' minutes' : n / 60 + (n === 60 ? ' hour' : ' hours')}</option>`).join('')}</select></label>
      </div>
      ${wherePicker(m)}
      <label class="f"><span>Agenda <em>optional</em></span><textarea name="agenda" rows="3" maxlength="1500" placeholder="What you'll cover">${esc(m?.agenda || '')}</textarea></label>
      <label class="dp-switch"><input type="checkbox" name="ping"${m && !m.ping ? '' : ' checked'}><span class="dp-sw" aria-hidden="true"></span><span>Ping ${esc(dept)} in Discord <em class="muted">(15 minutes before, and when it starts)</em></span></label>
      <p class="error" hidden></p>
      <div class="f-actions"><button type="button" class="linkish" data-x>Cancel</button><button type="submit" class="refresh">${m ? 'Save changes' : 'Schedule meeting'}</button></div></form>`;
    const f = target.querySelector('form');
    if (m) f.dataset.edit = '1';
    const where = wireWhere(f);
    f.querySelector('[name=title]').focus();
    f.querySelector('[data-x]').onclick = () => { meetState.open = null; target.innerHTML = ''; if (m) target.hidden = true; };
    f.onkeydown = (e) => { if (e.key === 'Escape') f.querySelector('[data-x]').click(); };
    f.onsubmit = async (e) => {
      e.preventDefault();
      const er = f.querySelector('.error'), b = f.querySelector('[type=submit]');
      const v = (n) => f.querySelector(`[name=${n}]`).value.trim();
      const when = sydneyToIso(v('date'), v('time'));
      if (!m && new Date(when) < Date.now() - 5 * 6e4) { er.textContent = 'Pick a time in the future.'; er.hidden = false; return; }
      const w = where();
      if (w.gone) { er.textContent = 'The voice channel was deleted in Discord. Pick another.'; er.hidden = false; return; }
      b.disabled = true; er.hidden = true;
      const { error } = await sb.rpc('meeting_save', { mid: m ? m.id : null, department: dept, title: v('title'), scheduled_for: when,
        duration_minutes: +v('len'), ...w, agenda: v('agenda') || null, ping: f.querySelector('[name=ping]').checked });
      if (error) { er.textContent = error.message; er.hidden = false; b.disabled = false; return; }
      meetState.open = null; dpTab[dept] = 'meetings';
      renderDept(body, tool);
    };
  }
  async function meetAct(k, m) {
    const row = pane.querySelector(`[data-mrow="${m.id}"]`), box = row.querySelector('.dp-minline');
    pane.querySelectorAll('.dp-minline').forEach((x) => { if (x !== box) { x.hidden = true; x.innerHTML = ''; } });
    const status = async (to) => {
      const { error } = await sb.rpc('meeting_set_status', { mid: m.id, to_status: to });
      if (error) return fail(error.message);
      dpTab[dept] = 'meetings'; if (to === 'ended') meetState.open = 'att:' + m.id;
      renderDept(body, tool);
    };
    if (k === 'edit') return drawMeetForm(m);
    if (k === 'move') {
      const d = new Date(m.scheduled_for);
      const sydDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(d);
      const sydTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Australia/Sydney', hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
      box.hidden = false;
      box.innerHTML = `<form class="dp-iform" data-edit="1"><strong>Reschedule or move “${esc(m.title)}”</strong>
        <div class="dp-f3 dp-f2"><label class="f"><span>Date</span><input type="date" name="date" required value="${sydDate}"></label>
          <label class="f"><span>Time <em>Sydney</em></span><input type="time" name="time" required value="${sydTime}"></label></div>
        ${wherePicker(m)}
        <span class="muted small-meta">CareBeyond Helper updates the post in Discord to say it moved.${m.reminder_sent ? '' : ' A new time also moves the reminder.'}</span>
        <p class="error" hidden></p>
        <div class="f-actions"><button type="button" class="linkish" data-x>Cancel</button><button type="submit" class="refresh">Save new time and place</button></div></form>`;
      const f = box.querySelector('form'), where = wireWhere(f);
      f.querySelector('[name=date]').focus();
      f.querySelector('[data-x]').onclick = () => { box.hidden = true; box.innerHTML = ''; };
      f.onkeydown = (e) => { if (e.key === 'Escape') f.querySelector('[data-x]').click(); };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const er = f.querySelector('.error'), b = f.querySelector('[type=submit]');
        const iso = sydneyToIso(f.querySelector('[name=date]').value, f.querySelector('[name=time]').value);
        if (new Date(iso) < Date.now() - 5 * 6e4) { er.textContent = 'Pick a time in the future.'; er.hidden = false; return; }
        const w = where();
        if (w.gone) { er.textContent = 'The voice channel was deleted in Discord. Pick another.'; er.hidden = false; return; }
        b.disabled = true; er.hidden = true;
        const { error } = await sb.rpc('meeting_move', { mid: m.id, scheduled_for: iso, ...w });
        if (error) { er.textContent = error.message === 'Nothing changed' ? 'That’s the same time and place as now.' : error.message; er.hidden = false; b.disabled = false; return; }
        dpTab[dept] = 'meetings'; renderDept(body, tool);
      };
      return;
    }
    if (k === 'start') return status('live');
    if (k === 'end') return status('ended');
    if (k === 'cancel') {
      box.hidden = false;
      box.innerHTML = `<form class="dp-iform"><strong>Cancel “${esc(m.title)}”?</strong><span class="muted small-meta">CareBeyond Helper marks the Discord post as cancelled.</span>
        <div class="f-actions"><button type="button" class="linkish" data-x>Keep it</button><button type="submit" class="refresh danger-fill">Cancel meeting</button></div></form>`;
      const f = box.querySelector('form');
      f.querySelector('[data-x]').onclick = () => { box.hidden = true; box.innerHTML = ''; };
      f.onsubmit = (e) => { e.preventDefault(); status('cancelled'); };
      f.querySelector('[type=submit]').focus();
      return;
    }
    if (k === 'notes') {
      box.hidden = false;
      box.innerHTML = `<form class="dp-iform"><strong>Notes</strong>
        <label class="f"><span class="sr-only">Notes for ${esc(m.title)}</span><textarea rows="7" maxlength="10000" placeholder="What was discussed, decisions, actions">${esc(m.notes || '')}</textarea></label>
        ${m.notes_updated_at ? `<span class="muted small-meta">Last saved ${esc(when(m.notes_updated_at))}${m.notes_updated_by_name ? ' by ' + esc(cleanName(m.notes_updated_by_name)) : ''}</span>` : ''}
        <p class="error" hidden></p>
        <div class="f-actions"><button type="button" class="linkish" data-x>Close</button><button type="submit" class="refresh">Save notes</button></div></form>`;
      const f = box.querySelector('form');
      f.querySelector('textarea').focus();
      f.querySelector('[data-x]').onclick = () => { box.hidden = true; box.innerHTML = ''; };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const er = f.querySelector('.error'), b = f.querySelector('[type=submit]'); b.disabled = true; er.hidden = true;
        const { error } = await sb.rpc('meeting_notes', { mid: m.id, notes: f.querySelector('textarea').value });
        if (error) { er.textContent = error.message; er.hidden = false; b.disabled = false; return; }
        dpTab[dept] = 'meetings'; renderDept(body, tool);
      };
      return;
    }
    if (k === 'att') {
      box.hidden = false;
      box.innerHTML = '<div class="dp-iform"><p class="muted small">Loading…</p></div>';
      const [aQ, gQ] = await Promise.all([
        sb.from('meeting_attendance').select('discord_id, status, guest').eq('meeting_id', m.id),
        sb.rpc('meeting_guests', { mid: m.id }),
      ]);
      const error = aQ.error || gQ.error;
      if (error) { box.innerHTML = `<p class="error">${esc(error.message)}</p>`; return; }
      const cur = Object.fromEntries((aQ.data || []).map((a) => [a.discord_id, a.status]));
      const pick = { ...cur };
      // Guests: people from outside the department added to this meeting. Their attendance doesn't count toward their
      // own department's Inactive flag.
      const guests = (gQ.data || []).map((g) => ({ discord_id: g.discord_id, display_name: g.display_name || 'Someone', avatar_url: g.avatar_url || '' }));
      const OPTS = [['present', 'Present'], ['late', 'Late'], ['absent', 'Absent']];
      const tally = () => OPTS.map(([k2, l]) => `${l} ${Object.values(pick).filter((x) => x === k2).length}`).join(' · ');
      const row = (p, guest) => `<div class="dp-att-row" data-row="${esc(p.discord_id)}">${face({ name: p.display_name, discordId: p.discord_id, avatarUrl: p.avatar_url, size: 's' })}
          <span class="dp-att-name">${esc(cleanName(p.display_name))}${guest ? ' <span class="dp-guest">Guest</span>' : ''}</span>
          ${guest ? `<button type="button" class="dp-x" data-unguest="${esc(p.discord_id)}" aria-label="Remove ${esc(cleanName(p.display_name))} from this meeting">×</button>` : ''}
          <div class="dp-seg dp-att-seg" role="radiogroup" aria-label="${esc(cleanName(p.display_name))}">${OPTS.map(([k2, l]) => `<button type="button" role="radio" data-p="${esc(p.discord_id)}" data-s="${k2}" class="a-${k2}" aria-checked="${pick[p.discord_id] === k2}">${l}</button>`).join('')}</div></div>`;
      box.innerHTML = `<form class="dp-iform dp-att"><div class="dp-att-head"><strong>Attendance</strong><span class="muted small-meta" data-tally>${tally()}</span></div>
        <button type="button" class="linkish dp-allp" data-all>Mark everyone not marked as Present</button>
        <div class="dp-att-list">${people.map((p) => row(p, false)).join('')}<div data-guests>${guests.map((g) => row(g, true)).join('')}</div></div>
        <div class="dp-guest-add"><label class="ma-search"><span class="h-glass" aria-hidden="true"></span><input type="search" data-gq placeholder="Add a guest from another department" autocomplete="off" aria-label="Add a guest"></label>
          <div class="dp-results" data-gres role="listbox" aria-label="Server members"></div></div>
        <p class="error" hidden></p>
        <div class="f-actions"><button type="button" class="linkish" data-x>Close</button><button type="submit" class="refresh">Save attendance</button></div></form>`;
      loadFaces(box);
      const f = box.querySelector('form'), gq = f.querySelector('[data-gq]'), gres = f.querySelector('[data-gres]'), glist = f.querySelector('[data-guests]');
      const paint = () => { f.querySelectorAll('[data-p]').forEach((b) => b.setAttribute('aria-checked', pick[b.dataset.p] === b.dataset.s)); f.querySelector('[data-tally]').textContent = tally(); };
      f.onclick = (e) => {
        const b = e.target.closest('[data-p]');
        if (b) { pick[b.dataset.p] = pick[b.dataset.p] === b.dataset.s ? null : b.dataset.s; paint(); }
        if (e.target.closest('[data-all]')) { people.forEach((p) => { if (!pick[p.discord_id]) pick[p.discord_id] = 'present'; }); paint(); }
        const un = e.target.closest('[data-unguest]');
        if (un) { pick[un.dataset.unguest] = null; f.querySelector(`[data-row="${CSS.escape(un.dataset.unguest)}"]`)?.remove(); paint(); gq.focus(); }
        const add = e.target.closest('.dp-pick');
        if (add) {
          const g = { discord_id: add.dataset.id, display_name: add.dataset.name, avatar_url: add.dataset.av || '' };
          pick[g.discord_id] = 'present';
          glist.insertAdjacentHTML('beforeend', row(g, true));
          loadFaces(glist); paint();
          gq.value = ''; gres.innerHTML = ''; gq.focus();
        }
      };
      let gt = null;
      gq.oninput = () => {
        clearTimeout(gt);
        const term = gq.value.trim();
        if (term.length < 2) { gres.innerHTML = ''; return; }
        gt = setTimeout(async () => {
          const { data, error: e3 } = await sb.rpc('member_search', { q: term });
          if (gq.value.trim() !== term) return;
          if (e3) { gres.innerHTML = `<p class="error">${esc(e3.message)}</p>`; return; }
          const list = (data || []).filter((x) => !byId[x.discord_id] && !f.querySelector(`[data-row="${CSS.escape(x.discord_id)}"]`));
          gres.innerHTML = list.length ? list.map((x) => `<button type="button" class="dp-pick" role="option" data-id="${esc(x.discord_id)}" data-name="${esc(x.display_name)}" data-av="${esc(x.avatar_url || '')}">
              ${face({ name: x.display_name, discordId: x.discord_id, avatarUrl: x.avatar_url, size: 's' })}<span>${esc(cleanName(x.display_name))}</span></button>`).join('')
            : `<p class="muted small">Nobody found outside ${esc(dept)}.</p>`;
          loadFaces(gres);
        }, 250);
      };
      f.querySelector('[data-x]').onclick = () => { box.hidden = true; box.innerHTML = ''; };
      f.onsubmit = async (e) => {
        e.preventDefault();
        if (e.submitter && e.submitter !== f.querySelector('[type=submit]')) return;
        const marks = Object.keys({ ...cur, ...pick }).filter((id) => (pick[id] || null) !== (cur[id] || null)).map((id) => ({ discord_id: id, status: pick[id] || null }));
        const er = f.querySelector('.error'), b = f.querySelector('[type=submit]');
        if (!marks.length) { box.hidden = true; box.innerHTML = ''; return; }
        b.disabled = true; er.hidden = true;
        const { error: e2 } = await sb.rpc('meeting_mark', { mid: m.id, marks });
        if (e2) { er.textContent = e2.message; er.hidden = false; b.disabled = false; return; }
        dpTab[dept] = 'meetings'; renderDept(body, tool);
      };
      gq.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); gres.querySelector('.dp-pick')?.click(); } };
    }
  }

  // ---------- Ranks & Permissions: the Rank Editor (0.36.0; owner picked direction A, 19 Nov 2026) ----------
  // Like Discord's role settings: the ranks down the left, the chosen rank's permissions on the right as switches in
  // five groups, each with one plain line saying what it unlocks. The rank's own office key and weekly target sit at
  // its top; "Department" holds the department's target and the office guests. Phones: the list, then one rank's page.
  // Save model: every change saves on its own, no Save buttons. Switches and pickers save as you change them (a
  // failed save flips back and shows the database's message); a target saves when you leave the box or press Enter.
  // Same writes as before: set_rank_perm, set_rank_window, office_key_set_ranks / _add / _remove, dept_set_target.
  // Director and executives only (Manage shows this part to them alone); the database checks every write.
  const PGROUPS = [
    ['Department', [['dept.view', 'See the whole department', 'The Overview and the full member list on Roster.'],
      ['activity.view', 'See activity', 'Hours, shifts and who has gone quiet.'],
      ['posts.manage', 'Post department news', 'Write and pin posts on the Overview.']]],
    ['People', [['members.edit', 'Change ranks', 'Promote, move, add and remove people.'],
      ['history.view', 'See rank history', 'Every change, who made it and why.']]],
    ['Meetings', [['meetings.manage', 'Run meetings', 'Schedule, move, start and cancel meetings.'],
      ['meetings.attendance', 'Take attendance', 'Mark who came and keep the notes.']]],
    ['Applications', [['applications.review', 'Review applications', 'Read applications and accept or decline them.'],
      ['applications.settings', 'Edit application forms', 'Questions, stages and who reviews.']]],
    ['Courses', [['courses.manage', 'Edit courses', 'Create courses and change their lessons.'],
      ['courses.assess', 'Assess courses', 'Run the practical evaluations.']]],
    ['Progress and Guides', [['progress.sign', 'Sign off progress', 'See how people below their rank are doing, and sign off what they’ve shown.'],
      ['progress.manage', 'Set requirements', 'What each rank needs, and who decides.'],
      ['guides.manage', 'Edit guides', 'Add and change notes and guides, and what each rank can do.'],
      ['forum.manage', 'Look after questions', 'Choose the best answer, and delete anyone’s question or answer.']]],
    ['CBH Chart', [['chart.history_view', 'See chart history', 'Every past patient in the department, not only their own.'],
      ['chart.history_edit', 'Edit chart history', 'Correct or delete past Chart records. Every change needs a reason and is shown on the record.']]],
  ];
  const PKEYS = PGROUPS.flatMap(([, ps]) => ps.map(([k]) => k));
  const rk = { sel: null, open: false, extra: null };   // chosen rank id ('dept' = Department), phone drill-in, loaded extras
  async function loadRankExtras() {
    const [kq, mq, tq] = await Promise.all([
      sb.from('office_keys').select('department, role_id, ranks, active').eq('department', dept).maybeSingle().then((r) => r, () => ({ data: null })),
      sb.rpc('office_key_list', { department: dept }).then((r) => r, () => ({ data: [] })),
      sb.rpc('dept_targets', { p_department: dept }).then((r) => r, () => ({ data: null })),
    ]);
    rk.extra = { key: kq.data || null, guests: mq.data || [], targets: tq.data || null };
  }
  const rkPeople = (n) => `${n} ${n === 1 ? 'person' : 'people'}`;
  const rkMins = (m) => (m == null || m === '' ? null : Number(m) >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);
  const rkSw = (on, attrs) => `<button type="button" class="rk-sw" role="switch" aria-checked="${!!on}" ${attrs}></button>`;
  function drawRanks() {
    const all = ranks.slice().sort((a, b) => b.rank_order - a.rank_order);
    const held = {};
    (permQ.data || []).forEach((x) => { if (rankById[x.role_id]) held[x.role_id + '|' + x.perm] = x; });
    const isDir = (r) => r.rank_label === 'Director';
    if (!rk.sel || (rk.sel !== 'dept' && !rankById[rk.sel])) rk.sel = (all.find((r) => !isDir(r)) || all[0] || { id: 'dept' }).id;
    const ex = rk.extra, key = ex && ex.key;
    const officeOn = new Set((key && key.ranks) || []);
    const tgt = (ex && ex.targets) || {}, byRank = Object.fromEntries((tgt.ranks || []).map((t) => [t.rank_role_id, t.minutes]));
    const nPeople = (r) => people.filter((p) => p.rank_role_id === r.id).length;
    const nPerms = (r) => (isDir(r) ? PKEYS.length : PKEYS.filter((k) => held[r.id + '|' + k]).length);
    const colour = (r) => (r.badge_color ? hex(r.badge_color) : '#9aa9c4');
    const head = `${toggles().replace('<div class="dp-secbody"></div>', '')}`;
    const list = `<div class="rk-list" role="listbox" aria-label="${Word}s">
        <div class="rk-grp">${esc(dept)}</div>
        <button type="button" class="rk-row rk-deptrow" role="option" data-rk="dept" aria-selected="${rk.sel === 'dept'}" style="--c:${dep.color}"><i aria-hidden="true"></i>
          <span><b>Department</b><small>Target${key ? ' and office guests' : ''}</small></span>${key && ex.guests.length ? `<em>${ex.guests.length}</em>` : ''}</button>
        <div class="rk-grp">${Word}s</div>
        ${all.map((r) => `<button type="button" class="rk-row" role="option" data-rk="${esc(r.id)}" aria-selected="${rk.sel === r.id}" style="--c:${colour(r)}"><i aria-hidden="true"></i>
          <span><b>${esc(r.rank_label)}</b><small>${rkPeople(nPeople(r))}</small></span><em>${isDir(r) ? 'All' : `${nPerms(r)} of ${PKEYS.length}`}</em></button>`).join('')}
      </div>`;
    let body = '';
    if (!ex) body = `<div class="rk-pane-in">${lines('40%', '70%', '55%')}</div>`;
    else if (rk.sel === 'dept') {
      body = `<div class="rk-top"><h3>Department</h3><span class="muted">Settings for everyone in ${esc(dept)}</span></div>
        <div class="rk-box"><div><b>Weekly target</b><span>Shown on everyone's Overview and Shifts. A ${word}'s own target replaces it.</span></div>
          <span class="rk-num"><input type="number" min="0" max="10080" step="15" inputmode="numeric" id="rk-t-dept" data-tgt="" value="${tgt.department ?? ''}" placeholder="None" aria-label="${esc(dept)} weekly target in minutes"><em>min</em></span></div>
        ${key ? `<section class="rk-grp-sec"><h4>Office Guests</h4>
          <p class="muted small rk-lead">People let into the ${esc(dept)} Office by name, as well as the ${word}s with the key. CareBeyond Helper gives and takes the key.</p>
          ${key.active ? '' : `<p class="rk-note">Switched on when the new Discord roles go live. You can set it up now.</p>`}
          <div class="rk-guests">${ex.guests.length ? ex.guests.map((x) => { const nm = cleanName(x.display_name || 'Someone who left');
            return `<div class="rk-guest">${face({ name: nm, discordId: x.discord_id, avatarUrl: x.avatar_url, size: 's' })}
              <span class="rk-gt"><b>${esc(nm)}</b><small>${x.until ? 'Until ' + esc(new Date(x.until).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })) : 'No end date'}${x.added_by_name ? ' · added by ' + esc(cleanName(x.added_by_name)) : ''}</small></span>
              <button type="button" class="ghost small-btn" data-rkgone="${esc(x.discord_id)}">Remove</button></div>`; }).join('') : '<p class="muted small">Nobody else yet.</p>'}</div>
          <div class="rk-add"><label class="f"><span>Let someone in</span><input type="search" id="rk-q" placeholder="Search by name" autocomplete="off"></label>
            <label class="f"><span>Until <em>(optional)</em></span><input type="date" id="rk-until" min="${new Date(Date.now() + 864e5).toISOString().slice(0, 10)}"></label></div>
          <div class="rk-found" id="rk-found"></div></section>` : ''}`;
    } else {
      const r = rankById[rk.sel], c = colour(r);
      const lower = all.filter((x) => x.rank_order < r.rank_order).sort((a, b) => a.rank_order - b.rank_order);
      const w = held[r.id + '|members.edit'];
      const pick = (which, val) => `<select data-rkwin="${which}" aria-label="${which === 'lo' ? 'Lowest' : 'Highest'} ${word} a ${esc(r.rank_label)} can change">${lower.map((x) => `<option value="${x.rank_order}"${x.rank_order === val ? ' selected' : ''}>${esc(x.rank_label)}</option>`).join('')}</select>`;
      const quick = `<div class="rk-quick">
          ${key ? `<div class="rk-box"><div><b>Office key</b><span>Opens the ${esc(dept)} Office in Discord.</span></div>${rkSw(officeOn.has(r.id), `data-rkoffice aria-label="${esc(r.rank_label)} has the office key"`)}</div>` : ''}
          ${isDir(r) ? '' : `<div class="rk-box"><div><b>Weekly target</b><span>${tgt.department == null ? 'No department target yet.' : `Replaces the department's ${esc(rkMins(tgt.department))}. Empty uses it.`}</span></div>
            <span class="rk-num"><input type="number" min="0" max="10080" step="15" inputmode="numeric" id="rk-t-${esc(r.id)}" data-tgt="${esc(r.id)}" value="${byRank[r.id] ?? ''}" placeholder="None" aria-label="${esc(r.rank_label)} weekly target in minutes"><em>min</em></span></div>`}
        </div>`;
      body = `<div class="rk-top"><span class="rbadge" style="--c:${c}"><span class="rl">${esc(r.rank_label)}</span></span><span class="muted">${rkPeople(nPeople(r))}${isDir(r) ? '' : ` · ${nPerms(r)} of ${PKEYS.length} permissions`}</span></div>
        ${quick}
        ${isDir(r) ? `<p class="rk-locked">The Director and executives can always do everything in ${esc(dept)}. There's nothing to set here.</p>`
          : PGROUPS.map(([g, ps]) => `<section class="rk-grp-sec"><h4>${g}</h4>${ps.map(([k, l, d]) => { const on = !!held[r.id + '|' + k];
            return `<div class="rk-perm"><div><b id="rkl-${k.replace('.', '-')}">${l}</b><span>${d}</span>
              ${k === 'members.edit' && on && w && lower.length ? `<span class="rk-win">Can change people from ${pick('lo', w.window_lo)} up to ${pick('hi', w.window_hi)}</span>` : ''}</div>
              ${rkSw(on, `data-rkperm="${k}" aria-labelledby="rkl-${k.replace('.', '-')}"`)}</div>`; }).join('')}</section>`).join('')}`;
    }
    pane.innerHTML = `${head}<p class="error" id="rk-err" hidden></p>
      <div class="rk${rk.open ? ' open' : ''}">${list}<div class="rk-pane"><button type="button" class="rk-back" data-rkback>‹ All ${word}s</button>${body}</div></div>`;
    loadFaces(pane);
    if (!ex) { loadRankExtras().then(() => { if (pane.isConnected && pane.querySelector('.rk')) drawRanks(); }); return; }   // redraw only if the editor is still showing (not History)
    wireRanks();
  }
  function wireRanks() {
    const box = pane.querySelector('.rk'), err = pane.querySelector('#rk-err');
    const fail = (m) => { err.textContent = m || ''; err.hidden = !m; };
    const reloadPerms = async () => { const { data } = await sb.from('rank_permissions').select('role_id, perm, window_lo, window_hi'); permQ.data = data || []; };
    const keep = (sel) => { drawRanks(); if (sel) pane.querySelector(sel)?.focus(); };
    box.onclick = async (e) => {
      const row = e.target.closest('[data-rk]');
      if (row) { rk.sel = row.dataset.rk; rk.open = true; drawRanks(); pane.querySelector('.rk-back')?.focus({ preventScroll: true }); return; }
      if (e.target.closest('[data-rkback]')) { rk.open = false; drawRanks(); pane.querySelector(`[data-rk="${CSS.escape(rk.sel)}"]`)?.focus(); return; }
      const sw = e.target.closest('[data-rkperm]');
      if (sw) {
        const on = sw.getAttribute('aria-checked') !== 'true';
        sw.setAttribute('aria-checked', on); sw.disabled = true; fail('');
        const { error } = await sb.rpc('set_rank_perm', { role_id: rk.sel, perm: sw.dataset.rkperm, allow: on });
        if (error) { sw.setAttribute('aria-checked', !on); sw.disabled = false; return fail(error.message); }
        await reloadPerms(); return keep(`[data-rkperm="${sw.dataset.rkperm}"]`);
      }
      const of = e.target.closest('[data-rkoffice]');
      if (of) {
        const on = of.getAttribute('aria-checked') !== 'true', cur = new Set(rk.extra.key.ranks || []);
        if (on) cur.add(rk.sel); else cur.delete(rk.sel);
        of.setAttribute('aria-checked', on); of.disabled = true; fail('');
        const { error } = await sb.rpc('office_key_set_ranks', { department: dept, ranks: [...cur] });
        if (error) { of.setAttribute('aria-checked', !on); of.disabled = false; return fail(error.message); }
        rk.extra.key.ranks = [...cur]; return keep('[data-rkoffice]');
      }
      const gone = e.target.closest('[data-rkgone]');
      if (gone) {
        gone.disabled = true; fail('');
        const { error } = await sb.rpc('office_key_remove', { department: dept, discord_id: gone.dataset.rkgone });
        if (error) { gone.disabled = false; return fail(error.message); }
        await loadRankExtras(); return keep('#rk-q');
      }
      const add = e.target.closest('[data-rkadd]');
      if (add) {
        const until = pane.querySelector('#rk-until').value;
        add.disabled = true; fail('');
        const { error } = await sb.rpc('office_key_add', { department: dept, discord_id: add.dataset.rkadd, until: until ? new Date(until + 'T23:59:00').toISOString() : null });
        if (error) { add.disabled = false; return fail(error.message); }
        await loadRankExtras(); return keep('#rk-q');
      }
    };
    box.querySelectorAll('[data-rkwin]').forEach((sel) => sel.onchange = async () => {
      const lo = +box.querySelector('[data-rkwin="lo"]').value, hi = +box.querySelector('[data-rkwin="hi"]').value;
      fail('');
      if (lo > hi) return fail(`The lowest ${word} must be at or below the highest.`);
      box.querySelectorAll('[data-rkwin]').forEach((x) => { x.disabled = true; });
      const { error } = await sb.rpc('set_rank_window', { role_id: rk.sel, lo, hi });
      if (error) { fail(error.message); await reloadPerms(); return keep(); }
      await reloadPerms(); keep(`[data-rkwin="${sel.dataset.rkwin}"]`);
    });
    // Targets save when you leave the box or press Enter (the same dept_set_target as before; empty clears it).
    box.querySelectorAll('[data-tgt]').forEach((inp) => {
      const was = inp.value;
      const save = async () => {
        if (inp.value === was || inp.dataset.busy) return;
        const v = inp.value === '' ? null : Number(inp.value);
        if (v != null && (!Number.isInteger(v) || v < 0 || v > 10080)) return fail('A target is a whole number of minutes from 0 to 10080 (one week).');
        inp.dataset.busy = '1'; fail('');
        const { error } = await sb.rpc('dept_set_target', { p_department: dept, p_minutes: v, p_rank_role_id: inp.dataset.tgt || null });
        delete inp.dataset.busy;
        if (error) return fail(error.message);
        await loadRankExtras();
        const id = inp.id; drawRanks();
        const again = pane.querySelector('#' + CSS.escape(id));
        if (again) { again.closest('.rk-box')?.classList.add('saved'); setTimeout(() => again.closest('.rk-box')?.classList.remove('saved'), 1600); }
      };
      inp.onblur = save;
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); inp.blur(); } };
    });
    const q = box.querySelector('#rk-q'), found = box.querySelector('#rk-found');
    if (q) {
      let t = null;
      const ids = rk.extra.guests.map((x) => x.discord_id);
      q.oninput = () => { clearTimeout(t); t = setTimeout(async () => {
        const term = q.value.trim();
        if (term.length < 2) { found.innerHTML = ''; return; }
        const { data, error } = await sb.rpc('member_search', { q: term });
        if (q.value.trim() !== term) return;
        if (error) { found.innerHTML = `<p class="error">${esc(error.message)}</p>`; return; }
        const list = (data || []).filter((m) => !ids.includes(m.discord_id)).slice(0, 6);
        found.innerHTML = list.length ? list.map((m) => `<div class="rk-guest">${face({ name: m.display_name, discordId: m.discord_id, avatarUrl: m.avatar_url, size: 's' })}
          <span class="rk-gt"><b>${esc(cleanName(m.display_name))}</b></span><button type="button" class="refresh small-btn" data-rkadd="${esc(m.discord_id)}">Let in</button></div>`).join('')
          : '<p class="muted small">Nobody found.</p>';
        loadFaces(found);
      }, 250); };
    }
  }

  // ---------- History ----------
  const histState = { f: 'all' };
  function drawHistory() {
    const F = [['all', 'All'], ['set_rank', `${Word} changes`], ['add', 'Added'], ['remove', 'Removed']];
    const rows = hist.filter((c) => histState.f === 'all' || c.action === histState.f);
    pane.innerHTML = `${toggles().replace('<div class="dp-secbody"></div>', '')}<div class="chips dp-filters" role="group" aria-label="Show">${F.map(([k, l]) => `<button type="button" class="chip${histState.f === k ? ' on' : ''}" data-h="${k}" aria-pressed="${histState.f === k}">${l}</button>`).join('')}</div>
      <div class="card dp-hist">${rows.length ? rows.map((c) => changeRow(c, true)).join('') : `<p class="muted small">${hist.length ? 'Nothing of that kind yet.' : `No changes in ${esc(dept)} yet.`}</p>`}</div>
      ${hist.length >= 100 ? '<p class="muted small">Showing the latest 100 changes.</p>' : ''}`;
    pane.querySelector('.dp-filters').onclick = (e) => { const b = e.target.closest('[data-h]'); if (b) { histState.f = b.dataset.h; drawHistory(); } };
  }

  show(tab);

  // While anything is Pending, check every 3 s. When the bot has carried it out, wait a moment for the roles to sync
  // back, then show the result. Nothing else redraws, and it stops when you leave.
  clearInterval(dpWatch);
  const waiting = hist.filter((c) => c.status === 'pending').map((c) => c.id);
  if (waiting.length) {
    dpWatch = setInterval(async () => {
      if (!body.isConnected || !here()) return clearInterval(dpWatch);
      const { data } = await sb.from('role_changes').select('id, status').in('id', waiting);
      if ((data || []).some((c) => c.status !== 'pending')) {
        clearInterval(dpWatch);
        setTimeout(() => { if (body.isConnected && here()) renderDept(body, tool); }, 2500);
      }
    }, 3000);
  }
}

LIVE.dept = renderDept;

// Department tab row (0.29.1; owner: "cannot scroll, add arrow buttons"): arrows at the ends appear only when the row
// overflows and hide at each end; a click scrolls about one row-width; the mouse wheel scrolls it sideways; touch
// swipe still works; the chosen tab is brought into view when the page opens.
function dpTabScroll(wrap) {
  if (!wrap) return;
  const row = wrap.querySelector('.dp-tabs'), left = wrap.querySelector('.dp-tabarrow.l'), right = wrap.querySelector('.dp-tabarrow.r');
  const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const update = () => {
    const max = row.scrollWidth - row.clientWidth;
    wrap.classList.toggle('over', max > 2);
    left.hidden = !(max > 2 && row.scrollLeft > 2);
    right.hidden = !(max > 2 && row.scrollLeft < max - 2);
  };
  wrap.querySelectorAll('[data-tabscroll]').forEach((b) => {
    b.onclick = () => row.scrollBy({ left: Number(b.dataset.tabscroll) * Math.max(120, row.clientWidth * 0.8), behavior: smooth ? 'smooth' : 'auto' });
  });
  row.addEventListener('scroll', update, { passive: true });
  row.addEventListener('wheel', (e) => {
    const max = row.scrollWidth - row.clientWidth;
    if (max <= 2 || Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;   // sideways wheels and trackpads already work
    const next = Math.min(max, Math.max(0, row.scrollLeft + e.deltaY));
    if (next === row.scrollLeft) return;   // at an end: let the page scroll
    e.preventDefault();
    row.scrollLeft = next;
  }, { passive: false });
  if (window.ResizeObserver) new ResizeObserver(update).observe(row);
  // Bring the chosen tab into view now, and again once the web font has loaded (tab widths change with it).
  const centre = () => { const cur = row.querySelector('[aria-selected="true"]'); if (cur) row.scrollTo({ left: Math.max(0, cur.offsetLeft - (row.clientWidth - cur.offsetWidth) / 2), behavior: 'instant' }); update(); };
  centre();
  requestAnimationFrame(centre);
  if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (row.isConnected) centre(); });
}
