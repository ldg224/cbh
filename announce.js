// Announcements (Administration > Announcements; 15 Dec 2026, the user: post in #announcements "without it looking
// cluttered and messy"). Write on the left, see the exact Discord post on the right. Templates, drafts, and posts already
// in Discord can be changed or deleted. Data: announce_list / announce_save / announce_delete (0119); the bot does the
// Discord side (cogs/announcements.py). Banner images go in the public "announcements" storage bucket.
const AN_COLOURS = [[3068870, 'Teal'], [3834576, 'Blue'], [6967254, 'Violet'], [16755200, 'Amber'], [16727422, 'Pink'], [12856107, 'Red']];
const AN_PINGS = [['none', 'Nobody'], ['news', '@News Ping'], ['events', '@Events Ping'], ['session', '@Session Ping'], ['everyone', '@everyone']];
const AN_TEMPLATES = [
  ['Update', { title: 'Hospital Update', body: 'One or two sentences on what’s changing and why.', colour: 3068870,
    sections: [{ name: 'What’s New', text: '- First change\n- Second change', inline: false }, { name: 'What You Need to Do', text: 'Nothing, or the one thing people should do.', inline: false }] }],
  ['Event', { title: 'Event Name', body: 'What it is, in a sentence or two.', colour: 6967254, ping: 'events',
    sections: [{ name: 'When', text: 'Saturday, 7:00 pm (Sydney)', inline: true }, { name: 'Where', text: 'Maple Hospital', inline: true }, { name: 'How to Join', text: 'Open CBH and use the join code.', inline: false }] }],
  ['Recruitment', { title: 'Applications Are Open', body: 'Which team is recruiting, and who it would suit.', colour: 3834576,
    sections: [{ name: 'What You’ll Do', text: '- First thing\n- Second thing', inline: false }, { name: 'Requirements', text: '- First requirement\n- Second requirement', inline: false }],
    buttons: [{ label: 'Apply', url: 'https://ldg224.github.io/cbh/#apply' }] }],
  ['Rule Change', { title: 'Policy Change', body: 'Which rule is changing, and from when.', colour: 16755200,
    sections: [{ name: 'Before', text: 'The old rule.', inline: false }, { name: 'Now', text: 'The new rule.', inline: false }] }],
];
const AN_URL = (p) => `${CBH_CONFIG.supabaseUrl}/storage/v1/object/public/announcements/${p}`;
const anBlank = () => ({ id: null, status: 'draft', channel_id: '1464024405020770547', title: '', body: '', colour: 3068870, image_path: null, sections: [], buttons: [], ping: 'none', logo: true, signed: true });
const AN = { cur: null, dirty: false, me: '', channels: [], items: [] };   // kept while you look at other pages
const anCopy = (a) => ({ ...anBlank(), ...JSON.parse(JSON.stringify(a)) });
const anHex = (n) => '#' + Number(n).toString(16).padStart(6, '0');
const anTidy = (s) => String(s || '').replace(/\r/g, '').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
const anLink = (u) => /^https:\/\/[^\s/]+\.\S+$/.test(u || '');

// Discord's formatting, for the preview. Everything is escaped first, so typed HTML is only ever text.
function anInline(s) {
  const code = [];
  return s.replace(/`([^`\n]+)`/g, (_, c) => { code.push(c); return `\u0001${code.length - 1}\u0001`; })
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/~~(.+?)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w/])__(.+?)__(?!\w)/g, '$1<u>$2</u>').replace(/\*([^*\n]+)\*/g, '<em>$1</em>')
    .replace(/\u0001(\d+)\u0001/g, (_, i) => `<code>${code[i]}</code>`);
}
function anMark(text) {
  let out = '', list = false;
  for (const l of esc(anTidy(text)).split('\n')) {
    const li = l.match(/^\s*[-*] (.+)/), h = l.match(/^(#{1,3}) (.+)/), q = l.match(/^&gt; (.+)/), sm = l.match(/^-# (.+)/);
    if (list && !li) { out += '</ul>'; list = false; }
    if (li) { if (!list) { out += '<ul>'; list = true; } out += `<li>${anInline(li[1])}</li>`; }
    else if (h) out += `<div class="an-h${h[1].length}">${anInline(h[2])}</div>`;
    else if (q) out += `<blockquote>${anInline(q[1])}</blockquote>`;
    else if (sm) out += `<div class="an-sub">${anInline(sm[1])}</div>`;
    else out += l ? `<div>${anInline(l)}</div>` : '<div class="an-gap"></div>';
  }
  return out + (list ? '</ul>' : '');
}

function anPreview(a) {
  const ping = AN_PINGS.find(([k]) => k === a.ping), secs = a.sections.filter((s) => s.name.trim() || s.text.trim()), btns = a.buttons.filter((b) => b.label.trim());
  const img = a.localImage || (a.image_path ? AN_URL(a.image_path) : '');
  return `<div class="an-msg"><img class="an-av" src="assets/icon-192.png" alt="">
    <div class="an-main"><div class="an-who"><strong>CareBeyond Helper</strong><span class="an-app">APP</span><span class="an-time">Today</span></div>
    ${a.ping !== 'none' ? `<span class="an-ping">${esc(ping[1])}</span>` : ''}
    <div class="an-embed" style="--c:${anHex(a.colour)}"><div class="an-grid">
      <div class="an-text"><div class="an-title">${a.title.trim() ? anInline(esc(a.title.trim())) : '<span class="an-ph">Title</span>'}</div>
        <div class="an-desc">${a.body.trim() ? anMark(a.body) : secs.length ? '' : '<span class="an-ph">Your text</span>'}</div>
        ${secs.length ? `<div class="an-fields">${secs.map((s) => `<div class="an-field${s.inline ? ' in' : ''}"><strong>${anInline(esc(s.name))}</strong><div>${anMark(s.text)}</div></div>`).join('')}</div>` : ''}</div>
      ${a.logo ? '<img class="an-thumb" src="assets/icon-512.png" alt="">' : ''}</div>
      ${img ? `<img class="an-img" src="${esc(img)}" alt="">` : ''}
      ${a.signed ? `<div class="an-foot">${esc(a.author_name || AN.me)} · CareBeyond Hospital</div>` : ''}</div>
    ${btns.length ? `<div class="an-btns">${btns.map((b) => `<span class="an-btn">${esc(b.label)}<i>↗</i></span>`).join('')}</div>` : ''}</div></div>`;
}

// What makes a post look messy, said quietly under the preview.
function anHints(a) {
  const h = [], all = [a.title, a.body, ...a.sections.map((s) => s.text)].join('\n');
  if (a.body.length > 700) h.push('Long text. Moving part of it into a section makes it easier to read.');
  if (/[A-Z]{4,}(\s+[A-Z]{2,}){4,}/.test(all)) h.push('A lot of capitals. Bold stands out more.');
  if ((all.match(/\p{Extended_Pictographic}/gu) || []).length > 5) h.push('A lot of emoji. One or two is plenty.');
  if (/@(everyone|here)\b/.test(all)) h.push('Typing @everyone in the text won’t ping anyone. Use Ping instead.');
  return h;
}
// the templates' stand-in wording, so it can't be posted by mistake
const AN_SAMPLE = /^(Event Name|One or two sentences on what’s changing and why\.|Nothing, or the one thing people should do\.|What it is, in a sentence or two\.|Which (team is recruiting, and who it would suit|rule is changing, and from when)\.|The (old|new) rule\.|- (First|Second) (change|thing|requirement))$/m;
function anProblem(a) {
  if (!a.title.trim()) return 'Add a title.';
  if ([a.title, a.body, ...a.sections.map((x) => x.text)].some((t) => AN_SAMPLE.test(t.trim()))) return 'Some of the template’s example text is still there.';
  const s = a.sections.filter((x) => x.name.trim() || x.text.trim());
  if (!a.body.trim() && !s.length) return 'Add some text.';
  if (s.some((x) => !x.name.trim() || !x.text.trim())) return 'Every section needs a heading and some text.';
  const b = a.buttons.filter((x) => x.label.trim() || x.url.trim());
  if (b.some((x) => !x.label.trim() || !anLink(x.url.trim()))) return 'Every button needs a name and a link that starts with https://';
  return '';
}

// Puts an image in the bucket: { path } or { error } to show. The Banner Builder (banner.js) uses it too.
async function anUpload(file) {
  const ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif' }[file.type];
  if (!ext) return { error: 'Use a PNG, JPG, WebP or GIF.' };
  if (file.size > 8 * 1048576) return { error: 'That image is over 8 MB.' };
  const path = `${crypto.randomUUID()}.${ext}`;
  const { error } = await sb.storage.from('announcements').upload(path, file, { contentType: file.type, upsert: false });
  return error ? { error: 'That didn’t upload. Try again.' } : { path };
}

async function renderAnnounce(body) {
  let timer = null;
  const $b = (s) => body.querySelector(s);
  const chan = (id) => '#' + (AN.channels.find((c) => c.id === id)?.name || 'channel');
  const load = async () => {
    const { data, error } = await sb.rpc('announce_list');
    if (error) return error;
    Object.assign(AN, { items: data.items, channels: data.channels, me: data.me || '' });
    return null;
  };
  body.innerHTML = '<p class="muted">Loading announcements…</p>';
  const err = await load();
  if (err) { body.innerHTML = ''; return liveError(body, err); }

  // ----- the list -----
  function state(a) {
    if (a.status === 'draft') return ['Draft', ''];
    if (a.post_error) return [a.discord_message_id ? 'Problem' : 'Not posted', 'bad'];
    if (a.post_dirty) return [a.discord_message_id ? 'Updating' : 'Posting', 'wait'];
    return ['Posted', 'ok'];
  }
  function list(note) {
    AN.cur = null; AN.dirty = false;
    const row = (a) => {
      const [t, c] = state(a);
      return `<button type="button" class="an-row" data-open="${a.id}"><i style="background:${anHex(a.colour)}"></i>
      <span class="an-rt"><strong>${esc(a.title || 'Untitled')}</strong><small>${esc(chan(a.channel_id))} · ${esc(cleanName(a.author_name))} · ${esc(when(a.posted_at || a.updated_at))}${a.post_error ? ` · ${esc(a.post_error)}` : ''}</small></span><span class="an-st ${c}">${t}</span></button>`;
    };
    const drafts = AN.items.filter((a) => a.status === 'draft'), posted = AN.items.filter((a) => a.status === 'posted');
    body.innerHTML = `${note ? `<p class="an-note" role="status">${esc(note)}</p>` : ''}
      <div class="card an-new"><strong>New Announcement</strong><div class="an-tpls"><button type="button" class="refresh" data-tpl="-1">Blank</button>${AN_TEMPLATES.map(([n], i) => `<button type="button" class="ghost" data-tpl="${i}">${n}</button>`).join('')}</div></div>
      ${drafts.length ? `<h2>Drafts</h2><div class="card an-list">${drafts.map(row).join('')}</div>` : ''}
      <h2>Posted</h2><div class="card an-list">${posted.length ? posted.map(row).join('') : '<p class="muted an-none">Nothing posted yet.</p>'}</div>`;
    clearTimeout(timer);
    // while something is on its way to Discord, keep its status current
    if (posted.some((a) => a.post_dirty && !a.post_error)) timer = setTimeout(async () => { if (body.isConnected && !AN.cur && !(await load()) && !AN.cur && body.isConnected) list(); }, 4000);
  }
  const open = (a) => { AN.cur = anCopy(a); AN.dirty = false; editor(); window.scrollTo(0, 0); };

  // ----- the editor -----
  function editor() {
    const a = AN.cur, live = a.status === 'posted';
    const opt = (v, l, on) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
    const tools = [['b', 'Bold', '<b>B</b>'], ['i', 'Italic', '<i>I</i>'], ['l', 'Bullet list', '•'], ['a', 'Link', 'Link']];
    body.innerHTML = `<div class="an-ed">
      <form class="card an-form" autocomplete="off">
        <button type="button" class="linkish an-back" data-a="back">‹ All announcements</button>
        <div class="f-row"><label class="f"><span>Channel</span><select data-k="channel_id"${live ? ' disabled' : ''}>${AN.channels.map((c) => opt(c.id, '#' + c.name, c.id === a.channel_id)).join('')}</select></label>
          <label class="f"><span>Ping</span><select data-k="ping"${live ? ' disabled' : ''}>${AN_PINGS.map(([k, l]) => opt(k, l, k === a.ping)).join('')}</select></label></div>
        <label class="f"><span>Title</span><input data-k="title" maxlength="200" value="${esc(a.title)}"></label>
        <div class="f"><span class="an-lab"><label for="an-body">Text</label><span class="an-tools">${tools.map(([k, n, t]) => `<button type="button" data-fmt="${k}" aria-label="${n}" title="${n}">${t}</button>`).join('')}</span></span>
          <textarea id="an-body" data-k="body" rows="7" maxlength="3500">${esc(a.body)}</textarea></div>
        <div class="f"><span>Colour</span><div class="an-cols" role="group" aria-label="Colour">${AN_COLOURS.map(([n, l]) => `<button type="button" aria-pressed="${n === a.colour}" aria-label="${l}" title="${l}" data-col="${n}" style="background:${anHex(n)}"></button>`).join('')}</div></div>
        <div class="f"><span>Sections</span>${a.sections.map((s, i) => `<div class="an-sec"><input data-s="${i}" data-sk="name" maxlength="100" placeholder="Heading" aria-label="Section ${i + 1} heading" value="${esc(s.name)}">
            <textarea data-s="${i}" data-sk="text" rows="3" maxlength="1000" placeholder="Text" aria-label="Section ${i + 1} text">${esc(s.text)}</textarea>
            <div class="an-secb"><label class="an-chk"><input type="checkbox" data-s="${i}" data-sk="inline"${s.inline ? ' checked' : ''}> Side by side</label><span>${i ? `<button type="button" class="linkish" data-up="${i}">Move up</button>` : ''}<button type="button" class="linkish" data-sdel="${i}">Remove</button></span></div></div>`).join('')}
          ${a.sections.length < 6 ? '<button type="button" class="ghost an-add" data-a="addsec">Add section</button>' : ''}</div>
        <div class="f"><span>Buttons</span>${a.buttons.map((b, i) => `<div class="an-bt"><input data-b="${i}" data-bk="label" maxlength="60" placeholder="Name" aria-label="Button ${i + 1} name" value="${esc(b.label)}"><input data-b="${i}" data-bk="url" type="url" maxlength="500" placeholder="https://" aria-label="Button ${i + 1} link" value="${esc(b.url)}"><button type="button" class="linkish" data-bdel="${i}">Remove</button></div>`).join('')}
          ${a.buttons.length < 3 ? '<button type="button" class="ghost an-add" data-a="addbtn">Add button</button>' : ''}</div>
        <div class="f"><span>Banner Image</span><div class="an-imgs"><label class="ghost an-file"><input type="file" accept="image/png,image/jpeg,image/webp,image/gif">${a.image_path ? 'Change image' : 'Add image'}</label><button type="button" class="ghost an-add" data-a="banner">Make a banner</button>${a.image_path ? '<button type="button" class="linkish" data-a="noimg">Remove</button>' : ''}<span class="muted" id="an-up" role="status"></span></div></div>
        <div class="an-sw"><label class="an-chk"><input type="checkbox" data-k="logo"${a.logo ? ' checked' : ''}> CareBeyond logo</label><label class="an-chk"><input type="checkbox" data-k="signed"${a.signed ? ' checked' : ''}> Signed with your name</label></div>
      </form>
      <div class="an-side"><div class="an-prev" id="an-prev" role="region" aria-label="Preview" tabindex="0"></div><ul class="an-hints" id="an-hints"></ul>
        <p class="error" id="an-err" role="alert" hidden></p><div class="an-act" id="an-act"></div></div></div>`;
    paint(); actions();
  }
  function paint() {
    $b('#an-prev').innerHTML = anPreview(AN.cur);
    $b('#an-hints').innerHTML = anHints(AN.cur).map((h) => `<li>${esc(h)}</li>`).join('');
  }
  const fail = (m) => { const e = $b('#an-err'); if (e) { e.textContent = m || ''; e.hidden = !m; } };
  const touched = () => { AN.dirty = true; fail(''); if ($b('.an-sure')) actions(); paint(); };
  function actions(ask) {
    const a = AN.cur, live = a.status === 'posted', el = $b('#an-act');
    const ping = a.ping !== 'none' ? ` and ping ${AN_PINGS.find(([k]) => k === a.ping)[1]}` : '';
    const sure = { post: [`Post in ${chan(a.channel_id)}${ping}?`, 'Post', 'refresh'], del: [live ? 'Delete it here and in Discord?' : 'Delete this draft?', 'Delete', 'danger-fill'], leave: ['Leave without saving?', 'Leave', 'danger-fill'] }[ask];
    el.innerHTML = sure ? `<div class="an-sure"><strong>${esc(sure[0])}</strong><span><button type="button" class="ghost" data-a="no">Cancel</button><button type="button" class="${sure[2]}" data-a="yes-${ask}">${sure[1]}</button></span></div>`
      : `${a.id ? '<button type="button" class="linkish an-del" data-a="ask-del">Delete</button>' : ''}${live ? '<button type="button" class="refresh" data-a="save">Save changes</button>' : '<button type="button" class="ghost" data-a="save">Save draft</button><button type="button" class="refresh" data-a="ask-post">Post</button>'}`;
    if (sure) { el.querySelector('[data-a="no"]').focus({ preventScroll: true }); el.scrollIntoView({ block: 'nearest' }); }
  }
  async function save(post) {
    const a = AN.cur, live = a.status === 'posted', bad = post || live ? anProblem(a) : '';
    if (bad) { actions(); return fail(bad); }
    body.querySelectorAll('#an-act button').forEach((b) => { b.disabled = true; });   // one press, one post
    const data = { ...a, title: a.title.trim(), body: anTidy(a.body), sections: a.sections.map((s) => ({ ...s, text: anTidy(s.text) })), localImage: undefined };
    const { data: id, error } = await sb.rpc('announce_save', { p_id: a.id, p_data: data, p_post: !!post });
    if (error) { if (AN.cur === a && body.isConnected) { actions(); fail(error.message); } return; }
    a.id = id;
    if (AN.cur === a) { AN.cur = null; AN.dirty = false; }
    await load();
    if (!body.isConnected || AN.cur) return;
    list(post ? 'Posting in Discord now.' : live ? 'Changes saved. Discord updates in a few seconds.' : 'Draft saved.'); window.scrollTo(0, 0);
  }
  async function upload(file) {
    const say = (m) => { const e = $b('#an-up'); if (e) e.textContent = m; };
    const a = AN.cur;
    say('Uploading…');
    const { path, error } = await anUpload(file);
    if (AN.cur !== a) return;
    if (error) return say(error);
    a.image_path = path; a.localImage = URL.createObjectURL(file); AN.dirty = true;
    if (body.isConnected) editor();
  }
  function format(kind) {
    const t = $b('#an-body'), s = t.selectionStart, e = t.selectionEnd, sel = t.value.slice(s, e);
    const put = (x, from, to) => { t.setRangeText(x, s, e, 'end'); t.focus(); t.setSelectionRange(s + from, s + to); };
    if (kind === 'b') put(`**${sel || 'bold'}**`, 2, 2 + (sel || 'bold').length);
    if (kind === 'i') put(`*${sel || 'italic'}*`, 1, 1 + (sel || 'italic').length);
    if (kind === 'a') { const l = sel || 'link'; put(`[${l}](https://)`, l.length + 3, l.length + 11); }
    if (kind === 'l') { const x = (s && t.value[s - 1] !== '\n' ? '\n' : '') + (sel || 'item').split('\n').map((y) => '- ' + y).join('\n'); put(x, x.length, x.length); }
    AN.cur.body = t.value; touched();
  }

  if (AN.cur) editor(); else list();
  body.oninput = (ev) => {
    const t = ev.target, a = AN.cur, d = t.dataset;
    if (!a || t.type === 'file') return;
    const v = t.type === 'checkbox' ? t.checked : t.value;
    if (d.k) a[d.k] = v; else if (d.s) a.sections[d.s][d.sk] = v; else if (d.b) a.buttons[d.b][d.bk] = v; else return;
    touched();
  };
  body.onchange = (ev) => { if (ev.target.type === 'file' && ev.target.files[0] && AN.cur) upload(ev.target.files[0]); };
  body.onsubmit = (ev) => ev.preventDefault();
  body.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    const d = b.dataset, a = AN.cur, redo = () => { AN.dirty = true; editor(); };
    if (d.tpl) return open(d.tpl === '-1' ? {} : AN_TEMPLATES[d.tpl][1]);
    if (d.open) return open(AN.items.find((x) => String(x.id) === d.open));
    if (d.fmt) return format(d.fmt);
    if (d.col) { a.colour = Number(d.col); body.querySelectorAll('[data-col]').forEach((x) => x.setAttribute('aria-pressed', x === b)); return touched(); }
    if (d.sdel) { a.sections.splice(Number(d.sdel), 1); return redo(); }
    if (d.up) { const i = Number(d.up); a.sections.splice(i - 1, 0, a.sections.splice(i, 1)[0]); return redo(); }
    if (d.bdel) { a.buttons.splice(Number(d.bdel), 1); return redo(); }
    switch (d.a) {
      case 'addsec': a.sections.push({ name: '', text: '', inline: false }); redo(); return $b(`[data-s="${a.sections.length - 1}"]`).focus();
      case 'addbtn': a.buttons.push({ label: '', url: '' }); redo(); return $b(`[data-b="${a.buttons.length - 1}"]`).focus();
      case 'banner': if (!BN.text.trim()) BN.text = a.title.trim().slice(0, 60); location.hash = adminHref('banner'); return;
      case 'noimg': a.image_path = null; a.localImage = null; return redo();
      case 'back': return AN.dirty ? actions('leave') : list();
      case 'yes-leave': return list();
      case 'no': return actions();
      case 'save': return save(false);
      case 'ask-post': { const bad = anProblem(a); fail(bad); return bad ? undefined : actions('post'); }
      case 'yes-post': return save(true);
      case 'ask-del': return actions('del');
      case 'yes-del':
        b.disabled = true;
        return sb.rpc('announce_delete', { p_id: a.id }).then(async ({ error }) => {
          if (error) { actions(); return fail(error.message); }
          await load(); if (body.isConnected) list('Deleted.');
        });
    }
  };
}
LIVE.announce = renderAnnounce;
