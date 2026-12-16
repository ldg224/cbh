// Banner Builder (Administration > Banner Builder; 16 Dec 2026, the user: their banner asset pack built into the site, "so I
// can build my own and change the text"). The art is the approved pack's blank banner (assets/banner) and never changes; only
// the title does. Sizes and positions are the pack's, on a 1640 x 664 canvas drawn at double size. Nothing is saved until the
// banner is downloaded or added to an announcement (announce.js).
const BN = { text: '', art: null };   // the text is kept while you look at other pages
const BN_W = 1640, BN_H = 664, BN_X = 735, BN_MAX = 835, BN_SIZE = 104, BN_LINES = 3;
const BN_ASC = 0.968, BN_DESC = 0.251;   // Montserrat's own line metrics
const BN_BLACK = '"CBH Banner Black"', BN_SEMI = '"CBH Banner SemiBold"';

// The background and both fonts, loaded once, the first time the page opens. A failed load can be tried again.
function bnAssets() {
  const img = new Image(); img.src = 'assets/banner/banner-blank.png';
  const font = async (name, file) => { const f = new FontFace(name, `url(assets/banner/${file})`); await f.load(); document.fonts.add(f); };
  return BN.art ||= Promise.all([img.decode(), font('CBH Banner Black', 'Montserrat-Black.woff'), font('CBH Banner SemiBold', 'Montserrat-SemiBold.woff')])
    .then(() => img).catch((e) => { BN.art = null; throw e; });
}
// Letter by letter, so spacing matches in every browser (Safari has no canvas letterSpacing). Kerning is kept.
function bnText(c, s, x, y, gap) {
  const ch = [...s];
  ch.forEach((l, i) => c.fillText(l, x + c.measureText(ch.slice(0, i + 1).join('')).width - c.measureText(l).width + i * gap, y));
}
const bnClean = (s) => s.replace(/[\p{Emoji_Presentation}\uFE0F\u200D]/gu, '').toUpperCase().split(/\r?\n/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
// Lines as typed. Typed on one line, it's split where the title comes out biggest (fewest lines, then most even, on a tie).
function bnLayout(c, text) {
  c.font = `${BN_SIZE}px ${BN_BLACK}`;
  const width = (l) => c.measureText(l).width + [...l].length * 0.012 * BN_SIZE;
  const fit = (ls) => { const w = Math.max(...ls.map(width)); return { lines: ls, w, size: Math.min(BN_SIZE, Math.floor(BN_SIZE * BN_MAX / w)) }; };
  const typed = bnClean(text);
  if (typed.length !== 1) return typed.length ? fit(typed) : null;
  const words = typed[0].split(' '), n = words.length, part = (a, b) => words.slice(a, b).join(' '), all = [[part(0)]];
  for (let i = 1; i < n; i++) { all.push([part(0, i), part(i)]); for (let j = i + 1; j < n; j++) all.push([part(0, i), part(i, j), part(j)]); }
  return all.map(fit).sort((a, b) => b.size - a.size || a.lines.length - b.lines.length || a.w - b.w)[0];
}
function bnDraw(canvas, art, text) {
  const c = canvas.getContext('2d'), t = bnLayout(c, text), { lines, size } = t || { lines: ['YOUR TITLE'], size: BN_SIZE };
  c.setTransform(1, 0, 0, 1, 0, 0); c.drawImage(art, 0, 0, canvas.width, canvas.height);
  c.setTransform(canvas.width / BN_W, 0, 0, canvas.height / BN_H, 0, 0);
  const lh = size * 1.04, sub = 25, top = (BN_H - lines.length * lh - 30 - sub * (BN_ASC + BN_DESC)) / 2;
  c.font = `${size}px ${BN_BLACK}`; c.fillStyle = t ? '#FFFFFF' : 'rgba(255, 255, 255, .4)';
  lines.forEach((l, i) => bnText(c, l, BN_X, top + i * lh + lh / 2 + (BN_ASC - BN_DESC) / 2 * size, 0.012 * size));
  c.font = `${sub}px ${BN_SEMI}`; c.fillStyle = '#B9F5EF';
  bnText(c, 'CAREBEYOND HOSPITAL', BN_X, top + lines.length * lh + 30 + BN_ASC * sub, 7.5);
  return t;
}

async function renderBanner(body) {
  const $b = (s) => body.querySelector(s), open = AN.cur;   // an announcement being written
  body.innerHTML = `<div class="card bn">
    <canvas class="bn-art" width="${BN_W * 2}" height="${BN_H * 2}" role="img" aria-label="Banner preview"></canvas>
    <form class="bn-form" autocomplete="off">
      <label class="f"><span>Title</span><textarea name="title" rows="3" maxlength="60" placeholder="Staff Announcement" aria-describedby="bn-msg">${esc(BN.text)}</textarea></label>
      <div class="bn-act"><p id="bn-msg" class="bn-msg" role="status"></p>
        <button type="button" class="ghost" data-bn="use" disabled>${open ? 'Add to your announcement' : 'Use in an announcement'}</button>
        <button type="button" class="refresh" data-bn="save" disabled>Download</button></div>
    </form></div>`;
  const canvas = $b('canvas'), buttons = body.querySelectorAll('[data-bn]');
  const say = (m, bad) => { const e = $b('#bn-msg'); if (e) { e.textContent = m || ''; e.classList.toggle('bad', !!bad); } };
  let art, busy = false;
  const draw = () => {
    if (!art) return;
    const over = bnClean(BN.text).length > BN_LINES, t = over ? null : bnDraw(canvas, art, BN.text);
    if (!over) canvas.setAttribute('aria-label', t ? `Banner preview: ${t.lines.join(' ')}, CareBeyond Hospital` : 'Banner preview');
    buttons.forEach((b) => { b.disabled = busy || !t; });
    say(over ? 'Three lines at most.' : t && t.size < 60 ? 'Fewer words will make the title bigger.' : '', over);
  };
  body.oninput = (ev) => { if (ev.target.name === 'title') { BN.text = ev.target.value; draw(); } };
  body.onchange = null;
  body.onsubmit = (ev) => ev.preventDefault();
  body.onclick = async (ev) => {
    const b = ev.target.closest('[data-bn]');
    if (!b || busy) return;
    busy = true; buttons.forEach((x) => { x.disabled = true; });
    if (b.dataset.bn === 'use') say('Adding…');
    const typed = BN.text, lines = bnLayout(canvas.getContext('2d'), typed).lines;
    const name = lines.join(' ').toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'banner';
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/png'));
    if (!blob) { busy = false; draw(); return say('That didn’t work. Try again.', true); }
    if (b.dataset.bn === 'save') {
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `cbh-${name}.png`;
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      busy = false; return draw();
    }
    const { path, error } = await anUpload(new File([blob], `${name}.png`, { type: 'image/png' }));
    busy = false;
    if (!body.isConnected || !$b('.bn')) return;
    if (error) { draw(); return say(error, true); }
    const ann = AN.cur || (AN.cur = { ...anBlank(), title: typed.replace(/\s+/g, ' ').trim() });
    ann.image_path = path; ann.localImage = URL.createObjectURL(blob); AN.dirty = true;
    location.hash = adminHref('announce');
  };
  try { art = await bnAssets(); } catch { return say('The banner didn’t load. Check your connection and open this page again.', true); }
  if ($b('canvas') === canvas) draw();
}
LIVE.banner = renderBanner;
