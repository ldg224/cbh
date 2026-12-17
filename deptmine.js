// My Charts, My Progress and Guides: three department tabs (dept.js DEPT_TABS hook). PREVIEW BRANCH: the database
// functions below don't exist yet; the preview answers them from sample data.
//   my_charts(p_department)            { month: { patients, rating, rated, top, top_n }, rows: [...] } every closed case the person worked on
//   chart_star(p_case, p_on)           star or unstar a case, for that person only
//   dept_progress(p_department)        { me, ranks, rules, team? } team only for people who may see members' activity
//   progress_sign(p_department, p_person, p_rule, p_on)   a senior signs a requirement off
//   progress_rules_save(p_department, p_rank, p_rules)    the Director's requirements for one rank
//   dept_guides(p_department)          { scope: [...], guides: [...] }
//   dept_guide_save(p_department, p) / dept_guide_delete(p_id)
// The record itself is Chart History's (window.chartRecord), so there is one record view, not two.
window.DEPT_TABS = window.DEPT_TABS || [];
(() => {
  const CLINICAL = ['Nursing', 'Medical', 'Surgical', 'Paramedicine'];
  const rpc = async (fn, args) => { const { data, error } = await sb.rpc(fn, args || {}); if (error) throw new Error(error.message || 'Something went wrong. Try again.'); return data; };
  const phone = () => window.matchMedia('(max-width: 760px)').matches;
  const depId = (dept) => (dvDeptOf(dept) || {}).id || '';
  const setUrl = (dept, tail) => { try { history.replaceState(null, '', `#directors/${depId(dept)}/${tail}`); } catch { /* fine without it */ } };
  const day = (iso) => new Date(iso).toLocaleDateString([], { day: 'numeric', month: 'short' });
  const loading = '<div class="dm-sk" role="status" aria-label="Loading"><i></i><i></i><i></i></div>';
  const failed = (pane, msg, again) => {
    pane.innerHTML = `<div class="card dm-empty"><b>This page didn’t load</b><span>${esc(msg)}</span><button type="button" class="nu-b pri">Try again</button></div>`;
    pane.querySelector('button').onclick = again;
  };
  const leads = (dept) => dvLeader(dept) || hasPerm('members.edit', dept);
  const runs = (dept) => access.exec || myDirects.includes(dept);
  const seg = (parts, on) => `<div class="ma-seg" role="group" aria-label="Show">${parts.map(([k, l]) => `<button type="button" data-part="${k}" aria-pressed="${k === on}">${l}</button>`).join('')}</div>`;
  const search = (label) => `<label class="ph-search"><span class="ph-si" aria-hidden="true"></span><input type="search" class="dm-q" placeholder="${label}" aria-label="${label}" autocomplete="off"></label>`;

  // ===================================================================== My Charts
  const URG = { 1: ['Red', '#D92D20'], 2: ['Orange', '#F57C00'], 3: ['Yellow', '#E3B100'], 4: ['Green', '#16A34A'], 5: ['Blue', '#2F6FD6'] };
  const OUT = { home: ['Discharged home', 'ok'], follow_up: ['Discharged with follow-up', 'ok'], admitted: ['Admitted', 'info'], transferred: ['Transferred', 'info'],
    left_before_seen: ['Left before being seen', 'muted'], left_during_care: ['Left against medical advice', 'warn'], died: ['Deceased', 'dark'], session_ended: ['Closed at end of session', 'muted'] };

  async function charts(pane, dept, sub) {
    const S = { q: '', star: false, open: parseInt(sub, 10) || null };
    let D;
    pane.innerHTML = loading;
    try { D = await rpc('my_charts', { p_department: dept }); } catch (e) { return failed(pane, e.message, () => charts(pane, dept, sub)); }
    if (!pane.isConnected) return;
    const rows = (D && D.rows) || [], m = (D && D.month) || {};
    if (!rows.length) {
      pane.innerHTML = `<div class="dm-head"><h2>My Charts</h2></div><div class="card dm-empty"><b>No patients yet</b>
        <span>Patients you look after appear here once their visit has ended.</span><a class="nu-b pri" href="#chart">Open CBH Chart</a></div>`;
      return;
    }
    pane.innerHTML = `<div class="dm-charts"><div class="dm-main">
        <div class="dm-head"><h2>My Charts</h2>${seg([['all', 'All Patients'], ['star', 'Starred']], 'all')}</div>
        <dl class="dm-stats">
          <div><dt>Patients this month</dt><dd>${Number(m.patients || 0)}</dd></div>
          <div><dt>Average rating</dt><dd>${m.rated ? `${Number(m.rating).toFixed(1)}<small> of 5, from ${plural(Number(m.rated), 'patient')}</small>` : '<small>No ratings yet</small>'}</dd></div>
          <div class="wide"><dt>Seen most often</dt><dd class="txt">${m.top ? `${esc(m.top)}<small> ${plural(Number(m.top_n), 'patient')}</small>` : '<small>No diagnoses yet</small>'}</dd></div></dl>
        ${search('Search by patient or diagnosis')}
        <div class="dm-list"></div></div><div class="dm-rec" hidden></div></div>`;
    const list = pane.querySelector('.dm-list'), rec = pane.querySelector('.dm-rec'), wrap = pane.querySelector('.dm-charts');

    function draw() {
      const q = S.q.trim().toLowerCase();
      const show = rows.filter((r) => (!S.star || r.starred) && (!q || `${r.patient_name} ${r.diagnosis || ''}`.toLowerCase().includes(q)));
      if (!show.length) {
        list.innerHTML = q ? '<div class="card dm-empty"><b>No patients match</b><span>Try a different name or diagnosis.</span></div>'
          : '<div class="card dm-empty"><b>No starred patients</b><span>Use the star beside a patient to keep their chart here.</span></div>';
        return;
      }
      let last = '';
      list.innerHTML = show.map((r) => {
        const d = new Date(r.closed_at), g = d.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' });
        const u = URG[r.esi] || ['No color', '#9AA9C4'], o = OUT[r.outcome] || ['Closed', 'muted'];
        const head = g !== last ? `<h3 class="dm-day">${esc(g)}</h3>` : '';
        last = g;
        return `${head}<div class="dm-row${S.open === r.id ? ' sel' : ''}">
          <button type="button" class="dm-open" data-open="${r.id}">
            <span class="dm-who"><b>${esc(r.patient_name)}${r.age ? `<small>, ${esc(r.age)}</small>` : ''}</b><span>${esc(r.diagnosis || 'No diagnosis recorded')}</span></span>
            <span class="dm-pills"><span class="ph-u" style="--u:${u[1]}">${u[0]}</span><span class="ph-o ${o[1]}">${o[0]}</span></span>
            <span class="dm-meta"><span>${esc(d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))}</span>${r.team && r.team !== dept ? `<span>${esc(r.team)}</span>` : ''}${r.rating ? `<span class="dm-rate">Rated ${r.rating} of 5</span>` : ''}</span></button>
          <button type="button" class="dm-star" data-starid="${r.id}" aria-pressed="${!!r.starred}" aria-label="Star ${esc(r.patient_name)}’s chart"><i></i></button></div>`;
      }).join('');
    }
    function open(id) {
      S.open = id; draw();
      wrap.classList.add('with-rec'); rec.hidden = false; setUrl(dept, 'my-charts/' + id);
      window.chartRecord.open(rec, dept, id, () => {
        S.open = null; rec.hidden = true; wrap.classList.remove('with-rec'); setUrl(dept, 'my-charts'); draw();
        list.querySelector(`[data-open="${id}"]`)?.focus();
      });
      if (phone()) window.scrollTo(0, 0);
    }
    pane.querySelector('.dm-q').oninput = (e) => { S.q = e.target.value; draw(); };
    pane.querySelectorAll('[data-part]').forEach((b) => b.onclick = () => {
      S.star = b.dataset.part === 'star';
      pane.querySelectorAll('[data-part]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      draw();
    });
    list.onclick = async (e) => {
      const st = e.target.closest('[data-starid]'), op = e.target.closest('[data-open]');
      if (op) return open(+op.dataset.open);
      if (!st) return;
      const r = rows.find((x) => x.id === +st.dataset.starid), on = !r.starred;
      r.starred = on; st.setAttribute('aria-pressed', on);
      try { await rpc('chart_star', { p_case: r.id, p_on: on }); if (S.star) draw(); } catch { r.starred = !on; draw(); }
    };
    draw();
    if (S.open) open(S.open);
  }

  // ===================================================================== My Progress
  // A rule: { id, kind, label, sub, need, have, done, done_at, by, href, cta, soon }. kind 'signed' is ticked by a
  // senior; the website counts the rest by itself.
  const KINDS = { course: 'Pass a course', patients: 'Patients treated', shifts: 'Shifts worked', weeks: 'Weeks at this rank', clear: 'No active warnings', signed: 'Signed off by a senior' };
  const COUNTED = ['patients', 'shifts', 'weeks'];
  const nDone = (rs) => rs.filter((r) => r.done).length;
  const bar = (a, b) => `<div class="dv-bar dept" role="img" aria-label="${a} of ${b}"><i style="width:${b ? Math.round((Math.min(a, b) / b) * 100) : 0}%"></i></div>`;
  function ruleState(r, o) {
    if (r.done) return `<span>Done${r.done_at ? ' ' + esc(day(r.done_at)) : ''}${r.by ? `<small>by ${esc(r.by)}</small>` : ''}</span>`;
    if (o.sign && r.kind === 'signed') return `${r.need > 1 ? `<span>${Number(r.have || 0)} of ${Number(r.need)}</span>` : ''}<button type="button" class="nu-b" data-sign="${esc(r.id)}">Sign off${r.need > 1 ? ' one' : ''}</button>`;   // counted ones are signed one at a time
    if (r.soon) return '<span>Not open yet</span>';
    if (r.need > 1) return `<span>${Number(r.have || 0)} of ${Number(r.need)}</span>`;
    if (o.next && r.href) return `<a class="nu-b pri" href="${esc(r.href)}">${esc(r.cta || 'Open')}</a>`;
    return `<span>${r.kind === 'signed' ? 'Needs sign-off' : 'To do'}</span>`;
  }
  const ruleLi = (r, o = {}) => `<li class="dm-rule${r.done ? ' done' : ''}${o.next ? ' next' : ''}"><span class="dm-tick" aria-hidden="true"></span>
      <div><b>${esc(r.label)}</b>${r.sub ? `<span>${esc(r.sub)}</span>` : ''}${!r.done && r.need > 1 ? bar(r.have || 0, r.need) : ''}</div>
      <div class="dm-state">${ruleState(r, o)}</div></li>`;

  async function progress(pane, dept, sub) {
    let D;
    pane.innerHTML = loading;
    try { D = await rpc('dept_progress', { p_department: dept }); } catch (e) { return failed(pane, e.message, () => progress(pane, dept, sub)); }
    if (!pane.isConnected) return;
    const me = D.me, ranks = D.ranks || [], lead = leads(dept) && D.team;
    const rankOf = (o) => ranks.find((r) => r.order === o), title = (r) => (r ? `${r.label} · ${r.title}` : '');
    const parts = [...(me && me.next ? [['me', 'Me']] : []), ...(lead ? [['team', 'Team']] : []), ...(runs(dept) ? [['rules', 'Requirements']] : [])];
    if (!parts.length) parts.push(['me', 'Me']);
    let part = parts.some((p) => p[0] === sub) ? sub : parts[0][0], openP = null, ruleRank = ranks.length > 1 ? ranks[1].order : null;
    pane.innerHTML = `<div class="dm-head"><h2>${lead ? 'Progress' : 'My Progress'}</h2>${parts.length > 1 ? seg(parts, part) : ''}</div><div class="dm-body"></div>`;
    const body = pane.querySelector('.dm-body');
    pane.querySelectorAll('[data-part]').forEach((b) => b.onclick = () => {
      part = b.dataset.part;
      pane.querySelectorAll('[data-part]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      setUrl(dept, 'progress/' + part); draw();
    });

    function goal(cur, next, rs) {
      if (!next) return `<section class="card dm-goal"><div><span class="nu-k">Your rank</span><strong>${esc(title(cur))}</strong></div><p>This is the highest rank before Director.</p></section>`;
      const n = nDone(rs);
      return `<section class="card dm-goal"><div><span class="nu-k">Working towards</span><strong>${esc(title(next))}</strong></div>
        ${rs.length ? `<div class="dm-goaln"><b>${n}</b> of ${rs.length} done</div>${bar(n, rs.length)}<p>${n === rs.length ? 'Everything is done. ' : ''}${esc(next.decides)} decides when you move up.</p>`
          : `<p>The Director hasn’t added the requirements for ${esc(next.label)} yet.</p>`}</section>`;
    }
    function ladder() {
      return [...ranks].reverse().map((r) => {
        const R = (D.rules || {})[r.order] || [];
        const tag = r.order === me.order ? '<em>You</em>' : r.order === me.next ? '<em class="nx">Next</em>' : '';
        return `<details class="${r.order === me.order ? 'you' : r.order < me.order ? 'past' : ''}"><summary><span class="dm-dot" aria-hidden="true"></span><span><b>${esc(r.label)}</b>${esc(r.title)}</span>${tag}<i class="dm-chev" aria-hidden="true"></i></summary>
          ${R.length ? `<ul>${R.map((x) => `<li>${esc(x.label)}</li>`).join('')}</ul><p>Decided by: ${esc(r.decides)}</p>` : `<p>${r.order === 1 ? 'Where everyone starts.' : 'No requirements added yet.'}</p>`}</details>`;
      }).join('');
    }
    function drawMe() {
      if (!me) { body.innerHTML = `<div class="card dm-empty"><b>You don’t have a rank in ${esc(dept)} yet</b></div>`; return; }
      const rs = me.rules || [], todo = rs.find((r) => !r.done && !r.soon);
      body.innerHTML = `<div class="dm-two"><div class="dm-col">${goal(rankOf(me.order), rankOf(me.next), rs)}
          ${rs.length ? `<section class="card dv-card"><div class="dp-head"><h2>What You Need</h2></div><ul class="dm-rules">${rs.map((r) => ruleLi(r, { next: r === todo })).join('')}</ul></section>` : ''}</div>
        <div class="dm-col"><section class="card dv-card"><div class="dp-head"><h2>Every Rank</h2></div><div class="dm-ladder">${ladder()}</div></section>
          ${(me.history || []).length ? `<section class="card dv-card"><div class="dp-head"><h2>What You’ve Done</h2></div><ol class="dm-hist">${me.history.map((h) => `<li><time>${esc(day(h.at))}</time><span>${esc(h.text)}</span></li>`).join('')}</ol></section>` : ''}</div></div>`;
    }
    function person(p) {
      const n = nDone(p.rules), all = p.rules.length && n === p.rules.length, nx = rankOf(p.next), on = openP === p.discord_id;
      const sign = p.rules.filter((r) => r.kind === 'signed' && !r.done).length;
      return `<section class="card dm-person"><button type="button" class="dm-ph" data-person="${esc(p.discord_id)}" aria-expanded="${on}">
          ${face({ name: p.name, discordId: p.discord_id, size: 'm' })}<span class="dm-pn"><b>${esc(cleanName(p.name))}</b><span>${esc(rankOf(p.order).label)}${nx ? ` to ${esc(nx.label)}` : ''}</span></span>
          <span class="dm-pp">${p.rules.length ? `<span>${n} of ${p.rules.length} done</span>${bar(n, p.rules.length)}` : `<span>${nx ? 'No requirements yet' : 'Highest rank'}</span>`}</span>
          <span class="dm-flag${all ? ' ready' : ''}">${all ? 'Ready to move up' : sign ? `${sign} to sign off` : ''}</span><i class="dm-chev" aria-hidden="true"></i></button>
        ${on ? `<div class="dm-pb">${p.rules.length ? `<ul class="dm-rules">${p.rules.map((r) => ruleLi(r, { sign: true })).join('')}</ul>` : ''}<p class="error" role="alert" hidden></p>
          ${all ? `<a class="nu-b pri" href="#directors/${depId(dept)}/roster">Change rank on Roster</a>` : ''}</div>` : ''}</section>`;
    }
    function drawTeam() {
      const share = (p) => (p.rules.length ? nDone(p.rules) / p.rules.length : -1);
      const T = [...D.team].sort((a, b) => share(b) - share(a));
      if (!T.length) { body.innerHTML = '<div class="card dm-empty"><b>Nobody to show yet</b><span>Members below Director appear here.</span></div>'; return; }
      body.innerHTML = `<div class="dm-team">${T.map(person).join('')}</div>`;
      body.querySelectorAll('[data-person]').forEach((b) => b.onclick = () => {
        const id = b.dataset.person; openP = openP === id ? null : id; drawTeam();
        body.querySelector(`[data-person="${id}"]`)?.focus();
      });
      body.querySelectorAll('[data-sign]').forEach((b) => b.onclick = async () => {
        const p = D.team.find((x) => x.discord_id === openP), r = p.rules.find((x) => x.id === b.dataset.sign);
        b.disabled = true;
        try { Object.assign(r, await rpc('progress_sign', { p_department: dept, p_person: p.discord_id, p_rule: r.id, p_on: true })); drawTeam(); }
        catch (e) { b.disabled = false; const er = body.querySelector('.dm-pb .error'); er.textContent = e.message; er.hidden = false; }
      });
    }
    function drawRules(msg) {
      const rs = D.rules[ruleRank] || [];
      body.innerHTML = `<div class="dm-chips" role="group" aria-label="Rank">${ranks.filter((r) => r.order > 1).map((r) => `<button type="button" class="chip${r.order === ruleRank ? ' on' : ''}" data-rr="${r.order}" aria-pressed="${r.order === ruleRank}">${esc(r.label)}</button>`).join('')}</div>
        <section class="card dv-card"><div class="dp-head"><h2>To Reach ${esc(title(rankOf(ruleRank)))}</h2></div>
          ${rs.length ? `<ul class="dm-edit">${rs.map((r, i) => `<li><div><b>${esc(r.label)}</b>${r.label === KINDS[r.kind] ? '' : `<span>${esc(KINDS[r.kind])}</span>`}</div><button type="button" class="linkish danger" data-del="${i}" aria-label="Remove ${esc(r.label)}">Remove</button></li>`).join('')}</ul>` : '<p class="muted small">No requirements yet.</p>'}
          <form class="dm-form"><label class="f"><span>Type</span><select name="kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
            <label class="f grow"><span>Requirement</span><input name="label" maxlength="120" required autocomplete="off" placeholder="e.g. Pass the Year 1 course"></label>
            <label class="f num" hidden><span>How many</span><input name="need" type="number" min="1" max="999" value="3"></label>
            <button type="submit" class="nu-b pri">Add</button></form>
          ${msg ? `<p class="small error" role="alert">${esc(msg)}</p>` : ''}</section>`;
      const save = async (next) => {
        try { D.rules[ruleRank] = await rpc('progress_rules_save', { p_department: dept, p_rank: ruleRank, p_rules: next }); drawRules(); } catch (e) { drawRules(e.message); }
      };
      body.querySelectorAll('[data-rr]').forEach((b) => b.onclick = () => { ruleRank = +b.dataset.rr; drawRules(); });
      body.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => save(rs.filter((_, i) => i !== +b.dataset.del)));
      const f = body.querySelector('form'), num = f.querySelector('.num');
      f.elements.kind.onchange = () => { num.hidden = !COUNTED.includes(f.elements.kind.value); };
      f.onsubmit = (e) => {
        e.preventDefault();
        const label = f.elements.label.value.trim();
        if (label) save([...rs, { id: 'r' + Date.now(), kind: f.elements.kind.value, label, need: num.hidden ? 1 : Number(f.elements.need.value) || 1 }]);
      };
    }
    const draw = () => (part === 'team' ? drawTeam() : part === 'rules' ? drawRules() : drawMe());
    draw();
  }

  // ===================================================================== Guides
  // The Chart's own normal ranges (chart.js VITALS): change both together.
  const VITALS = [['Heart rate', '60 to 100', 'bpm'], ['Blood pressure (top)', '90 to 120', 'mmHg'], ['Blood pressure (bottom)', '60 to 80', 'mmHg'],
    ['Temperature', '97 to 99.5', '°F'], ['Oxygen', '95 to 100', '%'], ['Breathing rate', '12 to 20', 'a minute'], ['Pain', '0 to 3', 'of 10']];
  const SECTIONS = ['How To', 'Example Patients'];
  // "Name: what to do" shows the name in bold.
  const step = (t) => { const i = t.indexOf(': '); return i > 0 && i < 40 ? `<b>${esc(t.slice(0, i))}.</b> ${esc(t.slice(i + 2))}` : esc(t); };

  async function guides(pane, dept) {
    let D, docs = [];
    pane.innerHTML = loading;
    try {
      const lib = crLibLoad().then(() => { docs = crLib.filter((l) => l.kind !== 'course' && [depId(dept), 'general'].includes(l.dept)); }, () => {});
      [D] = await Promise.all([rpc('dept_guides', { p_department: dept }), lib]);
    } catch (e) { return failed(pane, e.message, () => guides(pane, dept)); }
    if (!pane.isConnected) return;
    const scope = (D && D.scope) || [], edit = runs(dept), mine = dvMyRank(dept);
    let list = (D && D.guides) || [], q = '', rank = (scope.find((s) => mine && s.order === mine.rank_order) || scope[0] || {}).order;
    const openG = new Set();
    pane.innerHTML = `<div class="dm-head"><h2>Guides</h2>${edit ? '<button type="button" class="nu-b" data-new>Add a guide</button>' : ''}</div>
      ${search('Search guides')}<div class="dm-ed"></div><div class="dm-body"></div>`;
    const body = pane.querySelector('.dm-body'), ed = pane.querySelector('.dm-ed');
    const hit = (...t) => !q || t.flat().join(' ').toLowerCase().includes(q);
    const card = (h, inner) => `<section class="card dv-card"><div class="dp-head"><h2>${h}</h2></div>${inner}</section>`;

    const guideHtml = (g) => `<details data-g="${esc(g.id)}"${q || openG.has(String(g.id)) ? ' open' : ''}><summary><span><b>${esc(g.title)}</b>${g.sub ? `<span>${esc(g.sub)}</span>` : ''}</span><i class="dm-chev" aria-hidden="true"></i></summary>
        <div class="dm-gb"><ol>${(g.steps || []).map((t) => `<li>${step(t)}</li>`).join('')}</ol>${g.avoid ? `<p class="dm-avoid"><b>Common mistake</b>${esc(g.avoid)}</p>` : ''}
          ${edit ? `<button type="button" class="linkish" data-edit="${esc(g.id)}">Edit</button>` : ''}</div></details>`;
    const ul = (xs) => `<ul class="dm-ul">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

    function draw() {
      const gs = list.filter((g) => hit(g.title, g.sub || '', g.steps || [], g.avoid || '')), ds = docs.filter((d) => hit(d.title, d.code));
      const vs = CLINICAL.includes(dept) ? VITALS.filter((v) => hit(v[0], 'normal vitals')) : [];
      const s = scope.find((x) => x.order === rank), showScope = s && hit('what each rank can do', s.alone, s.ask, s.title);
      const left = SECTIONS.map((sec) => { const x = gs.filter((g) => g.section === sec); return x.length ? card(sec, `<div class="dm-gs">${x.map(guideHtml).join('')}</div>`) : ''; }).join('')
        + (ds.length ? card('Documents', `<div class="dm-docs">${ds.map((d) => `<button type="button" data-doc="${esc(d.key)}"><span class="dm-dico" style="--icon:${iconUrl('book')}" aria-hidden="true"></span><span><b>${esc(d.title)}</b>${d.code ? `<span>${esc(d.code)}</span>` : ''}</span></button>`).join('')}</div>`) : '');
      const right = (showScope ? card('What Each Rank Can Do', `<div class="dm-sel"><select aria-label="Rank">${scope.map((x) => `<option value="${x.order}"${x.order === rank ? ' selected' : ''}>${esc(x.label)} · ${esc(x.title)}${mine && mine.rank_order === x.order ? ' (you)' : ''}</option>`).join('')}</select></div>
          <h3 class="dm-can ok">On your own</h3>${ul(s.alone)}<h3 class="dm-can ask">Ask a senior first</h3>${ul(s.ask)}`) : '')
        + (vs.length ? card('Normal Vitals', `<table class="dm-vt"><tbody>${vs.map((v) => `<tr><th scope="row">${v[0]}</th><td><b>${v[1]}</b> ${v[2]}</td></tr>`).join('')}</tbody></table>`) : '');
      if (!left && !right) {
        body.innerHTML = q ? '<div class="card dm-empty"><b>No guides match</b><span>Try a different word.</span></div>'
          : `<div class="card dm-empty"><b>No guides yet</b>${edit ? '<span>Add the steps your team looks up most.</span>' : ''}</div>`;
        return;
      }
      body.innerHTML = `<div class="dm-two${left && right ? '' : ' one'}">${left ? `<div class="dm-col">${left}</div>` : ''}${right ? `<div class="dm-col">${right}</div>` : ''}</div>`;
      const sel = body.querySelector('.dm-sel select');
      if (sel) sel.onchange = () => { rank = +sel.value; draw(); body.querySelector('.dm-sel select').focus(); };
      body.querySelectorAll('details[data-g]').forEach((d) => d.ontoggle = () => { if (q) return; if (d.open) openG.add(d.dataset.g); else openG.delete(d.dataset.g); });
      body.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => form(list.find((g) => String(g.id) === b.dataset.edit)));
      body.querySelectorAll('[data-doc]').forEach((b) => b.onclick = () => {
        const d = docs.find((x) => x.key === b.dataset.doc);
        if (d.mime === 'application/pdf') crReader({ title: d.title, slides_path: d.slides_path, doc_path: d.path }, 'doc', () => {});
        else crSigned(d.path).then((u) => window.open(u, '_blank', 'noopener'));
      });
    }
    function form(g) {
      const cur = g || { section: SECTIONS[0], steps: [] };
      ed.innerHTML = `<form class="card dv-card dm-gform"><div class="dp-head"><h2>${g ? 'Edit Guide' : 'New Guide'}</h2></div>
        <div class="dm-g2"><label class="f"><span>Title</span><input name="title" maxlength="80" required value="${esc(cur.title || '')}" autocomplete="off"></label>
          <label class="f"><span>Section</span><select name="section">${SECTIONS.map((s) => `<option${s === cur.section ? ' selected' : ''}>${s}</option>`).join('')}</select></label></div>
        <label class="f"><span>Steps, one on each line</span><textarea name="steps" rows="6" required>${esc((cur.steps || []).join('\n'))}</textarea></label>
        <label class="f"><span>Common mistake (optional)</span><input name="avoid" maxlength="200" value="${esc(cur.avoid || '')}" autocomplete="off"></label>
        <p class="error" role="alert" hidden></p>
        <div class="dv-fbtns">${g ? '<button type="button" class="linkish danger" data-gdel>Delete guide</button>' : ''}<button type="button" class="nu-b" data-gx>Cancel</button><button type="submit" class="nu-b pri">Save</button></div></form>`;
      const f = ed.querySelector('form'), F = f.elements, er = f.querySelector('.error');
      const close = () => { ed.innerHTML = ''; }, bad = (e) => { er.textContent = e.message; er.hidden = false; };
      f.querySelector('[data-gx]').onclick = close;
      const del = f.querySelector('[data-gdel]');
      if (del) del.onclick = async () => {
        if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Press again to delete'; return; }
        try { await rpc('dept_guide_delete', { p_id: g.id }); list = list.filter((x) => x !== g); close(); draw(); } catch (e) { bad(e); }
      };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const p = { ...(g ? { id: g.id, sub: g.sub } : {}), title: F.title.value.trim(), section: F.section.value, steps: F.steps.value.split('\n').map((x) => x.trim()).filter(Boolean), avoid: F.avoid.value.trim() };
        try { const r = await rpc('dept_guide_save', { p_department: dept, p }); list = g ? list.map((x) => (x === g ? r : x)) : [...list, r]; openG.add(String(r.id)); close(); draw(); } catch (x) { bad(x); }
      };
      ed.scrollIntoView({ block: 'nearest' }); F.title.focus();
    }
    pane.querySelector('.dm-q').oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
    const nb = pane.querySelector('[data-new]');
    if (nb) nb.onclick = () => form(null);
    draw();
  }

  const inside = (dept) => inMyDept(dept) || dvLeader(dept);
  window.DEPT_TABS.push(
    { id: 'my-charts', label: 'My Charts', icon: 'heart-pulse', show: (dept) => CLINICAL.includes(dept) && inMyDept(dept), render: charts },
    { id: 'progress', label: 'My Progress', labelFor: (dept) => (leads(dept) ? 'Progress' : 'My Progress'), icon: 'bar-chart', show: inside, render: progress },
    { id: 'guides', label: 'Guides', icon: 'book', show: inside, render: guides });
})();
