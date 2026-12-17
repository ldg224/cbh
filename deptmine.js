// My Charts, My Progress and Guides: three department tabs (dept.js DEPT_TABS hook). Database: migration 0126.
//   My Charts    the person's own closed cases in any department, with private stars. Seniors check everyone's on Chart
//                History (rank permission chart.history_view). The record shown is Chart History's (window.chartRecord).
//   My Progress  what the next rank needs. Finishing it never changes a rank: people decide. Ranks with progress.sign see
//                the team below them and sign requirements off; progress.manage sets the requirements.
//   Guides       Library (documents, notes, what each rank can do, normal vitals) and Questions (the department's forum, how-tos,
//                example patients). guides.manage edits the guides and notes; forum.manage looks after the questions. The bot
//                posts each new question in the department's chat, linked to #directors/<dept>/guides/questions/<id>.
// Which ranks can do what is set in Ranks & Permissions; the database checks every call.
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
  const signs = (dept) => hasPerm('progress.sign', dept);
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
    const rows = (D && D.rows) || [], m = { ...(D || {}), ...((D && D.month) || {}) };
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
      }).join('') + (Number(m.total) > rows.length ? `<p class="ph-end">Your latest ${rows.length} of ${Number(m.total)} patients, and any you starred.</p>` : '');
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
  // A rule: { id, kind, label, need, course_id, have, done, done_at, by, sign, soon, private }. `sign`: a senior ticks it;
  // the website counts the rest. `private`: warnings, for a reader who can't see Records (left out of the count).
  const KINDS = { course: 'Pass a course', patients: 'Patients treated', shifts: 'Shifts worked', weeks: 'Weeks at this rank', clear: 'No active warnings', signed: 'Signed off by a senior' };
  const COUNTED = ['patients', 'shifts', 'weeks', 'signed'];
  const known = (rs) => rs.filter((r) => !r.private);
  const nDone = (rs) => rs.filter((r) => r.done).length;
  const bar = (a, b) => `<div class="dv-bar dept" role="img" aria-label="${a} of ${b}"><i style="width:${b ? Math.round((Math.min(a, b) / b) * 100) : 0}%"></i></div>`;
  function ruleState(r, o) {
    const undo = o.sign && r.sign && r.have ? `<button type="button" class="linkish" data-undo="${esc(r.id)}">Undo</button>` : '';
    if (r.private) return '<span>Ask Administration</span>';
    if (r.done) return `<span>Done${r.done_at ? ' ' + esc(day(r.done_at)) : ''}${r.by ? `<small>by ${esc(r.by)}</small>` : ''}</span>${undo}`;
    if (o.sign && r.sign) return `${r.need > 1 ? `<span>${Number(r.have || 0)} of ${Number(r.need)}</span>` : ''}<button type="button" class="nu-b" data-sign="${esc(r.id)}">Sign off${r.need > 1 ? ' one' : ''}</button>${undo}`;   // counted ones are signed one at a time
    if (r.soon) return '<span>Not open yet</span>';
    if (r.need > 1) return `<span>${Number(r.have || 0)} of ${Number(r.need)}</span>`;
    if (o.next && r.course_id) return `<a class="nu-b pri" href="${o.next}">Open course</a>`;
    return `<span>${r.sign ? 'Needs sign-off' : r.kind === 'clear' ? 'You have a warning' : 'To do'}</span>`;
  }
  const ruleLi = (r, o = {}) => `<li class="dm-rule${r.done ? ' done' : ''}${o.next ? ' next' : ''}"><span class="dm-tick" aria-hidden="true"></span>
      <div><b>${esc(r.label)}</b>${r.sub ? `<span>${esc(r.sub)}</span>` : ''}${!r.done && r.need > 1 ? bar(r.have || 0, r.need) : ''}</div>
      <div class="dm-state">${ruleState(r, o)}</div></li>`;

  async function progress(pane, dept, sub) {
    let D;
    pane.innerHTML = loading;
    try { D = await rpc('dept_progress', { p_department: dept }); } catch (e) { return failed(pane, e.message, () => progress(pane, dept, sub)); }
    if (!pane.isConnected) return;
    const me = D.me, ranks = D.ranks || [], lead = signs(dept) && D.team, manage = hasPerm('progress.manage', dept) && D.can?.manage;
    const rankOf = (o) => ranks.find((r) => r.order === o), title = (r) => (r ? r.label + (r.title ? ' · ' + r.title : '') : '');
    const who = (r) => (r && r.decides) || `The ${dept} Director`;
    const parts = [...(me && me.next ? [['me', 'Me']] : []), ...(lead ? [['team', 'Team']] : []), ...(manage ? [['rules', 'Requirements']] : [])];
    if (!parts.length) parts.push(['me', 'Me']);
    let part = parts.some((p) => p[0] === sub) ? sub : parts[0][0], openP = null, ruleRank = ranks.length > 1 ? ranks[1].order : null;
    const first = ranks.length ? ranks[0].order : null;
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
        ${rs.length ? `<div class="dm-goaln"><b>${n}</b> of ${rs.length} done</div>${bar(n, rs.length)}<p>${n === rs.length ? 'You’ve done everything on the list. ' : ''}Finishing the list doesn’t guarantee a move up. Decided by: ${esc(who(next))}.</p>`
          : `<p>The Director hasn’t added the requirements for ${esc(next.label)} yet.</p>`}</section>`;
    }
    function ladder() {
      return [...ranks].reverse().map((r) => {
        const R = (D.rules || {})[r.order] || [];
        const tag = r.order === me.order ? '<em>You</em>' : r.order === me.next ? '<em class="nx">Next</em>' : '';
        return `<details class="${r.order === me.order ? 'you' : r.order < me.order ? 'past' : ''}"><summary><span class="dm-dot" aria-hidden="true"></span><span><b>${esc(r.label)}</b>${esc(r.title || '')}</span>${tag}<i class="dm-chev" aria-hidden="true"></i></summary>
          ${R.length ? `<ul>${R.map((x) => `<li>${esc(x.label)}</li>`).join('')}</ul><p>Decided by: ${esc(who(r))}</p>` : `<p>${r.order === first ? 'Where everyone starts.' : 'No requirements added yet.'}</p>`}</details>`;
      }).join('');
    }
    function drawMe() {
      if (!me) { body.innerHTML = `<div class="card dm-empty"><b>You don’t have a rank in ${esc(dept)} yet</b></div>`; return; }
      const rs = me.rules || [], todo = rs.find((r) => !r.done && !r.soon);
      body.innerHTML = `<div class="dm-two"><div class="dm-col">${goal(rankOf(me.order), rankOf(me.next), rs)}
          ${rs.length ? `<section class="card dv-card"><div class="dp-head"><h2>What You Need</h2></div><ul class="dm-rules">${rs.map((r) => ruleLi(r, { next: r === todo && `#directors/${depId(dept)}/courses` })).join('')}</ul></section>` : ''}</div>
        <div class="dm-col"><section class="card dv-card"><div class="dp-head"><h2>Every Rank</h2></div><div class="dm-ladder">${ladder()}</div></section>
          ${(me.history || []).length ? `<section class="card dv-card"><div class="dp-head"><h2>What You’ve Done</h2></div><ol class="dm-hist">${me.history.map((h) => `<li><time>${esc(day(h.at))}</time><span>${esc(h.text)}</span></li>`).join('')}</ol></section>` : ''}</div></div>`;
    }
    function person(p) {
      const K = known(p.rules), n = nDone(K), all = K.length && n === K.length, nx = rankOf(p.next), on = openP === p.discord_id;
      const sign = p.rules.filter((r) => r.sign && !r.done).length;
      return `<section class="card dm-person"><button type="button" class="dm-ph" data-person="${esc(p.discord_id)}" aria-expanded="${on}">
          ${face({ name: p.name, discordId: p.discord_id, avatarUrl: p.avatar_url || '', size: 'm' })}<span class="dm-pn"><b>${esc(cleanName(p.name))}</b><span>${esc(rankOf(p.order).label)}${nx ? ` to ${esc(nx.label)}` : ''}</span></span>
          <span class="dm-pp">${p.rules.length ? `<span>${n} of ${K.length} done</span>${bar(n, K.length)}` : `<span>${nx ? 'No requirements yet' : 'Highest rank'}</span>`}</span>
          <span class="dm-flag${all ? ' ready' : ''}">${all ? 'All done' : sign ? `${sign} to sign off` : ''}</span><i class="dm-chev" aria-hidden="true"></i></button>
        ${on ? `<div class="dm-pb">${p.rules.length ? `<ul class="dm-rules">${p.rules.map((r) => ruleLi(r, { sign: true })).join('')}</ul>` : ''}<p class="error" role="alert" hidden></p>
          ${all ? `<p class="dm-note">Nobody moves up automatically. Decided by: ${esc(who(nx))}.</p>${hasPerm('members.edit', dept) ? `<a class="nu-b" href="#directors/${depId(dept)}/roster">Open Roster</a>` : ''}` : ''}</div>` : ''}</section>`;
    }
    function drawTeam() {
      const share = (p) => { const K = known(p.rules); return K.length ? nDone(K) / K.length : -1; };
      const T = [...D.team].sort((a, b) => share(b) - share(a));
      if (!T.length) { body.innerHTML = '<div class="card dm-empty"><b>Nobody to show yet</b><span>Members below your rank appear here.</span></div>'; return; }
      body.innerHTML = `<div class="dm-team">${T.map(person).join('')}</div>`;
      body.querySelectorAll('[data-person]').forEach((b) => b.onclick = () => {
        const id = b.dataset.person; openP = openP === id ? null : id; drawTeam();
        body.querySelector(`[data-person="${id}"]`)?.focus();
      });
      body.querySelectorAll('[data-sign], [data-undo]').forEach((b) => b.onclick = async () => {
        const id = b.dataset.sign || b.dataset.undo, p = D.team.find((x) => x.discord_id === openP), i = p.rules.findIndex((x) => x.id === id);
        b.disabled = true;
        try { p.rules[i] = await rpc('progress_sign', { p_department: dept, p_person: p.discord_id, p_rule: id, p_on: !!b.dataset.sign }); drawTeam(); }
        catch (e) { b.disabled = false; const er = body.querySelector('.dm-pb .error'); er.textContent = e.message; er.hidden = false; }
      });
    }
    function drawRules(msg) {
      const rs = D.rules[ruleRank] || [], R = rankOf(ruleRank), cs = D.courses || [];
      body.innerHTML = `<div class="dm-chips" role="group" aria-label="Rank">${ranks.filter((r) => r.order !== first).map((r) => `<button type="button" class="chip${r.order === ruleRank ? ' on' : ''}" data-rr="${r.order}" aria-pressed="${r.order === ruleRank}">${esc(r.label)}</button>`).join('')}</div>
        <section class="card dv-card"><div class="dp-head"><h2>To Reach ${esc(title(R))}</h2></div>
          ${rs.length ? `<ul class="dm-edit">${rs.map((r, i) => `<li><div><b>${esc(r.label)}</b>${r.label === KINDS[r.kind] ? '' : `<span>${esc(KINDS[r.kind])}${r.need > 1 ? ` · ${Number(r.need)}` : ''}${r.kind === 'course' && !r.course_id ? ' · not open yet' : ''}</span>`}</div><button type="button" class="linkish danger" data-del="${i}" aria-label="Remove ${esc(r.label)}">Remove</button></li>`).join('')}</ul>` : '<p class="muted small">No requirements yet.</p>'}
          <form class="dm-form"><label class="f"><span>Type</span><select name="kind">${Object.entries(KINDS).map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select></label>
            <label class="f course"><span>Course</span><select name="course">${cs.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('')}<option value="">A course that isn’t open yet</option></select></label>
            <label class="f grow"><span>Requirement</span><input name="label" maxlength="120" required autocomplete="off" placeholder="e.g. Pass the Year 1 course"></label>
            <label class="f num" hidden><span>How many</span><input name="need" type="number" min="1" max="999" value="3"></label>
            <button type="submit" class="nu-b pri">Add</button></form>
          <form class="dm-form dm-dec"><label class="f grow"><span>Who decides when someone moves up</span><input name="decides" maxlength="120" autocomplete="off" value="${esc(R.decides || '')}" placeholder="The ${esc(dept)} Director"></label>
            <button type="submit" class="nu-b">Save</button></form>
          ${msg ? `<p class="small error" role="alert">${esc(msg)}</p>` : ''}</section>`;
      const save = async (next, decides = R.decides || '') => {
        try { D.rules[ruleRank] = await rpc('progress_rules_save', { p_department: dept, p_rank: ruleRank, p_rules: next, p_decides: decides }); R.decides = decides; drawRules(); } catch (e) { drawRules(e.message); }
      };
      body.querySelectorAll('[data-rr]').forEach((b) => b.onclick = () => { ruleRank = +b.dataset.rr; drawRules(); });
      body.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => save(rs.filter((_, i) => i !== +b.dataset.del)));
      const f = body.querySelector('form'), num = f.querySelector('.num'), course = f.querySelector('.course'), E = f.elements;
      // The requirement's words are filled in for you until you type your own.
      let typed = false;
      const fill = () => {
        const k = E.kind.value; num.hidden = !COUNTED.includes(k); course.hidden = k !== 'course';
        if (!typed) E.label.value = k === 'course' ? (E.course.value ? 'Pass ' + E.course.selectedOptions[0].textContent : '') : k === 'clear' ? KINDS.clear : '';
      };
      E.label.oninput = () => { typed = !!E.label.value; };
      E.kind.onchange = fill; E.course.onchange = fill; fill();
      body.querySelector('.dm-dec').onsubmit = (e) => { e.preventDefault(); save(rs, e.target.elements.decides.value.trim()); };
      f.onsubmit = (e) => {
        e.preventDefault();
        const label = E.label.value.trim();
        if (label) save([...rs, { id: 'r' + Date.now(), kind: E.kind.value, label, need: num.hidden ? 1 : Number(E.need.value) || 1, course_id: E.kind.value === 'course' ? E.course.value : '' }]);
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

  // ---------- one question ----------
  const face2 = (x) => face({ name: x.author_name, discordId: x.author_id, avatarUrl: x.avatar_url || '', size: 's' });
  async function question(pane, dept, id, back) {
    let Q;
    pane.innerHTML = loading;
    const home = '<button type="button" class="linkish dm-back">‹ Questions</button>', wire = () => { pane.querySelector('.dm-back').onclick = back; };
    try { Q = await rpc('forum_question', { p_id: id }); } catch (e) {
      pane.innerHTML = `${home}<div class="card dm-empty"><b>This question didn’t open</b><span>${esc(e.message)}</span></div>`; wire(); return;
    }
    if (!pane.isConnected) return;
    const again = () => question(pane, dept, id, back), n = Q.answers.length;
    const by = (x, rank) => `<div class="dm-by">${face2(x)}<span><b>${esc(x.author_name)}</b><span class="dm-when">${rank ? esc(rank) + ' · ' : ''}${esc(dvAgo(x.created_at))}${x.edited ? ' · edited' : ''}</span></span></div>`;
    const acts = (x, best) => { const a = [best, x.can_edit && '<button type="button" class="linkish" data-ed>Edit</button>', x.can_delete && '<button type="button" class="linkish danger" data-rm>Delete</button>'].filter(Boolean); return a.length ? `<div class="dm-acts">${a.join('')}</div>` : ''; };
    pane.innerHTML = `${home}<section class="card dv-card dm-question" data-a=""><h2>${esc(Q.title)}</h2>${by(Q)}${Q.body ? `<p class="dm-text">${esc(Q.body)}</p>` : ''}${acts(Q)}</section>
      <h3 class="dm-ah">${n ? `${n} ${n === 1 ? 'Answer' : 'Answers'}` : 'No Answers Yet'}</h3>
      <div class="dm-answers">${Q.answers.map((a) => { const best = a.id === Q.best_id; return `<article class="card dv-card${best ? ' best' : ''}" data-a="${esc(a.id)}">${best ? '<span class="dm-best">Best Answer</span>' : ''}${by(a, a.rank)}<p class="dm-text">${esc(a.body)}</p>
        ${acts(a, Q.can_best && `<button type="button" class="linkish" data-best="${best ? '' : esc(a.id)}">${best ? 'Remove best answer' : 'Mark as best answer'}</button>`)}</article>`; }).join('')}</div>
      <form class="card dv-card dm-gform dm-reply"><label class="f"><span>Your answer</span><textarea name="body" rows="4" maxlength="2000" required></textarea></label>
        <p class="error" role="alert" hidden></p><div class="dv-fbtns"><button type="submit" class="nu-b pri">Post answer</button></div></form>`;
    wire(); loadFaces(pane);
    const er = pane.querySelector('.dm-reply .error'), bad = (e, box = er) => { box.textContent = e.message; box.hidden = false; };
    // One press at a time: a second one would post the answer twice.
    const once = async (b, fn, box) => { b.disabled = true; try { await fn(); } catch (e) { bad(e, box); b.disabled = false; } };
    const rf = pane.querySelector('.dm-reply');
    rf.onsubmit = (e) => { e.preventDefault(); const t = rf.elements.body.value.trim(); if (t) once(rf.querySelector('[type=submit]'), async () => { await rpc('forum_answer', { p_question: Q.id, p_id: null, p_body: t }); await again(); }); };
    pane.querySelectorAll('[data-best]').forEach((b) => b.onclick = () => once(b, async () => { await rpc('forum_best', { p_question: Q.id, p_answer: Number(b.dataset.best) || null }); await again(); }));
    pane.querySelectorAll('[data-rm]').forEach((b) => b.onclick = () => {
      if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Press again to delete'; return; }
      const a = Number(b.closest('[data-a]').dataset.a) || null;
      once(b, async () => { await rpc('forum_delete', { p_question: Q.id, p_answer: a }); if (a) await again(); else back(); });
    });
    pane.querySelectorAll('[data-ed]').forEach((b) => b.onclick = () => {
      const box = b.closest('[data-a]'), a = Q.answers.find((x) => String(x.id) === box.dataset.a);
      if (!a) return askForm(box, dept, Q, again, again);
      box.innerHTML = `<form class="dm-gform"><label class="f"><span>Your answer</span><textarea name="body" rows="4" maxlength="2000" required>${esc(a.body)}</textarea></label><p class="error" role="alert" hidden></p>
        <div class="dv-fbtns"><button type="button" class="nu-b" data-gx>Cancel</button><button type="submit" class="nu-b pri">Save</button></div></form>`;
      const f = box.querySelector('form'); f.querySelector('[data-gx]').onclick = again; f.elements.body.focus();
      f.onsubmit = (e) => { e.preventDefault(); const t = f.elements.body.value.trim(); if (t) once(f.querySelector('[type=submit]'), async () => { await rpc('forum_answer', { p_question: Q.id, p_id: a.id, p_body: t }); await again(); }, f.querySelector('.error')); };
    });
  }
  // Ask, or edit your own question (q). done(id) runs once it's saved.
  function askForm(box, dept, q, done, cancel) {
    box.innerHTML = `<form class="${q ? '' : 'card dv-card '}dm-gform"><div class="dp-head"><h2>${q ? 'Edit Question' : 'Ask a Question'}</h2></div>
      <label class="f"><span>Question</span><input name="title" maxlength="120" required autocomplete="off" value="${esc(q ? q.title : '')}"></label>
      <label class="f"><span>Details (optional)</span><textarea name="body" rows="4" maxlength="2000">${esc(q ? q.body : '')}</textarea></label>
      <p class="error" role="alert" hidden></p>
      <div class="dv-fbtns"><button type="button" class="nu-b" data-gx>Cancel</button><button type="submit" class="nu-b pri">${q ? 'Save' : 'Post question'}</button></div></form>`;
    const f = box.querySelector('form'), er = f.querySelector('.error'), go = f.querySelector('[type=submit]');
    f.querySelector('[data-gx]').onclick = cancel;
    f.onsubmit = async (e) => {
      e.preventDefault(); go.disabled = true;
      try { done(await rpc('forum_ask', { p_department: dept, p_id: q ? q.id : null, p_title: f.elements.title.value, p_body: f.elements.body.value })); } catch (x) { er.textContent = x.message; er.hidden = false; go.disabled = false; }
    };
    box.scrollIntoView({ block: 'nearest' }); f.elements.title.focus();
  }

  async function guides(pane, dept, sub) {
    let [part, qid] = String(sub || '').split('/');
    part = part === 'questions' ? part : 'library';
    const openQ = (id) => { setUrl(dept, 'guides/questions/' + id); return question(pane, dept, Number(id), () => { setUrl(dept, 'guides/questions'); guides(pane, dept, 'questions'); }); };
    if (part === 'questions' && /^\d{1,15}$/.test(qid || '')) return openQ(qid);
    let D, docs = [], asks = [];
    pane.innerHTML = loading;
    try {
      const lib = crLibLoad().then(() => { docs = crLib.filter((l) => l.kind !== 'course' && [depId(dept), 'general'].includes(l.dept)); }, () => {});
      [D, asks] = await Promise.all([rpc('dept_guides', { p_department: dept }), rpc('forum_list', { p_department: dept }), lib]);
    } catch (e) { return failed(pane, e.message, () => guides(pane, dept, sub)); }
    if (!pane.isConnected) return;
    asks = asks || [];
    const scope = (D && D.scope) || [], edit = hasPerm('guides.manage', dept), mine = dvMyRank(dept);
    let list = (D && D.guides) || [], q = '', rank = (scope.find((s) => mine && s.order === mine.rank_order) || scope[0] || {}).order;
    const openG = new Set();
    pane.innerHTML = `<div class="dm-head"><h2>Guides</h2>${seg([['library', 'Library'], ['questions', 'Questions']], part)}</div>
      <div class="dm-tools">${search('Search')}<span class="dm-btns"></span></div><div class="dm-ed"></div><div class="dm-body"></div>`;
    const body = pane.querySelector('.dm-body'), ed = pane.querySelector('.dm-ed');
    const hit = (...t) => !q || t.flat().join(' ').toLowerCase().includes(q);
    const card = (h, inner) => `<section class="card dv-card"><div class="dp-head"><h2>${h}</h2></div>${inner}</section>`;

    // A question in the list.
    const askRow = (x) => `<button type="button" data-ask="${esc(x.id)}"><span><b>${esc(x.title)}</b><span>${esc(x.author_name)} · ${esc(dvAgo(x.created_at))}</span></span><span class="ph-o ${x.answered ? 'ok' : x.answers ? 'info' : 'muted'}">${x.answered ? 'Answered' : x.answers ? `${Number(x.answers)} ${x.answers === 1 ? 'answer' : 'answers'}` : 'No answers yet'}</span></button>`;
    const guideHtml = (g) => `<details data-g="${esc(g.id)}"${q || openG.has(String(g.id)) ? ' open' : ''}><summary><span><b>${esc(g.title)}</b>${g.sub ? `<span>${esc(g.sub)}</span>` : ''}</span><i class="dm-chev" aria-hidden="true"></i></summary>
        <div class="dm-gb">${g.section === 'Notes' ? (g.steps || []).map((t) => `<p>${step(t)}</p>`).join('') : `<ol>${(g.steps || []).map((t) => `<li>${step(t)}</li>`).join('')}</ol>`}${g.avoid ? `<p class="dm-avoid"><b>Common mistake</b>${esc(g.avoid)}</p>` : ''}
          ${edit ? `<button type="button" class="linkish" data-edit="${esc(g.id)}">Edit</button>` : ''}</div></details>`;
    const ul = (xs) => `<ul class="dm-ul">${xs.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;

    function draw() {
      const lib = part === 'library';
      const gs = list.filter((g) => hit(g.title, g.sub || '', g.steps || [], g.avoid || '')), ds = lib ? docs.filter((d) => hit(d.title, d.code)) : [];
      const vs = lib && CLINICAL.includes(dept) ? VITALS.filter((v) => hit(v[0], 'normal vitals')) : [];
      const s = scope.find((x) => x.order === rank), filled = scope.some((x) => x.alone.length || x.ask.length);
      const showScope = lib && s && (filled || (edit && !q)) && hit('what each rank can do', s.alone, s.ask, s.title || '');
      const part2 = (sec) => { const x = gs.filter((g) => g.section === sec); return x.length ? card(sec, `<div class="dm-gs">${x.map(guideHtml).join('')}</div>`) : ''; };
      const qs = asks.filter((x) => hit(x.title, x.body || ''));
      const left = (lib ? '' : qs.length || !q ? card('Question Forum', qs.length ? `<div class="dm-asks">${qs.map(askRow).join('')}</div>` : '<p class="muted small">No questions yet. Be the first to ask.</p>') : '')
        + (ds.length ? card('Documents', `<div class="dm-docs">${ds.map((d) => `<button type="button" data-doc="${esc(d.key)}"><span class="dm-dico" style="--icon:${iconUrl('book')}" aria-hidden="true"></span><span><b>${esc(d.title)}</b>${d.code ? `<span>${esc(d.code)}</span>` : ''}</span></button>`).join('')}</div>`) : '') + (lib ? part2('Notes') : '');
      const right = (lib ? '' : SECTIONS.map(part2).join('')) + (showScope ? card('What Each Rank Can Do', `<div class="dm-sel"><select aria-label="Rank">${scope.map((x) => `<option value="${x.order}"${x.order === rank ? ' selected' : ''}>${esc(x.label)}${x.title ? ' · ' + esc(x.title) : ''}${mine && mine.rank_order === x.order ? ' (you)' : ''}</option>`).join('')}</select></div>
          ${s.alone.length ? `<h3 class="dm-can ok">On your own</h3>${ul(s.alone)}` : ''}${s.ask.length ? `<h3 class="dm-can ask">Ask a senior first</h3>${ul(s.ask)}` : ''}${s.alone.length || s.ask.length ? '' : '<p class="muted small">Nothing added for this rank yet.</p>'}${edit ? '<button type="button" class="linkish dm-sedit">Edit</button>' : ''}`) : '')
        + (vs.length ? card('Normal Vitals', `<table class="dm-vt"><tbody>${vs.map((v) => `<tr><th scope="row">${v[0]}</th><td><b>${v[1]}</b> ${v[2]}</td></tr>`).join('')}</tbody></table>`) : '');
      if (!left && !right) {
        body.innerHTML = q ? '<div class="card dm-empty"><b>Nothing matches</b><span>Try a different word.</span></div>' : '<div class="card dm-empty"><b>Nothing in the library yet</b></div>';
        return;
      }
      body.innerHTML = `<div class="dm-two${left && right ? '' : ' one'}">${left ? `<div class="dm-col">${left}</div>` : ''}${right ? `<div class="dm-col">${right}</div>` : ''}</div>`;
      const sel = body.querySelector('.dm-sel select');
      if (sel) sel.onchange = () => { rank = +sel.value; draw(); body.querySelector('.dm-sel select').focus(); };
      const se = body.querySelector('.dm-sedit'); if (se) se.onclick = () => scopeForm(s);
      body.querySelectorAll('details[data-g]').forEach((d) => d.ontoggle = () => { if (q) return; if (d.open) openG.add(d.dataset.g); else openG.delete(d.dataset.g); });
      body.querySelectorAll('[data-edit]').forEach((b) => b.onclick = () => form(list.find((g) => String(g.id) === b.dataset.edit)));
      body.querySelectorAll('[data-ask]').forEach((b) => b.onclick = () => openQ(b.dataset.ask));
      body.querySelectorAll('[data-doc]').forEach((b) => b.onclick = () => {
        const d = docs.find((x) => x.key === b.dataset.doc);
        if (d.mime === 'application/pdf') crReader({ title: d.title, slides_path: d.slides_path, doc_path: d.path }, 'doc', () => {});
        else crSigned(d.path).then((u) => window.open(u, '_blank', 'noopener'));
      });
    }
    function scopeForm(s) {
      ed.innerHTML = `<form class="card dv-card dm-gform"><div class="dp-head"><h2>What ${esc(s.label)} Can Do</h2></div>
        <label class="f"><span>On their own, one on each line</span><textarea name="alone" rows="5">${esc(s.alone.join('\n'))}</textarea></label>
        <label class="f"><span>Needs a senior first, one on each line</span><textarea name="ask" rows="5">${esc(s.ask.join('\n'))}</textarea></label>
        <p class="error" role="alert" hidden></p>
        <div class="dv-fbtns"><button type="button" class="nu-b" data-gx>Cancel</button><button type="submit" class="nu-b pri">Save</button></div></form>`;
      const f = ed.querySelector('form'), er = f.querySelector('.error'), lines = (k) => f.elements[k].value.split('\n').map((x) => x.trim()).filter(Boolean);
      f.querySelector('[data-gx]').onclick = () => { ed.innerHTML = ''; };
      f.onsubmit = async (e) => {
        e.preventDefault();
        const alone = lines('alone'), ask = lines('ask');
        try { await rpc('dept_scope_save', { p_department: dept, p_rank: s.order, p_alone: alone, p_ask: ask }); Object.assign(s, { alone, ask }); ed.innerHTML = ''; draw(); } catch (x) { er.textContent = x.message; er.hidden = false; }
      };
      ed.scrollIntoView({ block: 'nearest' }); f.elements.alone.focus();
    }
    function form(g) {
      const note = g ? g.section === 'Notes' : part === 'library', cur = g || { section: note ? 'Notes' : SECTIONS[0], steps: [] };
      ed.innerHTML = `<form class="card dv-card dm-gform"><div class="dp-head"><h2>${g ? 'Edit' : 'New'} ${note ? 'Note' : 'Guide'}</h2></div>
        <div class="${note ? '' : 'dm-g2'}"><label class="f"><span>Title</span><input name="title" maxlength="80" required value="${esc(cur.title || '')}" autocomplete="off"></label>
          ${note ? '' : `<label class="f"><span>Section</span><select name="section">${SECTIONS.map((s) => `<option${s === cur.section ? ' selected' : ''}>${s}</option>`).join('')}</select></label>`}</div>
        <label class="f"><span>${note ? 'Note' : 'Steps, one on each line'}</span><textarea name="steps" rows="6" required>${esc((cur.steps || []).join('\n'))}</textarea></label>
        ${note ? '' : `<label class="f"><span>Common mistake (optional)</span><input name="avoid" maxlength="200" value="${esc(cur.avoid || '')}" autocomplete="off"></label>`}
        <p class="error" role="alert" hidden></p>
        <div class="dv-fbtns">${g ? `<button type="button" class="linkish danger" data-gdel>Delete ${note ? 'note' : 'guide'}</button>` : ''}<button type="button" class="nu-b" data-gx>Cancel</button><button type="submit" class="nu-b pri">Save</button></div></form>`;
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
        const p = { ...(g ? { id: g.id, sub: g.sub } : {}), title: F.title.value.trim(), section: note ? 'Notes' : F.section.value, steps: F.steps.value.split('\n').map((x) => x.trim()).filter(Boolean), avoid: note ? '' : F.avoid.value.trim() };
        try { const r = await rpc('dept_guide_save', { p_department: dept, p }); list = g ? list.map((x) => (x === g ? r : x)) : [...list, r]; openG.add(String(r.id)); close(); draw(); } catch (x) { bad(x); }
      };
      ed.scrollIntoView({ block: 'nearest' }); F.title.focus();
    }
    pane.querySelector('.dm-q').oninput = (e) => { q = e.target.value.trim().toLowerCase(); draw(); };
    const btns = () => {
      const lib = part === 'library', box = pane.querySelector('.dm-btns');
      box.innerHTML = (edit ? `<button type="button" class="nu-b" data-new>${lib ? 'Add a note' : 'Add a guide'}</button>` : '') + (lib ? '' : '<button type="button" class="nu-b pri" data-askq>Ask a question</button>');
      const nb = box.querySelector('[data-new]'), aq = box.querySelector('[data-askq]');
      if (nb) nb.onclick = () => form(null);
      if (aq) aq.onclick = () => askForm(ed, dept, null, openQ, () => { ed.innerHTML = ''; });
    };
    pane.querySelectorAll('[data-part]').forEach((b) => b.onclick = () => {
      part = b.dataset.part; ed.innerHTML = '';
      pane.querySelectorAll('[data-part]').forEach((x) => x.setAttribute('aria-pressed', x === b));
      setUrl(dept, 'guides/' + part); btns(); draw();
    });
    btns(); draw();
  }

  const inside = (dept) => inMyDept(dept) || dvLeader(dept);
  window.DEPT_TABS.push(
    { id: 'my-charts', label: 'My Charts', icon: 'heart-pulse', show: (dept) => CLINICAL.includes(dept) && inMyDept(dept), render: charts },
    { id: 'progress', label: 'My Progress', labelFor: (dept) => (signs(dept) ? 'Progress' : 'My Progress'), icon: 'bar-chart', show: inside, render: progress },
    { id: 'guides', label: 'Guides', icon: 'book', show: inside, render: guides });
})();
