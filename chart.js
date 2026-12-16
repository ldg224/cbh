// CBH Chart (Delta, 19 Nov 2026), built from the approved prototype (Plans/CareBeyond/chart/prototype, v24) and
// OPERATIONS.md / FLOW-AUDIT.md. Staff side only: patients use Alpha's #visit pages (visit.js).
// Roles: Reception (front desk), Patient Care as Room / On call / Road, and Supervisor (the floor plan). One next-step
// bar in the record drives every flow; rooms and beds go through one check (bedUsable); alerts by sound, tab title and
// desktop notifications. The back end is Bravo's chart_* RPCs (BACKEND-PLAN.md / CONTRACT.md).
// Who sees the Chart is decided by the DATABASE launch switch (chart_ops.launched, read from chart_poll):
// before launch only owners and Supervise-sessions holders see it (for their test); after launch every staff member.
// CBH_CHART_OFF is only the emergency kill: set chartKill: true in config.js to hide the Chart from everyone.
const LOCAL = /^(localhost|127\.0\.0\.1)$/.test(location.hostname);
window.CBH_CHART_OFF = !!(window.CBH_CONFIG && window.CBH_CONFIG.chartKill === true);
(() => {
  if (window.CBH_CHART_OFF) {
    // Old #chart / #checkin links go Home while it's off. The page is never registered, so search and menus don't list it.
    const home = () => { if (/^#(chart|checkin)(\/|$)/.test(location.hash)) location.replace('#'); };
    home(); window.addEventListener('hashchange', home);
    return;
  }
  // ---------- demo data: replaced by chart_poll in M2 ----------
  const FX = (() => {
    const now = Date.now(), ago = (m) => new Date(now - m * 60000);
    const URGENCY = {
      1: { name: 'Red', label: 'Now', colour: '#D92D20', ink: '#fff', within: 'Straight away', what: 'Life at risk: not breathing, no pulse, heavy bleeding.' },
      2: { name: 'Orange', label: 'Very urgent', colour: '#F57C00', ink: '#fff', within: 'Within 10 min', what: 'Struggling to breathe, chest pain, very bad pain.' },
      3: { name: 'Yellow', label: 'Urgent', colour: '#E3B100', ink: '#0B1E4A', within: 'Within 30 min', what: 'Bad pain, being sick, a broken bone.' },
      4: { name: 'Green', label: 'Standard', colour: '#16A34A', ink: '#fff', within: 'Within 1 hour', what: 'Small injury, mild pain, feeling unwell.' },
      5: { name: 'Blue', label: 'Not urgent', colour: '#2F6FD6', ink: '#fff', within: 'Within 2 hours', what: 'Could wait, or see a doctor another day.' },
    };
    // Symptoms, what was done, orders, results, diagnoses, follow-up and advice are TYPED (owner, 19 Nov 2026), with
    // suggestions learned from what staff typed before; only the lists we define ourselves live here.
    // Normal ranges (adult); units match Maple Hospital's monitors (°F).
    const VITALS = [
      { key: 'hr', name: 'Heart rate', unit: 'bpm', lo: 60, hi: 100, warn: 15, help: 'Beats a minute. On the bedside monitor after the EKG.' },
      { key: 'sys', name: 'Blood pressure (top)', unit: '', lo: 90, hi: 120, warn: 20, help: 'The first number on the Vitals Cart, e.g. 100 of 100/65.' },
      { key: 'dia', name: 'Blood pressure (bottom)', unit: '', lo: 60, hi: 80, warn: 10, help: 'The second number, e.g. 65 of 100/65.' },
      { key: 'temp', name: 'Temperature', unit: '°F', lo: 97, hi: 99.5, warn: 1.5, step: 0.1, help: 'From the thermometer.' },
      { key: 'spo2', name: 'Oxygen', unit: '%', lo: 95, hi: 100, warn: 3, help: 'SpO₂ on the monitor. Below 95 is low.' },
      { key: 'rr', name: 'Breathing rate', unit: '/min', lo: 12, hi: 20, warn: 4, help: 'Breaths a minute, on the monitor.' },
      { key: 'pain', name: 'Pain', unit: '/10', lo: 0, hi: 3, warn: 3, help: '0 is no pain, 10 is the worst. Ask the patient.' },
    ];
    // How a visit ended (OPERATIONS.md §2). Home / follow-up / admitted go to Ready to leave (optional checkout);
    // the others close the case.
    const OUTCOMES = [['home', 'Discharged home', 'Treated and safe to go home.'], ['follow', 'Discharged with follow-up', 'Needs a check-up later.'], ['admit', 'Admitted', 'Staying on a ward.'],
      ['left', 'Left against medical advice', 'Left before treatment was finished.']];   // Deceased is recorded separately ("Record a death")
    // ROOMS: Maple Hospital's main ward, from the owner's map (chart/maps/main-ward.png): 10 rooms, 14 beds. `area` is
    // where the room sits on the floor plan; `ped` = Paediatric Emergency, children only (109 and 110, green on the map). The Emergency and Trauma bays come later:
    // add them here and nothing else needs to change. Checked-in patients sit in WAITING_ROOM until someone takes them.
    const ROOMS = [
      { id: '101', beds: 2, area: 'r101' }, { id: '102', beds: 1, area: 'r102' }, { id: '103', beds: 1, area: 'r103' }, { id: '104', beds: 1, area: 'r104' },
      { id: '105', beds: 2, area: 'r105' }, { id: '106', beds: 2, area: 'r106' }, { id: '107', beds: 2, area: 'r107' }, { id: '108', beds: 1, area: 'r108' },
      { id: '109', beds: 1, area: 'r109', ped: true }, { id: '110', beds: 1, area: 'r110', ped: true },
    ];
    // Every bed as a label: "101 Bed A", "101 Bed B", "102", ...
    const BEDS = ROOMS.flatMap((r) => (r.beds > 1 ? ['A', 'B'].slice(0, r.beds).map((b) => `${r.id} Bed ${b}`) : [r.id]));
    const roomOfBed = (bed) => ROOMS.find((r) => String(bed || '').split(' ')[0] === r.id) || null;
    const isPed = (bed) => !!(roomOfBed(bed) || {}).ped;
    const WAITING_ROOM = 'the Waiting Room';
    // Patient-care departments (the teams a patient can be sent to) and their colours. Supervisors decide which
    // department each room belongs to; these are the defaults. Paediatric Emergency stays children-only.
    // The live department colours (each Director role's badge_color in Supabase `roles`, 19 Nov 2026).
    const CARE_DEPTS = [['Nursing', '#FF3D7E'], ['Medical', '#2F7AF2'], ['Surgical', '#229147'], ['Paramedicine', '#FF5533']];
    // Who holds which bed at the start of the demo (OPERATIONS.md §3: people own beds, up to 2 each).
    const BED_OWNER = { '105 Bed A': 'sam', '106 Bed A': 'ava', '103': 'ava' };
    const ROOM_DEPT = { 101: 'Nursing', 102: 'Nursing', 103: 'Nursing', 104: 'Nursing', 105: 'Medical', 106: 'Medical', 107: 'Medical', 108: 'Medical', 109: 'Nursing', 110: 'Nursing' }   // 109 and 110 are Children only (a room setting);
    const LIMIT = 2;   // the most patients one person can have at once
    // Plain questions the front desk asks to find the colour (the first "yes" sets it).
    const COLOUR_QUESTIONS = [[1, 'Is their life at risk right now? Not breathing, no pulse, heavy bleeding.'], [2, 'Are they struggling to breathe, or in very bad pain or chest pain?'],
      [3, 'Bad pain, being sick, or a broken bone?'], [4, 'A small injury, mild pain, or feeling unwell?'], [5, 'None of these: it could wait.']];
    const STAFF = [
      { id: 'me', name: 'Dr. Turtle', dept: 'Nursing', depts: ['Nursing', 'Medical', 'Paramedicine'], rank: 'Year 1', you: true },
      { id: 'ava', name: 'Ava Patel', dept: 'Nursing', rank: 'Year 5' },
      { id: 'mia', name: 'Dr. Mia Chen', dept: 'Medical', rank: 'Year 3', doctor: true },
      { id: 'kai', name: 'Dr. Kai Lee', dept: 'Surgical', rank: 'Year 4', doctor: true },
      { id: 'sam', name: 'Sam Ortiz', dept: 'Nursing', rank: 'Year 2' },
      { id: 'liam', name: 'Liam Ford', dept: 'Paramedicine', rank: 'Year 2' },
      { id: 'nina', name: 'Nina Ross', dept: 'Administration', rank: 'Team Member' },
    ];
    // stage: checkin (checked in online; the desk still has to confirm them) · queue (Up next) · care (someone has them)
    // · checkout (at the desk to leave) · closed. A handed-back patient is back in the queue but still in their room.
    const P = (o) => ({ vitals: [], did: [], orders: [], diagnosis: null, notes: '', colourLog: [], age: null, ...o });
    const patients = [
      P({ id: 1, name: 'Anna S.', dept: 'Medical', teams: ['Medical', 'Surgical'], roblox: 'annas_rbx', age: 25, symptoms: ['Headache', 'Dizzy', 'Feeling sick'], urgency: 3, stage: 'care', phase: 'in', room: '105 Bed A', nurse: 'sam', doctor: 'mia', called: true,
        source: 'desk', arrived: ago(22), queuedAt: ago(21), takenAt: ago(18), colourConfirmed: true,
        colourLog: [{ to: 3, by: 'desk', at: ago(21) }, { to: 3, by: 'sam', at: ago(17), confirm: true }],
        vitals: [{ at: ago(17), by: 'sam', hr: 106, sys: 100, dia: 65, temp: 99, spo2: 96 }], did: [{ what: 'Thermometer', by: 'sam', at: ago(16) }, { what: 'Heart & lungs', by: 'sam', at: ago(15) }],
        orders: [{ what: 'Blood sample', who: 'Nurse', by: 'mia', at: ago(12), done: ago(8), doneBy: 'sam', result: 'Shows dehydration' }, { what: 'Saline IV (fluids)', who: 'Nurse', by: 'mia', at: ago(4) }],
        notes: 'Played all day, forgot to drink.' }),
      P({ id: 2, name: 'Priya K.', dept: 'Medical', roblox: 'priyak', age: 31, symptoms: ['Injury', 'Pain'], urgency: 4, stage: 'care', phase: 'in', room: '106 Bed A', nurse: 'ava', called: true, source: 'online',
        arrived: ago(14), queuedAt: ago(12), takenAt: ago(9), colourLog: [{ to: 4, by: 'desk', at: ago(12) }] }),
      P({ id: 3, name: 'Zoe R.', dept: 'Nursing', roblox: 'zoer', age: 27, symptoms: ['Fever', 'Cough'], urgency: 5, stage: 'care', phase: 'called', calledAt: ago(1), room: '103', nurse: 'ava', called: false, source: 'online',
        arrived: ago(30), queuedAt: ago(28), takenAt: ago(0.5), colourLog: [{ to: 5, by: 'desk', at: ago(28) }] }),
      P({ id: 4, name: 'Ben T.', dept: 'Nursing', roblox: 'bent', age: 33, symptoms: ['Injury'], urgency: 4, stage: 'queue', room: '102', source: 'desk', arrived: ago(40), queuedAt: ago(6),
        handback: { note: 'Needs an X-ray. I had to log off.', by: 'liam', at: ago(6) }, colourLog: [{ to: 4, by: 'desk', at: ago(39) }] }),
      P({ id: 5, name: 'Leo M.', dept: 'Nursing', teams: ['Nursing', 'Medical'], roblox: 'leo_m22', age: 48, symptoms: ['Chest pain', 'Hard to breathe'], urgency: 2, stage: 'queue', source: 'online', arrived: ago(14), queuedAt: ago(13),
        colourLog: [{ to: 2, by: 'desk', at: ago(13) }] }),
      P({ id: 6, name: 'Noah B.', dept: 'Nursing', roblox: 'noahb', age: 19, symptoms: ['Cough'], urgency: 5, stage: 'queue', source: 'desk', arrived: ago(3), queuedAt: ago(3),
        colourLog: [{ to: 5, by: 'desk', at: ago(3) }] }),
      P({ id: 7, name: 'Omar H.', roblox: 'omar_h', age: 60, symptoms: ['Fainted', 'Dizzy'], urgency: null, said: 'Very bad', stage: 'checkin', source: 'online', arrived: ago(2) }),
      P({ id: 8, name: 'Grace L.', dept: 'Nursing', roblox: 'gracelee', age: 22, symptoms: ['Burn', 'Pain'], urgency: 3, stage: 'closed', discharged: true, closedAt: ago(12), room: null, nurse: 'liam', called: true, source: 'online',
        arrived: ago(55), queuedAt: ago(53), takenAt: ago(45), diagnosis: 'Burn', outcome: 'home', rating: 5, ratedBy: 'patient', log: [{ at: ago(10), t: 'Rated by the patient: 5 of 5' }],
        did: [{ what: 'Clean the wound', by: 'liam', at: ago(40) }, { what: 'Bandage', by: 'liam', at: ago(38) }],
        orders: [{ what: 'Burn cream', who: 'Nurse', by: 'liam', at: ago(39), done: ago(37), doneBy: 'liam' }], colourLog: [{ to: 3, by: 'desk', at: ago(53) }] }),
    ];
    // Fake online check-ins that arrive now and then (each says how bad it feels; the desk sets the colour).
    const ARRIVALS = [
      { name: 'Mila J.', roblox: 'milaj', age: 22, symptoms: ['Burn', 'Pain'], said: 'Quite bad' },
      { name: 'Hugo P.', roblox: 'hugop', age: 60, symptoms: ['Chest pain'], said: 'Very bad' },
      { name: 'Ella W.', roblox: 'ellaw', age: 14, symptoms: ['Allergic reaction'], said: 'Very bad' },
      { name: 'Sami K.', roblox: 'samik', age: 33, symptoms: ['Injury'], said: 'A little' },
      { name: 'Ivy N.', roblox: 'ivyn', age: 27, symptoms: ['Fever', 'Cough'], said: 'Quite bad' },
    ];
    return { URGENCY, VITALS, OUTCOMES, ROOMS, BEDS, roomOfBed, isPed, WAITING_ROOM, LIMIT, COLOUR_QUESTIONS, CARE_DEPTS, ROOM_DEPT, BED_OWNER, STAFF, patients, ARRIVALS, nextSession: 'Fri 20 Nov · 7:00 pm',
      // The permanent server invite and the Maple Hospital custom server (live site: settings.join_code, ROBLOX_PLACE in app.js).
      DISCORD: 'https://discord.gg/xxqTP4shRA', JOIN_CODE: (window.CBH_CONFIG && window.CBH_CONFIG.publicJoinCode) || '', ROBLOX_PLACE: 8704997000 };
  })();

  const D = FX, $ = (s, r = document) => r.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const staff = (id) => D.STAFF.find((x) => x.id === id);
  const nm = (sid) => (staff(sid) || {}).name || (sid === 'tag' ? 'Someone' : String(sid || 'Someone'));
  const first = (id) => { const x = staff(id); if (!x) return id === 'desk' ? 'Front desk' : id === 'tag' ? 'Someone' : String(id || ''); if (x.you) return 'You'; return x.name.startsWith('Dr.') ? x.name.split(' ').slice(0, 2).join(' ') : x.name.split(' ')[0]; };
  const title = (id) => { const x = staff(id); if (!x) return ''; return x.doctor || isOrdDept(x.dept) ? first(id) : `${x.dept === 'Paramedicine' ? 'Paramedic' : 'Nurse'} ${x.you ? 'Turtle' : first(id)}`; };
  const mins = (d) => Math.max(0, Math.round((Date.now() - new Date(d)) / 60000));
  const ago = (d) => { const m = mins(d); return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
  const clock = (d) => new Date(d).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const load = (k, d) => { try { const v = localStorage.getItem('cbh.chart.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem('cbh.chart.' + k, JSON.stringify(v)); } catch { /* fine */ } };
  const U = (n) => D.URGENCY[n];
  const WITHIN = { 1: 0, 2: 10, 3: 30, 4: 60, 5: 120 };   // minutes before someone waiting should be re-checked

  const S = {
    deskBy: null, sec: 'desk', deskTab: 'queue', open: null, tab: 'chart', right: load('right', null),
    draft: { name: '', roblox: '', age: '', symptoms: [], urgency: null, teams: [] }, npOpen: false, confirmFor: null, recheckFor: null,
    handbackFor: null, endShift: false, checkout: {}, vdraft: {}, outcome: null, arrivals: 0,
    ph: [{ s: 'board' }], phone: false, pid: null, pdraft: { name: '', symptoms: [], said: null }, cdept: {},
    // OPERATIONS.md (Alpha, 19 Nov 2026): everyone picks a Chart role. reception | room | oncall | road | super
    // Demo: who you are. Default = a normal nurse (Nursing only, no Supervise sessions).
    myDepts: [], canSuper: false, canPick: [], onShift: true, queueIds: [], staffStatus: {}, staffReq: {}, offer: null, pickSel: null,
    session: true, role: null, rdept: null, ready: false, readyAt: null, readyGone: false, lastAct: Date.now(),
    superOther: false, recOpen: true, online: true, fast: false,
    roomDept: {}, roomCfg: {}, bedOwner: {}, staffRole: {}, staffReady: {},
    reqs: [], codes: [], incoming: [], reqMenu: false, rq: null, rqMode: 'down', pick: false, npc: null, inc: null, incDone: false,
    lv: {}, dth: {}, skipVit: {}, rqf: {}, finishAsk: null, forceAsk: false, mvBed: null, placeFor: null, deathFor: null,
    face: null, roleAsk: null, roomPanel: null, who: null, pendRoom: null, sendFor: null, endSess: false,
  };
  const minsAgo = (m) => new Date(Date.now() - m * 60000);
  // The demo data's shapes stay (colours, vitals ranges, outcomes); the people, rooms and patients come from the server.
  D.patients = []; D.ROOMS = []; D.BEDS = []; D.STAFF = [{ id: 'me', name: 'You', dept: '', depts: [], you: true }];
  // A bed's room comes from the server (BED_ROOM, so ER beds can carry proper names with spaces); the first word is the fallback.
  D.roomOfBed = (bed) => { const id = BED_ROOM[bed] || String(bed || '').split(' ')[0]; return D.ROOMS.find((r) => r.id === id) || null; };
  D.isPed = (bed) => !!(S.roomCfg[(D.roomOfBed(bed) || {}).id] || {}).kids;
  // The Emergency wing (the user's map chart/maps/emergency.png, 21 Nov 2026). Its rooms only exist on the 'main_er' map
  // (Bravo's 0095: the live session's chart_map, ops.map in the poll; on 'main' they're inactive and never sent). Room ids
  // have no spaces; on screen they get proper names, and the server's bed labels ('MT Chair A') are shown as
  // "Minor Triage · Chair A".
  const ER_NAME = { TB1: 'Trauma Bay 1', TB2: 'Trauma Bay 2', ER1: 'ER 1', ER2: 'ER 2', ER3: 'ER 3', ER4: 'ER 4', ER5: 'ER 5', ER6: 'ER 6', MT: 'Minor Triage' };
  const isEr = (id) => Object.prototype.hasOwnProperty.call(ER_NAME, String(id));
  // The 2nd floor (0105): Pre-Op, the ORs, PACU bays and ICU rooms have names like the Emergency wing's; 201-209 are
  // numbered like the main ward.
  const Z_NAME = { PO: 'Pre-Op', OR1: 'OR 1', OR2: 'OR 2', OR3: 'OR 3', PACU1: 'PACU 1', PACU2: 'PACU 2', PACU3: 'PACU 3',
    ICU1: 'ICU 1', ICU2: 'ICU 2', ICU3: 'ICU 3', ICU4: 'ICU 4', ICU5: 'ICU 5', ICU6: 'ICU 6' };
  const isNamed = (id) => isEr(id) || Object.prototype.hasOwnProperty.call(Z_NAME, String(id));
  const roomName = (id) => ER_NAME[id] || Z_NAME[id] || String(id);
  const roomWord = (id) => (isNamed(id) ? roomName(id) : `Room ${id}`);   // "Room 104" / "Trauma Bay 1"
  const unitOf = (id) => (id === 'MT' ? 'Chair' : 'Bed');
  const erLabel = (room, label, n) => (n > 1 ? `${roomName(room)} · ${unitOf(room)} ${String(label).slice(-1)}` : roomName(room));
  let nextId = 100;
  const P = () => D.patients;
  const byId = (id) => P().find((p) => p.id === id);
  // Phones get the phone layout upright AND sideways (a landscape phone is wider than 860px but very short), and while
  // the full-screen floor plan is open (Charlie, 20 Nov 2026).
  const isPhone = () => !!(S && S.fp) || window.matchMedia('(max-width: 860px), (pointer: coarse) and (max-height: 520px)').matches;
  // ----- derived lists -----
  const qOrder = (a, b) => (!!b.bumped - !!a.bumped) || (a.urgency - b.urgency) || (new Date(a.queuedAt) - new Date(b.queuedAt));
  const upNext = () => (S.queueIds || []).map((id) => byId(id)).filter((p) => p && p.stage === 'queue' && (!p.room || roomInView(roomIdOf(p.room))));   // a supervisor sees the zones they cover
  const toConfirm = () => P().filter((p) => p.stage === 'checkin').sort((a, b) => new Date(a.arrived) - new Date(b.arrived));
  const callOuts = () => P().filter((p) => p.stage === 'care' && p.phase === 'called' && !p.calledOut);
  // Discharged cases are closed; the desk can still do optional after-care if the patient comes back (papers, follow-up, rating).
  const checkouts = () => P().filter((p) => p.stage === 'closed' && p.discharged && !p.deskDone).sort((a, b) => new Date(b.closedAt) - new Date(a.closedAt));
  const inCare = () => P().filter((p) => p.stage === 'care').sort((a, b) => a.urgency - b.urgency);
  const mine = (sid = 'me') => P().filter((p) => p.stage === 'care' && p.nurse === sid);
  const roomsInUse = () => Object.fromEntries(P().filter((p) => p.room && (p.stage === 'care' || p.stage === 'queue')).map((p) => [p.room, p]));
  const freeRooms = () => D.BEDS.filter((b) => !roomsInUse()[b]);   // free beds
  const isChild = (p) => !!p.child || (p.age != null && p.age < 18);
  // ----- roles, rooms and beds (OPERATIONS.md §1 and §3) -----
  const ROLE_NAME = { reception: 'Reception', room: 'Room', oncall: 'On call', road: 'Road', orders: 'Lab and Pharmacy', super: 'Supervisor', off: 'Off the Chart', break: 'On a break' };
  const roleOf = (sid) => (sid === 'me' ? S.role : S.staffRole[sid]);
  const superOn = () => S.role === 'super' || S.superOther;
  const syncDesk = () => { const o = D.STAFF.find((x) => !x.you && S.staffRole[x.id] === 'reception'); S.deskBy = S.role === 'reception' ? 'me' : o ? o.id : null; };
  // The Lab and the Pharmacy take Orders from the ward (0123): one Chart role, 'orders'; their department says which list is theirs.
  const ORDER_DEPTS = [['Lab', '#9AA21F'], ['Pharmacy', '#B87345']], isOrd = (r) => r.type === 'lab' || r.type === 'pharmacy', isOrdDept = (d) => d === 'Lab' || d === 'Pharmacy';
  const deptColour = (d) => ([...D.CARE_DEPTS, ...ORDER_DEPTS].find((x) => x[0] === d) || [0, '#9aa9c4'])[1];
  const roomIdOf = (bed) => (D.roomOfBed(bed) || {}).id;
  const roomDeptOf = (bed) => S.roomDept[roomIdOf(bed)];
  const kidsOnly = (bed) => !!(S.roomCfg[roomIdOf(bed)] || {}).kids;
  const adultsOnly = (bed) => !!(S.roomCfg[roomIdOf(bed)] || {}).adults;
  const bedOff = (bed) => !!((S.roomCfg[roomIdOf(bed)] || {}).off || {})[bed];
  const closedBed = (bed) => !!(S.roomCfg[roomIdOf(bed)] || {}).closed || bedOff(bed);
  // bedUsable(bed, patient): '' if the bed may be used, otherwise the reason. EVERY path that places a patient or gives
  // someone a bed goes through it (drag, Who?, Give anyway, Place/Move, swap, room picker, Ready/auto-assign, takeover, give room).
  const bedUsable = (bed, p) => { if (!bed) return 'No bed'; const c = S.roomCfg[roomIdOf(bed)];
    if (!c) return `${bed} is not a bed`; if (c.closed) return `${roomWord(roomIdOf(bed))} is closed${c.why ? ': ' + c.why : ''}`; if (bedOff(bed)) return `${bed} is unavailable`;
    if (p && c.kids && !isChild(p)) return `${roomIdOf(bed)} is Paediatric only`; if (p && c.adults && isChild(p)) return `${roomIdOf(bed)} is adults only`;
    return ''; };
  // Can this patient be dropped on this bed? (greyed and refused while dragging if not)
  const dropWhy = (p, bed) => { const other = roomsInUse()[bed], u = bedUsable(bed, p), rc = S.roomCfg[roomIdOf(bed)] || {};
    if (u && !(rc.kids && !rc.closed && !bedOff(bed) && p && !isChild(p))) return u;   // an adult into a children's room asks (Q16)
    const rs = S.bedRes && S.bedRes[bed]; if (rs && String(rs.case_id) !== String(p && p.id)) return `${bed} is reserved for ${rs.name || 'an ambulance'}`;
    if (other && other !== p && !(p.room && other.stage === 'queue') && !(p.room && p.stage === 'care')) return `${bed} has ${other.name}`;
    return ''; };
  const ownerOf = (bed) => S.bedOwner[bed] || null;
  const bedsOf = (sid) => D.BEDS.filter((b) => S.bedOwner[b] === sid);
  const freeBedsOf = (sid) => bedsOf(sid).filter((b) => !roomsInUse()[b] && !bedUsable(b));
  const staffDept = (sid) => (sid === 'me' ? S.rdept || 'Nursing' : (staff(sid) || {}).dept);
  const isReady = (sid) => (sid === 'me' ? S.ready : !!S.staffReady[sid]);
  const readyAt = (sid) => +new Date((sid === 'me' ? S.readyAt : S.staffReady[sid]) || 0);
  const roomCap = (sid = 'me') => Math.min(D.LIMIT - mine(sid).length, freeBedsOf(sid).length);
  // Which of their free beds a patient would go into. Children prefer Children only rooms and use a normal bed only
  // when every Children only bed is taken; adults never go into one automatically.
  const bedPick = (p, sid) => { const f = freeBedsOf(sid);
    if (isChild(p)) { const k = f.find(kidsOnly); if (k) return k; if (D.BEDS.some((b) => kidsOnly(b) && !roomsInUse()[b] && !closedBed(b))) return null; return f.find((b) => !adultsOnly(b)) || null; }
    return f.find((b) => !kidsOnly(b)) || null; };
  const teamOk = (p, sid) => { const m = (p.teams || (p.dept ? [p.dept] : ['Any']))[0]; return !m || m === 'Any' || m === staffDept(sid); };
  const canHave = (p, sid) => teamOk(p, sid) && mine(sid).length < D.LIMIT && !(p.room && bedUsable(p.room, p)) && (p.room ? ownerOf(p.room) === sid || (!ownerOf(p.room) && bedsOf(sid).length < D.LIMIT) : !!bedPick(p, sid));
  const teamsOf = (p) => p.teams || (p.dept ? [p.dept] : ['Any']);
  const toggleTeam = (list, t) => (t === 'Any' ? ['Any'] : list.includes(t) ? list.filter((x) => x !== t) : [...list.filter((x) => x !== 'Any'), t]);
  const teamChips = (p) => teamsOf(p).filter((t) => t !== 'Any').map((t, i) => `<span class="team-c${i ? '' : ' main'}" style="--dc:${deptColour(t)}" title="${i ? 'Also needs ' + esc(t) : 'Main team: ' + esc(t)}">${esc(t)}</span>`).join('');
  const deptFit = (p, sid) => (!p.dept || p.dept === 'Any' || p.dept === staffDept(sid) ? 1 : 0);
  // The best waiting patient for someone (§6): bumped, colour, handed back or lost, their department, then the longest wait.
  const bestFor = (sid) => upNext().filter((p) => canHave(p, sid)).sort((a, b) => (!!b.bumped - !!a.bumped) || (a.urgency - b.urgency)
    || (!!b.handback - !!a.handback) || (deptFit(b, sid) - deptFit(a, sid)) || (new Date(a.queuedAt) - new Date(b.queuedAt)))[0] || null;
  // Timers: Got it 60 s, No show 5 min, requests 3 and 8 min, Ready 10 min. "Fast timers" in the demo runs them 10 times faster.
  const K = () => (S.fast ? 10 : 1);
  const SEC = (s) => (s * 1000) / K();
  const since = (d) => Date.now() + SKEW - new Date(d).getTime();
  const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  const countdown = (from, secs) => `<span class="cd" data-cd="${new Date(from).toISOString()}" data-secs="${secs}">${mmss((SEC(secs) - since(from)) * K())}</span>`;
  const elapsed = (from) => `<span class="cd" data-up="${new Date(from).toISOString()}">${mmss(since(from) * K())}</span>`;
  const tooLong = (p) => p.stage === 'queue' && p.urgency && mins(p.queuedAt) > WITHIN[p.urgency];
  const place = (p) => upNext().indexOf(p) + 1;
  const stCode = (p) => (p.stage === 'checkin' ? 'triage' : p.stage === 'queue' ? (p.room ? 'wir' : 'waiting') : p.stage === 'closed' ? (p.discharged ? 'discharged' : 'closed')
    : p.phase === 'assigned' ? 'assigned' : p.phase === 'called' ? 'called' : p.phase === 'transferred' ? 'transferred' : p.offWard ? 'offward' : p.diagnosis ? 'complete' : p.did.length || p.orders.length ? 'treatment' : 'assessed');
  const status = (p) => ({ triage: 'Awaiting triage', waiting: 'Waiting to be seen', wir: 'Waiting in room for a nurse', discharged: 'Discharged', closed: 'Closed',
    assigned: `Assigned to ${title(p.nurse)}`, called: 'Called to room', transferred: `Transferred to ${p.where || 'another team'}`, offward: `In ${p.offWard}`,
    complete: 'Treatment complete', treatment: 'In treatment', assessed: 'Being assessed' }[stCode(p)]);
  const stKey = (p) => stCode(p);
  const say = (p) => `${p.name}, ${isNamed(roomIdOf(p.room)) ? p.room : `room ${roomIdOf(p.room) || '?'}${p.room && p.room.includes('Bed') ? ' ' + p.room.split(' ').slice(1).join(' ') : ''}`}, ${title(p.nurse)}`;
  const roomOf = (p) => (roomIdOf(p.room) ? roomWord(roomIdOf(p.room)) : 'Room ?');   // "Room 104" / "Trauma Bay 1"
  const isOpenReq = (r) => !r.doneAt && !r.cancelled;
  const reqsFor = (p) => S.reqs.filter((r) => r.pid === p.id && isOpenReq(r));
  const reqById = (id) => S.reqs.find((r) => r.id === +id);
  const codeFor = (p) => S.codes.find((c) => c.pid === p.id);
  const typing = () => document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  const upill = (n, short) => (n ? `<span class="upill" style="--u:${U(n).colour}">${short ? U(n).name : `${U(n).name} · ${U(n).label}`}</span>` : '<span class="upill none">No colour yet</span>');
  const nth = (n) => n + (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th');
  const vstate = (v, val) => { if (val === '' || val == null || isNaN(val)) return ''; val = +val; if (val >= v.lo && val <= v.hi) return 'ok'; const off = val < v.lo ? v.lo - val : val - v.hi; return off <= v.warn ? 'warn' : 'bad'; };
  const vword = (v, val) => { const st = vstate(v, val); if (!st || st === 'ok') return st ? 'Normal' : ''; return (+val < v.lo ? 'Low' : 'High') + (st === 'warn' ? ' (a little)' : ''); };
  const vrange = (v, val, r) => (vstate(v, val) === 'ok' ? `Normal range ${r}` : `${vword(v, val)}${vstate(v, val) ? ' · ' : ''}normal ${r}`);
  const latest = (p) => Object.assign({}, ...p.vitals);
  const toast = (t, ms) => { const el = $('#chx-toast'); if (!el) return; el.innerHTML = t.replace(/\.(<\/?b>)?\./g, '.$1');   // "Leo M.." -> "Leo M."
    el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, ms || 4000); };
  const fromSaid = { 'A little': 4, 'Quite bad': 3, 'Very bad': 2 };

  // ================= THE SERVER (Bravo's chart_* RPCs, CONTRACT.md v1) =================
  // chart_poll(since_rev) feeds every screen; an adapter turns the snapshot into the view model the approved prototype
  // draws (patients with stage/phase, bed owners, roles, requests). Every button calls its RPC; the server enforces every
  // rule and a refusal shows its plain-words message. The client's greying is only a hint.
  let REV = 0, SNAP = null, SKEW = 0, ME_ID = null, pollT = null, polling = false, dirty = false, loadingRec = null;
  const RECS = {}, BED_LABEL = {}, BED_ID = {}, BED_ROOM = {};
  const sidOf = (id) => (!id ? null : String(id) === String(ME_ID) ? 'me' : String(id));
  const idOf = (sid) => (sid === 'me' ? ME_ID : sid);
  const ROLE_IN = { reception: 'reception', room: 'room', on_call: 'oncall', road: 'road', orders: 'orders', supervisor: 'super' };
  const ROLE_OUT = { reception: 'reception', room: 'room', oncall: 'on_call', road: 'road', orders: 'orders', super: 'supervisor' };
  const OUT_IN = { home: 'home', follow_up: 'follow', admitted: 'admit', transferred: 'transferred', left_before_seen: 'lbbs', left_during_care: 'left', died: 'died', session_ended: 'ended' };
  const SAID = { a_little: 'A little', quite_bad: 'Quite bad', very_bad: 'Very bad' };
  const bedId = (label) => BED_ID[label] || label;
  async function rpc(fn, args) {
    const { data, error } = await sb.rpc(fn, args || {});
    if (error) { const e = new Error(error.message || 'Something went wrong. Try again.'); e.hint = error.hint; throw e; }
    return data;
  }
  // Every change: the RPC, then a fresh poll (and the open record). Refusals show the server's words as they are.
  async function call(fn, args, ok, onHint) {
    try {
      const r = await rpc(fn, args);
      if (ok) toast(typeof ok === 'function' ? ok(r || {}) : ok);
      await poll(true); return r || { ok: true };
    } catch (e) {
      if (onHint && onHint[e.hint]) onHint[e.hint](e); else toast(esc(e.message));
      render(); return null;
    }
  }
  const entry = (p, kind, data) => rpc('chart_entry_add', { p_case: p.id, p_kind: kind, p_data: data });
  // Any charting moves a "Called to room" patient to with-the-nurse first (FLOW-AUDIT #1).
  async function touch(p) { if (p && p.nurse === 'me' && p.phase === 'called') { try { await rpc('chart_with_patient', { p_case: p.id }); } catch { /* the charting call below still runs */ } } }
  async function chartIt(p, kind, data, ok) { try { await touch(p); await entry(p, kind, data); if (ok) toast(ok); } catch (e) { toast(esc(e.message)); } await poll(true); }

  // A poll asked for while another is in flight runs again straight after it (pollAgain), and whether the Chart page is
  // open is read AFTER the reply: opening the Chart during a background poll used to leave it on "Loading" for good.
  let pollAgain = false, drawnWithData = false;
  async function poll(now) {
    if (polling) { if (now) pollAgain = true; return; }
    polling = true; clearTimeout(pollT);
    let onPage = app.isConnected;
    try {
      const s = await Promise.race([rpc('chart_poll', { p_since_rev: now ? 0 : REV }), new Promise((_, no) => setTimeout(() => no(new Error('The Chart is taking too long to answer.')), 15000))]);
      onPage = app.isConnected;
      S.pollErr = null; if (PUSH.check) PUSH.check();
      const changed = !!(s && !s.unchanged); if (changed) { ingest(s); document.dispatchEvent(new Event('cbh-chart-poll')); }
      if (onPage && (changed || !drawnWithData)) { if (drag) dirty = true; else render(); }
      if (!onPage && SNAP) { try { alertWatch(); } catch (e2) { console.error('CBH Chart alerts:', e2); } }
      globalAlert();
    } catch (e) {
      // Never leave the page spinning: a failed read or a drawing error shows a message, and the next poll starts from scratch.
      console.error('CBH Chart:', e); S.pollErr = e.hint ? e.message : 'Something went wrong drawing the Chart.'; REV = 0;
      if (onPage) { try { if (!SNAP) render(); else $('#chx-view').innerHTML = holdScreen('The Chart didn’t load', `${esc(S.pollErr)} It tries again by itself in a few seconds.`); } catch (e2) { console.error('CBH Chart:', e2); } }
    }
    polling = false;
    if (pollAgain) { pollAgain = false; return poll(true); }
    // the open record: the desktop drawer, or the phone's patient screen (its Delete chart needs the record's 'can')
    const recId = S.open || (isPhone() && (top() || {}).s === 'patient' ? (top() || {}).id : null);
    if (onPage && recId && !(S.noRec && S.noRec.has(recId)) && (!RECS[recId] || RECS[recId].rev !== REV)) loadRec(recId);
    pollT = setTimeout(() => poll(), pollDelay());
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });   // back on the tab: straight away (any CBH page)
  // Poll pacing (Charlie, for 50 people at once): 3 s while you're using the site, about 9 s after 2 minutes with no
  // input, about 25 s while the tab is hidden (or off the Chart and not on shift), always ±20% so 50 tabs don't all
  // refetch at the same moment after a change. A Trauma siren that's going keeps it at 3 s anywhere. The same pacing
  // drives the site-wide background poll (orders and alarms off the Chart page).
  let lastInput = Date.now();
  ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => document.addEventListener(ev, () => {
    const wasIdle = Date.now() - lastInput > 120000; lastInput = Date.now(); if (wasIdle && !polling) poll();   // back from idle: catch up now
  }, { capture: true, passive: true }));
  function pollDelay() {
    const siren = S.myCall && S.myCall.state === 'called', onChart = app.isConnected && location.hash.startsWith('#chart');
    const base = siren ? 3000 : document.hidden || (!onChart && !S.onShift) ? 25000 : Date.now() - lastInput > 120000 ? 9000 : 3000;
    return Math.round(base * (0.8 + Math.random() * 0.4));
  }
  document.addEventListener('focusout', () => { if (dirty && !drag && app.isConnected) { dirty = false; setTimeout(render, 0); } });

  // ---------- snapshot → view model ----------
  const person = (id, name, dept) => { if (!id) return null; const sid = sidOf(id); if (sid === 'me') return sid;
    let x = D.STAFF.find((s) => s.id === sid); if (!x) { x = { id: sid, name: name || 'Someone', dept: dept || '' }; D.STAFF.push(x); } else { if (name) x.name = name; if (dept) x.dept = dept; } return sid; };
  const HIST = { checkin: 'Checked in', colour: 'Colour changed', confirm_colour: 'Colour confirmed', assign: 'Assigned', assign_override: 'Assigned outside their team', got_it: 'Accepted',
    expire_assign: 'Not accepted in time', called: 'Called to room', called_out: 'Called in by Reception', with_patient: 'With the nurse', no_show: 'No show', hand_back: 'Handed over',
    theyve_gone: 'Nurse left', move: 'Moved', swap: 'Swapped beds', discharge: 'Discharged', left: 'Closed', aftercare: 'After-care at the desk', rate: 'Rated',
    request: 'Request', request_accept: 'Request accepted', request_here: 'Arrived at bedside', request_done: 'Consult finished', request_cancel: 'Request cancelled', code: 'Code Blue', code_clear: 'Code Blue cleared', transfer: 'Transferred', off_ward: 'Off the ward', handover: 'Ambulance handover', team: 'Teams changed' };
  const histWords = (h) => `${HIST[h.action] || String(h.action || '').replace(/_/g, ' ')}${h.actor_name ? ' · ' + h.actor_name : ''}`;
  function toP(c) {
    const st = c.state, ph = { assigned: 'assigned', called: 'called', in_care: 'in' }[st];
    const stage = st === 'checked_in' ? 'checkin' : st === 'incoming' ? 'incoming' : st === 'waiting' || st === 'waiting_in_room' ? 'queue' : ph ? 'care' : 'closed';
    const nurse = c.owner ? person(c.owner, c.owner_name) : null;
    const transferred = ph === 'in' && c.off_ward && S.staffRole[nurse] === 'oncall';
    const old = P().find((x) => x.id === c.id) || {};
    const rec = (RECS[c.id] || {}).p || {};
    return Object.assign({ vitals: [], did: [], orders: [], diagnosis: null, notes: '', colourLog: [], log: [], consults: [], symptoms: [] }, rec, {
      ...(Array.isArray(c.symptoms) ? { symptoms: c.symptoms } : {}), symKnown: Array.isArray(c.symptoms) || !!RECS[c.id],
      id: c.id, name: c.short_name, roblox: c.roblox_username || old.roblox || '', urgency: c.esi, colourConfirmed: !!c.colour_confirmed,
      stage, phase: transferred ? 'transferred' : ph || null, where: transferred ? c.off_ward : null, source: c.source,
      teams: [c.team || 'Any', ...(c.extra_teams || [])], dept: c.team, child: !!c.child, npc: !!c.npc,
      room: c.bed ? BED_LABEL[c.bed] || c.bed : null, nurse, ownerName: c.owner_name,
      bumped: !!c.prioritised, lost: !!c.lost_nurse, handback: c.handback_note ? { note: c.handback_note, by: null, at: c.queued_at } : null,
      hbCount: c.handback_count || 0, flag: (c.handback_count || 0) >= 3, inRoom: !!c.handback_note,
      queuedAt: c.queued_at, assignedAt: c.assigned_at, assignExp: c.assign_expires_at, calledAt: c.called_at, calledOut: !!c.called_out_at, calledOutAt: c.called_out_at,
      age: c.age ?? old.age ?? null, pain: c.pain ?? null, suggestedEsi: c.suggested_esi || null, careNotes: c.care_notes || '', robloxId: c.roblox_user_id || null,
      offWard: transferred ? null : c.off_ward, said: SAID[c.said] || old.said || null, tags: c.tags || {}, online: !!c.online_unconfirmed,
      arrived: rec.arrived || c.queued_at || c.assigned_at || new Date().toISOString(), takenAt: c.assigned_at, called: ph === 'in', etaAt: c.eta_at || null });
  }
  function ingest(s) {
    SNAP = s; REV = s.rev || REV; if (s.server_now) SKEW = Date.parse(s.server_now) - Date.now();
    const me = s.me || {}, ops = s.ops || {};
    if (me.discord_id) ME_ID = String(me.discord_id);
    const meRow = D.STAFF.find((x) => x.you) || { id: 'me', you: true };
    Object.assign(meRow, { name: me.name || meRow.name || 'You', dept: me.department || me.shift_department || '', depts: me.departments || [] });
    D.STAFF = [meRow];
    // rooms and beds
    S.map = zMapNorm(ops.map) || 'main'; setMap(); S.classroom = ops.classroom || null;
    if (s.rooms) {
      D.ROOMS = s.rooms.map((r) => ({ id: String(r.id), beds: r.beds, area: r.area, ped: r.who === 'kids', wing: r.wing || (isEr(r.id) ? 'er' : 'main') }));
      s.rooms.forEach((r) => { S.roomDept[r.id] = r.department; S.roomCfg[r.id] = Object.assign(S.roomCfg[r.id] || { log: [] }, { kids: r.who === 'kids', adults: r.who === 'adults', closed: !!r.closed, why: r.closed_reason || '', problem: r.problem || null, off: {} }); });
    }
    S.bedOwner = {}; S.bedRes = {};
    if (s.beds) {
      const nIn = (room) => (D.ROOMS.find((r) => r.id === String(room)) || { beds: 1 }).beds;
      const lab = (b) => (isNamed(b.room) ? erLabel(String(b.room), b.label, nIn(b.room)) : b.label);
      D.BEDS = s.beds.map(lab);
      s.beds.forEach((b) => { const l = lab(b); BED_LABEL[b.id] = l; BED_ID[l] = b.id; BED_ROOM[l] = String(b.room);
        if (!b.available && S.roomCfg[b.room]) S.roomCfg[b.room].off[l] = b.off_reason || true;
        if (b.reserved) S.bedRes[l] = b.reserved;
        if (b.owner) S.bedOwner[l] = person(b.owner.discord_id, b.owner.name); });
    }
    // people
    S.staffRole = {}; S.staffReady = {}; S.staffStatus = {}; S.staffReq = {};
    (s.staff || []).forEach((x) => { const sid = person(x.discord_id, x.name, x.department); if (sid === 'me') return;
      S.staffRole[sid] = ROLE_IN[x.role] || (x.status === 'break' ? 'break' : 'off'); if (x.status === 'ready') S.staffReady[sid] = x.ready_since || true;
      S.staffStatus[sid] = x.status; S.staffReq[sid] = x.request || null; });
    (ops.supervisors || []).forEach((x) => { const sid = person(x.discord_id, x.name); if (sid !== 'me' && !S.staffRole[sid]) S.staffRole[sid] = 'super'; });
    // me
    const wasRole = S.role; S.onShift = me.on_shift !== false; S.role = ROLE_IN[me.role] || null; S.rdept = me.department || null;
    if (S.role && S.role !== wasRole) { S.sec = SECTIONS[S.role][0][0]; S.ph = [{ s: S.sec }]; S.deskTab = S.role === 'reception' ? 'checkin' : 'queue'; }
    S.ready = !!me.ready; S.readyAt = me.ready_since || null; S.readyExp = me.ready_expires_at || null;
    S.myDepts = me.departments || []; S.canPick = me.can_pick || []; S.canSuper = !!me.can_supervise; S.offer = me.offer || null;
    (me.notices || []).forEach((n) => { if (!(S.seenNotices || (S.seenNotices = new Set())).has(n.id)) { S.seenNotices.add(n.id); toast(esc(n.text), 6000);
      if (/^(Lab result|Ready from the Pharmacy) for /.test(n.text)) alertMe('req', n.text.startsWith('Lab') ? 'Lab result' : 'Pharmacy order ready', n.text); } });
    S.launched = ops.launched !== false;
    S.session = ops.session === 'live'; S.autoMode = !!ops.auto_mode; S.superOther = !ops.auto_mode && S.role !== 'super';
    S.recOpen = ops.reception_open !== false; S.npcOk = !!ops.npc_in_session; S.online = (ops.online_mode || 'open') === 'open';
    // cases (open board) + the desk's recently discharged
    const cases = (s.cases || []).map(toP);
    const closed = (s.recent_discharged || []).map((x) => { const o = P().find((y) => y.id === x.id) || {};
      return Object.assign({ vitals: [], did: [], orders: [], colourLog: [], log: [], symptoms: [] }, o, { id: x.id, name: x.short_name, stage: 'closed', discharged: true, outcome: OUT_IN[x.outcome] || x.outcome, closedAt: x.discharged_at, papersGiven: !!x.papers, rating: x.rated ? o.rating || 1 : null, ratedBy: x.rated ? o.ratedBy || 'patient' : null, deskDone: false }); });
    D.patients = [...cases, ...closed];
    S.queueIds = s.queue || [];
    S.incoming = (s.incoming || []).map((id) => { const p = byId(id); return p ? { id, name: p.name, urgency: p.urgency || 4, what: '', at: p.queuedAt || p.arrived, eta: null, by: S.role === 'road' ? 'me' : 'x', done: false } : null; }).filter(Boolean);
    // requests (or, for roles that don't get the list, the per-case tags)
    // a Code Blue is also a request row of kind 'code': it's drawn from s.codes, never as a request (it blanked the Chart, 15 Dec 2026)
    if (s.requests) S.reqs = s.requests.filter((r) => REQ[r.kind]).map((r) => ({ id: r.id, type: r.kind, mode: r.surgery_mode === 'take_to_surgery' ? 'take' : r.surgery_mode ? 'down' : undefined, pid: r.case_id,
      by: person(r.asked_by, r.asked_by_name), at: r.asked_at, note: r.note || '', acceptedBy: r.accepted_by ? person(r.accepted_by, r.accepted_by_name) : null, acceptedAt: r.accepted_at,
      hereAt: r.here_at, sentTo: r.sent_to ? person(r.sent_to) : null, auto: !!r.auto, chase: r.chased || 0, red: !!r.red, reopened: r.reopened || 0, entry: r.entry_id || null }));
    else S.reqs = (s.cases || []).flatMap((c) => Object.entries(c.tags || {}).filter(([k, t]) => REQ[k] && t && t !== 'done').map(([k, t]) => ({ id: `t${c.id}${k}`, type: k, pid: c.id, at: c.queued_at, acceptedBy: t === 'accepted' || t === 'here' ? 'tag' : null, acceptedAt: c.queued_at, hereAt: t === 'here' ? c.queued_at : null })));
    S.codes = (s.codes || []).map((c) => ({ pid: c.case_id, by: c.by_name, at: c.at }));
    syncDesk(); tcIngest(s); svIngest(s);
  }
  async function loadRec(id) {
    if (loadingRec === id) return; loadingRec = id;
    try {
      const r = await rpc('chart_case', { p_id: id }), c = r.case || {}, E = (r.entries || []).filter((e) => !e.error);
      const by = (e) => (String(e.by) === String(ME_ID) ? 'me' : e.by_name || '');
      const d = (e) => e.data || {};
      RECS[id] = { rev: REV, can: r.can || {}, p: {
        age: c.age, symptoms: c.symptoms || [], fullName: c.patient_name, follow: c.follow_up, rating: c.rating, ratedBy: c.rating_source === 'reception' ? 'desk' : c.rating_source ? 'patient' : null,
        vitals: E.filter((e) => e.kind === 'vitals').map((e) => ({ at: e.at, by: by(e), ...d(e) })),
        did: E.filter((e) => e.kind === 'intervention').map((e) => ({ id: e.id, what: d(e).text, by: by(e), at: e.at })),
        orders: E.filter((e) => e.kind === 'order').map((e) => ({ id: e.id, what: d(e).text, who: d(e).who || 'Anyone', by: by(e), at: e.at, done: e.done_at || d(e).done_at || null, doneBy: e.done_by_name || d(e).done_by_name, result: e.result || d(e).result || null })),
        diagnosis: (E.filter((e) => e.kind === 'diagnosis').pop() || { data: {} }).data.text || c.diagnosis || null,
        notes: (E.filter((e) => e.kind === 'note').pop() || { data: {} }).data.text || '',
        consults: (r.requests || []).filter((q) => q.done_at && !['imaging', 'lab', 'pharmacy'].includes(q.kind) && REQ[q.kind]).map((q) => ({ by: String(q.accepted_by) === String(ME_ID) ? 'me' : q.accepted_by_name, type: q.kind, at: q.done_at, text: q.done_note || '' })),
        colourLog: (r.history || []).filter((h) => h.action === 'colour' || h.action === 'confirm_colour').map((h) => ({ from: (h.detail || {}).from, to: (h.detail || {}).to ?? c.esi, by: h.actor_name, at: h.at, confirm: h.action === 'confirm_colour' })),
        log: (r.history || []).map((h) => ({ at: h.at, t: histWords(h) })),
        arrived: c.opened_at || c.queued_at } };
      const p = byId(id); if (p) Object.assign(p, RECS[id].p);
      render();
    } catch (e) {
      // On call opening a request they can accept (or have accepted): the server only opens the full record once they're on
      // the case, so keep the drawer with the request steps from the poll; it reloads after Accept.
      if (e.hint === 'no_access' && reqFor(id)) { RECS[id] = { rev: REV, can: {}, limited: true, p: {} }; loadingRec = null; render(); return; }
      if (e.hint === 'no_access') { (S.noRec || (S.noRec = new Set())).add(id); if (S.open === id) { S.open = null; if (S.ph.length > 1 && (S.ph[S.ph.length - 1] || {}).id === id) S.ph.pop(); const p = byId(id); toast(p ? boardLine(p) : esc(e.message)); render(); } } }
    loadingRec = null;
  }
  const reqFor = (id) => S.reqs.some((r) => r.pid === id && isOpenReq(r) && (r.acceptedBy === 'me' || (!r.acceptedBy && r.type !== 'imaging' && canAccept(r))));
  const boardLine = (p) => `${esc(p.name)}${p.room ? `, ${esc(p.room)}` : ''}: ${esc(status(p).toLowerCase())}${p.nurse && p.nurse !== 'me' ? ` · with ${esc(first(p.nurse))}` : ''}. You can't open their record.`;
  const canDo = (p, k) => { const r = RECS[p.id]; return r ? r.can[k] !== false : true; };

  // ---------- small pieces the screens use ----------
  const log = (p, t) => (p.log = p.log || []).push({ at: new Date(), t });
  const outName = (k) => ({ lbbs: 'Left before being seen', ended: 'Closed at end of session', died: 'Deceased', transferred: 'Transferred' }[k] || (D.OUTCOMES.find((o) => o[0] === k) || [0, k])[1]);
  const teamsArg = (t) => (t && t.length ? t : ['Any']);
  // Reception can change the colour while the patient is still on the desk side; once a nurse is with them, the nurse owns it.
  const deskOwnsColour = (p) => p.stage === 'checkin' || p.stage === 'queue' || (p.stage === 'care' && (p.phase === 'assigned' || p.phase === 'called'));
  function editBox(p) { const own = deskOwnsColour(p), tm = teamsOf(p), lock = p.stage === 'care' && p.phase !== 'assigned' && p.phase !== 'called';
    return `<div class="sendbox edit-box"><div class="ma-h"><b>Edit ${esc(p.name)}</b><button type="button" class="btn small" data-a="editx">Done</button></div>
      <div class="f"><span>Teams <em>${lock ? 'a nurse has them: you can add a team (it becomes a request), not remove one' : 'first = main team'}</em></span><div class="chips">${[...D.CARE_DEPTS.map((x) => x[0]), 'Any'].map((t) => { const i = tm.indexOf(t);
        return `<button type="button" class="chip team${i >= 0 ? ' on' : ''}" aria-pressed="${i >= 0}" style="--dc:${deptColour(t)}" data-eteam="${t}"${lock && (i >= 0 || t === 'Any') ? ' disabled' : ''}>${t === 'Any' ? 'Any team' : t}${i === 0 && t !== 'Any' && tm.length > 1 ? ' <i>main</i>' : ''}</button>`; }).join('')}</div></div>
      ${own ? `<div class="f"><span>Triage colour</span>${urgPicker(p.urgency, 'data-ecol')}</div>${colourQs('data-ecol')}` : `<div class="f"><span>Triage colour</span><div class="urg-now">${upill(p.urgency)}<span class="muted small">${esc(first(p.nurse))} is with them, so the nurse owns the colour now.</span></div></div>`}</div>`; }
  function editTeam(p, t) { const lock = p.stage === 'care' && p.phase !== 'assigned' && p.phase !== 'called';
    if (lock && (teamsOf(p).includes(t) || t === 'Any')) return;
    let next = toggleTeam(teamsOf(p), t); if (!next.length) next = ['Any'];
    call('chart_set_team', { p_case: p.id, p_teams: next }, `${esc(p.name)}: ${esc(next.join(' + '))}.`); }
  function editColour(p, n) { if (!deskOwnsColour(p) || n === p.urgency) return;
    call('chart_colour', { p_case: p.id, p_esi: n, p_reason: 'Changed by Reception' }, `${esc(p.name)} is now ${esc(U(n).name)}.`); }

  const act = {
    add(d) {
      call('chart_checkin', { p_patient: { name: d.name.trim(), roblox_username: d.roblox.trim() || null, age: d.age ? +d.age : null, symptoms: d.symptoms.slice(), ...(d.pain != null ? { pain: d.pain } : {}), ...(d.onset ? { onset: d.onset } : {}), ...((d.care || '').trim() ? { care_notes: d.care.trim() } : {}) },
        p_source: S.role === 'reception' || S.role === 'super' ? 'desk' : 'walk_in', p_esi: d.urgency, p_teams: teamsArg(d.teams) },
        `${esc(d.name.trim())} checked in · send them to ${esc(D.WAITING_ROOM)}.`);
      S.draft = { name: '', roblox: '', age: '', symptoms: [], urgency: null, teams: [] }; S.npOpen = false;
    },
    confirm(p, colour) { S.confirmFor = null;
      call('chart_confirm_online', { p_case: p.id, p_esi: colour, p_teams: teamsArg(S.cdept[p.id] || p.teams), p_child: !!(p.child || isChild(p)) }, `${esc(p.name)} confirmed and in the queue.`); },
    gotIt(p) { call('chart_got_it', { p_case: p.id }, `Accepted: ${esc(p.name)}${p.room ? ', ' + esc(shortBed(p.room)) : ''}.`); },
    calledOut(p, undo) { call('chart_called_out', { p_case: p.id, p_undo: !!undo }, undo ? 'Called in: undone.' : `${esc(p.name)} called in · <button type="button" class="toast-undo" data-undocall="${p.id}">Undo</button>`); },
    withPatient(p) { return call('chart_with_patient', { p_case: p.id }, `You're with ${esc(p.name)}.`); },
    noShow(p) { call('chart_no_show', { p_case: p.id }, `${esc(p.name)}: no show recorded.`); },
    ready() { call('chart_ready', { p_on: true }, (r) => (r.need_room ? 'Pick your room first.' : superOn() ? 'You’re Ready. The supervisor will give you your next patient.' : 'You’re Ready.'),
      { need_room: () => { S.pick = true; toast('Pick your room first.'); } }).then((r) => { if (r && r.need_room) { S.pick = true; render(); } }); },
    notReady() { call('chart_ready', { p_on: false }); },
    stayReady() { call('chart_stay_ready', {}, 'Still Ready.'); },
    bump(p) { call('chart_prioritise', { p_case: p.id, p_on: !p.bumped }, p.bumped ? 'Priority removed.' : `${esc(p.name)} prioritised.`); },
    recheck(p, colour) { S.recheckFor = null; call('chart_colour', { p_case: p.id, p_esi: colour, p_reason: 'Re-checked while waiting' }, `${esc(p.name)} re-checked: ${esc(U(colour).name)}.`); },
    handback(p, note) { S.handbackFor = null; if (S.open === p.id) S.open = null; return call('chart_hand_back', { p_case: p.id, p_note: String(note || '').trim() }, `${esc(p.name)} handed over.`); },
    // Discharge (FLOW-AUDIT §3). The details v1 has no argument for (admitted to, left AMA, forced) go on the record as a note first.
    async leave(p, outcome, forced) {
      const lv = { ...S.lv };
      try {
        await touch(p);
        if (outcome === 'left') await rpc('chart_left', { p_case: p.id, p_kind: 'left_during_care', p_note: (lv.left || '').trim() });
        else await rpc('chart_discharge', { p_case: p.id, p_outcome: { home: 'home', follow: 'follow_up', admit: 'admitted', transferred: 'transferred' }[outcome],
          p_follow_up: (lv.follow || '').trim() || null, p_advice: (p.advice || '').trim() || null, p_admitted_to: outcome === 'admit' ? (lv.admit || '').trim() || null : null, p_forced: !!forced });
        Object.assign(S, { tab: 'chart', outcome: null, open: null, lv: {}, forceAsk: false });
        toast(outcome === 'left' ? `${esc(p.name)}: left against medical advice.` : `${esc(p.name)} ${outcome === 'admit' ? 'admitted' : 'discharged'}. Hand over the discharge papers in game.`);
      } catch (e) { if (e.hint === 'min_record') { S.forceAsk = true; render(); return; } toast(esc(e.message)); }
      await poll(true);
    },
    async death(p, d) {
      const [h, m] = String(d.time || '').split(':').map(Number), t = new Date(); if (!isNaN(h)) t.setHours(h, m || 0, 0, 0);
      try { await rpc('chart_left', { p_case: p.id, p_kind: 'died', p_note: d.note.trim(), p_time_of_death: t.toISOString(), p_confirmed_by: idOf(d.by) });
        Object.assign(S, { tab: 'chart', outcome: null, open: null, lv: {}, dth: {}, deathFor: null }); toast(`Death recorded for ${esc(p.name)}.`); }
      catch (e) { toast(esc(e.message)); }
      await poll(true);
    },
    checkedOut(p) { const c = S.checkout[p.id] || {};
      call('chart_aftercare', { p_case: p.id, p_follow_up: (c.follow || '').trim() || null, p_papers: true, ...(!p.rating && c.rating ? { p_rating: c.rating } : {}) }, `Done: ${esc(p.name)}'s visit is complete.`)
        .then((r) => { if (r) p.deskDone = true; render(); }); },
    lbbs(p) { call('chart_left', { p_case: p.id, p_kind: 'left_before_seen' }, `${esc(p.name)}: left before being seen.`); },
    npc(name, bed) { const syms = ((S.npc || {}).symptoms || []).slice(); S.npc = null; call('chart_checkin', { p_patient: { name: (name || '').trim() || 'NPC patient', symptoms: syms, bed: bedId(bed) }, p_source: 'npc', p_esi: 4, p_teams: ['Any'] }, `NPC logged in ${esc(bed)}. It counts towards your ${D.LIMIT}.`); },
  };

  // ---------- requests (OPERATIONS.md §4) ----------
  const REQ = { doctor: ['Doctor', 'A doctor comes to the room to review'], surgery: ['Surgery', 'A surgeon comes down, or takes them to surgery'],
    imaging: ['Imaging', 'You take them to Radiology yourself. The bed stays yours and shows Off the ward'], help: ['Assistance', 'Another pair of hands'], lab: ['Lab'], pharmacy: ['Pharmacy'] };
  // The server decides; this only hides buttons that would certainly be refused.
  const canAccept = (r, sid = 'me') => { const role = roleOf(sid), dept = staffDept(sid);
    if (r.type === 'help') return role === 'room' || role === 'oncall';
    if (r.type === 'doctor') return (role === 'oncall' && dept === 'Medical') || role === 'super';
    if (r.type === 'surgery') return role === 'oncall' && dept === 'Surgical';
    if (isOrd(r)) return role === 'orders' && dept === REQ[r.type][0];
    return false; };
  // grey, then amber at 3 min (straight away for a Red patient), then "stuck" at 8 min. Accepted: amber at 5 min, late at 10.
  const reqLevel = (r) => { const p = byId(r.pid);
    if (r.type === 'imaging') return 'ok';
    if (r.acceptedBy) return r.hereAt ? 'ok' : since(r.acceptedAt) >= SEC(600) ? 'late' : since(r.acceptedAt) >= SEC(300) ? 'amber' : 'ok';
    if (since(r.at) >= SEC(480)) return 'stuck';
    return since(r.at) >= SEC(180) || r.red || (p && p.urgency === 1) ? 'amber' : 'grey'; };
  const req = {
    async ask(p, type, note, mode) {
      S.reqMenu = false; S.rq = null;
      if (type === 'code') { call('chart_code', { p_case: p.id }, `<b>Code Blue</b> called for ${esc(p.name)}. Press the Code button in game too: it starts CPR.`); return; }
      const dup = S.reqs.find((x) => x.pid === p.id && x.type === type && isOpenReq(x)); if (dup) { toast(`A ${REQ[type][0].toLowerCase()} request is already open.`); S.rq = type; return; }
      await touch(p);
      await call('chart_request', { p_case: p.id, p_kind: type, p_note: (note || '').trim() || null, ...(type === 'surgery' ? { p_surgery_mode: mode === 'take' ? 'take_to_surgery' : 'come_down' } : {}) },
        type === 'imaging' ? `Take ${esc(p.name)} to Radiology. The bed stays yours.` : `Asked for ${esc(REQ[type][0].toLowerCase())}. Keep going with ${esc(p.name)} while you wait.`);
      if (type === 'imaging') call('chart_off_ward', { p_case: p.id, p_place: 'Radiology' });
    },
    // Lab and Pharmacy orders: several can be open at once
    async order(p, team, what) {
      S.reqMenu = false; S.rq = null; await touch(p);
      return call('chart_order_send', { p_case: p.id, p_team: team, p_text: what }, `Ordered from the ${REQ[team][0]}: ${esc(what)}.`);
    },
    accept(r) { const p = byId(r.pid); return call('chart_request_accept', { p_id: r.id }, isOrd(r) ? `Accepted: ${esc(r.note)}, ${esc(p ? p.name : '')}.` : `Accepted: room ${esc(roomIdOf(p && p.room) || '?')}, ${esc(p ? p.name : '')}.`); },
    here(r) { call('chart_request_here', { p_id: r.id }, 'You’re at the bedside.'); },
    done(r, text) {
      if (r.type === 'imaging') { const p = byId(r.pid); call('chart_off_ward', { p_case: r.pid, p_place: null }).then(() => call('chart_request_cancel', { p_id: r.id, p_reason: 'Back on the ward' })); return; }
      call('chart_request_done', { p_id: r.id, p_note: (text || '').trim() || null }, r.type === 'lab' ? 'Result sent.' : r.type === 'pharmacy' ? 'Marked ready. The ward has been told.' : 'Consult finished.'); },
    cancel(r, why) { call('chart_request_cancel', { p_id: r.id, p_reason: why || null }, isOrd(r) ? 'Order cancelled.' : 'Request cancelled.'); },
    again(r) { call('chart_request_reopen', { p_id: r.id }, 'The request is open again for anyone to take.'); },
    transfer(r) { call('chart_transfer', { p_case: r.pid, p_to: idOf(r.acceptedBy), p_off_ward: 'Pre-Op' }, 'Transferred: take them to Pre-Op (2nd floor).'); },
    send(r, sid) { call('chart_request_send', { p_id: r.id, p_person: idOf(sid) }, `Sent to ${esc((staff(sid) || {}).name || '')}. It's still their choice to accept.`); },
    chase(r) { call('chart_request_chase', { p_id: r.id }, 'Chased: on-call staff alerted again.'); },
  };

  function pickRole(r, dept) {
    call('chart_role_set', { p_role: ROLE_OUT[r] || null, p_department: dept || null },
      { reception: 'You’re on Reception.', room: `You’re on Room · ${esc(dept || '')}.`, oncall: `You’re On call · ${esc(dept || '')}.`, road: 'You’re on Road.', orders: `You’re on ${esc(dept || '')} orders.`, super: 'You’re supervising from the floor plan.' }[r] || '',
      { hold_patients: (e) => { S.endShift = true; toast(esc(e.message)); }, })
      .then((res) => { if (!res) return;
        Object.assign(S, { open: null, face: null, roomPanel: null, endShift: false, reqMenu: false, pick: !!res.need_room });
        S.sec = SECTIONS[r][0][0]; S.ph = [{ s: S.sec }]; S.deskTab = r === 'reception' ? 'checkin' : 'queue'; render(); });
  }
  // Ends the site shift too (the same shift_end the top bar uses), then shows Shift Manager.
  const endMyShift = async () => { S.endShift = false; const { error } = await sb.rpc('shift_end'); if (error) toast(`Handed over. ${esc(error.message || 'End your shift in Shift Manager.')}`); else toast('Handed over and clocked out.');
    if (typeof window.deskRefresh === 'function') window.deskRefresh(); location.hash = '#shifts'; };
  const leaveRole = () => call('chart_role_set', { p_role: null }, '', { hold_patients: (e) => { S.endShift = true; toast(esc(e.message)); } });
  // Room picking: tap beds to choose (up to 2), then Done sends them in one go.
  const pickSelNow = () => S.pickSel || bedsOf('me');
  function pickBed(bed) {
    if (!S.pickSel) S.pickSnap = bedsOf('me').join('|');   // a fresh pick: remember the beds you have now
    const sel = S.pickSel || (S.pickSel = bedsOf('me').slice()), o = ownerOf(bed);
    if (sel.includes(bed)) { const p = roomsInUse()[bed]; if (p && p.nurse === 'me') { toast('You have a patient in that bed.'); return; } S.pickSel = sel.filter((b) => b !== bed); return; }
    if (o && o !== 'me') { toast(`${esc((staff(o) || {}).name || 'Someone')} has ${esc(bed)}.`); return; }
    const no = bedUsable(bed); if (no) { toast(`${esc(no)}.`); return; }
    // one bed each (Supervisor v2): tapping another bed swaps to it
    if (sel.some((b) => { const p = roomsInUse()[b]; return p && p.nurse === 'me'; })) { toast('You have a patient in your bed. Hand over or finish first.'); return; }
    S.pickSel = [bed];
    const mate = D.BEDS.find((b) => b !== bed && roomIdOf(b) === roomIdOf(bed) && ownerOf(b) && ownerOf(b) !== 'me');
    if (mate) toast(`${esc(first(ownerOf(mate)))} has ${esc(mate)}. When you press Done they're asked to share ${esc(roomWord(roomIdOf(bed)))} (1 minute).`);
    else if (kidsOnly(bed)) toast(`${esc(bed)} is Paediatric: you'll get patients under 18 there.`);
  }
  // The Supervisor wins (the user, 21 Nov 2026): Pick your room closes, unsaved, when the Supervisor places you.
  function pickClose(msg) { Object.assign(S, { pick: false, pickSel: null, pickSnap: null }); if (S.fp === 'pick') fpClose(); if (msg) toast(msg, 6000); }
  const supPutYou = () => { const o = S.order, bed = o && o.bed ? BED_LABEL[o.bed] || o.bed_label || o.bed : null;
    return o && o.kind === 'off' ? 'The Supervisor has just taken you off your bed.' : `The Supervisor has just put you in ${esc(o && o.room ? roomWord(String(o.room)) : bed || 'a room')}.`; };
  async function pickDone() {
    const want = (S.pickSel || []).slice(), have = bedsOf('me');
    if (!want.length) { toast('Pick a bed first.'); return; }   // never an empty take
    // your beds changed while you were picking (the Supervisor placed you): theirs stands, nothing is sent
    if (S.pickSnap != null && have.join('|') !== S.pickSnap) { pickClose(S.order ? supPutYou() : `Your bed changed while you were picking: you have ${esc(have.join(', ') || 'no bed')} now.`); render(); return; }
    if (want.length === have.length && want.every((b) => have.includes(b))) { pickClose(); render(); return; }
    // one bed is a switch on the server (0097): the old bed is let go only when the new one is taken, and kept while a partner ask waits
    try { const r = await rpc('chart_take_beds', { p_beds: want.map(bedId) }) || {}; pickClose();
      const mate = D.BEDS.find((b) => b !== want[0] && roomIdOf(b) === roomIdOf(want[0]) && ownerOf(b) && ownerOf(b) !== 'me');
      toast(r.partner_pending ? `Asked ${esc(mate ? first(ownerOf(mate)) : 'them')} to share ${esc(roomWord(roomIdOf(want[0])))}. You get ${esc(want[0])} if they say yes${have.length ? `; you keep ${esc(have.join(', '))} until then` : ''}.` : `Your bed: ${esc(want.join(', '))}. Press Ready when you're free.`); }
    catch (e) { if (e.hint === 'sup_order') pickClose(esc(e.message)); else toast(esc(e.message)); }   // 0098: a Supervisor order in the last minute wins
    await poll(true);
  }

  // Supervisor actions on people and rooms (§5)
  function setRole(sid, k, sure) { const m = mine(sid), cur = S.staffRole[sid]; if (!k || k === cur) return;
    if (m.length && !sure) { S.roleAsk = k; return; }
    S.roleAsk = null;
    call('chart_set_role_for', { p_person: idOf(sid), p_role: ROLE_OUT[k] || null, ...(m.length ? { p_hand_back_note: `${first(sid)}'s role was changed by the supervisor` } : {}) },
      `${esc((staff(sid) || {}).name || '')} is now ${esc(ROLE_NAME[k] || 'Off the Chart')}.${m.length ? ' Their patients are back in the queue, in their beds.' : ''}`); }
  function gone(sid) { S.face = null; call('chart_theyve_gone', { p_person: idOf(sid) }, `${esc((staff(sid) || {}).name || '')} marked as gone. Their patients are first in the queue.`); }
  function giveRoom(sid, id, move) {
    if (S.roomCfg[id] && S.roomCfg[id].closed) { toast(`${esc(roomWord(id))} is closed${S.roomCfg[id].why ? ': ' + esc(S.roomCfg[id].why) : ''}.`); return; }
    const take = D.BEDS.filter((b) => roomIdOf(b) === id && !bedUsable(b) && (!ownerOf(b) || ownerOf(b) === sid)).slice(0, D.LIMIT);
    if (!take.length) { toast(`Every bed in ${esc(roomName(id))} already has someone.`); return; }
    const withP = bedsOf(sid).filter((b) => roomIdOf(b) !== id && roomsInUse()[b]);
    if (withP.length && !move) { S.pendRoom = { sid, id }; return; }
    S.pendRoom = null;
    call('chart_give_room', { p_person: idOf(sid), p_beds: take.map(bedId), p_move_patients: !!move }, `${esc((staff(sid) || {}).name || '')} now has ${esc(take.join(' and '))}.`);
  }
  function giveTo(p, sid, bed, force) {
    S.teamWarn = null;
    return call('chart_assign', { p_case: p.id, p_bed: bedId(p.room || bed), p_person: idOf(sid), p_override: !!force },
      `${esc(p.name)} given to ${esc((staff(sid) || {}).name || '')}. They have a minute to accept.`,
      { not_their_team: () => { S.teamWarn = { pid: p.id, sid, bed }; } });
  }
  const teamWarnPanel = () => { if (!S.teamWarn) return ''; const w = S.teamWarn, p = byId(w.pid), x = staff(w.sid) || {}; if (!p) return '';
    return `<div class="move-ask warn-ask" role="alertdialog" aria-label="Not their team"><b>Not their team</b><span>${esc(p.name)}'s main team is <b>${esc(teamsOf(p)[0])}</b>. ${esc(x.name || '')} is working <b>${esc(staffDept(w.sid) || '')}</b>. Give them anyway?</span>
      <div class="row-btns"><button type="button" class="btn warn" data-a="twyes">Give anyway</button><button type="button" class="btn ghost" data-a="twno">Cancel</button></div></div>`; };
  function dropOnBed(pid, bed) {
    const p = byId(pid), o = ownerOf(bed), other = roomsInUse()[bed];
    const no = dropWhy(p, bed); if (no) { toast(`${esc(no)}.`); return; }
    S.pd = null;
    if (p.stage === 'incoming') { pdDrop({ pid, bed }); return; }   // Q11: reserve the bed for the ambulance
    const rc = S.roomCfg[roomIdOf(bed)] || {};
    if (rc.kids && !isChild(p) && !other) { S.pd = { pid, bed, step: 'kids' }; return; }   // Q16
    if (p.nurse && o && o !== p.nurse && !other) { S.pd = { pid, bed, step: 'holder' }; return; }   // Q10
    if (p.stage === 'queue' && !p.room && !other) {
      if (!o) { S.who = { pid, bed }; return; }
      giveTo(p, o, bed); return; }
    planMove(pid, bed);
  }
  function dropOnPerson(pid, sid) {
    const p = byId(pid);
    if (p.stage !== 'queue') { if (p.nurse === sid) { toast(`${esc(p.name)} is already ${esc(first(sid))}'s.`); return; } S.pd = { pid, sid, step: 'confirm' }; return; }
    const bed = p.room || bedPick(p, sid);
    if (!bed) { toast(`${esc((staff(sid) || {}).name || '')} has no free bed${bedsOf(sid).length ? ' that fits' : ': drag them onto a room first'}.`); return; }
    giveTo(p, sid, bed);
  }
  function endSession() { S.endSess = false; call('chart_session_end', { p_close_all: true }, (r) => `Session ended. ${(r.open || []).length} open case${(r.open || []).length === 1 ? '' : 's'} closed as Closed at end of session. Nothing was deleted.`); }
  function handover(id) { S.incDone = true; call('chart_handover', { p_case: id, p_note: 'Handed over at the ER' }, 'Handed over: they’re in the queue with your colour and note.'); }
  // Only what is being changed is sent (the server keeps the rest). Sending this device's whole copy could quietly reopen
  // a room another supervisor had closed since the last poll (the user, 20 Nov 2026: a closed room stays closed until
  // someone opens it).
  function roomSet(id, ch) {
    const next = { p_room: id, p_department: null, p_who: null, p_closed: null, p_closed_reason: null, ...ch };
    return call('chart_room_set', next, ch.p_closed === true ? `${esc(roomWord(id))} is closed. Nobody can take it.` : ch.p_closed === false ? `${esc(roomWord(id))} is open again.` : `${esc(roomWord(id))} updated.`); }

  // ---------- shared pieces ----------
  const teamPick = (sel, attr) => `<div class="chips" role="group" aria-label="Teams">${[...D.CARE_DEPTS.map((x) => x[0]), 'Any'].map((t) => { const i = sel.indexOf(t);
    return `<button type="button" class="chip team${i >= 0 ? ' on' : ''}" aria-pressed="${i >= 0}" style="--dc:${deptColour(t)}" ${attr}="${t}">${t === 'Any' ? 'Any team' : t}${i === 0 && t !== 'Any' && sel.length > 1 ? ' <i>main</i>' : ''}</button>`; }).join('')}</div>`;
  const chip = (label, on, attr) => `<button type="button" class="chip${on ? ' on' : ''}" aria-pressed="${!!on}" ${attr}>${esc(label)}</button>`;
  const urgPicker = (sel, attr) => `<div class="upick" role="radiogroup" aria-label="Colour">${[1, 2, 3, 4, 5].map((n) => `<button type="button" role="radio" aria-checked="${sel === n}" class="${sel === n ? 'on' : ''}" style="--u:${U(n).colour};--ui:${U(n).ink}" ${attr}="${n}"><b>${U(n).name}</b><span>${U(n).label}</span><small>${U(n).what} ${U(n).within}.</small></button>`).join('')}</div>
    <p class="explain">${sel ? `<b>${U(sel).name} · ${U(sel).label}:</b> ${U(sel).what} ${U(sel).within}.` : 'Tap a colour, or answer the questions below. Each colour says how soon they should be seen.'}</p>`;
  const colourQs = (attr) => `<div class="cq"><span>Not sure? Ask these, top to bottom. The first “yes” is the colour.</span>${D.COLOUR_QUESTIONS.map(([n, q]) => `<button type="button" class="cq-q" style="--u:${U(n).colour}" ${attr}="${n}"><i></i><span>${esc(q)}</span><b>${U(n).name}</b></button>`).join('')}</div>`;
  const careTag = (p) => (p.careNotes ? `<span class="care-note" title="Care notes">${esc(p.careNotes)}</span>` : '');
  const pnameRow = (p, extra = '') => `<div class="wl-m"><b>${esc(p.name)}${careTag(p)}${p.stage === 'checkin' ? '' : teamChips(p)}${flags(p)}</b><small>${upill(p.urgency)} ${esc(p.symptoms.join(', ') || (p.symKnown ? 'No symptoms given' : ''))}${extra}</small></div>`;
  // Waiting in a room for someone to take them: their own colour stays, plus a small pulsing bell (owner, 19 Nov 2026).
  const bell = '<span class="wait-bell" role="img" aria-label="Waiting for someone to take them" title="Waiting for someone to take them"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg></span>';
  const handbackFlag = (p) => (p.handback && p.room ? `<div class="wir" style="--u:${U(p.urgency).colour}"><b>${bell}Waiting in ${esc(p.room || 'their room')}</b><span>Handed over by ${esc(first(p.handback.by))} ${ago(p.handback.at)} ago: “${esc(p.handback.note)}”</span></div>` : '');
  const vitalCards = (p) => { const l = latest(p); if (!p.vitals.length) return '<p class="muted">No numbers yet. Add them from the monitor.</p>';
    return `<div class="vgrid">${D.VITALS.filter((v) => v.key !== 'dia' && l[v.key] != null).map((v) => { const val = v.key === 'sys' ? `${l.sys}/${l.dia ?? '–'}` : l[v.key];
      return `<div class="vcard ${vstate(v, l[v.key])}"><small>${v.key === 'sys' ? 'Blood pressure' : v.name}</small><b>${esc(val)}<i>${v.unit}</i></b><em>${vrange(v, l[v.key], v.key === 'sys' ? '90/60–120/80' : `${v.lo}–${v.hi}`)}</em></div>`; }).join('')}</div>`; };
  const vitalForm = () => `<div class="vform">${D.VITALS.map((v) => { const val = S.vdraft[v.key] ?? ''; return `<label class="vin ${vstate(v, val)}"><span>${v.name} <i>${v.unit}</i></span><input type="number" inputmode="decimal" step="${v.step || 1}" data-v="${v.key}" value="${esc(val)}" placeholder="–"><small>${vrange(v, val, `${v.lo}–${v.hi}`)}</small></label>`; }).join('')}</div>
    <button type="button" class="btn" data-a="vsave">Save numbers</button>`;
  const byWho = (c) => (c.by === 'desk' ? 'front desk' : c.by === 'self' ? 'the patient (online)' : first(c.by));
  const colourHistory = (p) => `<ol class="tl">${p.colourLog.map((c) => `<li><time>${clock(c.at)}</time><span>${c.confirm ? 'Confirmed' : c.from && c.from !== c.to ? `${esc(U(c.from).name)} → ` : 'Set to '}<b>${esc(U(c.to).name)}</b> · ${esc(byWho(c))}${c.note ? ' · ' + esc(c.note) : ''}</span></li>`).join('')}</ol>`;
  const timeline = (p) => { const ev = [{ at: p.arrived, t: p.source === 'online' ? 'Checked in online' : 'Checked in at the front desk' },
      ...p.colourLog.map((c) => ({ at: c.at, t: `Colour ${c.confirm ? 'confirmed' : 'set'}: ${U(c.to).name} · ${byWho(c)}` })),
      ...(p.takenAt && !(p.log || []).length ? [{ at: p.takenAt, t: `Taken by ${first(p.nurse) || 'staff'}` }] : []), ...(p.log || []),
      ...(p.consults || []).map((c) => ({ at: c.at, t: `${REQ[c.type][0]} · ${first(c.by)}${c.text ? ': ' + c.text : ''}` })),
      ...(p.moves || []).map((m) => ({ at: m.at, t: `${m.how === 'swapped' ? 'Swapped' : 'Moved'} ${m.from ? 'from ' + m.from + ' ' : ''}to ${m.to || 'Up next'} · ${first(m.by)}` })),
      ...p.vitals.map((v) => ({ at: v.at, t: `Numbers taken · ${first(v.by)}` })), ...p.did.map((d) => ({ at: d.at, t: `${d.what} · ${first(d.by)}` })),
      ...p.orders.map((o) => ({ at: o.at, t: `Asked for ${o.what} · ${first(o.by)}` })), ...p.orders.filter((o) => o.done).map((o) => ({ at: o.done, t: `${o.what} done · ${first(o.doneBy)}${o.result ? ' · ' + o.result : ''}` }))]
      .sort((a, b) => new Date(a.at) - new Date(b.at));
    return `<ol class="tl">${ev.map((e) => `<li><time>${clock(e.at)}</time><span>${esc(e.t)}</span></li>`).join('')}</ol>`; };
  const ratingRO = (p) => `<div class="stars ro" role="img" aria-label="${p.rating} of 5">${[1, 2, 3, 4, 5].map((n) => `<span class="${p.rating >= n ? 'on' : ''}">★</span>`).join('')}</div>`;
  const ratingField = (p, c) => (p.rating
    ? `<div class="f"><span>How was their visit? <em class="rated">${p.ratedBy === 'desk' ? 'Entered by Reception for the patient' : 'Rated by the patient'} · locked</em></span>${ratingRO(p)}</div>`
    : `<div class="f"><span>How was their visit? <em>ask them, 1 to 5. Saved for good when you press Checked out</em></span><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="${c.rating >= n ? 'on' : ''}" data-star="${p.id}" data-v="${n}" aria-label="${n} of 5">★</button>`).join('')}</div></div>`);
  const papers = (p, outcome, follow) => `<div class="papers"><div class="pp-head"><img src="assets/cbh-icon.svg" alt="" width="22" height="22"><b>CareBeyond Hospital</b><span>Discharge papers</span></div>
    <dl><dt>Patient</dt><dd>${esc(p.name)}${p.age ? ', ' + p.age : ''}${p.roblox ? ' · @' + esc(p.roblox) : ''}</dd><dt>Visit</dt><dd>Arrived ${clock(p.arrived)} · ${ago(p.arrived)}</dd>
    <dt>What was wrong</dt><dd>${esc(p.diagnosis || 'Not decided')}${p.urgency ? ' · ' + esc(U(p.urgency).name) : ''}</dd>
    <dt>What we did</dt><dd>${esc([...p.did.map((d) => d.what), ...p.orders.filter((o) => o.done).map((o) => o.what)].join(', ') || 'Nothing recorded')}</dd>
    <dt>Outcome</dt><dd>${outcome ? esc(outName(outcome)) : 'Pick one above'}</dd>${p.advice ? `<dt>Advice</dt><dd>${esc(p.advice)}</dd>` : ''}${follow ? `<dt>Follow-up</dt><dd>${esc(follow)}</dd>` : ''}
    <dt>Treated by</dt><dd>${esc([p.nurse && title(p.nurse), p.doctor && first(p.doctor)].filter(Boolean).join(' · ') || '–')}</dd></dl></div>`;
  // ---------- COMPUTER sections ----------
  function deskSection() {
    if (S.deskBy !== 'me' && S.role !== 'super') return `<div class="pane-pad"><div class="closed-desk">
      <div class="cd-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 18h16M6 18V9h12v9M9 9V6h6v3"/></svg></div>
      <h2>Front Desk</h2><p>${S.deskBy ? `${esc(first(S.deskBy))} is on the desk.` : 'Nobody is on the desk right now.'} Anyone on shift can work it, like the receptionist in game: check people in and set their colour, call them in when someone takes them, and check them out.</p>
      <button type="button" class="btn big" data-a="deskOn">Work the front desk</button>
      <p class="muted small">While nobody is on the desk, online check-ins join Up next with the colour they picked, and staff call their own patients in.</p></div></div>`;
    const tabs = [['checkin', 'Check in', toConfirm().length], ['queue', 'Up next', upNext().length], ['checkout', 'After-care', 0]];
    let body = '';
    if (S.deskTab === 'checkin') body = `${S.npOpen ? newPatient() : '<button type="button" class="btn" data-a="npopen">+ Walk-in patient</button>'}
      <section class="card"><div class="card-head"><h3>Checked in online <span class="count">${toConfirm().length}</span></h3>${S.online ? '' : '<span class="tag-warn">Online check-in closed: walk-ins only</span>'}</div>
        ${toConfirm().length ? `<ul class="wlist">${toConfirm().map((p) => `<li style="--u:#9aa9c4"><span class="ubar"></span>${pnameRow(p, ` · said “${esc(p.said || '–')}” · suggested ${esc(U((p.suggestedEsi || fromSaid[p.said] || 4)).name)}`)}<span class="wl-t" data-since="${new Date(p.arrived).toISOString()}">${ago(p.arrived)}</span>
          <span class="row-btns"><button type="button" class="btn small" data-cconf="${p.id}" data-c="${(p.suggestedEsi || fromSaid[p.said] || 4)}">Confirm ${esc(U((p.suggestedEsi || fromSaid[p.said] || 4)).name)}</button><button type="button" class="btn small ghost" data-confirm="${p.id}">Change</button></span>${S.confirmFor === p.id ? `<div class="sendbox"><div class="f"><span>Which teams? <em>first = main</em></span>${teamPick(S.cdept[p.id] || [], `data-cdeptp="${p.id}" data-v`)}</div><div class="f"><span>Set their colour</span>${urgPicker(null, `data-cconf="${p.id}" data-c`)}</div>${colourQs(`data-cconf="${p.id}" data-c`)}</div>` : ''}</li>`).join('')}</ul>`
          : '<p class="muted">Nobody to confirm. Online check-ins appear here.</p>'}</section>`;
    if (S.deskTab === 'queue') body = `<section class="card"><div class="card-head"><h3>Up next <span class="count">${upNext().length}</span></h3><span class="muted small">Prioritised first, then colour, then longest wait.</span></div>
      ${upNext().length ? `<ol class="wlist qlist">${upNext().map((p, i) => `<li style="--u:${U(p.urgency).colour}" class="${p.handback ? 'hb' : ''}"><span class="qn">${i + 1}</span>${pnameRow(p, ` · ${p.room ? `${bell}<b class="wir-inline">Waiting in ${esc(p.room)}</b>` : `in ${esc(D.WAITING_ROOM)}`}${p.bumped ? ' · <b>prioritised</b>' : ''}${p.lost ? ' · <b>needs a new nurse</b>' : ''}${p.flag ? ' · <b>handed over 3 times</b>' : ''}`)}
        <span class="wl-t ${tooLong(p) ? 'late' : ''}" data-since="${new Date(p.queuedAt).toISOString()}">${ago(p.queuedAt)}</span>
        <span class="row-btns">${tooLong(p) ? `<button type="button" class="btn small warn" data-recheck="${p.id}">Re-check</button>` : ''}<button type="button" class="btn small ghost" data-bump="${p.id}">${p.bumped ? 'Remove priority' : 'Prioritise'}</button><button type="button" class="btn small ghost" data-lbbs="${p.id}">Left before being seen</button><button type="button" class="btn small ghost" data-edit="${p.id}">Edit</button></span>
        ${handbackFlag(p)}${S.editFor === p.id ? editBox(p) : ''}${S.recheckFor === p.id ? `<div class="sendbox"><div class="f"><span>They've waited ${ago(p.queuedAt)}. Ask how they are now: has the colour changed?</span>${urgPicker(p.urgency, `data-rc="${p.id}" data-c`)}</div></div>` : ''}</li>`).join('')}</ol>`
        : '<p class="muted">Nobody is waiting.</p>'}</section>
      ${(() => { const cl = P().filter((x) => x.stage === 'care' && x.phase === 'called' && x.calledOut); return cl.length ? `<section class="card"><div class="card-head"><h3>Called in <span class="count">${cl.length}</span></h3><span class="muted small">Until the nurse has them</span></div><ul class="wlist">${cl.map((x) => `<li style="--u:${U(x.urgency).colour}"><span class="ubar"></span>${pnameRow(x, ` · ${esc(x.room)} · ${esc(title(x.nurse))}`)}<span class="wl-t">Called ${elapsed(x.calledOutAt || x.calledAt)}</span></li>`).join('')}</ul></section>` : ''; })()}
      ${inCare().filter((p) => !callOuts().includes(p)).length ? `<details class="card with-staff"${S.editFor && byId(S.editFor) && byId(S.editFor).stage === 'care' && !callOuts().includes(byId(S.editFor)) ? ' open' : ''}><summary><h3>With staff <span class="count">${inCare().filter((p) => !callOuts().includes(p)).length}</span></h3><span class="muted small">Edit to add a team</span></summary>
        <ul class="wlist">${inCare().filter((p) => !callOuts().includes(p)).map((p) => `<li style="--u:${U(p.urgency).colour}"><span class="ubar"></span>${pnameRow(p, ` · ${esc(p.room || p.where || '')} · ${esc(first(p.nurse))} · ${esc(status(p))}`)}<span></span><span class="row-btns"><button type="button" class="btn small ghost" data-edit="${p.id}">Edit</button></span>${S.editFor === p.id ? editBox(p) : ''}</li>`).join('')}</ul></details>` : ''}`;
    if (S.deskTab === 'checkout') body = `<p class="muted small">Discharged patients. Their case is already closed: open one only if they come back to the desk.</p>` + (checkouts().length ? checkouts().map((p) => { const c = S.checkout[p.id] || (S.checkout[p.id] = { follow: '', rating: 0 });
      if (S.backFor !== p.id) return `<section class="card cb-row"><div><b>${esc(p.name)}</b> <small class="muted">${esc(outName(p.outcome))} · discharged by ${esc(title(p.nurse))} · ${ago(p.closedAt || p.arrived)} ago${p.papersGiven ? ' · papers given' : ''}${p.rating ? ' · rated ' + p.rating + '/5' : ''}</small></div><button type="button" class="btn small ghost" data-back="${p.id}">Came back to the desk</button></section>`;
      return `<section class="card"><div class="card-head"><h3>${esc(p.name)} <small>discharged by ${esc(title(p.nurse))} · ${ago(p.closedAt || p.arrived)} ago</small></h3><button type="button" class="link" data-back="${p.id}">Close</button></div>${papers(p, p.outcome, c.follow)}
        <div class="f"><span>Follow-up <em>(optional)</em></span>${c.follow ? `<span class="res-v">${esc(c.follow)} <button type="button" class="link" data-furm="${p.id}">Change</button></span>` : fbox('fu' + p.id, 'follow', '', 'e.g. come back if it gets worse', 'Save')}</div>
        ${ratingField(p, c)}
        <div class="row-btns"><button type="button" class="btn" data-out-done="${p.id}">Done</button></div></section>`; }).join('') : '<section class="card"><p class="muted">Nobody discharged yet.</p></section>');
    const calls = callOuts();
    return `<div class="pane-pad desk"><div class="pane-head"><div><h2>Front Desk</h2><p class="muted">${S.role === 'super' ? (S.deskBy ? `${esc(first(S.deskBy))} is on Reception; you can help` : 'Nobody is on Reception: the waiting list is yours') : 'You\u2019re on Reception'} · ${upNext().length} waiting in ${esc(D.WAITING_ROOM)}</p></div></div>
      ${incomingStrip()}${bedStrip()}
      ${calls.length ? `<section class="callouts" aria-label="Call them in">${calls.map((p) => `<div class="callout" style="--u:${U(p.urgency).colour}"><span class="co-say">Call them in · say in game</span><b>“${esc(say(p))}”</b><span class="row-btns"><button type="button" class="btn ghost" data-edit="${p.id}">Edit</button><button type="button" class="btn" data-called="${p.id}">Called in</button></span>${S.editFor === p.id ? editBox(p) : ''}</div>`).join('')}</section>` : ''}
      <div class="dtabs" role="tablist">${tabs.map(([k, l, n]) => `<button type="button" role="tab" aria-selected="${S.deskTab === k}" data-dtab="${k}">${l}${n ? ` <i class="${k !== 'queue' ? 'red' : ''}">${n}</i>` : ''}</button>`).join('')}</div>${body}</div>`;
  }
  function newPatient() {
    const d = S.draft, ok = d.name.trim() && d.urgency;
    return `<section class="card np-panel"><div class="card-head"><h3>Walk-in patient</h3><button type="button" class="link" data-a="npx">Cancel</button></div>
      <div class="row2"><label class="f"><span>Name</span><input id="d-name" value="${esc(d.name)}" placeholder="e.g. Anna S." autocomplete="off"></label>
      <label class="f"><span>Roblox username <em>optional</em></span><input id="d-roblox" value="${esc(d.roblox)}" autocomplete="off"></label></div>
      <label class="f age-f"><span>Age <em>under 18 goes to a Paediatric room</em></span><input id="d-age" type="number" inputmode="numeric" min="1" max="120" value="${esc(d.age)}" placeholder="e.g. 25"></label>
      <div class="row2"><div class="f"><span>Pain <em>0 to 10</em></span><div class="chips pain-pick">${[0, 2, 4, 6, 8, 10].map((n) => `<button type="button" class="chip${S.draft.pain === n ? ' on' : ''}" data-dpain="${n}">${n}</button>`).join('')}</div></div>
      <div class="f"><span>Started</span><div class="chips">${[['just_now', 'Just now'], ['today', 'Today'], ['days', 'Days ago'], ['longer', 'Longer']].map(([k, l]) => `<button type="button" class="chip${S.draft.onset === k ? ' on' : ''}" data-donset="${k}">${l}</button>`).join('')}</div></div></div>
      <label class="f"><span>Care notes <em>optional, e.g. uses a wheelchair, hard of hearing</em></span><input id="d-care" value="${esc(S.draft.care || '')}" maxlength="200" autocomplete="off"></label>
      <div class="f"><span>Symptoms <em>type each one, Enter to add</em></span>${tagList(d.symptoms, 'data-dsymrm')}${fbox('sym', 'sym', '', 'e.g. headache, hurt left arm', 'Add')}</div>
      <div class="f"><span>Triage colour</span>${urgPicker(d.urgency, 'data-durg')}</div><details class="cq-fold"${d.urgency ? '' : ''}><summary>Not sure? Ask these questions</summary>${colourQs('data-durg')}</details>
      <div class="f"><span>Teams <em>optional; the first is their main team</em></span>${teamPick(d.teams || [], 'data-ddept')}</div>
      <div class="np-foot"><button type="button" class="btn" data-a="add"${ok ? '' : ' disabled'}>Check in to the queue</button><span class="muted small">${ok ? `${esc(d.name.trim())} · ${esc(U(d.urgency).name)}` : 'Needs a name and a triage colour.'}</span></div></section>`;
  }
  // ---------- small shared pieces for the roles ----------
  const initial = (sid) => (staff(sid) ? nm(sid).replace('Dr. ', '')[0] : '?');
  const face = (sid, o = {}) => { if (!sid) return ''; const pic = avatarSrc(sid, 64);
    return `<span class="face${sid === 'me' ? ' me' : ''}${pic ? ' pic' : ''}${o.cls ? ' ' + o.cls : ''}" data-hsid="${esc(sid)}"${o.drag ? ` data-dragsid="${esc(sid)}" data-svface="${esc(o.room || '')}"` : ''} role="img" aria-label="${esc(nm(sid))}" style="--dc:${deptColour(staffDept(sid))}${pic ? `;background-image:url(&quot;${esc(pic)}&quot;)` : ''}">${pic ? '' : esc(initial(sid))}</span>`; };
  // Request tags: full words; short forms only on the compact floor-plan beds, with the full word on hover.
  const RT = { doctor: 'Doctor', surgery: 'Surgery', imaging: 'Imaging', help: 'Assist', lab: 'Lab', pharmacy: 'Pharmacy' }, RTS = { doctor: 'Dr', surgery: 'Surg', imaging: 'Img', help: 'Assist', lab: 'Lab', pharmacy: 'Pharm' };
  // one tag for each place orders are with, however many are open (the one still waiting wins)
  const flagReqs = (p) => { const l = reqsFor(p); return l.filter((r) => !isOrd(r) || r === (l.find((x) => x.type === r.type && !x.acceptedBy) || l.find((x) => x.type === r.type))); };
  const flags = (p, short) => [...flagReqs(p).map((r) => { const ok = !!r.acceptedBy, lv = reqLevel(r);
      return `<span class="rq-ic rt ${ok ? 'rt-ok' : 'rt-wait'}${lv === 'stuck' || lv === 'late' ? ' late' : ''}" title="${esc(REQ[r.type][0])}: ${r.type === 'imaging' ? 'off the ward at Radiology' : ok ? `${esc(nm(r.acceptedBy))} ${isOrd(r) ? 'has it' : r.hereAt ? 'is here' : 'is on the way'}` : 'waiting for someone to take it'}">${(short ? RTS : RT)[r.type]}</span>`; }),
    codeFor(p) ? '<span class="rq-ic code">CODE</span>' : '', p.npc ? '<span class="rq-ic npc">NPC</span>' : ''].join('');
  const noShowBtn = (p) => (since(p.calledAt) >= SEC(300) ? `<button type="button" class="btn small warn" data-noshow="${p.id}">No show</button>` : `<span class="muted small">No show after ${countdown(p.calledAt, 300)}</span>`);
  const incomingStrip = () => { const l = S.incoming.filter((i) => !i.done); return l.length ? `<div class="inc-strip"><span>Incoming by ambulance</span>${l.map((i) => `<span class="q-chip inc ro" style="--u:${U(i.urgency).colour}"><b>${esc(i.name)}</b><small>${esc(U(i.urgency).name)} · ${since(i.at) >= SEC(i.eta * 60) ? 'arriving now' : 'ETA ' + countdown(i.at, i.eta * 60)}</small></span>`).join('')}</div>` : ''; };
  const bedStrip = () => `<div class="bed-strip" aria-label="Beds"><span>Beds</span>${D.BEDS.map((b) => { const q = roomsInUse()[b], o = ownerOf(b);
    return `<span class="bs${q ? ' used' : ''}${closedBed(b) ? ' closed' : ''}" style="${q ? `--u:${U(q.urgency).colour}` : ''}" title="${esc(b)}${o ? ' · ' + esc(nm(o)) : ' · nobody'}${q ? ' · ' + esc(q.name) : ' · free'}">${esc(b.replace(' Bed ', ''))}${o ? `<i>${esc(initial(o))}</i>` : ''}</span>`; }).join('')}</div>`;
  // ---------- THE NEXT-STEP BAR (Alpha's flow audit #1): exactly one primary, worked out from where the patient really is ----------
  const myReq = (p) => S.reqs.find((r) => r.pid === p.id && isOpenReq(r) && r.type !== 'imaging' && (r.acceptedBy === 'me' || (!r.acceptedBy && ['oncall', 'orders'].includes(S.role) && canAccept(r))));
  const youAre = (sid, verb) => (sid === 'me' ? `You're ${verb}` : `${first(sid)} is ${verb}`);
  // The minimum record before Discharge is the primary (audit §3). Returns what's still missing.
  const minMissing = (p, o) => { const m = [], base = ['home', 'follow', 'admit'].includes(o);
    if (base && !p.colourConfirmed) m.push('the triage colour confirmed'); if (base && !(p.did.length || (p.notes || '').trim())) m.push('care given (or a note)');
    if (o === 'follow' && !(S.lv.follow || '').trim()) m.push('the follow-up (what and when)'); if (o === 'admit' && !(S.lv.admit || '').trim()) m.push('where they are admitted to');
    if (o === 'left' && !(S.lv.left || '').trim()) m.push('a one-line note'); return m; };
  const OUT_BTN = { home: 'Discharge home', follow: 'Discharge with follow-up', admit: 'Admit', left: 'Close: left against advice' };
  // nextBar(p): { step, text, primary, more } or null. Buttons use the same data-* actions on computer and phone.
  function nextBar(p) {
    const btn = (attrs, label, extra = '') => `<button type="button" class="btn r-next" ${attrs}>${label}${extra}</button>`;
    const sec = (attrs, label) => `<button type="button" class="btn small ghost" ${attrs}>${label}</button>`;
    if (S.role === 'orders') { const o = S.reqs.find((x) => x.pid === p.id && isOpenReq(x) && !x.acceptedBy && canAccept(x));
      return o ? { step: `${REQ[o.type][0]} order`, text: `${esc(o.note)} · from ${esc(title(o.by))}`, primary: btn(`data-accept="${o.id}"`, 'Accept order') } : null; }
    const r = S.role === 'oncall' && myReq(p);
    if (r) {
      if (!r.acceptedBy) return { step: `${REQ[r.type][0]} request`, text: `From ${title(r.by)}${r.note ? `: “${esc(r.note)}”` : ''}`, primary: btn(`data-accept="${r.id}"`, 'Accept request') };
      if (!r.hereAt) return { step: 'On the way', text: `${youAre('me', 'on the way')} to ${esc(roomOf(p).replace(/^Room /, 'room '))}.`, primary: btn(`data-here="${r.id}"`, 'Arrived at bedside') };
      if (S.finishAsk === r.id) return { step: 'Finish consult', text: 'Finish without a note? A line of findings helps the nurse.', primary: btn(`data-rqfinish="${r.id}" data-force="1"`, 'Finish without a note'), more: sec('data-a="finishno"', 'Write one') };
      return { step: 'Your findings', text: `<textarea id="rqf-${r.id}" class="rqf" rows="2" placeholder="${r.type === 'help' ? 'What you helped with' : 'What you found, any orders, the plan'}">${esc((S.rqf || {})[r.id] || '')}</textarea>`,
        primary: btn(`data-rqfinish="${r.id}"`, 'Finish consult'), more: r.type === 'surgery' && r.mode === 'take' ? sec(`data-transfer="${r.id}"`, 'Take to Pre-Op') : '' };
    }
    if (S.role === 'super' && p.stage === 'queue') return { step: status(p), text: `Waiting ${ago(p.queuedAt) === 'just now' ? 'since just now' : ago(p.queuedAt)}${teamsOf(p)[0] !== 'Any' ? ' · ' + esc(teamsOf(p).join(' + ')) : ''}. Drag them onto a bed or a person, or place them here.`, primary: btn(`data-place="${p.id}"`, S.placeFor === p.id ? 'Choose a lit bed…' : 'Place…') };
    if (p.nurse !== 'me' || p.stage !== 'care') return null;
    if (p.phase === 'assigned') return { step: 'New patient', text: `Accept within a minute${p.handback ? ` · handed over: “${esc(p.handback.note)}”` : ''}.`, primary: btn(`data-gotit="${p.id}"`, 'Accept patient', ` <small class="gi-t">${countdown(p.assignedAt, 60)}</small>`) };
    if (p.phase === 'called') return { step: 'Called to room', text: `${S.deskBy ? `Reception ${p.calledOut ? 'has called them in' : 'is calling them in'}. ` : ''}Collect them from ${esc(D.WAITING_ROOM)}, or say in game: <b>“${esc(say(p))}”</b>`, primary: btn(`data-withpt="${p.id}"`, 'Patient is with me'), more: since(p.calledAt) >= SEC(300) ? sec(`data-noshow="${p.id}"`, 'No show') : '' };
    if (S.tab === 'leave' && !isPhone() || (isPhone() && top().s === 'p-leave')) {
      if (!S.outcome) return { step: 'Discharge', text: 'Choose an outcome below.', primary: btn('disabled', 'Discharge') };
      const miss = minMissing(p, S.outcome);
      if (!miss.length) return { step: 'Discharge', text: `${esc(outName(S.outcome))}. Check the papers below.`, primary: btn('data-a="leavego"', OUT_BTN[S.outcome]) };
      if (S.outcome === 'left') return { step: 'Discharge', text: 'Add a one-line note about what happened (below).', primary: btn('disabled', OUT_BTN.left) };
      if (S.forceAsk) return { step: 'Discharge', text: `Nothing's written yet (missing: ${esc(miss.join(', '))}). Discharge anyway?`, primary: btn('data-a="leaveforce"', 'Discharge anyway'), more: sec('data-a="forceno"', 'Cancel') };
      return { step: 'Discharge', text: `Still missing: ${esc(miss.join(', '))}.`, primary: '', more: sec('data-a="forceask"', `${OUT_BTN[S.outcome]} anyway…`) };
    }
    if (p.phase === 'transferred') return { step: 'Transferred to you', text: 'When you\u2019re done, record the outcome.', primary: btn(`data-discharge="${p.id}"`, 'Discharge') };
    if (!p.colourConfirmed) return { step: 'Assessment', text: `Confirm their triage colour: ${upill(p.urgency)}`, primary: btn('data-a="pconfirm"', 'Looks right'), more: sec('data-a="urgopen"', 'Change') };
    if (!p.vitals.length && !(S.skipVit || {})[p.id]) return { step: 'Assessment', text: 'Add their vitals: copy them from the monitor.', primary: btn('data-a="vopen"', 'Add vitals'), more: sec(`data-skipvit="${p.id}"`, 'Skip') };
    if (!(p.did.length || (p.notes || '').trim())) return { step: 'Treatment', text: 'Record the care given as you go.', primary: btn('data-a="focusdid"', 'Record care given'), more: sec(`data-discharge="${p.id}"`, 'Discharge…') };
    return { step: 'Treatment', text: 'Keep charting, or discharge when they\u2019re done.', primary: btn(`data-discharge="${p.id}"`, 'Discharge') };
  }
  const nextBarHtml = (p) => { const n = nextBar(p); return n ? `<div class="nxbar"><div class="nx-txt"><span class="nx-step">${esc(n.step)}</span><span class="nx-what">${n.text}</span></div><div class="nx-btns">${n.primary || ''}${n.more || ''}</div></div>` : ''; };
  // List cards show status and open the record; they don't repeat its buttons (audit #3).
  const careCard = (p) => `<div class="care-p${S.open === p.id ? ' sel' : ''}" style="--u:${U(p.urgency).colour}">
    <button type="button" class="cp-main" data-open="${p.id}"><b>${esc(p.name)}${p.age ? ', ' + p.age : ''}</b>${upill(p.urgency)}<span class="cp-sub">${esc(p.room || p.where || 'No bed')} · ${esc(status(p))}${teamChips(p)}</span>${flags(p) ? `<span class="cp-flags">${flags(p)}</span>` : ''}${(() => { const n = p.nurse === 'me' && nextBar(p); return n ? `<span class="cp-nx">Next: ${esc((n.primary || '').replace(/<[^>]*>/g, ' ').replace(/\s*\d+:\d\d\s*$/, '').replace(/\s+/g, ' ').trim() || n.step)}</span>` : ''; })()}</button></div>`;

  // ---------- PATIENT CARE: ROOM ----------
  // Notifications: real ones where the browser has them (chart-push.js), else the old pop-ups while CBH is open.
  const PUSH = window.CBHPush || { state: 'none', covers: {} };
  const notifOn = () => PUSH.state === 'on' || (PUSH.state === 'none' && A.desk);
  const IOS_HOW = 'On iPhone and iPad, notifications need the app: tap Share, then Add to Home Screen, and open CBH from there.';
  const pushOffer = () => { if (A.pushAsked || S.alertSet || notifOn() || POP || (PUSH.state === 'none' && !('Notification' in window))) return '';
    return PUSH.state === 'install' ? `<div class="desk-offer"><span>${IOS_HOW}</span><button type="button" class="btn small ghost" data-a="deskno">OK</button></div>`
      : `<div class="desk-offer"><span>Get Trauma calls, Code Blue and new patients on this device${PUSH.state === 'off' ? ', even when CBH is closed' : ''}?</span><span class="row-btns"><button type="button" class="btn small" data-a="deskyes">Turn on</button><button type="button" class="btn small ghost" data-a="deskno">Not now</button></span></div>`; };
  document.addEventListener('cbh-push', () => { if (app.isConnected) render(); });
  function myRoomSection() {
    const beds = bedsOf('me'), m = mine(), cap = roomCap();
    if (!beds.length) S.pick = true;
    if (S.pick) return pickSection();
    const asg = m.filter((p) => p.phase === 'assigned'), rest = m.filter((p) => p.phase !== 'assigned');
    const deskOffer = isPhone() ? '' : pushOffer();   // phones show it under the role card, for every role
    // A new patient takes over the top. Phone: a sticky card with the big Accept. Computer: the record opens with Accept as
    // its primary, so this card just opens it (one home per action).
    const gotIt = isPhone() ? '' : asg.map((p) => `<div class="gotit${isPhone() ? ' sticky' : ''}" style="--u:${U(p.urgency).colour}"><span class="lab">${p.inRoom ? 'Waiting in your room' : 'New patient'}</span><b>${esc(p.name)}${p.age ? ', ' + p.age : ''}${teamChips(p)}</b>${upill(p.urgency)}
      <span>${esc(p.room)} · ${esc(p.symptoms.join(', ') || (p.symKnown ? 'no symptoms given' : ''))}${p.handback ? ` · handed over: “${esc(p.handback.note)}”` : ''}${p.lost ? ' · <b>Needs a new nurse</b>' : ''}</span>
      ${isPhone() ? `<button type="button" class="btn big" data-gotit="${p.id}">Accept patient <small class="gi-t">${countdown(p.assignedAt, 60)}</small></button>` : `<button type="button" class="btn ghost" data-open="${p.id}">Open their record · accept within ${countdown(p.assignedAt, 60)}</button>`}</div>`).join('');
    const offers = [];   // the server offers open rooms (me.offer)
    const free = `${cap} bed${cap === 1 ? '' : 's'} free`;
    const card = S.myCall ? ''   // on a trauma call: off Ready until it ends (Bravo's 0096)
      : m.length >= D.LIMIT ? `<div class="ready-line"><b>You have ${D.LIMIT} patients</b><span>That's the most at once. Finish or hand over one to get another.</span></div>`
      : cap <= 0 ? `<div class="ready-line"><b>Your bed${beds.length > 1 ? 's are' : ' is'} in use</b><span>${beds.length < D.LIMIT ? 'One bed means one patient at a time.' : 'Ready comes back when a bed frees.'}</span>${beds.length < D.LIMIT ? '<button type="button" class="btn small ghost" data-a="pick">Add a room</button>' : ''}</div>`
      : S.ready ? `<div class="${m.length ? 'ready-line on' : 'ready-card on'}"><span class="ready-dot" aria-hidden="true"></span><b>You're Ready</b><span>${superOn() ? 'The supervisor will give you your next patient.' : 'You\u2019ll get the next patient who fits your beds.'} Expires in ${countdown(S.readyExp ? new Date(Date.parse(S.readyExp) - 600000).toISOString() : new Date(Date.now() + SKEW).toISOString(), 600)} if nothing happens.</span><span class="row-btns"><button type="button" class="btn small ghost" data-a="stayready">Stay ready</button><button type="button" class="btn small ghost" data-a="notready">Not ready</button></span></div>`
      : m.length ? `<div class="ready-line"><b>Ready for another?</b><span>${free}</span><button type="button" class="btn small" data-a="ready">Ready</button></div>`
      : `<div class="ready-card">${S.readyGone ? '<b>Your Ready status expired</b><span>10 minutes went by with no patient. Still free?</span>' : `<b>Ready for a patient?</b><span>${superOn() ? 'Press Ready and the supervisor will give you one.' : 'Press Ready and you\u2019ll be given the next patient who fits your beds.'}</span>`}<button type="button" class="btn big ready-btn" data-a="ready">Ready</button></div>`;
    return `<div class="pane-pad care"><div class="pane-head"><div><h2>My Room</h2><p class="muted">${beds.map(esc).join(' · ')} · ${m.length} of ${D.LIMIT} patients</p></div>${m.length ? '' : '<button type="button" class="btn ghost" data-a="pick">Change room</button>'}</div>
      ${movePanel()}${gotIt}
      ${rest.length ? `<h3 class="care-h">Your patient${rest.length === 1 ? '' : 's'}</h3><div class="care-list">${rest.map(careCard).join('')}</div>` : ''}
      ${card}
      ${S.hadPatient || m.length ? (S.hadPatient = true, deskOffer) : ''}
      ${S.offer ? `<div class="offer-card" style="--u:#f0a530"><div><b>${bell}Nobody has ${esc(roomWord(String(S.offer.room)))}${S.offer.waiting ? `: ${S.offer.waiting} waiting` : ''}</b><span>Take it over to look after them.</span></div><button type="button" class="btn small ghost" data-takeover="1">Take ${esc((S.offer.beds || []).length === 1 ? BED_LABEL[S.offer.beds[0]] || S.offer.beds[0] : roomWord(String(S.offer.room)))}</button></div>` : ''}
      ${!S.session || S.npcOk ? (S.npc ? npcForm() : `<div class="npc-row"><button type="button" class="btn ghost" data-a="npc"${cap > 0 ? '' : ' disabled'}>+ NPC patient</button><span class="muted small">${S.session ? 'The supervisor has allowed NPC patients this session.' : 'No session is running, so NPC patients can be charted.'} They count towards your ${D.LIMIT}.</span></div>`) : ''}
      ${!S.deskBy && S.session ? (S.npOpen ? newPatient() : '<div class="npc-row"><button type="button" class="btn ghost" data-a="npopen">+ Walk-in patient</button><span class="muted small">Nobody is on Reception. A walk-in goes through the queue like anyone else.</span></div>') : ''}
      <button type="button" class="btn ghost end-btn" data-a="endshift">End my shift</button>${S.endShift ? endShiftPanel() : ''}</div>`;
  }
  const npcForm = () => `<section class="card np-panel"><div class="card-head"><h3>NPC patient</h3><button type="button" class="link" data-a="npcx">Cancel</button></div>
    <label class="f"><span>Name on the wait-list board</span><input id="npc-name" value="${esc(S.npc.name)}" placeholder="e.g. Felipe B." autocomplete="off"></label>
    <div class="f"><span>Symptoms <em>optional, type each one and press Enter</em></span>${tagList(S.npc.symptoms || [], 'data-npcsymrm')}${fbox('npcsym', 'sym', '', 'e.g. chest pain, hurt left arm', 'Add')}</div>
    <div class="f"><span>Which bed? Tap one to log them</span><div class="chips">${freeBedsOf('me').map((b) => `<button type="button" class="chip" data-npcbed="${esc(b)}">${esc(b)}</button>`).join('')}</div></div></section>`;
  function pickSection() {
    const n = pickSelNow().length;
    return `<div class="pane-pad rooms-pad"><div class="pane-head"><div><h2>${n ? 'Your room' : 'Pick your room'}</h2><p class="muted">Tap a bed to take it. ${esc(S.rdept || '')} rooms are outlined. A bed in a shared room asks the other nurse first.</p></div>${n ? `<button type="button" class="btn" data-a="pickdone">Done · ${n} bed${n > 1 ? 's' : ''}</button>` : ''}</div>
      ${isPhone() ? fpzBlock('pick') + '<h4 class="ph-sub ph-or">Or pick from the list</h4>' : ''}${isPhone() ? D.ROOMS.map((r) => `<h4 class="ph-sub">${esc(roomName(r.id))} · ${S.roomCfg[r.id].kids ? 'Paediatric' : esc(S.roomDept[r.id] || '')}${S.roomCfg[r.id].closed ? ' · closed' : ''}</h4><div class="ph-beds">${D.BEDS.filter((b) => roomIdOf(b) === r.id).map((b) => bedCell(b, r.beds > 1 ? `${unitOf(r.id)} ${b.slice(-1)}` : unitOf(r.id), 'pick')).join('')}</div>`).join('')
        : `<div class="floor-wrap${flWrap()}"><div class="floor pick${flCls()}"${flSty()} aria-label="Pick your room">${floorInner('pick')}</div></div>`}</div>`;
  }

  // ---------- PATIENT CARE: ON CALL (and the Supervisor's Requests) ----------
  const ordWhere = (r) => (r.acceptedBy ? `${r.acceptedBy === 'me' ? 'You have it' : `${esc(first(r.acceptedBy))} has it`} · ${elapsed(r.acceptedAt)}` : `Waiting · ${elapsed(r.at)}`);
  // An order is worked from its card: accept it, then send the result (Lab) or mark it ready (Pharmacy)
  const ordCard = (r) => { const p = byId(r.pid), mineO = r.acceptedBy === 'me';
    return `<div class="rq-card rq-ord ${reqLevel(r)}" style="--u:${deptColour(REQ[r.type][0])}">
      <div class="rq-top"><span class="rq-type">${REQ[r.type][0]}</span>${upill(p.urgency, true)}<span class="rq-t">${ordWhere(r)}</span></div>
      <div class="rq-main"><b>${esc(r.note)}</b><span>${esc(p.name)} · ${esc(roomIdOf(p.room) ? roomOf(p) : 'no room yet')} · from ${esc(title(r.by))}${r.sentTo && !r.acceptedBy ? ` · sent to ${esc(first(r.sentTo))}` : ''}</span></div>
      ${mineO && r.type === 'lab' ? fbox('rq' + r.id, 'result', r.note, 'The result, e.g. normal, shows dehydration', 'Send result') : ''}<div class="row-btns">${mineO && r.type === 'pharmacy' ? `<button type="button" class="btn" data-rqdone="${r.id}">Ready</button>` : ''}${!r.acceptedBy && canAccept(r) ? `<button type="button" class="btn" data-accept="${r.id}">Accept order</button>` : ''}${mineO || S.role === 'super' ? `<button type="button" class="btn small ghost" data-open="${p.id}">Open the record</button>` : ''}${!r.acceptedBy && S.role === 'super' ? `<button type="button" class="btn small ghost" data-sendto="${r.id}">Send to…</button>` : ''}</div>${S.sendFor === r.id ? sendPanel(r) : ''}</div>`; };
  const reqCard = (r) => { if (isOrd(r)) return ordCard(r); const p = byId(r.pid), lv = reqLevel(r);
    return `<div class="rq-card ${lv}" style="--u:${U(p.urgency).colour}">
      <div class="rq-top"><span class="rq-type">${REQ[r.type][0]}${r.mode === 'take' ? ': take to surgery' : r.mode === 'down' ? ': come down' : ''}</span>${upill(p.urgency, true)}<span class="rq-t">${r.acceptedBy ? (r.hereAt ? `${youAre(r.acceptedBy, 'at the bedside')}` : `${youAre(r.acceptedBy, 'on the way')} · ${elapsed(r.acceptedAt)}`) : `Waiting · ${elapsed(r.at)}`}</span></div>
      <button type="button" class="rq-main" data-open="${p.id}"><b>${esc(roomIdOf(p.room) ? roomOf(p) : 'Room –')} · ${esc(p.name)}</b><span>from ${esc(title(r.by))}${r.auto ? ' · from check-in' : ''}${r.note ? `: “${esc(r.note)}”` : ''}${r.sentTo && !r.acceptedBy ? ` · sent to ${esc(first(r.sentTo))}` : ''}</span><em class="rq-open">${!r.acceptedBy && canAccept(r) ? 'Open to accept' : r.acceptedBy === 'me' ? 'Open your consult' : 'Open the record'}</em></button>
      ${!r.acceptedBy && S.role === 'super' ? `<button type="button" class="btn small ghost" data-sendto="${r.id}">Send to…</button>${S.sendFor === r.id ? sendPanel(r) : ''}` : ''}</div>`; };
  const sendPanel = (r) => `<div class="sendbox"><span class="muted small">Send it to someone. It's still their choice to accept.</span><div class="chips">${D.STAFF.filter((x) => !x.you && canAccept(r, x.id)).map((x) => `<button type="button" class="chip" data-sendsid="${x.id}">${esc(x.name)}</button>`).join('') || `<span class="muted small">${isOrd(r) ? `Nobody from the ${REQ[r.type][0]} is on the Chart.` : 'Nobody on call can take this kind right now.'}</span>`}</div></div>`;
  function reqSection() {
    const rank = { stuck: 0, late: 0, amber: 1, grey: 2, ok: 3 };
    const open = S.reqs.filter((r) => isOpenReq(r) && !r.acceptedBy && r.type !== 'imaging' && (S.role === 'super' || canAccept(r)))
      .sort((a, b) => (rank[reqLevel(a)] - rank[reqLevel(b)]) || (byId(a.pid).urgency - byId(b.pid).urgency) || (new Date(a.at) - new Date(b.at)));
    const mineR = S.reqs.filter((r) => isOpenReq(r) && r.acceptedBy === 'me' && r.type !== 'imaging');
    const taken = S.role === 'super' ? S.reqs.filter((r) => isOpenReq(r) && r.acceptedBy && r.acceptedBy !== 'me' && r.type !== 'imaging') : [];
    const trans = mine().filter((p) => p.phase === 'transferred');
    return `<div class="pane-pad"><div class="pane-head"><div><h2>${S.role === 'orders' ? 'Orders' : 'Requests'}</h2><p class="muted">${S.role === 'super' ? 'Everyone\u2019s requests. Amber has waited 3 minutes.' : S.role === 'orders' ? `${esc(S.rdept)} · the first to accept gets it` : `On call · ${esc(S.rdept)} · the first to accept gets it`}</p></div></div>
      ${mineR.length ? `<h3 class="care-h">${S.role === 'orders' ? 'Yours' : 'Your consults'}</h3>${mineR.map(reqCard).join('')}` : ''}
      <h3 class="care-h">Open <span class="count">${open.length}</span></h3>${open.length ? open.map(reqCard).join('') : `<p class="muted">${S.role === 'orders' ? 'No open orders.' : 'No open requests. They show up here the moment a nurse asks.'}</p>`}
      ${taken.length ? `<h3 class="care-h">Taken</h3>${taken.map(reqCard).join('')}` : ''}
      ${trans.length ? `<h3 class="care-h">Transferred to you</h3><div class="care-list">${trans.map(careCard).join('')}</div>` : ''}</div>`;
  }

  // ---------- PATIENT CARE: ROAD (paramedics) ----------
  function roadSection() {
    const d = S.inc || (S.inc = { name: '', age: '', urgency: null, what: '', hr: '', bp: '', eta: 5 });
    const mineI = S.incoming.filter((i) => i.by === 'me' && !i.done);
    return `<div class="pane-pad"><div class="pane-head"><div><h2>Incoming</h2><p class="muted">Ambulance cases you're bringing in. They join Up next when you hand over at the ER.</p></div></div>
      ${mineI.map((i) => `<div class="inc-card" style="--u:${U(i.urgency).colour}"><div><b>${esc(i.name)}${i.age ? ', ' + esc(i.age) : ''}</b>${upill(i.urgency)}<span>${esc(i.what || 'No note')}${i.hr ? ` · HR ${esc(i.hr)}` : ''}${i.bp ? ` · BP ${esc(i.bp)}` : ''}</span><small>${since(i.at) >= SEC(i.eta * 60) ? 'Should be at the ER now' : `ETA ${countdown(i.at, i.eta * 60)}`}</small></div><button type="button" class="btn" data-handover="${i.id}">Handed over at the ER</button></div>`).join('')}
      ${S.incDone && !mineI.length ? '<div class="road-next"><b>Handed over at the ER.</b><span class="row-btns"><button type="button" class="btn" data-a="incnew">New incoming case</button><button type="button" class="btn ghost" data-a="changerole">Switch role</button></span></div>' : `
      <section class="card"><div class="card-head"><h3>New incoming case</h3></div>
        <div class="row2"><label class="f"><span>Name</span><input id="i-name" value="${esc(d.name)}" placeholder="e.g. Max R." autocomplete="off"></label><label class="f"><span>Age</span><input id="i-age" type="number" inputmode="numeric" value="${esc(d.age)}" placeholder="optional"></label></div>
        <label class="f"><span>What happened</span><input id="i-what" value="${esc(d.what)}" placeholder="e.g. car crash, hurt left leg" autocomplete="off"></label>
        <div class="row2"><label class="f"><span>Heart rate</span><input id="i-hr" type="number" inputmode="numeric" value="${esc(d.hr)}" placeholder="optional"></label><label class="f"><span>Blood pressure</span><input id="i-bp" value="${esc(d.bp)}" placeholder="e.g. 110/70"></label></div>
        <div class="f"><span>Triage colour</span>${urgPicker(d.urgency, 'data-iurg')}</div>
        <div class="f"><span>Arriving in</span><div class="chips">${[2, 5, 10, 15].map((m) => chip(m + ' min', d.eta === m, `data-ieta="${m}"`)).join('')}</div></div>
        <div class="np-foot"><button type="button" class="btn" data-a="incgo"${d.name.trim() && d.urgency ? '' : ' disabled'}>Send to the ER</button><span class="muted small">Needs a name and a colour; what happened helps a lot.</span></div></section>`}</div>`;
  }

  // ---------- WARD BOARD (read-only list for everyone) ----------
  function boardSection() {
    const rows = inCare(), q = upNext(), hb = q.filter((p) => p.room);
    const shut = D.ROOMS.flatMap((r) => { const c = S.roomCfg[r.id]; return c.closed ? [`${roomName(r.id)} closed${c.why ? ' (' + c.why + ')' : ''}`] : Object.keys(c.off).filter((b) => c.off[b]).map((b) => `${b} unavailable`); });
    return `<div class="board" id="board"><div class="b-head"><h2>Ward Board</h2><span class="muted">${rows.length} being seen · ${q.length} waiting</span></div>${shut.length ? `<p class="shut-line">${esc(shut.join(' · '))}</p>` : ''}
      ${incomingStrip()}${q.length ? `<div class="q-strip"><span>Up next</span>${q.map((p) => `<span class="q-chip ro" style="--u:${U(p.urgency).colour}">${p.room ? bell : ''}${esc(p.name)}</span>`).join('')}</div>` : ''}
      ${hb.map((p) => `<div class="wir big" style="--u:${U(p.urgency).colour}"><b>${bell}${esc(p.name)} · WAITING IN ${esc((p.room || 'their room').toUpperCase())}</b><span>${p.handback ? `Handed over by ${esc(first(p.handback.by))} ${ago(p.handback.at)} ago: “${esc(p.handback.note)}”.` : 'Waiting in a bed.'} ${nth(place(p))} in Up next.${p.lost ? ' Lost nurse.' : ''}</span></div>`).join('')}
      <table class="btable"><thead><tr><th class="c-u">Colour</th><th class="c-room">Room</th><th>Patient</th><th class="c-prob">Problem</th><th class="c-nurse">With</th><th class="c-doc">Doctor</th><th class="c-st">Status</th><th class="c-t">Time</th></tr></thead>
      <tbody>${rows.map((p) => `<tr class="${S.open === p.id ? 'sel' : ''}" data-open="${p.id}" style="--u:${U(p.urgency).colour}"><td class="c-u">${upill(p.urgency, true)}${p.colourConfirmed ? '' : ' <span class="unconf" title="The nurse hasn’t confirmed the colour yet">?</span>'}</td><td class="c-room">${esc(p.room || p.where || '–')}</td>
        <td class="c-name"><span class="dot"></span><b>${esc(p.name)}</b></td><td class="c-prob">${esc(p.symptoms.slice(0, 2).join(', '))}</td><td class="c-nurse">${esc(first(p.nurse))}</td><td class="c-doc">${esc(first(p.doctor) || '')}</td>
        <td class="c-st"><span class="st st-${stKey(p)}">${esc(status(p))}</span>${flags(p)}</td><td class="c-t" data-since="${new Date(p.takenAt || p.arrived).toISOString()}">${ago(p.takenAt || p.arrived)}</td></tr>`).join('')}</tbody></table>
      <ul class="bcompact">${rows.map((p) => `<li class="${S.open === p.id ? 'sel' : ''}" data-open="${p.id}" style="--u:${U(p.urgency).colour}"><b>${esc(p.name)}</b><small>${esc(p.room || '')} · ${esc(first(p.nurse))}</small></li>`).join('')}</ul>
      <p class="b-key">Colour = how urgent, red first. A ? means the nurse hasn't confirmed the colour yet.</p></div>`;
  }
  function endShiftPanel() {
    const m = mine();
    const role = S.endShift === 'role';
    return `<section class="card np-panel"><div class="card-head"><h3>${role ? 'Change role' : 'End your shift'}</h3><button type="button" class="link" data-a="endx">Not yet</button></div>
      ${m.length ? `<p class="muted">You still have ${m.length} patient${m.length > 1 ? 's' : ''}. Hand them over (they stay in their beds, at the top of the queue) or finish them first.</p>
        <ul class="wlist">${m.map((p) => `<li style="--u:${U(p.urgency).colour}"><span class="ubar"></span>${pnameRow(p, ' · ' + esc(p.room || p.where || ''))}<span></span><span class="row-btns"><button type="button" class="btn small ghost" data-open="${p.id}">Finish</button><button type="button" class="btn small" data-hb="${p.id}">Hand over</button></span>
          ${S.handbackFor === p.id ? handbackBox(p) : ''}</li>`).join('')}</ul>
        <div class="sendbox"><label class="f"><span>Or hand ${m.length > 1 ? 'both' : 'them'} over and ${role ? 'change role' : 'clock out'}. A note for whoever takes over:</span><input id="hb-all" placeholder="e.g. Waiting for results" autocomplete="off"></label><button type="button" class="btn" data-a="hball">Hand over ${m.length > 1 ? 'both ' : ''}and ${role ? 'change role' : 'clock out'}</button></div>`
        : role ? '<p>You have no patients now.</p><button type="button" class="btn" data-a="changerole">Change role</button>' : '<p>You have no patients. You can end your shift.</p><button type="button" class="btn" data-a="endgo">End shift</button>'}</section>`;
  }
  const handbackBox = (p) => `<div class="sendbox"><label class="f"><span>A note for whoever takes ${esc(p.name)} next (needed)</span><input id="hb-note" placeholder="e.g. Waiting for blood results" autocomplete="off"></label>
    <div class="row-btns"><button type="button" class="btn" data-hbgo="${p.id}">Hand over</button><button type="button" class="btn ghost" data-a="hbx">Cancel</button></div></div>`;

  // ---------- SUPERVISOR: the floor plan (§5) ----------
  const superBar = () => `<div class="sbar"><span class="sb-who">Supervising: ${S.superOther ? 'you and 1 other' : 'you'}</span>
    <button type="button" class="dm-t${S.recOpen ? ' on' : ''}" data-a="recopen" aria-pressed="${S.recOpen}">Reception ${S.recOpen ? 'open' : 'closed'}</button>
    <button type="button" class="dm-t${S.online ? ' on' : ''}" data-a="online" aria-pressed="${S.online}">${S.online ? 'Online check-in open' : 'Full: walk-ins only'}</button>
    ${S.session ? '<button type="button" class="btn small ghost" data-a="endsess">End session</button>' : '<span class="muted small">No session running</span>'}</div>`;
  const closeWhy = (id) => { const beds = D.BEDS.filter((b) => roomIdOf(b) === id), pt = beds.map((b) => roomsInUse()[b]).find(Boolean), ow = beds.map(ownerOf).find(Boolean);
    return pt ? `${pt.name} is in it: move them out first.` : ow ? `${ow === 'me' ? 'You have' : nm(ow) + ' has'} it: make it open first (below).` : ''; };
  const roomLog = (id, t) => S.roomCfg[id].log.unshift({ at: new Date(), by: 'me', t });
  function roomPanel() { const id = S.roomPanel; if (!id) return ''; const c = S.roomCfg[id], beds = D.BEDS.filter((b) => roomIdOf(b) === id);
    return `<div class="move-ask room-set"><div class="ma-h"><b>${esc(roomWord(id))} settings</b><button type="button" class="link" data-a="roompx">Done</button></div>
      ${S.calls.some((x) => x.room === id) ? '' : `<button type="button" class="btn small tc-btn" data-tc="new" data-tcroom="${id}">Trauma call here</button>`}
      <div class="f"><span>Department</span><div class="chips">${[...D.CARE_DEPTS.map((x) => x[0]), 'Any'].map((d) => `<button type="button" class="chip team${S.roomDept[id] === d ? ' on' : ''}" style="--dc:${deptColour(d)}" data-rdset="${d}">${d}</button>`).join('')}</div></div>
      <div class="f"><span>Who can go in</span><div class="chips">${[['', 'Anyone'], ['kids', 'Paediatric only'], ['adults', 'Adults only']].map(([k, l]) => { const on = k ? c[k] : !c.kids && !c.adults; return `<button type="button" class="chip${on ? ' on' : ''}" aria-pressed="${on}" data-rrestr="${k}">${l}</button>`; }).join('')}</div></div>
      ${beds.length > 1 ? `<div class="f"><span>Beds available</span><div class="chips">${beds.map((b) => { const off = !!c.off[b], used = roomsInUse()[b]; return `<button type="button" class="chip${off ? '' : ' on'}" aria-pressed="${!off}" data-bedoff="${esc(b)}"${used && !off ? ' disabled title="Someone is in it"' : ''}>${esc(unitOf(id) + ' ' + b.slice(-1))}${off ? ' · off' : ''}</button>`; }).join('')}</div></div>` : ''}
      <div class="f"><span>Who has it</span>${beds.map((b) => { const o = ownerOf(b), q = roomsInUse()[b]; return `<div class="rp-bed"><span>${esc(b)}</span>${o ? `${face(o)} ${esc(nm(o))}${q && q.stage === 'care' ? '' : ` <button type="button" class="link" data-unown="${esc(b)}">Make open</button>`}` : '<span class="muted">Nobody</span>'}</div>`; }).join('')}</div>
      ${c.closed ? `<div class="rs-closed"><b>Closed</b><span>${esc(c.why || 'No reason given')}</span><button type="button" class="btn small" data-a="roomopen">Open the room</button></div>`
        : `<div class="f"><span>Close the room <em>nobody can take it while it's closed</em></span><div class="fb-row"><input id="rc-why" placeholder="Why? e.g. Training in ${esc(roomName(id))}" autocomplete="off"><button type="button" class="btn warn" data-a="roomclose"${closeWhy(id) ? ` disabled title="${esc(closeWhy(id))}"` : ''}>Close room</button></div>${closeWhy(id) ? `<small class="muted">${esc(closeWhy(id))}</small>` : ''}</div>`}
      ${c.log.length ? `<details class="rs-log"><summary>Changes (${c.log.length})</summary><ol class="tl">${c.log.map((l) => `<li><time>${clock(l.at)}</time><span>${esc(l.t)} · ${esc(first(l.by))}</span></li>`).join('')}</ol></details>` : ''}</div>`; }
  const roleWord = (sid) => { const r = sid === 'me' ? S.role : S.staffRole[sid]; return r === 'orders' ? staffDept(sid) : ROLE_NAME[r]; };   // a Lab or Pharmacy person is just 'Lab' or 'Pharmacy'
  function facePanel() { const sid = S.face; if (!sid) return ''; const x = staff(sid), m = mine(sid), cur = S.staffRole[sid];
    const roles = [['room', 'Room'], ['oncall', 'On call'], ['road', 'Road'], ['reception', 'Reception'], ['break', 'Break'], ['off', 'Not on the Chart']];
    return `<div class="move-ask"><div class="ma-h">${face(sid)}<b>${esc(x.name)}</b><span class="muted small">${cur === 'orders' ? '' : esc(x.dept) + ' · '}${esc(roleWord(sid))}${bedsOf(sid).length ? ' · ' + esc(bedsOf(sid).join(', ')) : ''} · ${m.length} patient${m.length === 1 ? '' : 's'}</span><button type="button" class="link" data-a="facex">Close</button></div>
      <div class="chips">${roles.map(([k, l]) => `<button type="button" class="chip${cur === k ? ' on' : ''}" data-setrole="${k}"${k === 'reception' && !S.recOpen ? ' disabled' : ''}>${l}</button>`).join('')}${cur === 'room' ? `<button type="button" class="chip${isReady(sid) ? ' on' : ''}" data-setready="${sid}">${isReady(sid) ? 'Ready' : 'Not ready'}</button>` : ''}</div>
      ${S.roleAsk ? `<div class="sendbox"><b>${esc(first(sid))} has ${m.length} patient${m.length > 1 ? 's' : ''}. Hand them back and change to ${esc(ROLE_NAME[S.roleAsk])}?</b><span class="row-btns"><button type="button" class="btn small" data-a="roleyes">Hand back and change</button><button type="button" class="btn small ghost" data-a="roleno">Cancel</button></span></div>` : ''}
      ${svFaceActs(sid)}
      <div class="row-btns"><button type="button" class="btn small warn" data-gone="${sid}">They've gone</button><span class="muted small">Left the game or closed the site: their patients go back first in line, marked Lost nurse.</span></div></div>`; }
  function whoPanel() { if (!S.who) return ''; const p = byId(S.who.pid), bed = S.who.bed;
    const fits = (x) => mine(x.id).length < D.LIMIT && bedsOf(x.id).length < D.LIMIT;
    const room = D.STAFF.filter((x) => !x.you && S.staffRole[x.id] === 'room' && fits(x)).sort((a, b) => (teamOk(p, b.id) - teamOk(p, a.id)) || (mine(a.id).length - mine(b.id).length));
    const oc = D.STAFF.filter((x) => !x.you && S.staffRole[x.id] === 'oncall' && fits(x));
    const ch = (x) => `<button type="button" class="chip${teamOk(p, x.id) ? ' best' : ''}" data-whosid="${x.id}">${esc(x.name)} · ${esc(x.dept)} · ${mine(x.id).length} of ${D.LIMIT}${teamOk(p, x.id) ? '' : ' · not their team'}</button>`;
    return `<div class="move-ask"><b>Nobody has ${esc(bed)}. Who takes ${esc(p.name)}?</b><div class="chips">${room.map(ch).join('') || '<span class="muted small">No Room staff with space.</span>'}</div>
      ${oc.length ? `<details class="who-oc"><summary>Give a room to someone on call (busy night)</summary><div class="chips">${oc.map(ch).join('')}</div></details>` : ''}
      <div class="row-btns"><button type="button" class="btn small ${room.length ? 'ghost' : ''}" data-pd="seat" data-pdpid="${p.id}" data-pdbed="${esc(bed)}">Leave them in ${esc(bed)}: Needs a nurse</button><button type="button" class="link" data-a="whox">Cancel</button></div></div>`; }
  const pendRoomPanel = () => { if (!S.pendRoom) return ''; const { sid, id } = S.pendRoom, n = bedsOf(sid).filter((b) => roomsInUse()[b]).length;
    return `<div class="move-ask"><b>${esc(first(sid))} has ${n} patient${n > 1 ? 's' : ''} in ${esc(bedsOf(sid).join(', '))}. Give them ${esc(roomWord(id).replace(/^Room /, 'room '))} and move their patients too?</b><div class="row-btns"><button type="button" class="btn" data-a="pryes">Move their patients too</button><button type="button" class="btn ghost" data-a="prno">Cancel</button></div></div>`; };
  function endSessionPanel() { const open = P().filter((p) => ['checkin', 'queue', 'care'].includes(p.stage));
    return `<div class="move-ask"><div class="ma-h"><b>End the session</b><button type="button" class="link" data-a="endsessx">Not yet</button></div>
      ${open.length ? `<p class="muted small">${open.length} open case${open.length > 1 ? 's' : ''}. Each needs an outcome before the session ends.</p><ul class="es-list">${open.map((p) => `<li style="--u:${p.urgency ? U(p.urgency).colour : '#9aa9c4'}"><b>${esc(p.name)}</b><small>${esc(status(p))}${p.nurse ? ' · ' + esc(first(p.nurse)) : ''}</small>${p.stage === 'care' ? `<button type="button" class="btn small ghost" data-finish="${p.id}">Finish now</button>` : ''}<button type="button" class="btn small ghost" data-endcase="${p.id}">Close as Session ended</button></li>`).join('')}</ul>` : ''}
      <button type="button" class="btn" data-a="endall">${open.length ? 'Close all as Session ended, and end' : 'End the session'}</button><small class="muted">Online patients still waiting are told “We're closing for now, sorry”, and online check-in closes. Nothing is deleted.</small></div>`; }
  const shortBed = (b) => (roomIdOf(b) === 'MT' ? 'Triage ' + b.slice(-1) : roomIdOf(b) === 'PO' ? 'Pre-Op ' + b.slice(-1) : isNamed(roomIdOf(b)) ? roomIdOf(b) : b.replace(' Bed ', ''));
  const helping = (sid) => S.reqs.find((x) => isOpenReq(x) && x.acceptedBy === sid && x.type !== 'imaging');
  const personStatus = (sid) => { const r = S.staffRole[sid], rq = helping(sid), m = mine(sid), tc = S.staffCall[sid], tcc = tc && callById(tc.id);
    const vis = visitOf(sid); if (vis) return vis.state === 'arrived' ? [`Visiting ${roomName(vis.room)}: ${vWords(vis)}`, 'busy'] : [`On the way to ${roomName(vis.room)}`, 'go'];
    if (tcc && tc.state !== 'declined') return tc.state === 'arrived' ? [`At trauma · ${roomName(tcc.room)}`, 'busy'] : tc.state === 'on_way' ? [`Going to trauma · ${roomName(tcc.room)}`, 'go'] : ['Trauma call: not answered', 'go'];
    if (rq && isOrd(rq) && byId(rq.pid)) return ['Working on an order', 'busy'];
    if (rq && byId(rq.pid)) { /* a request for a deleted chart is skipped */ const q = byId(rq.pid), rm = roomIdOf(q.room) || '?'; return rq.hereAt ? [`In ${rm} · ${RT[rq.type]}`, 'busy'] : [`Going to ${rm} · ${RT[rq.type]}`, 'go']; }
    if (r === 'break') return ['Break', 'off']; if (r === 'off') return ['Not on the Chart', 'off'];
    if (r === 'reception') return ['At the desk', 'ok'];
    if (r === 'road') return [S.incoming.some((i) => !i.done && i.by === sid) ? 'Bringing one in' : 'On the road', 'ok'];
    if (m.some((p) => p.phase === 'assigned')) return ['New patient', 'go'];
    if (m.some((p) => p.phase === 'called')) return ['Collecting a patient', 'go'];
    if (m.length) return [m.length > 1 ? `With ${m.length} patients` : 'With patient', 'busy'];
    if (r === 'room' && !bedsOf(sid).length) return ['No room yet', 'off'];
    if (isReady(sid)) return ['Ready', 'ok'];
    return [r === 'oncall' || r === 'orders' ? 'Available' : 'Free', 'ok']; };
  const staffChip = (x) => { const m = mine(x.id), b = bedsOf(x.id), r = S.staffRole[x.id], [st, sc] = personStatus(x.id);
    return `<button type="button" class="staff-drop${S.face === x.id ? ' sel' : ''}" data-sid="${x.id}" data-dragsid="${x.id}" title="${esc(x.name)} · ${esc(st)}" style="--dc:${deptColour(x.dept)};--st:${{ ok: '#0D7D74', go: '#F0A530', busy: '#3A82D0', off: '#9aa9c4' }[sc]}">${face(x.id)}<span><b>${esc(x.name)}</b><small>${esc(roleWord(x.id))}${r === 'oncall' || r === 'room' ? ' · ' + esc(x.dept) : ''}${b.length ? ' · ' + esc(b.map(shortBed).join(', ')) : ''}${m.length ? ` · ${m.length} of ${D.LIMIT}` : ''}</small></span><em class="ps-st ${sc}">${esc(st)}</em></button>`; };
  const incomingChips = () => S.incoming.filter((i) => !i.done).map((i) => `<span class="q-chip inc${S.role === 'super' ? '' : ' ro'}" style="--u:${U(i.urgency).colour}"${S.role === 'super' && !isPhone() ? ` data-drag="${i.id}" title="Drag onto a bed to reserve it"` : ''}><b>${esc(i.name)}</b><small>Ambulance · ${since(i.at) >= SEC(i.eta * 60) ? 'arriving now' : 'ETA ' + countdown(i.at, i.eta * 60)}</small></span>${S.role === 'super' && !S.calls.some((c) => c.pid === i.id) ? bayPlaceBtn(byId(i.id)) || `<button type="button" class="tc-chip" data-tc="new" data-tcpid="${i.id}" title="Call a trauma team for ${esc(i.name)}">Trauma call</button>` : ''}`).join('');
  // The People list starts narrow while the Emergency wing is on, so the wider plan has the room (still opens with ‹).
  const pplOpen = () => (S.peopleOpen == null ? window.innerWidth >= (plainMain() ? 1400 : 1900) : S.peopleOpen);
  const bedsInUse = () => { const vb = D.BEDS.filter((b) => zOn(zoneOfRoom(roomIdOf(b)))), u = roomsInUse(); return `${vb.filter((b) => u[b]).length} of ${vb.length} beds in use`; };
  // Which map the session uses (Bravo's chart_set_map; the session host picks it when making the session). Supervisors
  // switch it here; it needs a live session, and going back to the main ward is refused while anyone uses an ER bed.
  // The zone switches (0105). Top row: which zones are open in this session (a supervisor or the host changes them;
  // closing a zone is refused while its beds are in use). Second row, once two or more are open: the zones this
  // supervisor looks after, on this device only (zones they untick are hidden from their plan, Up next and bed count).
  const mapSwitch = () => { if (!S.canSuper) return ''; const o = zOpen(), v = zView();
    const tip = S.session ? '' : ' title="Zones can change while a session is running"';
    return `<div class="map-sw zn-sw" role="group" aria-label="Zones open in this session">${ZONES.map(([z, l]) => `<button type="button" data-zone="${z}" aria-pressed="${o.includes(z)}"${S.session ? '' : ' disabled'}${tip}><i>${z}</i>${esc(l)}</button>`).join('')}</div>`
      + (S.role === 'super' && o.length > 1 ? `<div class="map-sw zn-mine" role="group" aria-label="Zones you look after"><span>You cover</span>${o.map((z) => `<button type="button" data-myzone="${z}" aria-pressed="${v.includes(z)}" title="${esc(zName(z))}">Zone ${z}</button>`).join('')}</div>` : ''); };
  function planSection() {
    const q = upNext(), ppl = D.STAFF.filter((x) => !x.you && !isAdminOnly(x.id)), nReq = S.reqs.filter((r) => isOpenReq(r) && !r.acceptedBy && r.type !== 'imaging').length;
    const grp = [['room', 'Room'], ['oncall', 'On call'], ['road', 'Road'], ['orders', 'Lab and Pharmacy'], ['reception', 'Reception'], ['break', 'On a break'], ['off', 'Off the Chart']];
    if (!S.session) S.endSess = false;
    const asks = `${S.endSess ? endSessionPanel() : ''}${teamWarnPanel()}${whoPanel()}${pendRoomPanel()}${movePanel()}`, open = pplOpen();
    return `<div class="plan">${asks ? `<div class="plan-asks">${asks}</div>` : ''}
      <div class="plan-q" aria-label="Up next"><span class="pq-l">Up next <i>${q.length}</i></span><div class="pq-row">${incomingChips()}${q.length ? q.map((p) => `<button type="button" class="q-chip" style="--u:${U(p.urgency).colour}" data-drag="${p.id}" data-open="${p.id}" title="${esc(p.name)} · ${esc(U(p.urgency).name)}${isChild(p) ? ' · child' : ''}${p.room ? ' · waiting in ' + esc(p.room) : ''} · ${ago(p.queuedAt)}. Press to read their record; drag onto a bed or a person.">${p.room ? bell : ''}<b>${esc(p.name)}</b>${teamChips(p)}${flags(p)}${p.lost ? '<span class="rq-ic rt rt-wait">Needs a new nurse</span>' : ''}<small>${ago(p.queuedAt)}</small></button>${bayPlaceBtn(p)}`).join('') : '<span class="muted small">Nobody waiting</span>'}</div>${nReq ? `<button type="button" class="link pq-req" data-sec="reqs">${nReq} request${nReq > 1 ? 's' : ''}</button>` : ''}</div>
      <div class="plan-h"><b>${esc(zTitle())}</b><span class="muted small">${bedsInUse()}</span>${mapSwitch()}</div>
      ${tabBar()}<div class="plan-grid${open ? '' : ' shut'}"><div class="floor-wrap${flWrap()}"${['1', '1,2'].includes(zDraw().join()) ? '' : ` data-zmap="z${zDraw().join('')}"`}><div class="floor${flCls()}"${flSty()} aria-label="${esc(zTitle())} floor plan">${floorInner('super')}</div></div>
        <aside class="plan-s" aria-label="People on shift"><div class="ps-h"><h3>People</h3><button type="button" class="link" data-a="pplx" aria-expanded="${open}" title="${open ? 'Make the People list narrow' : 'Show the People list'}">${open ? 'Hide' : '‹'}</button></div>${grp.map(([k, l]) => { const xs = ppl.filter((x) => S.staffRole[x.id] === k); return xs.length ? `<span class="ps-l">${l}</span>${xs.map(staffChip).join('')}` : ''; }).join('')}${admBox()}</aside></div>
      ${S.roomPanel ? `<div class="room-pop" data-room="${S.roomPanel}" role="dialog" aria-label="${esc(roomWord(S.roomPanel))} settings">${roomPanel()}</div>` : ''}
      ${S.face ? `<div class="popover" data-anchor="${S.face}" role="dialog" aria-label="${esc(nm(S.face))}">${facePanel()}</div>` : ''}${svPop()}${bayPop()}${pdPop()}</div>`;
  }
  // The main ward floor plan, roughly to scale with the owner's map (chart/maps/main-ward.png). Units are ~studs:
  // corridors are 20 wide and run all round the Central Hub (one building: the nurses' & doctors' station, break room,
  // lockers and reception at its front). Everything that isn't a room, the hub or a wall is corridor. Openings:
  // Radiology (top, between 105 and 106), the ER Waiting Room (top, between 108 and the blank wall above 109),
  // Emergency (right, between 109 and 110), and two doors to the main waiting area (bottom: beside 101 and beside 110).
  // The plan is FW x FH units. The main ward is MW x MH (415 x 300). With the Emergency wing on ('main_er'; setMap()) the
  // plan is 748 x 345: the wing sits on the right and reaches OY (45) units above the main ward's top edge (the user,
  // 21 Nov 2026: the Trauma Bays sit a little ahead of the ER Waiting Room opening). Coordinates stay main-ward units;
  // box() adds OY, so the wing's top rows have negative y.
  const MW = 415, MH = 300, ERW = 748, ERY = 45; let FW = MW, FH = MH, OY = 0;
  // ZONES (the user, 22 Nov 2026; 0105): 1 the main ward and 2 Emergency (1st floor), 3 Surgery & ICU and 4 Pediatrics &
  // Med-Surg (2nd floor, Plans/CareBeyond/chart/maps/floor2). The session opens any set of them: S.map is 'main' (zone 1),
  // 'main_er' (1 and 2) or the zone numbers ('1,2,3,4', '3,4', '4'). A supervisor can untick open zones they don't cover
  // (this device only, kept as the zones to hide, so a newly opened zone shows), so one person can run both floors or two
  // supervisors a floor each. Everyone else always sees every open zone.
  const ZONES = [[1, 'Main ward'], [2, 'Emergency'], [3, 'Surgery & ICU'], [4, 'Pediatrics & Med-Surg']];
  const zName = (z) => (ZONES.find((x) => x[0] === z) || [0, ''])[1];
  const zOf = (m) => (m === 'main' ? [1] : m === 'main_er' ? [1, 2] : /^[1-4](,[1-4]){0,3}$/.test(String(m || '')) ? [...new Set(String(m).split(',').map(Number))].sort() : null);
  const zMapNorm = (m) => { const z = zOf(m); return !z ? null : z.join() === '1' ? 'main' : z.join() === '1,2' ? 'main_er' : z.join(); };
  const zMap = (zs) => zMapNorm([...new Set(zs)].sort().join());
  const WING_Z = { main: 1, er: 2, z3: 3, z4: 4 };
  const zoneOfRoom = (id) => { const r = D.ROOMS.find((x) => x.id === String(id)); return r ? WING_Z[r.wing] || 1 : 1; };
  const zOpen = () => zOf(S.map) || [1];
  const HIDEZ = 'cbh-chart-zones-hidden';
  const zHidden = () => { if (S.zHide) return S.zHide; try { const v = JSON.parse(localStorage.getItem(HIDEZ)); return Array.isArray(v) ? v : []; } catch { return []; } };
  const zView = () => { const o = zOpen(); if (S.role !== 'super') return o; const h = zHidden(), v = o.filter((z) => !h.includes(z)); return v.length ? v : o; };
  // The tabs over the plan (the user, 22 Nov 2026: "add the other views like little tabs"): All, each floor when both have
  // zones in view, or one zone. Only what the map draws changes; Up next keeps to the zones in view. This device only.
  const ZTAB = 'cbh-chart-zone-tab';
  const zTabs = () => { const v = zView(); if (v.length < 2) return []; const f1 = v.filter((z) => z < 3), f2 = v.filter((z) => z > 2);
    return [['all', 'All'], ...(f1.length > 1 && f2.length ? [['f1', '1st floor']] : []), ...(f2.length > 1 && f1.length ? [['f2', '2nd floor']] : []), ...v.map((z) => [String(z), zName(z)])]; };
  // Pop-out windows (the user, 22 Nov 2026: "a bit like VATSYS... open each view as its own popout window so i can open
  // like 4 different windows"): index.html?pop=<view>#chart shows only that view's plan, live, in its own window. Same
  // login, its own zoom and scroll; no sounds or full-screen alerts there (the main window keeps those).
  const POP = (() => { try { const v = new URLSearchParams(location.search).get('pop'); return /^(all|f1|f2|[1-4])$/.test(v || '') ? v : null; } catch { return null; } })();
  const zTab = () => { if (POP) return POP; let t = S.ztab; if (t == null) { try { t = localStorage.getItem(ZTAB); } catch { t = null; } } return zTabs().some((x) => x[0] === t) ? t : 'all'; };
  const zDraw = () => { const v = POP && POP !== 'all' ? zOpen() : zView(), t = zTab(); if (POP && /^[1-4]$/.test(t) && !v.includes(+t)) return []; return t === 'all' ? v : t === 'f1' ? v.filter((z) => z < 3) : t === 'f2' ? v.filter((z) => z > 2) : [+t]; };
  const zOn = (z) => zDraw().includes(z);   // on the map
  const roomInView = (id) => zView().includes(zoneOfRoom(id));
  const erOn = () => zView().includes(2);
  const plainMain = () => zDraw().join() === '1';   // the classic main-ward-only drawing
  const zTitle = () => { const v = zDraw().join(); if (v === '1,2,3,4') return 'Whole hospital'; if (v === '3,4') return '2nd floor'; if (v === '1,2' && zView().length > 2) return '1st floor';
    const n = zDraw().map(zName); return n.length > 1 ? `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}` : n[0]; };
  const tabBar = () => { const ts = zTabs(), t = zTab(); if (POP || !ts.length) return '';
    return `<div class="zn-tabs" role="tablist" aria-label="What the floor plan shows">${ts.map(([k, l]) => `<button type="button" role="tab" data-ztab="${k}" aria-selected="${k === t}">${esc(l)}</button>`).join('')}${isPhone() ? '' : `<button type="button" class="zn-pop" data-zpop="${t}" title="Open this view in its own window: drag it to another screen, and open more for other views"><i class="zn-pop-i" aria-hidden="true"></i>Pop out</button>`}</div>`; };
  function popOut(k) {
    const u = new URL(location.href); u.searchParams.set('pop', k); u.hash = 'chart';
    const w = window.open(u.href, 'cbh-chart-' + k, `popup=yes,width=${Math.min(screen.availWidth, 1280)},height=${Math.min(screen.availHeight, 860)}`);
    if (w) w.focus(); else toast('Your browser blocked the new window. Allow pop-ups for this site, then press Pop out again.');
  }
  // Where each floor sits on the plan. Coordinates stay in each floor's own units (a Trauma Bay is 100 x 92 on both);
  // box() adds T1 (1st floor), f2() moves a 2nd-floor box into box()'s frame. With both floors showing, the 1st floor is
  // on top and the 2nd under it, each under a small floor label, at one scale.
  const T1 = { dx: 0, dy: 0 }, T2 = { dx: 0, dy: 0 }; let FLOORS = [];
  const F2Z = { 3: [0, 0, 680, 365], 4: [290, 365, 542, 850] };   // each 2nd-floor zone's x0, y0, x1, y1
  function setMap() {
    const v = zDraw(), on1 = v.includes(1) || v.includes(2), on2 = v.includes(3) || v.includes(4), both = on1 && on2, LBL = both ? 34 : 0;
    let y = 0; FW = 0; FLOORS = [];
    if (on1) { const x0 = v.includes(1) ? 0 : MW, x1 = v.includes(2) ? ERW : MW, y0 = v.includes(2) ? -ERY : 0;
      T1.dx = -x0; T1.dy = LBL - y0; FW = x1 - x0; y = LBL + MH - y0; if (both) FLOORS.push(['1st floor', 0]); }
    if (on2) { const bs = [3, 4].filter((z) => v.includes(z)).map((z) => F2Z[z]), top = on1 ? y + 56 : 0;
      const x0 = Math.min(...bs.map((b) => b[0])), y0 = Math.min(...bs.map((b) => b[1])), x1 = Math.max(...bs.map((b) => b[2])), y1 = Math.max(...bs.map((b) => b[3]));
      T2.dx = -x0; T2.dy = top + LBL - y0; FW = Math.max(FW, x1 - x0); y = top + LBL + y1 - y0; if (both) FLOORS.push(['2nd floor', top]); }
    FH = y; OY = T1.dy;
    const k = 1369 / 748;   // the phone's zoomable drawing: the same px per unit as the Emergency map (chart-phone.css .fpz.er)
    FZW = plainMain() ? FZW_MAIN : Math.round(FW * k) + 30; FZH = plainMain() ? FZH_MAIN : Math.round(FH * k) + 64;
  }
  const flCls = () => { setMap(); return plainMain() ? '' : ' er zx'; };
  const flWrap = () => { setMap(); return plainMain() ? '' : ' er'; };
  const flSty = () => (plainMain() ? '' : ` style="--fw:${FW};--fh:${FH}"`);   // chart-plan.css sizes .floor.zx from these (chart-zoom.js clears an inline width)
  // The Emergency wing, from the user's map (chart/maps/emergency.png), drawn right of the main ward. Its corridor runs
  // left to right from the main ward's "To Emergency" doorway (right wall, 165-190), between the top rows (Trauma Bays,
  // then ER 1-3) and the bottom row (ER 6-4, then storage). Minor Triage (tall) and Emergency Dispatch (narrow, below it)
  // close the far end; the ambulance bay is outside along the top, reached up the gap between ER 3 and Minor Triage.
  // Sizes (the user): ER 1-6 a little smaller than a 1-bed main-ward room (102-104 are 75 wide), the Trauma Bays bigger,
  // Minor Triage tall enough for its 3 chairs.
  const ER = {
    rooms: { TB2: [415, -15, 108, 92], TB1: [523, -15, 100, 92], ER1: [425, 77, 66, 58], ER2: [491, 77, 66, 58], ER3: [557, 77, 66, 58],
      ER6: [425, 200, 66, 58], ER5: [491, 200, 66, 58], ER4: [557, 200, 70, 58], MT: [663, -15, 82, 130] },
    store: [627, 200, 36, 58], dispatch: [663, 115, 32, 143],
    amb: [415, -45, 333, 30], corr: [425, 135, 198, 65],
    // the ground outside the building: above the main ward, right of Dispatch, under the wing
    out: [[0, -45, 415, 45], [695, 115, 53, 185], [415, 258, 280, 42], [745, -15, 3, 130]],
    // wall lines: [x1, y1, x2, y2] (one of the two pairs equal); the ambulance entrance (623-663 along the top) is left open
    walls: [[415, -15, 623, -15], [663, -15, 745, -15], [745, -15, 745, 115], [695, 115, 745, 115], [695, 115, 695, 258], [415, 258, 695, 258], [415, -15, 415, 0]],
  };
  const FLOOR = {
    rooms: { 105: [0, 0, 140, 75], 106: [160, 0, 55, 75], 107: [215, 0, 55, 75], 108: [270, 0, 55, 75],
      104: [0, 75, 75, 60], 103: [0, 135, 75, 50], 102: [0, 185, 75, 50], 101: [0, 235, 130, 65],
      109: [345, 95, 70, 70], 110: [345, 190, 70, 75] },
    // the Central Hub outline (station block with reception's front part below it)
    hub: [[95, 95], [325, 95], [325, 210], [290, 210], [290, 300], [150, 300], [150, 210], [95, 210]],
    restroom: [290, 210, 35, 90],   // Family Restroom: against the hub (shares its walls), opposite 110
    walls: [[345, 0, 70, 95], [345, 265, 70, 35]],
    gaps: { top: [[140, 160, 'To Radiology'], [325, 345, 'To the ER Waiting Room']], right: [[165, 190, 'To Emergency']],
      bottom: [[130, 150, 'To the main waiting area'], [325, 345, 'To the main waiting area']] },
  };
  // The 2nd floor (Plans/CareBeyond/chart/maps/floor2/second-floor-zones.html, approved 22 Nov 2026), in its own units:
  // Zone 3 runs left to right from the main lift (Classroom, Pre-Op, OR 1-3 on the left of the hallway, the Lab on the
  // right), into the PACU (bays facing you, Family Waiting behind) with the ICU round the bend above it. Zone 4 hangs
  // below, turned on its side: the 2nd lobby off the Surgery hallway and the PACU's side door lead to one long hallway
  // down the left of Pediatrics (201-204, Play, Baby and Changing rooms) and Med-Surg (205-209, bathrooms in the
  // corners). Non-patient rooms are plain blocks with no words.
  // Redrawn at the main ward's density (the user, 22 Nov 2026: "the main ward is very neatly stylised and is simple to look
  // at, but i feel as if the new stuff isnt"): rooms about the main ward's size, flush round short corridors, each block
  // closed by an outline wall; spaces with no patients (Lab, PACU desk, Play/Baby/Changing rooms, storage, supply,
  // bathrooms) are the main ward's hatched filler with no words. Every connection is as approved: Classroom, Pre-Op and
  // OR 1-3 along the Surgery corridor with the Lab opposite and the 2nd lobby by OR 3; the corridor enters the PACU's left
  // wall; the PACU's top door to the ICU (station, 3 and 4 at the top, 2 and 1 left, 5 and 6 right) and its bottom door
  // (on your right coming from Surgery) to a hallway back to the lobby; the long hallway down the left of Pediatrics (201,
  // 202 and the Play Room on the far wall, the Baby Room in its corner, 204, 203 and Changing along the bottom, storage
  // between the two doors) and Med-Surg (Supply, 205 and two bathrooms; 206 and 207 on the right; 209, 208 and two
  // bathrooms at the bottom).
  const F2 = {
    rooms: { PO: [95, 150, 110, 90], OR1: [205, 150, 78, 90], OR2: [283, 150, 78, 90], OR3: [361, 150, 79, 90],
      PACU1: [620, 165, 60, 60], PACU2: [620, 225, 60, 60], PACU3: [620, 285, 60, 60],
      ICU3: [500, 0, 60, 55], ICU4: [560, 0, 60, 55], ICU2: [440, 55, 60, 55], ICU1: [440, 110, 60, 55], ICU5: [620, 55, 60, 55], ICU6: [620, 110, 60, 55],
      201: [472, 365, 70, 55], 202: [472, 420, 70, 55], 203: [377, 525, 65, 55], 204: [312, 525, 65, 55],
      205: [382, 620, 70, 60], 206: [452, 680, 70, 55], 207: [452, 735, 70, 55], 208: [382, 790, 70, 60], 209: [312, 790, 70, 60] },
    z3: { corr: [[0, 240, 440, 22], [440, 165, 240, 180], [500, 55, 120, 110], [290, 262, 110, 103], [400, 345, 185, 20]],
      cls: [0, 150, 95, 90],   // the Medical Classroom: booked out, never given patients (0105 chart_classroom)
      rest: [[0, 262, 290, 50], [400, 262, 40, 83], [448, 173, 44, 28]],
      walls: [[0, 150, 440, 150], [0, 150, 0, 312], [0, 312, 290, 312], [290, 312, 290, 365],
        [440, 165, 535, 165], [585, 165, 680, 165], [680, 55, 680, 345], [440, 345, 535, 345], [585, 345, 680, 345], [440, 55, 440, 240], [440, 262, 440, 345],
        [500, 0, 620, 0], [440, 55, 500, 55], [620, 55, 680, 55], [500, 0, 500, 55], [620, 0, 620, 55], [585, 345, 585, 365], [312, 365, 585, 365]] },
    z4: { corr: [[290, 365, 22, 485], [312, 365, 160, 160], [312, 680, 140, 110]],
      rest: [[472, 475, 70, 50], [472, 525, 70, 55], [442, 525, 30, 55], [312, 425, 30, 40],
        [312, 620, 70, 60], [452, 620, 35, 60], [487, 620, 35, 60], [452, 790, 35, 60], [487, 790, 35, 60]],
      walls: [[312, 365, 585, 365], [542, 365, 542, 580], [312, 580, 542, 580], [312, 365, 312, 380], [312, 410, 312, 480], [312, 510, 312, 580],
        [312, 620, 522, 620], [522, 620, 522, 850], [312, 850, 522, 850], [312, 620, 312, 700], [312, 760, 312, 850], [290, 365, 290, 850], [290, 850, 312, 850]] },
  };
  const f2 = ([x, y, w, h]) => [x + T2.dx - T1.dx, y + T2.dy - T1.dy, w, h];
  // Off the classic main ward the plan's own colour is outside, and the halls are painted in.
  const halls = () => `${zOn(1) ? `<i class="fp-hall" style="${box([0, 0, MW, MH])}"></i>` : ''}${zOn(2) ? `<i class="fp-hall" style="${box([MW, -ERY, ERW - MW, MH + ERY])}"></i>` : ''}${[3, 4].filter(zOn).flatMap((z) => F2['z' + z].corr).map((g) => `<i class="fp-hall" style="${box(f2(g))}"></i>`).join('')}`;
  const f2Parts = (mini) => [3, 4].filter(zOn).flatMap((z) => F2['z' + z].rest).map((g) => `<i class="fp-block${mini ? '' : ' f2-x'}" style="${box(f2(g))}"></i>`).join('')
    + (zOn(3) ? (mini ? `<i class="mf-hub${S.classroom ? ' mf-class' : ''}" style="${box(f2(F2.z3.cls))}"></i>` : classBox()) : '');
  // The classroom: tap to book it out for this session; the person who booked it (or a supervisor) taps to hand it back.
  const classBox = () => { const c = S.classroom, mine = c && String(c.by) === ME_ID;
    return `<button type="button" class="fp-rest fp-class${c ? ' on' : ''}" data-class style="${box(f2(F2.z3.cls))}" aria-label="${c ? `Classroom, booked by ${esc(mine ? 'you' : c.name)}` : 'Classroom, free: book it out'}"><b>Classroom</b><span>${c ? `Booked · ${esc(mine ? 'You' : c.name.split(' ').slice(0, c.name.startsWith('Dr.') ? 2 : 1).join(' '))}` : 'Free'}</span></button>`; };
  const floorLabels = () => FLOORS.map(([t, y]) => `<span class="fp-floor" style="top:${pc(y, FH)}">${t}</span>`).join('');
  const pc = (v, of) => `${(v / of) * 100}%`;
  const box = ([x, y, w, h]) => `left:${pc(x + T1.dx, FW)};top:${pc(y + T1.dy, FH)};width:${pc(w, FW)};height:${pc(h, FH)}`;
  const bedIcons = (p) => `${p.stage === 'queue' ? bell : ''}${flags(p, true)}`;
  const inits = (n) => String(n || '').replace(/[^A-Za-z ]/g, '').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  const bedCell = (bed, short, mode, shared, narrow) => { const p = roomsInUse()[bed], o = ownerOf(bed);
    const cls = `bed${S.bedAway[bed] ? ' away' : ''}${bedOff(bed) ? ' off' : ''}${p ? ' used' : ''}${p && p.stage === 'queue' ? ' hb needs' : ''}${p && codeFor(p) ? ' code' : ''}${o === 'me' ? ' mine' : ''}${S.moveFor && !p ? ' target' : ''}`;
    const placing = mode === 'super' && S.placeFor && !p ? (dropWhy(byId(S.placeFor), bed) ? ' no-drop' : ' fit') : '';
    if (placing === ' fit') return `<button type="button" class="${cls} fit" data-placebed="${esc(bed)}" aria-label="Place ${esc(byId(S.placeFor).name)} in ${esc(bed)}"><span class="bed-n">${esc(short)}</span><small class="free-l">Place</small></button>`;
    if (mode === 'super' && S.moveFor && !p && byId(S.moveFor) && !dropWhy(byId(S.moveFor), bed)) return `<button type="button" class="${cls} fit" data-mv-to="${esc(bed)}" aria-label="Move ${esc(byId(S.moveFor).name)} to ${esc(bed)}"><span class="bed-n">${esc(short)}</span><small class="free-l">Move here</small></button>`;
    if (mode === 'pick') { const on = pickSelNow().includes(bed), other = o && o !== 'me' ? o : null; return `<button type="button" class="${cls.replace(' mine', '')}${on ? ' mine picked' : ''} pickable" data-pickbed="${esc(bed)}" aria-pressed="${on}"${p ? ` style="--u:${U(p.urgency).colour}"` : ''}><span class="bed-n">${esc(short)}</span>${on ? `${face('me')}<b>Yours</b>` : other ? `${face(other)}<b>${esc(first(other))}</b>` : `<small class="free-l">${p ? `${esc(p.name)} waiting · nobody's` : bedOff(bed) ? 'Unavailable' : closedBed(bed) ? `Closed${S.roomCfg[roomIdOf(bed)].why ? ': ' + esc(S.roomCfg[roomIdOf(bed)].why) : ''}` : 'Free'}</small>`}</button>`; }
    return `<div class="${cls}${placing}" data-bed="${esc(bed)}"${p ? ` style="--u:${U(p.urgency).colour}" data-open="${p.id}"${mode === 'super' ? ` data-drag="${p.id}"` : ''} role="button" tabindex="0" aria-label="${esc(p.name)} in ${esc(bed)}${o ? ', ' + esc(nm(o)) + '\u2019s bed' : ''}. Enter opens the record${mode === 'super' ? ', M moves them' : ''}."` : ''}>
      ${narrow ? '' : `<span class="bed-n">${esc(short)}</span>`}${shared ? face(o, { drag: mode === 'super', room: roomIdOf(bed) }) : ''}${p ? `<b title="${esc(p.name)} · ${esc(p.stage === 'queue' ? 'Needs a nurse' : status(p))}">${esc(narrow ? p.name.split(' ')[0] : p.name)}</b>${narrow ? '' : `<small class="bed-st">${esc(p.stage === 'queue' ? 'Needs a nurse' : status(p))}</small>`}<span class="bed-tags">${bedIcons(p)}</span>` : `<small class="free-l${resOf(bed) ? ' res-l' : ''}">${bedOff(bed) ? 'Off' : resOf(bed) ? esc(resWords(resOf(bed))) : narrow ? '' : 'Free'}</small>`}${tcAway(bed)}</div>`; };
  const geo = (id) => { const z = zoneOfRoom(id); if (!zOn(z)) return null;   // only the zones on show
    if (z === 1) return FLOOR.rooms[id] || null; if (z === 2) return ER.rooms[id] || null; return F2.rooms[id] ? f2(F2.rooms[id]) : null; };
  const roomBox = (r, mode) => { const beds = D.BEDS.filter((b) => D.roomOfBed(b) === r), g = geo(r.id); if (!g) return '';
    const c = S.roomCfg[r.id], rd = S.roomDept[r.id], open = !beds.some(ownerOf);
    const owners = [...new Set(beds.map(ownerOf).filter(Boolean))];
    const helpers = S.reqs.filter((x) => isOpenReq(x) && x.acceptedBy && x.type !== 'imaging' && beds.includes((byId(x.pid) || {}).room));
    const people = [...owners, ...helpers.map((x) => x.acceptedBy), ...S.visits.filter((v) => v.room === r.id).map((v) => v.sid)];
    const who = mode === 'pick' ? '' : `<span class="rh-who">${owners.map((o) => `${face(o, { drag: mode === 'super', room: r.id })}${g[2] >= 100 ? `<i>${esc(o === 'me' ? 'You' : first(o).replace('Dr. ', 'Dr '))}</i>` : ''}`).join('')}${helpers.map((x) => `<span class="face helper${x.hereAt ? '' : ' going'}" style="--dc:${deptColour(staffDept(x.acceptedBy))}" title="${esc(nm(x.acceptedBy))} ${x.hereAt ? 'is here' : 'is on the way'} (${esc(REQ[x.type][0].toLowerCase())})">${esc(initial(x.acceptedBy))}</span>`).join('')}${svVisitors(r.id, mode)}</span>`;
    return `<div class="fp-room${c.kids ? ' ped' : ''}${c.closed ? ' closed' : ''}${open ? ' open' : ''}${mode === 'pick' && rd === S.rdept ? ' mydept' : ''}${g[2] > g[3] * 1.3 ? ' wide' : ''}${r.beds > 1 && g[2] <= g[3] * 1.3 ? ' stack' : ''}${g[3] <= 55 ? ' short' : ''}${isNamed(r.id) ? ' er-room' : ''}${mode !== 'pick' && S.calls.some((x) => x.room === r.id) ? ' tc-on' : ''}${S.face && people.includes(S.face) ? ' hl' : ''}" data-room="${r.id}" data-people="${people.join(' ')}" title="${esc(roomWord(r.id))} ·${esc(rd)}${c.kids ? ' · children only' : ''}${c.closed ? ' · closed' : ''}" style="${box(g)};--dc:${deptColour(rd)}">
      <div class="fp-rh"><b>${esc(roomName(r.id))}</b>${g[2] >= 100 || mode === 'pick' ? `<span class="rd-tag">${esc(rd)}</span>` : ''}${c.kids ? '<span class="ped-tag">Paediatric</span>' : ''}${c.adults ? '<span class="ad-tag">Adults</span>' : ''}${who}${svTag(r.id, mode)}${mode === 'super' ? `<button type="button" class="rh-edit" data-roomcfg="${r.id}" aria-label="${esc(roomWord(r.id))} settings" title="${esc(roomWord(r.id))} settings"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/></svg></button>` : ''}</div>
      ${tcBayBtn(r, mode)}${c.closed ? `<div class="cl-why"><b>Closed</b>${c.why ? `<span>${esc(c.why)}</span>` : ''}</div>` : ''}
      ${(mode !== 'pick' && tcBay(r)) || `<div class="fp-beds">${beds.map((b) => bedCell(b, r.beds > 1 ? `${unitOf(r.id)} ${b.slice(-1)}` : unitOf(r.id), mode, owners.length > 1, mode !== 'pick' && !(g[2] > g[3] * 1.3))).join('')}</div>`}</div>`; };
  // The Emergency wing's fixed parts: the ambulance bay outside along the top, the corridor's name, Dispatch and storage
  // (grey labelled blocks with no beds, like the Family Restroom), the ground outside the building, and its walls.
  const erParts = () => (zOn(2) ? `${ER.out.filter((o, i) => i || zOn(1)).map((o) => `<i class="fp-out" style="${box(o)}"></i>`).join('')}<div class="fp-amb" style="${box(ER.amb)}"><b>Ambulance parking and drop off</b></div>
    <div class="fp-corr" style="${box(ER.corr)}"><b>Emergency Department</b></div>
    <div class="fp-rest fp-disp" style="${box(ER.dispatch)}"><b>Emergency Dispatch</b></div><div class="fp-rest fp-store" style="${box(ER.store)}"><b>Storage</b></div>` : '');
  const floorInner = (mode) => { setMap();
    return `${plainMain() ? '' : halls()}${zOn(1) ? `${FLOOR.walls.map((w) => `<div class="fp-block" style="${box(w)}"></div>`).join('')}${hubSvg()}<div class="fp-rest" style="${box(FLOOR.restroom)}"><b>Family Restroom</b></div>` : ''}${erParts()}${f2Parts()}${floorLabels()}${D.ROOMS.map((r) => roomBox(r, mode)).join('')}${wallSegs()}${zOn(1) ? exitLabels() : ''}`; };
  // The main ward's outline (with its doorways) always spans x 0-415; with the wing on, its right wall sits inside the plan.
  function wallSegs() {
    const seg = (side, from, to) => side === 'top' || side === 'bottom'
      ? `<i class="fp-wall fw-h" style="left:${pc(from + T1.dx, FW)};width:${pc(to - from, FW)};top:${side === 'top' ? pc(T1.dy, FH) : `calc(${pc(MH + T1.dy, FH)} - 3px)`}"></i>`
      : `<i class="fp-wall fw-v" style="top:${pc(from + T1.dy, FH)};height:${pc(to - from, FH)};left:${side === 'left' ? pc(T1.dx, FW) : `calc(${pc(MW + T1.dx, FW)} - 3px)`}"></i>`;
    const run = (side, len) => { const gaps = (FLOOR.gaps[side] || []).slice().sort((a, b) => a[0] - b[0]); let at = 0, out = '';
      gaps.forEach(([g0, g1]) => { out += seg(side, at, g0); at = g1; }); return out + seg(side, at, len); };
    // straight wall lines [x1, y1, x2, y2] on either floor (t moves a point onto the plan)
    const line = (t) => ([x1, y1, x2, y2]) => { const [X1, Y1] = t(x1, y1), [X2, Y2] = t(x2, y2); return y1 === y2
      ? `<i class="fp-wall fw-h" style="left:${pc(X1, FW)};width:calc(${pc(X2 - X1, FW)} + 3px);top:calc(${pc(Y1, FH)} - 1.5px)"></i>`
      : `<i class="fp-wall fw-v" style="top:${pc(Y1, FH)};height:${pc(Y2 - Y1, FH)};left:calc(${pc(X1, FW)} - 1.5px)"></i>`; };
    const t1 = (x, y) => [x + T1.dx, y + T1.dy], t2 = (x, y) => [x + T2.dx, y + T2.dy];
    // without the main ward, the wing gets its own wall where it meets it (the doorway stays open)
    const er = zOn(2) ? [...ER.walls, ...(zOn(1) ? [] : [[MW, 0, MW, 165], [MW, 190, MW, 258]])].map(line(t1)).join('') : '';
    const up = [3, 4].filter(zOn).flatMap((z) => F2['z' + z].walls).map(line(t2)).join('');
    return (zOn(1) ? run('top', MW) + run('bottom', MW) + run('left', MH) + run('right', MH) : '') + er + up;
  }
  function exitLabels() {
    const lab = (side, a, b2, text) => { const mid = (a + b2) / 2;
      return side === 'right' ? (zOn(2) ? '' : `<span class="fp-exit fx-right" style="top:${pc(mid + T1.dy, FH)};left:calc(${pc(MW + T1.dx, FW)} + 10px)">→ ${esc(text)}</span>`)   // with the wing on, the doorway leads into it
        : `<span class="fp-exit fx-${side}" style="left:${pc(mid + T1.dx, FW)}${side === 'top' && T1.dy ? `;top:calc(${pc(T1.dy, FH)} - 20px)` : ''}${side === 'bottom' && FH > MH + T1.dy + 1 ? `;bottom:auto;top:calc(${pc(MH + T1.dy, FH)} + 8px)` : ''}">${side === 'top' ? '↑' : '↓'} ${esc(text)}</span>`; };   // top labels sit in the ground above the ward when there's room; bottom ones under the ward
    return Object.entries(FLOOR.gaps).flatMap(([side, list]) => list.map(([a, b2, t]) => lab(side, a, b2, t))).join('');
  }
  const hubSvg = () => `<svg class="fp-hub" viewBox="${-T1.dx} ${-T1.dy} ${FW} ${FH}" preserveAspectRatio="none" aria-hidden="true"><polygon points="${FLOOR.hub.map((x) => x.join(',')).join(' ')}"/></svg>
    <div class="fp-hub-label" style="${box([95, 115, 230, 80])}"><b>Central Hub</b><small>Nurses' & doctors' station · break room · lockers</small></div>
    <div class="fp-hub-label front" style="${box([150, 235, 140, 55])}"><b>Reception</b><small>Front desk, facing the main waiting area</small></div>`;
  // Moving patients: drag a patient (or someone from Up next) onto a bed. The checks, a swap offer and the log live in
  // planMove(); the keyboard and touch-free way is "Move to…" (M on a bed, or the button in the record).
  function planMove(pid, bed) {
    const p = byId(pid), other = roomsInUse()[bed];
    if (!p || p.room === bed) return;
    const no = dropWhy(p, bed); if (no) { toast(`${esc(no)}. Change the room's settings first if you need it.`); return; }
    if (other) { S.pending = { pid, bed, swap: other.id }; return; }
    doMove(pid, bed);
  }
  function doMove(pid, bed, swapId) {
    S.pending = null; S.moveFor = null;
    if (swapId) call('chart_swap', { p_case_a: pid, p_case_b: swapId }, 'Swapped.');
    else call('chart_move', { p_case: pid, p_bed: bedId(bed) }, `Moved to ${esc(bed)}.`);
  }
  function movePanel() {
    if (S.pending) { const pd = S.pending, p = byId(pd.pid), o = pd.swap && byId(pd.swap);
      return `<div class="move-ask" role="alertdialog" aria-label="Confirm the move"><b>${o ? `${esc(pd.bed)} has ${esc(o.name)} in it.` : `Move ${esc(p.name)} to ${esc(pd.bed)}?`}</b>
        ${pd.warnPed ? `<span class="tag-warn">${esc(pd.bed.split(' ')[0])} is Children only. ${esc(p.name)} is ${p.age ? p.age : 'not a child'}.</span>` : ''}
        <div class="row-btns">${o ? `<button type="button" class="btn" data-mv-swap>Swap them${p.room ? '' : ` (${esc(o.name)} goes back to Up next)`}</button>` : `<button type="button" class="btn" data-mv-yes>Move anyway</button>`}<button type="button" class="btn ghost" data-mv-no>Cancel</button></div></div>`; }
    if (S.moveFor) { const p = byId(S.moveFor);
      return `<div class="move-ask"><b>Move ${esc(p.name)}${p.room ? ` from ${esc(p.room)}` : ''} to…</b><div class="chips">${D.BEDS.filter((b) => b !== p.room && !closedBed(b) && (S.role === 'super' || ownerOf(b) === 'me')).map((b) => { const o = roomsInUse()[b];
        return `<button type="button" class="chip${o ? '' : ' free'}" data-mv-to="${esc(b)}">${esc(b)}${o ? ` · swap with ${esc(o.name)}` : ownerOf(b) ? ` · ${esc(first(ownerOf(b)))}'s` : ' · nobody’s'}${kidsOnly(b) ? ' · children' : ''}</button>`; }).join('')}</div>
        <button type="button" class="link" data-mv-no>Cancel</button></div>`; }
    return '';
  }
  // "What you did", orders, results and diagnoses are typed, not picked (owner, 19 Nov 2026: "we don't know what the
  // in-game stuff is"). Under each box: what staff have typed before, most used first; tap one to use it again. The
  // list grows from use. Counts come from every record in the prototype (in the real Chart: the database).
  const ORD_PICKS = { lab: ['Blood sample', 'Urine sample', 'Throat swab', 'Wound swab'], pharmacy: ['Painkillers', 'Antibiotics', 'IV fluids', 'Allergy medicine'] };
  const usage = (kind, key) => { const all = P(), c = new Map(), add = (t) => { if (t) { const k = t.trim(); c.set(k, (c.get(k) || 0) + 1); } };
    if (kind === 'did') all.forEach((x) => x.did.forEach((d) => add(d.what)));
    if (kind === 'order') all.forEach((x) => x.orders.forEach((o) => add(o.what)));
    if (ORD_PICKS[kind]) return ORD_PICKS[kind].map((w) => [w, 1]);
    if (kind === 'result') all.forEach((x) => x.orders.forEach((o) => { if (o.result && (!key || o.what.toLowerCase() === key.toLowerCase())) add(o.result); }));
    if (kind === 'dx') all.forEach((x) => add(x.diagnosis));
    if (kind === 'sym') all.forEach((x) => (x.symptoms || []).forEach(add));
    if (kind === 'follow') all.forEach((x) => add(x.follow));
    if (kind === 'advice') all.forEach((x) => add(x.advice));
    if (kind === 'consult') all.forEach((x) => (x.consults || []).forEach((c) => add(c.text)));
    return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])); };
  const suggChips = (id, kind, key, typed) => { const t = (typed || '').trim().toLowerCase();
    const list = usage(kind, key).filter(([w]) => !t || w.toLowerCase().includes(t)).slice(0, 8);
    return list.length ? `<span class="sg-l">Suggestions</span>${list.map(([w, n]) => `<button type="button" class="chip sug" data-fbpick="${id}" data-fbval="${esc(w)}">${esc(w)}${n > 1 ? ` <i>×${n}</i>` : ''}</button>`).join('')}` : ''; };
  const fbox = (id, kind, key, placeholder, btn) => `<div class="fbox"><div class="fb-row"><input id="fb-${id}" data-fb="${id}" data-fbkind="${kind}" data-fbkey="${esc(key || '')}" value="${esc((S.fb || {})[id] || '')}" placeholder="${esc(placeholder)}" autocomplete="off" enterkeyhint="done"><button type="button" class="btn" data-fbadd="${id}">${btn}</button></div>
    <div class="fb-sugg" id="sg-${id}">${suggChips(id, kind, key, (S.fb || {})[id])}</div></div>`;
  // Symptoms in the record. Anyone working the case can add them (the server allows the desk, the owner and anyone who
  // worked it); NPCs and desk check-ins often start with none.
  const canAddSym = (p) => p && ['queue', 'care'].includes(p.stage) && !(RECS[p.id] || {}).limited && (p.nurse === 'me' || ['reception', 'super'].includes(S.role) || S.reqs.some((r) => r.pid === p.id && r.acceptedBy === 'me'));
  const symBlock = (p) => { const add = canAddSym(p), editing = add && S.symEdit === p.id;
    if (!p.symptoms.length && !p.diagnosis && !add) return '';
    return `<section class="rs sym-sec"><h4>Symptoms</h4>${p.symptoms.length ? `<div class="tags ro">${p.symptoms.map((x) => `<span class="tag">${esc(x)}</span>`).join('')}</div>` : ''}
      ${editing ? `${fbox('rsym', 'sym', '', 'e.g. headache, hurt left arm', 'Add')}<button type="button" class="link" data-symx="1">Done</button>` : add ? `<button type="button" class="link sym-add" data-symadd="${p.id}">+ Add symptoms</button>` : ''}
      ${p.diagnosis ? `<p class="rs-dx">Diagnosis: <b>${esc(p.diagnosis)}</b></p>` : ''}</section>`; };
  const tagList = (list, rmAttr) => (list.length ? `<div class="tags">${list.map((x, i) => `<span class="tag">${esc(x)}<button type="button" ${rmAttr}="${i}" aria-label="Remove ${esc(x)}">×</button></span>`).join('')}</div>` : '');
  const didList = (p) => (p.did.length ? `<ul class="didlist">${p.did.map((d, i) => `<li><time>${clock(d.at)}</time><span>${esc(d.what)}</span><small>${esc(first(d.by))}</small>${d.by === 'me' ? `<button type="button" class="x-mini" data-didrm="${i}" aria-label="Remove ${esc(d.what)}">×</button>` : ''}</li>`).join('')}</ul>` : '');
  const WHO = ['Anyone', 'Nurse', 'Doctor', 'Radiology', 'Lab', 'Pharmacy'];
  const forWho = (w) => (w === 'Anyone' ? 'anyone can do it' : ['Radiology', 'Lab', 'Pharmacy'].includes(w) ? `for ${w === 'Radiology' ? '' : 'the '}${w}` : 'for a ' + esc(String(w).toLowerCase()));
  const ordReq = (o) => S.reqs.find((r) => isOrd(r) && r.entry === o.id && isOpenReq(r));   // the open Lab or Pharmacy request behind an order
  const ordBtns = (o, i) => { const r = ordReq(o); return `<span class="row-btns">${r && (r.by === 'me' || S.role === 'super') ? `<button type="button" class="btn small ghost" data-rqcancel="${r.id}">Cancel</button>` : ''}${S.role === 'orders' ? '' : `<button type="button" class="btn small" data-odone="${i}">${isPhone() ? 'Done' : 'Mark done'}</button>`}</span>`; };
  // Lab or Pharmacy, then type it or tap one. Says so when nobody is there to take it.
  const ordersOn = (t) => S.role === 'orders' && S.rdept === REQ[t][0] || D.STAFF.some((x) => !x.you && S.staffRole[x.id] === 'orders' && x.dept === REQ[t][0]);
  const orderMenu = () => { const t = S.ordTo === 'pharmacy' ? 'pharmacy' : 'lab';
    return `<div class="chips ord-to" role="group" aria-label="Order from">${['lab', 'pharmacy'].map((k) => `<button type="button" class="chip${t === k ? ' on' : ''}" aria-pressed="${t === k}" data-ordto="${k}">${REQ[k][0]}</button>`).join('')}</div>
      ${ordersOn(t) ? '' : `<p class="ord-none">Nobody from the ${REQ[t][0]} is on the Chart. You can still order it, then mark it done yourself in Orders.</p>`}
      ${fbox(t, t, '', t === 'lab' ? 'Which test? e.g. blood sample' : 'Which medicine, and how much?', 'Order')}`; };
  const whoPick = () => `<div class="chips who" role="group" aria-label="Who does it">${WHO.map((w) => chip(w, (S.orderWho || 'Anyone') === w, `data-ow="${w}"`)).join('')}</div>`;
  const resultsBlock = (p, big) => { const done = p.orders.filter((o) => o.done);
    return done.length ? done.map((o) => { const i = p.orders.indexOf(o); return `<div class="res"><b>${esc(o.what)}</b>${o.result ? `<span class="res-v">${esc(o.result)} <button type="button" class="link" data-reschange="${i}">Change</button></span>` : fbox('res' + i, 'result', o.what, 'What came back? e.g. normal, shows dehydration', 'Save')}</div>`; }).join('')
      : `<p class="muted">Nothing done yet. Results go here once something in Orders is marked done.</p>`; };
  const dxBlock = (p) => (p.diagnosis && !S.dxEdit ? `<p class="res-v big"><b>${esc(p.diagnosis)}</b> <button type="button" class="link" data-a="dxedit">Change</button></p>` : fbox('dx', 'dx', '', 'What was wrong? e.g. dehydrated, broken left arm', 'Save'));
  const canReq = (p) => p.stage === 'care' && (p.nurse === 'me' || S.role === 'super');
  // Requests: one per type at a time (audit #5); an open one shows its state with Chase / Cancel instead of Ask.
  const openReqOf = (p, t) => S.reqs.find((r) => r.pid === p.id && r.type === t && isOpenReq(r));
  const reqMenu = (p) => { const sel = S.rq, ex = sel && sel !== 'orders' && openReqOf(p, sel);
    return `<div class="rq-menu"><div class="chips">${['doctor', 'surgery', 'imaging', 'orders', 'help'].map((t) => { if (t === 'orders') { const n = reqsFor(p).filter(isOrd).length; return `<button type="button" class="chip${sel === t ? ' on' : ''}${n ? ' has' : ''}" data-rqpick="orders">Orders${n ? ` · ${n} open` : ''}</button>`; } const o = openReqOf(p, t); return `<button type="button" class="chip${sel === t ? ' on' : ''}${o ? ' has' : ''}" data-rqpick="${t}">${REQ[t][0]}${o ? ` · ${o.acceptedBy ? 'accepted' : 'requested'}` : ''}</button>`; }).join('')}<button type="button" class="chip code-chip" data-rqcode="${p.id}">Code Blue</button></div>
    ${ex ? `<div class="rq-ex"><span>${esc(REQ[sel][0])} ${ex.type === 'imaging' ? 'in progress' : `requested ${ago(ex.at) === 'just now' ? 'just now' : ago(ex.at) + ' ago'} · ${ex.acceptedBy ? youAre(ex.acceptedBy, ex.hereAt ? 'at the bedside' : 'on the way') : 'waiting'}`}${ex.auto ? ' · from check-in' : ''}.</span><span class="row-btns">${!ex.acceptedBy && ex.type !== 'imaging' ? `<button type="button" class="btn small" data-rqchase="${ex.id}">Chase</button>` : ''}${ex.type !== 'imaging' ? `<button type="button" class="btn small ghost" data-rqcancel="${ex.id}">Cancel request</button>` : ''}</span></div>`
      : sel === 'orders' ? orderMenu() : sel ? `<p class="muted small">${REQ[sel][1]}.</p>${sel === 'surgery' ? `<div class="chips">${chip('Come down', S.rqMode !== 'take', 'data-rqmode="down"')}${chip('Take to surgery', S.rqMode === 'take', 'data-rqmode="take"')}</div>` : ''}
      <div class="fb-row"><input id="rq-note" placeholder="${sel === 'imaging' ? 'Which scan? e.g. X-ray of the left arm (optional)' : 'One line, optional: e.g. chest pain, ECG changed'}" autocomplete="off"><button type="button" class="btn" data-rqgo="${p.id}">${sel === 'imaging' ? 'Going to Radiology' : 'Send request'}</button></div>` : ''}</div>`; };
  const reqBlock = (p) => { const rs = reqsFor(p), c = codeFor(p); if (!rs.length && !c) return '';
    return `<div class="rq-block">${c ? `<div class="rq-row code"><span class="rq-type">Code Blue</span><span>Called ${elapsed(c.at)} ago by ${esc(first(c.by))}</span><span class="row-btns"><button type="button" class="btn small" data-codeclear="${p.id}">Clear Code Blue</button></span></div>` : ''}${rs.map((r) => { const lv = reqLevel(r);
      if (isOrd(r)) return `<div class="rq-row ${lv}"><span class="rq-type">${RT[r.type]}</span><span><b>${esc(r.note)}</b> · ${ordWhere(r)}</span><span class="row-btns">${lv === 'late' && (r.by === 'me' || S.role === 'super') ? `<button type="button" class="btn small" data-rqagain="${r.id}">Ask someone else</button>` : ''}${r.by === 'me' || S.role === 'super' ? `<button type="button" class="btn small ghost" data-rqcancel="${r.id}">Cancel</button>` : ''}</span></div>`;
      return `<div class="rq-row ${lv}"><span class="rq-type" title="${esc(REQ[r.type][0])}">${RT[r.type]}</span><span>${r.type === 'imaging' ? `In Radiology · ${elapsed(r.at)}` : r.acceptedBy ? `${youAre(r.acceptedBy, r.hereAt ? 'at the bedside' : 'on the way')} · ${elapsed(r.acceptedAt)}` : `No one has accepted yet · ${elapsed(r.at)}`}${r.auto ? ' · from check-in' : ''}</span>
        <span class="row-btns">${r.type === 'imaging' && r.by === 'me' ? `<button type="button" class="btn small" data-rqdone="${r.id}">Back on the ward</button>` : ''}${lv === 'late' ? `<button type="button" class="btn small" data-rqagain="${r.id}">Ask someone else</button>` : ''}</span>
        ${lv === 'stuck' && !r.kept && r.by === 'me' ? `<div class="rq-stuck"><b>No one has accepted yet.</b><span class="row-btns"><button type="button" class="btn small ghost" data-rqkeep="${r.id}">Keep waiting</button><button type="button" class="btn small ghost" data-rqwithout="${r.id}">Continue without</button><button type="button" class="btn small" data-rqhelp="${r.id}">Request assistance</button></span></div>` : ''}</div>`; }).join('')}</div>`; };
  // Discharge tab (computer) and the phone's discharge screen share this.
  const lvField = (k, label, ph) => `<label class="f"><span>${label}</span><input id="lv-${k}" value="${esc(S.lv[k] || '')}" placeholder="${ph}" autocomplete="off"></label>`;
  const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const deathForm = (p) => `<div class="death-form"><b>Record a death</b><span class="muted small">This closes the case as Deceased. The patient's own screen will only say “Your visit has ended”.</span>
    <div class="row2"><label class="f"><span>Time of death</span><input id="dth-time" type="time" value="${esc(S.dth.time || nowHM())}"></label>
    <label class="f"><span>Confirmed by</span><select id="dth-by">${D.STAFF.filter((x) => x.you || ['room', 'oncall'].includes(S.staffRole[x.id])).map((x) => `<option value="${x.id}"${(S.dth.by || 'me') === x.id ? ' selected' : ''}>${esc(x.you ? x.name + ' (you)' : x.name)}</option>`).join('')}</select></label></div>
    <label class="f"><span>Note</span><input id="dth-note" value="${esc(S.dth.note || '')}" placeholder="e.g. Passed away peacefully after a Code Blue; family informed in game." autocomplete="off"></label>
    <div class="row-btns"><button type="button" class="btn warn" data-a="deathgo"${(S.dth.note || '').trim() ? '' : ' disabled'}>Record death</button><button type="button" class="btn ghost" data-a="deathx">Cancel</button></div></div>`;
  const leaveBody = (p) => `<section class="rs"><h4>Outcome</h4><div class="outs">${D.OUTCOMES.map(([k, l, h]) => `<button type="button" class="out${S.outcome === k ? ' on' : ''}" data-out="${k}"><b>${l}</b><span>${h}</span></button>`).join('')}</div></section>
      ${S.outcome === 'follow' ? lvField('follow', 'Follow-up: what and when (needed)', 'e.g. come back in 2 days to check the dressing') : ''}${S.outcome === 'admit' ? lvField('admit', 'Admitted to (needed)', 'e.g. Ward 2, or Surgery Ward') : ''}${S.outcome === 'left' ? lvField('left', 'What happened (one line, needed)', 'e.g. left before the X-ray, advised to come back') : ''}
      ${S.outcome && S.outcome !== 'left' ? `<section class="rs"><h4>Advice for the patient <em>optional</em></h4>${p.advice ? `<span class="res-v">${esc(p.advice)} <button type="button" class="link" data-advrm>Change</button></span>` : fbox('adv', 'advice', '', 'e.g. drink plenty of water, rest the arm', 'Save')}</section>
      <section class="rs"><h4>Discharge papers</h4>${papers(p, S.outcome, S.lv.follow)}</section>` : ''}
      <section class="rs rs-death">${S.deathFor === p.id ? deathForm(p) : '<button type="button" class="btn small ghost" data-a="deathopen">Record a death…</button>'}</section>`;
  function recordPane(p) {
    const steps = ['Waiting', 'Assessment', 'Treatment', 'Discharge'], si = p.phase === 'assigned' || p.phase === 'called' || p.stage === 'queue' ? 0 : p.did.length || p.orders.length || p.diagnosis ? 2 : 1;
    const consult = ['oncall', 'orders'].includes(S.role) && p.nurse !== 'me';   // the On call doctor's view: their job, not the nurse's chart
    const tabs = [['chart', 'Chart'], ['orders', 'Orders'], ['results', 'Results'], ...(consult || p.stage !== 'care' || (p.nurse !== 'me' && S.role !== 'super') ? [] : [['leave', 'Discharge']])];
    if (!tabs.some((t) => t[0] === S.tab)) S.tab = 'chart';
    const nurseOwns = p.nurse === 'me' || S.role === 'super';
    let body = '';
    const urgBlock = nurseOwns && S.urgOpen ? `${urgPicker(p.urgency, 'data-purg')}<div class="rs-act"><button type="button" class="btn small ghost" data-a="urgx">Done</button></div>`
      : `<div class="urg-now">${upill(p.urgency)}<span class="${p.colourConfirmed ? 'okmark' : 'muted small'}">${p.colourConfirmed ? 'Confirmed' : p.nurse === 'me' ? 'Not confirmed yet' : 'The nurse confirms it'}</span>${nurseOwns && p.colourConfirmed ? '<button type="button" class="link" data-a="urgopen">Change</button>' : ''}</div>`;
    if (S.tab === 'chart') body = `
      <section class="rs"><h4>Triage colour</h4>${urgBlock}</section>
      ${p.vitals.length || S.vopen ? `<section class="rs"><div class="rs-h"><h4>Vitals</h4>${S.vopen || consult ? '' : '<button type="button" class="link" data-a="vopen">+ Add vitals</button>'}</div>${S.vopen ? vitalForm() : vitalCards(p)}</section>` : consult ? '' : '<button type="button" class="link add-l" data-a="vopen">+ Add vitals</button>'}
      ${symBlock(p)}
      <section class="rs"><h4>Care given</h4>${didList(p)}${consult ? (p.did.length ? '' : '<p class="muted small">Nothing recorded yet.</p>') : fbox('did', 'did', '', 'e.g. bandaged left arm, gave fluids', 'Add')}</section>
      ${(p.consults || []).length ? `<section class="rs"><h4>Consults</h4><ul class="didlist">${p.consults.map((c) => `<li><time>${clock(c.at)}</time><span>${esc(c.text || 'No note')}</span><small>${esc(REQ[c.type][0])} · ${esc(first(c.by))}</small></li>`).join('')}</ul></section>` : ''}
      <section class="rs"><h4>Notes</h4><textarea id="p-notes" rows="2" placeholder="Anything worth knowing"${consult ? ' readonly' : ''}>${esc(p.notes)}</textarea></section>
      <details class="rs hist"><summary>History</summary>${timeline(p)}<h5>Colour changes</h5>${colourHistory(p)}</details>`;
    if (S.tab === 'orders') body = `<section class="rs"><h4>Orders</h4>${p.orders.length ? `<ul class="olist">${p.orders.map((o, i) => `<li class="${o.done ? 'done' : ''}"><div><b>${esc(o.what)}</b><small>Ordered by ${esc(first(o.by))} · ${clock(o.at)} · ${forWho(o.who)}${ordReq(o) ? ` · ${ordWhere(ordReq(o))}` : ''}</small></div>${o.done ? `<span class="okmark">Done ${clock(o.done)}</span>` : ordBtns(o, i)}</li>`).join('')}</ul>` : '<p class="muted">No orders yet.</p>'}</section>
      ${S.role === 'orders' ? '' : `<section class="rs"><h4>New order</h4>${whoPick()}${fbox('ord', 'order', '', 'e.g. blood sample, X-ray of the left leg', 'Order')}</section>`}`;
    if (S.tab === 'results') body = `<section class="rs"><h4>Results</h4>${resultsBlock(p)}</section><section class="rs"><h4>Diagnosis</h4>${dxBlock(p)}</section>`;
    if (S.tab === 'leave') body = leaveBody(p);
    const movable = p.room && ((p.nurse === 'me' && freeBedsOf('me').length) || S.role === 'super');
    return `<div class="record">
      <header class="r-head" style="--u:${U(p.urgency).colour}"><div class="rh-main"><h3>${esc(p.name)}${p.age ? `<small>, ${p.age}</small>` : ''}</h3>
          ${p.careNotes ? `<div class="rh-care">${esc(p.careNotes)}</div>` : ''}<div class="rh-meta">${upill(p.urgency)}<span>${esc(p.room || p.where || 'No bed')}</span><span class="rh-step" title="${steps.join(' → ')}"><i class="dots" aria-hidden="true">${steps.map((t, i) => `<i class="${i < si ? 'd' : i === si ? 'n' : ''}"></i>`).join('')}</i>${esc(status(p))}</span>${p.nurse && p.stage === 'care' && stCode(p) !== 'assigned' ? `<span>${esc(title(p.nurse))}</span>` : ''}${teamChips(p) ? `<span class="rh-teams">${teamChips(p)}</span>` : ''}${flags(p) ? `<span class="rh-flags">${flags(p)}</span>` : ''}${p.npc ? '<span class="rq-ic npc">NPC</span>' : ''}${p.room && kidsOnly(p.room) && !isChild(p) ? '<span class="tag-warn">Paediatric room</span>' : ''}</div></div>
        <div class="rh-acts">${canReq(p) ? `<button type="button" class="btn small ghost" data-a="reqmenu" aria-expanded="${S.reqMenu}">Request</button>` : ''}${p.nurse === 'me' && p.stage === 'care' ? `<button type="button" class="btn small ghost" data-hb="${p.id}">Hand over</button>` : ''}${movable ? '<button type="button" class="btn small ghost" data-a="mvbedopen">Move bed…</button>' : ''}${S.role === 'super' && !S.calls.some((c) => c.pid === p.id) ? `<button type="button" class="btn small tc-btn" data-tc="new" data-tcpid="${p.id}">Trauma call</button>` : ''}${S.role === 'super' && p.stage === 'care' && p.room ? `<button type="button" class="btn small ghost" data-pd="change" data-pdpid="${p.id}">Change nurse</button>` : ''}<button type="button" class="x" data-a="closerec" aria-label="Close the record">×</button></div>
        ${nextBarHtml(p)}</header>
      ${S.mvBed === p.id ? `<div class="pane-pad rq-pad"><div class="mv-bed"><b>Move ${esc(p.name)} to:</b><div class="chips">${(S.role === 'super' ? freeRooms().filter((b) => !dropWhy(p, b)) : freeBedsOf('me').filter((b) => !dropWhy(p, b))).map((b) => `<button type="button" class="chip" data-mvbed="${esc(b)}">${esc(b)}</button>`).join('') || '<span class="muted small">No free bed they can go to.</span>'}</div><button type="button" class="link" data-a="mvbedx">Cancel</button></div></div>` : ''}
      ${S.handbackFor === p.id ? `<div class="pane-pad" style="padding-bottom:0">${handbackBox(p)}</div>` : ''}${S.pd && S.pd.pid === p.id && !S.pd.bed && !isPhone() ? `<div class="pane-pad rq-pad">${pdPanel()}</div>` : ''}
      ${(S.reqMenu && canReq(p)) || reqBlock(p) ? `<div class="pane-pad rq-pad">${S.reqMenu && canReq(p) ? reqMenu(p) : ''}${reqBlock(p)}</div>` : ''}
      <div class="r-tabs" role="tablist">${tabs.map(([k, l]) => `<button type="button" role="tab" aria-selected="${S.tab === k}" data-tab="${k}">${l}${k === 'orders' && p.orders.some((o) => !o.done) ? ` <i>${p.orders.filter((o) => !o.done).length}</i>` : ''}</button>`).join('')}</div>
      <div class="r-body">${body}${voidBlock(p)}</div></div>`;
  }
  const SECTIONS = { reception: [['desk', 'Front Desk']], room: [['myroom', 'My Room'], ['board', 'Ward Board']], oncall: [['reqs', 'Requests'], ['board', 'Ward Board']], orders: [['reqs', 'Orders'], ['board', 'Ward Board']],
    road: [['road', 'Incoming'], ['board', 'Ward Board']], super: [['plan', 'Floor Plan'], ['desk', 'Front Desk'], ['reqs', 'Requests'], ['board', 'Ward Board']] };
  const me = () => staff('me');
  function roleScreen() {
    const can = (r) => (S.canPick || []).includes(r);
    const ds = D.CARE_DEPTS.map((x) => x[0]).filter((d) => S.myDepts.includes(d)), room = can('room') ? ds.filter((d) => d !== 'Paramedicine') : [], oc = can('on_call') ? ds.filter((d) => d === 'Medical' || d === 'Surgical') : [];
    const od = can('orders') ? ORDER_DEPTS.map((x) => x[0]).filter((d) => S.myDepts.includes(d)) : [], bedside = room.length || oc.length || (can('road') && ds.includes('Paramedicine'));
    const db = (r, d) => `<button type="button" class="btn" style="--dc:${deptColour(d)}" data-role="${r}" data-rdept="${d}">${d}</button>`;
    return `<div class="role-screen"><div class="rs-in"><span class="lab">${S.session ? 'Session live' : 'No session running'} · CBH Chart</span><h1>What are you doing ${S.session ? 'this session' : 'right now'}?</h1>
      <p class="muted">${S.session ? 'Pick one. During a session the patients are players only: no NPCs.' : `No session is on, so NPC patients can be charted.${nextSess() ? ` Next session: <b>${esc(nextSess())}</b>.` : ''}`}</p>
      <div class="role-cards">
        ${can('reception') || !S.recOpen ? `<button type="button" class="rc" data-role="reception"${S.recOpen ? '' : ' disabled'}><span class="rc-ic rc-rec" aria-hidden="true"></span><b>Reception</b><span>${S.recOpen ? 'Check people in, set their colour, call them in, check them out. You only see the front desk.' : 'The supervisor has closed Reception, so everyone is Patient Care.'}</span></button>` : ''}
        ${bedside || !od.length ? `<div class="rc care"><span class="rc-ic rc-care" aria-hidden="true"></span><b>Patient Care</b>
          ${!room.length && !oc.length && !(can('road') && ds.includes('Paramedicine')) ? '<p class="muted small">None of your departments work at the bedside.</p>' : ''}${room.length ? `<div class="pc-opt"><b>Room</b><span>Pick your room, press Ready, and you're given patients.</span><div class="rc-depts">${room.map((d) => db('room', d)).join('')}</div></div>` : ''}
          ${oc.length ? `<div class="pc-opt"><b>On call</b><span>Take doctor requests: go to the room and write your part.</span><div class="rc-depts">${oc.map((d) => db('oncall', d)).join('')}</div></div>` : ''}
          ${can('road') && ds.includes('Paramedicine') ? `<div class="pc-opt"><b>Road</b><span>Ambulance cases: tell the ER who's coming.</span><div class="rc-depts">${db('road', 'Paramedicine')}</div></div>` : ''}</div>` : ''}
        ${od.length ? `<div class="rc care"><span class="rc-ic rc-ord${od.length === 1 && od[0] === 'Pharmacy' ? ' ph' : ''}" aria-hidden="true"></span><b>${od.length > 1 ? 'Lab and Pharmacy' : od[0]}</b><span>${od.length > 1 ? 'Take orders from the ward, then send back the result or have the medicine ready.' : od[0] === 'Lab' ? 'Take orders from the ward, then send the result back.' : 'Take medicine orders from the ward and have them ready.'}</span><div class="rc-depts">${od.map((d) => db('orders', d)).join('')}</div></div>` : ''}
        ${S.canSuper && can('supervisor') ? '<button type="button" class="rc" data-role="super"><span class="rc-ic rc-sup" aria-hidden="true"></span><b>Supervisor</b><span>Run the floor plan: give out patients and rooms, and watch requests. You have Supervise sessions (session hosts get it too).</span></button>' : ''}
      </div>${S.superOther && S.canSuper ? '<p class="muted small">Someone else is supervising. Two supervisors both have full powers.</p>' : ''}</div></div>`;
  }
  const nextSess = () => { try { const n = typeof currentSession === 'object' && currentSession && currentSession.next; return n && typeof whenAhead === 'function' ? whenAhead(n.scheduled_for) : ''; } catch { return ''; } };
  const holdScreen = (h, t, btn) => `<div class="role-screen"><div class="rs-in"><span class="lab">CBH Chart</span><h1>${h}</h1>${t ? `<p class="muted">${t}</p>` : ''}${btn || ''}</div></div>`;
  const gate = () => (!SNAP ? holdScreen(S.pollErr ? 'The Chart didn\u2019t load' : 'Loading the Chart\u2026', S.pollErr ? `${esc(S.pollErr)} It tries again by itself in a few seconds.` : '')
    : !S.onShift ? holdScreen('Start a shift to use the Chart', `The Chart is for staff on shift.${nextSess() ? ` Next session: <b>${esc(nextSess())}</b>.` : ''}`, '<a class="btn" href="#shifts">Go to Shift Manager</a>')
    : S.role ? '' : roleScreen());
  const deskCount = () => callOuts().length + toConfirm().length;
  const openReqCount = () => S.reqs.filter((r) => isOpenReq(r) && !r.acceptedBy && r.type !== 'imaging' && (S.role === 'super' || canAccept(r))).length;
  const codeBar = () => (S.codes.length ? `<div class="code-bar" role="alert">${S.codes.map((c) => { const p = byId(c.pid); return `<div><b>CODE BLUE</b><span class="cb-room">${esc(roomOf(p))}</span><span class="cb-pt">· ${esc(p.name)}</span><span class="cb-t">· ${elapsed(c.at)}</span>${p.nurse === 'me' || S.role === 'super' ? `<button type="button" class="btn small" data-codeclear="${p.id}">Clear</button>` : ''}</div>`; }).join('')}</div>` : '');
  // The role card (owner, 19 Nov 2026): your role and team as a gradient in that team's colour. Reception is a warm
  // yellow, Supervisor goes teal to Executive blue.
  const roleLabel = () => (S.role === 'room' ? `Room · ${S.rdept}` : S.role === 'oncall' ? `On call · ${S.rdept}` : S.role === 'road' ? 'Road · Paramedicine' : S.role === 'orders' ? S.rdept : ROLE_NAME[S.role] || '');
  const roleSub = () => ({ reception: 'Check-ins, call-outs, after-care', room: `${bedsOf('me').join(' · ') || 'No room yet'}${bedsOf('me').length ? ` · ${mine().length} of ${D.LIMIT}` : ''}`, oncall: 'Doctor and help requests', orders: 'Orders from the ward',
    road: 'Ambulance cases for the ER', super: superOn() && S.superOther ? 'You and 1 other' : 'The whole floor' }[S.role] || '');
  const roleGrad = () => { if (S.role === 'reception') return 'background:linear-gradient(135deg,#FFD66B,#FFAA00);color:#0B1E4A';
    if (S.role === 'super') return 'background:linear-gradient(135deg,#2ED3C6,#3A82D0)';
    const c = deptColour(S.rdept || 'Nursing'); return `background:linear-gradient(135deg,color-mix(in srgb,${c} 72%,white),color-mix(in srgb,${c} 88%,#0B1E4A))`; };
  const roleCard = (cls = '', extra = '') => `<div class="role-card ${cls}" style="${roleGrad()}" data-role="${S.role || ''}" data-dept="${esc(S.rdept || '')}"><span>You</span><b>${esc(roleLabel())}</b><small>${esc(roleSub())}</small>
    <div class="rc-alerts">${extra}<button type="button" class="snd-chip${A.on ? ' on' : ''}" data-a="sndtoggle" aria-pressed="${A.on}" title="${A.on ? 'Mute routine sounds' : 'Turn routine sounds on'}">${A.on ? 'Sounds on' : 'Routine muted'}</button><button type="button" class="snd-set" data-a="alertset" aria-expanded="${!!S.alertSet}" aria-label="Alert settings" title="Alert settings"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1"/></svg></button></div></div>${S.alertSet ? alertSettings() : ''}`;
  // ---------- ALERTS (owner, 19 Nov 2026; louder and repeating, the user 21 Nov 2026: "louder alarms so people know and make
  // them play until they check the tab for everything all sounds") ----------
  // Alarm-style two-tone patterns (square/saw through a filter and a compressor, near full gain). Code Blue and the Trauma
  // call are the most urgent. An alert that arrives while the tab isn't being looked at repeats (urgent every 3 s, others
  // every 5 s) and flashes the tab title and icon until the page is visible AND focused, or is clicked or tapped. One
  // that arrives while it's being looked at plays once (urgent: twice). A Trauma call is the siren then a spoken advisory:
  // repeating for the people called until On my way or Can't come, once for anyone who could join (tcTick). Trauma and
  // Code Blue always play at full volume (the user, 15 Dec 2026); the mute and volume are for the routine sounds.
  const A = Object.assign({ on: true, vol: 0.8, desk: false, asked: false, pushAsked: false }, load('alerts', {}));
  const saveA = () => save('alerts', { on: A.on, vol: A.vol, desk: A.desk, asked: A.asked, pushAsked: A.pushAsked });
  let actx = null, bus = null, flashT = null, flashTitle0 = null;
  const audioOk = () => !!(actx && actx.state === 'running');
  function arm() {
    try {
      if (!actx) { const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; actx = new AC();
        const comp = actx.createDynamicsCompressor(); comp.threshold.value = -12; comp.knee.value = 2; comp.ratio.value = 10; comp.attack.value = .002; comp.release.value = .12;
        bus = actx.createGain(); bus.gain.value = 1.4; comp.connect(bus).connect(actx.destination); actx._in = comp;
        actx.onstatechange = () => { if (audioOk() && $('.snd-unlock')) render(); }; }
      if (actx.state === 'suspended') actx.resume().then(() => { if ($('.snd-unlock')) render(); }).catch(() => {});
    } catch { /* no audio */ }
  }
  arm();   // made now (suspended until the first click where the browser asks for one), so we know whether to show the strip
  // Browsers only allow sound after the person has clicked or typed on the page once: any click or key unlocks it.
  ['pointerdown', 'keydown', 'touchend'].forEach((ev) => document.addEventListener(ev, arm, { capture: true }));
  // iPhones only let a page speak later if it has spoken once during a tap: a silent one on the first tap.
  ['pointerup', 'touchend', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { if (voiceOn || !('speechSynthesis' in window)) return; voiceOn = true;
    try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch { /* no voice */ } }, { capture: true }));
  let voiceOn = false;
  // [frequency, start s, length s] or [from, start, length, to] for a sweep
  const TONES = {
    arrival: { wave: 'triangle', lvl: .55, notes: [[784, 0, .16], [988, .2, .22]] },
    patient: { wave: 'square', lvl: .7, notes: [[988, 0, .18], [740, .22, .18], [988, .44, .18], [740, .66, .28]] },
    handback: { wave: 'square', lvl: .7, notes: [[880, 0, .2], [660, .24, .2], [880, .48, .3]] },
    called: { wave: 'square', lvl: .7, notes: [[1046, 0, .16], [784, .2, .16], [1046, .4, .16], [784, .6, .26]] },
    req: { wave: 'square', lvl: .65, notes: [[880, 0, .14], [1175, .18, .14], [880, .36, .14], [1175, .54, .22]] },
    order: { wave: 'square', lvl: .6, notes: [[784, 0, .15], [988, .19, .15], [784, .38, .15], [988, .57, .24]] },   // a supervisor order or visit: softer than the Trauma call
    code: { wave: 'square', lvl: 1, notes: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i % 2 ? 784 : 1175, i * .15, .13]) },
    trauma: { wave: 'sawtooth', lvl: 1, notes: [[650, 0, .45, 1300], [1300, .45, .45, 650], [650, .9, .45, 1300], [1300, 1.35, .5, 650]] },
  };
  const URGENT = { code: 1, trauma: 1 }, TC_KIND = { trauma: 1, tcjoin: 1 };   // tcjoin: a Trauma call you could join
  const SND = { plays: [] };   // the preview harness reads this (LOCAL only)
  function tone(kind, after = 0) {   // returns its output node, so a siren can be cut off
    const t = TONES[kind] || TONES.req; if ((!A.on && !URGENT[kind]) || !actx) return null;
    if (actx.state !== 'running') { arm(); return null; }
    const now = actx.currentTime + .02 + after, vol = (URGENT[kind] ? 1 : A.vol) * t.lvl * .9;
    const lp = actx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 4200; lp.connect(actx._in);
    t.notes.forEach(([f, at, dur, to]) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = t.wave; o.frequency.setValueAtTime(f, now + at);
      if (to) o.frequency.linearRampToValueAtTime(to, now + at + dur);
      g.gain.setValueAtTime(0, now + at); g.gain.linearRampToValueAtTime(vol, now + at + .01); g.gain.setValueAtTime(vol, now + at + dur - .03); g.gain.linearRampToValueAtTime(0, now + at + dur);
      o.connect(g).connect(lp); o.start(now + at); o.stop(now + at + dur + .02); });
    if (LOCAL) SND.plays.push({ kind, at: Date.now() });
    return lp;
  }
  // The tab is being looked at: visible and focused.
  const looking = () => !document.hidden && document.hasFocus();
  const pending = new Map();   // key -> { kind, label, last }: alerts not seen yet
  const RING = { code: 3000, trauma: 3000 }, RING_ROUTINE = 4000;
  // tab title and favicon flash while anything is unseen
  const favLink = () => document.querySelector('link[rel="icon"]');
  let favHref0 = null;
  const FAV_ALERT = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#D92D20"/><path d="M32 14v22" stroke="#fff" stroke-width="8" stroke-linecap="round"/><circle cx="32" cy="48" r="5" fill="#fff"/></svg>')}`;
  const FAV0 = (favLink() || { getAttribute: () => null }).getAttribute('href');   // the page's own icon, taken once
  let flashShown = null;
  const setFav = (href) => { const f = favLink(); if (!f || !href || f.getAttribute('href') === href) return; const n = f.cloneNode(); n.setAttribute('href', href); f.replaceWith(n); };
  function flashStart() {
    if (flashT) return; let on = false; if (!/ – CBH Chart$/.test(document.title)) flashTitle0 = document.title;
    flashT = setInterval(() => {
      if (!pending.size) { flashStop(); return; }
      on = !on; const last = [...pending.values()].pop();
      flashShown = `(${pending.size}) ${last.label} – CBH Chart`; document.title = on ? flashShown : flashTitle0;
      setFav(on ? FAV_ALERT : FAV0);
    }, 900);
  }
  // Back to the page's own title and icon. Safe to call any time (also when nothing is flashing).
  function flashStop() {
    if (flashT) { clearInterval(flashT); flashT = null; }
    if (flashTitle0 != null && (document.title === flashShown || / – CBH Chart$/.test(document.title))) document.title = flashTitle0;
    setFav(FAV0);
  }
  // Nothing left unseen: stop flashing. Called from every path that empties the list.
  const unflash = () => { if (!pending.size) flashStop(); };
  // Seen: everything pending stops (the Trauma call siren carries on until it's answered).
  const seen = () => { if (!looking()) return; pending.clear(); flashStop(); };
  // A Trauma call answered or over: its alarm stops everywhere (siren, pending list, title and icon).
  const tcSilence = () => { [...pending].forEach(([k, x]) => { if (x.kind === 'trauma') pending.delete(k); }); if (tcRun && tcRun.picked) tcHush(); unflash(); };
  window.addEventListener('focus', seen); document.addEventListener('visibilitychange', seen);
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { pending.clear(); flashStop(); }, { capture: true }));
  function alertMe(kind, label, body, pid) {
    const urgent = !!URGENT[kind];
    if (!TC_KIND[kind]) { tone(kind); if (urgent && looking()) setTimeout(() => tone(kind), 1600); }   // tcTick plays the Trauma calls
    if (!looking()) { pending.set(`${kind}:${pid || label}:${Date.now()}`, { kind, label, last: Date.now() }); flashStart(); }
    if (A.desk && !(PUSH.state === 'on' && PUSH.covers[kind]) && !looking() && 'Notification' in window && Notification.permission === 'granted') {
      try { const n = new Notification(`${label} – CBH Chart`, { body, tag: `${kind}-${pid || ''}`, icon: 'assets/cbh-icon.svg', requireInteraction: urgent, renotify: true });
        n.onclick = () => { window.focus(); if (pid && byId(pid) && ['care', 'queue'].includes(byId(pid).stage)) { if (isPhone()) S.ph = [S.ph[0], { s: 'patient', id: pid }]; else S.open = pid; } n.close(); render(); }; } catch { /* fine */ } }
  }
  // repeat what's unseen: urgent every 3 s, the rest every 5 s; one sound at a time, the most urgent first
  setInterval(() => {
    if (!pending.size) return; if (looking()) { seen(); return; }
    const due = [...pending.values()].filter((x) => !TC_KIND[x.kind] && Date.now() - x.last >= (RING[x.kind] || RING_ROUTINE)); if (!due.length) return;
    const pick = due.find((x) => URGENT[x.kind]) || due[0]; tone(pick.kind); due.forEach((x) => { x.last = Date.now(); });
  }, 500);
  // "Click to turn on alarm sounds": once per page load, while the browser still has sound locked
  const sndStrip = () => { if (audioOk()) S.sndStripGone = true; if (S.sndStripGone || !actx) return '';
    return `<button type="button" class="snd-unlock" data-a="sndunlock"><span class="su-ic" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg></span><b>Click to turn on alarm sounds</b></button>`; };
  // Watch for things that are new since the last redraw, so every path (auto-assign, the supervisor, demo staff) alerts the same way.
  const W = { ready: false, mine: new Set(), req: new Set(), code: new Set(), q: new Set(), co: new Set() };
  function alertWatch() {
    const mineA = mine().filter((p) => p.phase === 'assigned'), reqs = ['oncall', 'room', 'orders'].includes(S.role) ? S.reqs.filter((r) => isOpenReq(r) && !r.acceptedBy && r.type !== 'imaging' && canAccept(r)) : [];
    const now = { mine: new Set(mineA.map((p) => p.id)), req: new Set(reqs.map((r) => `${r.id}:${r.chase || 0}`)), code: new Set(S.codes.map((c) => c.pid + '@' + +new Date(c.at))), q: new Set(S.role === 'super' ? upNext().map((p) => p.id) : []), co: new Set(S.deskBy === 'me' || (S.role === 'super' && !S.deskBy) ? callOuts().map((p) => p.id) : []) };
    if (W.ready) {
      S.codes.filter((c) => !W.code.has(c.pid + '@' + +new Date(c.at))).forEach((c) => { const p = byId(c.pid); alertMe('code', 'CODE BLUE', `${roomOf(p)} · ${p.name}`, p.id); });
      mineA.filter((p) => !W.mine.has(p.id)).forEach((p) => { if (!isPhone() && !S.open) { S.open = p.id; S.tab = 'chart'; setTimeout(render, 0); } });
      mineA.filter((p) => !W.mine.has(p.id)).forEach((p) => alertMe(p.handback ? 'handback' : 'patient', p.handback ? 'Handed over to you' : 'New patient', `${p.name} · ${U(p.urgency).name} · ${p.room || ''}. Accept within a minute.`, p.id));
      reqs.filter((r) => !W.req.has(`${r.id}:${r.chase || 0}`)).forEach((r) => { const p = byId(r.pid); alertMe('req', `${REQ[r.type][0]} ${isOrd(r) ? 'order' : 'request'}`, `${isOrd(r) ? r.note + ' · ' : ''}${roomOf(p)} · ${p.name} · from ${title(r.by)}`, p.id); });
      upNext().filter((p) => S.role === 'super' && !W.q.has(p.id)).forEach((p) => alertMe('arrival', 'New in Up next', `${p.name} · ${U(p.urgency).name}`, p.id));
      [...now.co].filter((id) => !W.co.has(id)).forEach((id) => { const p = byId(id); if (p) alertMe('called', 'Call a patient in', say(p), p.id); });
    }
    Object.assign(W, now, { ready: true });
    tcWatch(); svWatch(); bayWatch(); callMoveWatch();
  }
  const alertSettings = () => `<div class="alert-pop" role="dialog" aria-label="Alert settings"><div class="ma-h"><b>Alerts</b><button type="button" class="link" data-a="alertset">Done</button></div>
    <button type="button" class="dm-t${A.on ? ' on' : ''}" data-a="sndtoggle" aria-pressed="${A.on}">Routine sounds</button>
    <label class="vol"><span>Routine volume</span><input type="range" min="0" max="1" step="0.05" value="${A.vol}" data-vol aria-label="Routine sounds volume"></label>
    <button type="button" class="dm-t${notifOn() ? ' on' : ''}" data-a="desktoggle" aria-pressed="${notifOn()}"${PUSH.state === 'install' || !('Notification' in window) ? ' disabled' : ''}>Notifications</button>
    <div class="row-btns"><button type="button" class="btn small ghost" data-a="sndtest">Test sound</button><button type="button" class="btn small ghost" data-a="sndtestcode">Test Code Blue</button></div>
    <small class="muted">Trauma calls and Code Blue always play at full volume. ${'Notification' in window && Notification.permission === 'denied' ? 'Notifications are blocked in this device\u2019s settings. ' : ''}${PUSH.state === 'install' ? IOS_HOW : PUSH.state === 'none' ? 'On a phone, alerts only work while the CBH page is open.' : ''}</small></div>`;
  async function askDesk() {
    A.pushAsked = true; saveA();
    if (PUSH.state === 'off') {
      toast('Turning on notifications…', 30000);   // the first time on a device can take a while
      try { const r = await PUSH.on(); if (r === 'on') { A.desk = true; saveA(); }
        toast(r === 'on' ? 'Notifications are on for this device.' : r === 'denied' ? 'Notifications are blocked. Allow them for CBH in this device\u2019s settings.' : 'Notifications are off.'); }
      catch (e) { console.error('CBH notifications:', e); toast('Notifications couldn\u2019t be turned on. Try again.'); }
      render(); return;
    }
 if (!('Notification' in window)) { toast('This browser can\u2019t show desktop alerts.'); return; }
    const r = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission(); A.desk = r === 'granted'; A.asked = true; saveA();
    toast(A.desk ? 'Desktop alerts are on. You\u2019ll get them even when this tab is in the background.' : 'Desktop alerts are off. You can turn them on in the role card.'); render(); }

  function innerMenu() {
    const badge = { plan: upNext().length, desk: deskCount(), reqs: openReqCount(), myroom: mine().filter((p) => p.phase === 'assigned').length, road: 0, board: 0 };
    const red = { desk: 1, reqs: 1, myroom: 1 };
    return `<nav class="inner" aria-label="CBH Chart"><div class="in-head"><span class="in-tile" aria-hidden="true"></span><div><b>CBH Chart</b><small class="${S.session ? 'open' : ''}">${S.session ? 'Session live' : 'No session running'}${superOn() ? '' : ' · auto mode'}</small></div></div>
      ${roleCard()}<button type="button" class="link in-change" data-a="changerole">Change role</button>
      <div class="in-views"><span class="in-l">Views</span>${SECTIONS[S.role].map(([k, l]) => `<button type="button" class="in-link${S.sec === k ? ' on' : ''}" data-sec="${k}"${S.sec === k ? ' aria-current="page"' : ''}><span>${l}</span>${badge[k] ? `<i class="${red[k] ? 'red' : ''}">${badge[k]}</i>` : ''}</button>`).join('')}</div>
      <p class="in-note">${S.deskBy ? `Reception: ${esc(first(S.deskBy))}` : S.recOpen ? 'Nobody on Reception' : 'Reception closed'}${S.online ? '' : ' · walk-ins only'}</p>
</nav>`;
  }

  function computer() {
    const g = gate(); if (g) return `${svOffRole()}${g}${svAlert()}`;
    if (S.open && (!byId(S.open) || !['care', 'queue'].includes(byId(S.open).stage))) S.open = null;
    const allowed = SECTIONS[S.role]; if (!allowed.some((x) => x[0] === S.sec)) S.sec = allowed[0][0];
    if (POP) { document.title = `${zDraw().length ? zTitle() : 'Floor plan'} · CBH Chart`;
      if (!allowed.some((x) => x[0] === 'plan')) return holdScreen('This window is for the floor plan', 'Pick Supervisor in the main CBH Chart window to see the floor plan here.');
      if (!zDraw().length) return holdScreen(`Zone ${esc(POP)} isn't open`, `${esc(zName(+POP))} isn't open this session. This window shows it again as soon as it opens.`);
      S.sec = 'plan'; return `${codeBar()}<section class="pane-sec pop-sec" aria-label="${esc(zTitle())} floor plan">${planSection()}</section>${tcSheet()}`; }
    const sec = { board: boardSection, desk: deskSection, myroom: myRoomSection, reqs: reqSection, road: roadSection, plan: planSection }[S.sec]();
    return `${codeBar()}${sndStrip()}<div class="chart-wrap">${rail()}
      <div class="ch-main">${tcBars()}${chTop()}<section class="pane-sec" aria-label="${allowed.find((x) => x[0] === S.sec)[1]}">${sec}</section></div>
      </div>${tcSheet()}${svAlert()}${tcAlert()}`;
  }
  // The Chart's own menu is a slim rail while you work (owner, 19 Nov 2026): the role as a coloured chip; it opens on
  // hover or click to show the role card, Change role and the demo. The views are tabs across the top instead.
  function rail() {
    const ab = { reception: 'RC', room: 'RM', oncall: 'OC', road: 'RD', orders: S.rdept === 'Pharmacy' ? 'PH' : 'LB', super: 'SV' }[S.role] || '';
    return `<nav class="rail${S.railOpen ? ' open' : ''}" aria-label="CBH Chart"><div class="rail-in">
      <div class="in-head"><span class="in-tile" aria-hidden="true"></span><div class="rx"><b>CBH Chart</b><small class="${S.session ? 'open' : ''}">${S.session ? 'Session live' : 'No session running'}</small></div></div>
      <button type="button" class="role-chip" style="${roleGrad()}" data-role="${S.role || ''}" data-dept="${esc(S.rdept || '')}" data-a="rail" aria-expanded="${!!S.railOpen}" title="${esc(roleLabel())}">${ab}</button>
      <div class="rx rail-role">${roleCard()}<button type="button" class="link in-change" data-a="changerole">Change role</button></div>
      <div class="rail-grow"></div></div></nav>`;
  }
  function chTop() {
    const badge = { plan: upNext().length, desk: deskCount(), reqs: openReqCount(), myroom: mine().filter((p) => p.phase === 'assigned').length, road: 0, board: 0 };
    const red = { desk: 1, reqs: 1, myroom: 1 };
    const pill = (on, t) => `<span class="spill${on ? ' on' : ''}">${t}</span>`;
    return `<div class="ch-top"><nav class="vtabs" role="tablist" aria-label="Views">${SECTIONS[S.role].map(([k, l]) => `<button type="button" role="tab" aria-selected="${S.sec === k}" data-sec="${k}">${l}${badge[k] ? `<i class="${red[k] ? 'red' : ''}">${badge[k]}</i>` : ''}</button>`).join('')}</nav>
      <div class="sess">${pill(S.session, S.session ? 'Session live' : 'No session')}${pill(!!S.deskBy, S.deskBy ? `Reception: ${esc(first(S.deskBy))}` : S.recOpen ? 'Nobody on Reception' : 'Reception closed')}${pill(S.online, S.online ? 'Online check-in open' : 'Walk-ins only')}${S.session && S.npcOk ? pill(true, 'NPC patients allowed') : ''}${superOn() ? '' : pill(false, 'Auto mode')}
        <button type="button" class="btn small ghost top-change" data-a="changerole">Change role</button>
        ${S.role === 'super' ? `<div class="sess-m"><button type="button" class="btn small ghost" data-a="sessmenu" aria-expanded="${!!S.sessMenu}">Session ▾</button>${S.sessMenu ? `<div class="sess-pop" role="menu">
          <button type="button" class="dm-t${S.recOpen ? ' on' : ''}" data-a="recopen" aria-pressed="${S.recOpen}">Allow Reception</button>
          <button type="button" class="dm-t${S.online ? ' on' : ''}" data-a="online" aria-pressed="${S.online}">Online check-in open</button>
          <button type="button" class="dm-t${S.npcOk ? ' on' : ''}" data-a="npcallow" aria-pressed="${!!S.npcOk}">Allow NPC patients</button>
          <span class="muted small">${S.superOther ? 'Supervising: you and 1 other' : 'Supervising: you'}</span>
          ${S.session ? '<button type="button" class="btn small warn" data-a="endsess">End session…</button>' : '<span class="muted small">No session running</span>'}</div>` : ''}</div>` : ''}</div></div>`;
  }


  // ---------- PATIENT'S PHONE (what someone who checked in online sees, live) ----------
  const joinUrl = () => `https://www.roblox.com/games/start?launchData=${encodeURIComponent(JSON.stringify({ serverCode: String(D.JOIN_CODE) }))}&placeId=${D.ROBLOX_PLACE}`;
  const joinBlock = () => `<div class="pp-join"><a class="btn big" href="${joinUrl()}" target="_blank" rel="noopener">Join game</a>
    <div class="pp-code"><span>Or type the join code in Maple Hospital</span><b>${esc(D.JOIN_CODE)}</b><button type="button" class="btn small ghost" data-copycode>${S.copied ? 'Copied' : 'Copy'}</button></div></div>`;
  function patientPhone() {
    const p = S.pid && byId(S.pid), d = S.pdraft;
    let h;
    if (!p && !S.session) h = `<div class="pp-state"><h3>No session is running right now</h3><p>Online check-in opens when staff are on shift.${D.nextSession ? ` Next session: <b>${esc(D.nextSession)}</b>.` : ''}</p><a class="btn big discord" href="${D.DISCORD}" target="_blank" rel="noopener">Join our Discord</a><p class="muted small">See when the next sessions are.</p></div>`;
    else if (!p && !S.online) h = `<div class="pp-state"><h3>The online check-in desk is closed</h3><p>You can still come to the front desk in game.</p>${joinBlock()}</div>`;
    else if (!p) h = `<h3>Check in</h3><p class="pp-sub">CareBeyond Hospital · staff are on shift · no account needed</p>
      <label class="f"><span>Your Roblox username</span><input id="pd-name" value="${esc(d.name)}" placeholder="exactly as it shows above your head" autocomplete="off" autocapitalize="off" spellcheck="false"></label>
      <div class="f"><span>What's wrong? <em>type each thing</em></span>${tagList(d.symptoms, 'data-pdsymrm')}${fbox('psym', 'sym', '', 'e.g. my arm hurts', 'Add')}</div>
      <div class="f"><span>How bad is it?</span><div class="chips">${['A little', 'Quite bad', 'Very bad'].map((x) => chip(x, d.said === x, `data-pdsaid="${x}"`)).join('')}</div></div>
      <button type="button" class="btn big" data-a="pdgo"${d.name.trim() && d.said ? '' : ' disabled'}>Check in</button>`;
    else if (p.stage === 'checkin') h = `<div class="pp-state"><span class="pp-ic">✓</span><h3>You're checked in</h3><p>The front desk will confirm you in a moment.</p><p class="pp-do">Go to <b>${esc(D.WAITING_ROOM)}</b> in game.</p>${joinBlock()}</div>`;
    else if (p.stage === 'queue') h = `<div class="pp-state"><span class="pp-big">${nth(place(p))}</span><h3>You're ${nth(place(p))} in line</h3><p>${p.room ? `Please stay in <b>${esc(p.room)}</b>. Someone will be with you soon.` : `Wait in <b>${esc(D.WAITING_ROOM)}</b>. We'll tell you when someone is ready.`}</p><p class="muted small">Waiting ${ago(p.queuedAt)}</p></div>`;
    else if (p.stage === 'care' && p.phase === 'assigned') h = `<div class="pp-state"><span class="pp-big">1st</span><h3>You're next</h3><p>A nurse is getting ready for you. Stay in <b>${esc(D.WAITING_ROOM)}</b>.</p></div>`;
    else if (p.stage === 'care' && p.phase === 'transferred') h = `<div class="pp-state"><span class="pp-ic">+</span><h3>Transferring to surgery</h3><p>${esc(title(p.nurse))} is taking you to <b>Pre-Op</b> (2nd floor).</p></div>`;
    else if (p.stage === 'closed' && ['ended', 'lbbs', 'left', 'died'].includes(p.outcome)) h = `<div class="pp-state"><h3>${p.outcome === 'ended' ? 'We’re closing for now, sorry' : 'Your visit ended'}</h3><p>${p.outcome === 'ended' ? 'The session has finished. Please come back next time.' : 'If you still need help, check in again.'}</p></div>`;
    else if (p.stage === 'care' && p.phase === 'called') h = `<div class="pp-state go"><span class="pp-ic">→</span><h3>${esc(title(p.nurse))} is ready</h3><p class="pp-do">Go to <b>${esc(p.room || 'the front desk')}</b> now.</p></div>`;
    else if (p.stage === 'care') h = `<div class="pp-state"><span class="pp-ic">+</span><h3>Being treated</h3><p>${esc(title(p.nurse))} is looking after you in <b>${esc(p.room || '')}</b>.</p></div>`;
    else h = `<div class="pp-state"><h3>${p.discharged ? 'You\u2019ve been discharged' : 'Thanks for visiting'}</h3>${p.discharged ? '<p>Here are your discharge papers. Thanks for visiting CareBeyond Hospital.</p>' : ''}${papers(p, p.outcome, S.checkout[p.id] && S.checkout[p.id].follow)}
      ${p.rating ? `<div class="f"><span>${p.ratedBy === 'desk' ? 'Your rating, given at the front desk' : 'Your rating. Thank you!'}</span>${ratingRO(p)}</div>` : `<div class="f"><span>How was your visit?</span><div class="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-prate="${n}" aria-label="${n} of 5">★</button>`).join('')}</div></div>`}</div>`;
    return `<aside class="pphone" aria-label="Patient's phone (demo)"><div class="pp-top"><div><b>Patient's phone</b><span>What a patient who checked in online sees, live</span></div><button type="button" class="x dark" data-a="phonex" aria-label="Close">×</button></div>
      <div class="pp-screen">${p ? `<div class="pp-visit"><b>Your visit</b><span class="pp-url">cbh/visit/${esc(p.vkey)}</span><small>Bookmark this page to follow your visit. It's private: only people with this link can see it.</small></div>` : ''}${h}</div>${p ? '<button type="button" class="link pp-reset" data-a="pdreset">Start again as a new patient</button>' : ''}</aside>`;
  }

  // ---------- PHONE FLOOR PLAN (Charlie, 20 Nov 2026): full screen and sideways ----------
  // Opens from the Floor Plan tab (Supervisor) or Pick your room (Room). Android goes into real fullscreen and locks
  // landscape; where that isn't allowed (iPhone, Discord's browser) the CSS turns the view sideways while the phone is
  // held upright (.fpx under @media (orientation: portrait)), so it works the same everywhere. Touch has no drag here:
  // tap someone in Up next, then a lit bed; tap a patient's bed for Open record / Move / Give to someone.
  function fpOpen(mode, place) {
    Object.assign(S, { fp: mode, placeFor: place || null, bedAct: null, face: null, roomPanel: null, moveFor: null });
    document.body.classList.add('fp-open');
    try { const el = document.documentElement;
      if (el.requestFullscreen && !document.fullscreenElement) el.requestFullscreen({ navigationUI: 'hide' }).then(() => { try { const o = screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => {}); } catch { /* no lock */ } }).catch(() => {});
    } catch { /* no fullscreen */ }
  }
  function fpClose() {
    Object.assign(S, { fp: false, placeFor: null, bedAct: null, face: null, roomPanel: null, moveFor: null, who: null, pending: null, teamWarn: null, pendRoom: null });
    document.body.classList.remove('fp-open');
    try { if (screen.orientation && screen.orientation.unlock) screen.orientation.unlock(); } catch { /* fine */ }
    try { if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {}); } catch { /* fine */ }
  }
  // The plan is sized here in pixels to fit its box (415 x 300 units). CSS aspect-ratio + height:100% left it 0 wide
  // in Safari/WebKit, squashing everything to one side (the user, 20 Nov 2026).
  function sizeFp() {
    const box = $('.fpx-floor'), fl = box && box.querySelector('.floor'); if (!fl) return;
    const cs = getComputedStyle(box), w = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), h = box.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    // A zone map bigger than the screen keeps the Emergency map's density (748 x 345 fitted) and scrolls instead of shrinking.
    const fit = Math.min(w / FW, h / FH), zm = !['1', '1,2'].includes(zDraw().join()), k = Math.max(0, zm ? Math.max(fit, Math.min(w / 748, h / 345)) : fit);
    fl.style.width = Math.floor(FW * k) + 'px'; fl.style.height = Math.floor(FH * k) + 'px'; box.classList.toggle('fz-scroll', k > fit + 0.001);
  }
  ['resize', 'orientationchange', 'fullscreenchange'].forEach((ev) => (ev === 'fullscreenchange' ? document : window).addEventListener(ev, () => { if (S.fp) { sizeFp(); setTimeout(sizeFp, 250); } }));
  function bedActPanel() { const p = S.bedAct && byId(S.bedAct); if (!p) return '';
    return `<div class="move-ask"><div class="ma-h"><b>${esc(p.name)}</b><button type="button" class="link" data-a="bedactx">Close</button></div>
      <span class="muted small">${esc(p.room || '')} · ${esc(p.stage === 'queue' ? 'Waiting in room' : status(p))}${p.nurse ? ' · ' + esc(first(p.nurse)) : ''}</span>
      <div class="fpx-acts">${p.stage === 'care' ? `<button type="button" class="btn" data-fprec="${p.id}">Open record</button>` : ''}${p.stage === 'queue' ? `<button type="button" class="btn" data-fpwho="${p.id}">Give to someone</button>` : ''}<button type="button" class="btn ghost" data-mvopen="${p.id}">Move to another bed</button>${(() => { const c = openBayCall(); return c && !(p.room && roomIdOf(p.room) === c.room) ? `<button type="button" class="btn tc-btn" data-bay="place" data-baypid="${p.id}" data-bayroom="${c.room}">Place in ${esc(roomWord(c.room))}</button>` : ''; })()}${S.calls.some((c) => c.pid === p.id) ? '' : `<button type="button" class="btn tc-btn" data-tc="new" data-tcpid="${p.id}">Trauma call</button>`}</div></div>`; }
  // a small, non-interactive picture of the ward for the phone's Floor Plan tab (the real one opens full screen)
  const miniFloor = () => { setMap(); return `${plainMain() ? '' : halls()}${zOn(1) ? `${FLOOR.walls.map((w) => `<i class="fp-block" style="${box(w)}"></i>`).join('')}<i class="mf-hub" style="${box([95, 95, 230, 115])}"></i><i class="mf-hub" style="${box([150, 205, 140, 95])}"></i>` : ''}${erOn() ? `${[ER.amb, ...ER.out.filter((o, i) => i || zOn(1))].map((o) => `<i class="fp-out" style="${box(o)}"></i>`).join('')}<i class="mf-hub" style="${box(ER.dispatch)}"></i><i class="mf-hub" style="${box(ER.store)}"></i>` : ''}${f2Parts(true)}${D.ROOMS.map((r) => { const g = geo(r.id); if (!g) return '';
    const beds = D.BEDS.filter((b) => D.roomOfBed(b) === r), c = S.roomCfg[r.id] || {};
    return `<i class="mf-room${c.closed ? ' closed' : ''}" style="${box(g)};--dc:${deptColour(S.roomDept[r.id])}"><b>${r.id === 'MT' ? 'Triage' : esc(roomName(r.id))}</b><em>${beds.map((b) => { const p = roomsInUse()[b]; return `<u class="${p ? 'on' : ''}${ownerOf(b) ? ' own' : ''}"${p ? ` style="--u:${U(p.urgency).colour}"` : ''}></u>`; }).join('')}</em></i>`; }).join('')}` };
  const fpLaunch = (a, t, sub) => `<button type="button" class="fp-launch" data-a="${a}"><span class="floor mini${flCls()}"${plainMain() ? '' : ` style="aspect-ratio:${FW} / ${FH}"`} aria-hidden="true">${miniFloor()}</span><span class="fp-go"><b>${t}</b><small>${sub}</small></span></button>`;
  function fpView() {
    const pick = S.fp === 'pick', q = upNext(), n = pick ? pickSelNow().length : 0;
    const sheet = pick ? '' : `${S.endSess ? endSessionPanel() : ''}${svPanel()}${bayPanel()}${pdPanel()}${teamWarnPanel()}${whoPanel()}${pendRoomPanel()}${movePanel()}${bedActPanel()}${S.roomPanel ? roomPanel() : ''}${S.face ? facePanel() : ''}`;
    const ppl = D.STAFF.filter((x) => !x.you && !isAdminOnly(x.id));
    const grp = [['room', 'Room'], ['oncall', 'On call'], ['road', 'Road'], ['orders', 'Lab and Pharmacy'], ['reception', 'Reception'], ['break', 'On a break'], ['off', 'Off the Chart']];
    const side = pick ? `<div class="fpx-pick"><b>${n ? `${esc(pickSelNow()[0])} picked` : 'Tap a bed to take it'}</b><span>One bed each.${S.rdept ? ` ${esc(S.rdept)} rooms are outlined.` : ''}</span>${n ? `<button type="button" class="btn big" data-a="pickdone">Done · ${n} bed${n > 1 ? 's' : ''}</button>` : ''}</div>`
      : sheet ? `<div class="fpx-sheet">${sheet}</div>`
      : `<div class="fpx-ppl plan-s"><span class="ps-l fpx-h">People</span>${grp.map(([k, l]) => { const xs = ppl.filter((x) => S.staffRole[x.id] === k); return xs.length ? `<span class="ps-l">${l}</span>${xs.map(staffChip).join('')}` : ''; }).join('') || '<p class="muted small">Nobody else is on the Chart.</p>'}${admBox()}</div>`;
    const bar = pick ? '<b class="fpx-t">Pick your room</b>'
      : `<div class="fpx-q" aria-label="Up next"><span class="pq-l">Up next <i>${q.length}</i></span>${q.length ? q.map((p) => `<button type="button" class="q-chip${S.placeFor === p.id ? ' sel' : ''}" style="--u:${U(p.urgency).colour}" data-place="${p.id}" aria-pressed="${S.placeFor === p.id}">${p.room ? bell : ''}<b>${esc(p.name)}</b><small>${ago(p.queuedAt)}</small></button>`).join('') : '<span class="muted small">Nobody waiting</span>'}</div>`;
    const hint = S.placeFor && !pick && !sheet && byId(S.placeFor) ? `<div class="fpx-hint"><b>Place ${esc(byId(S.placeFor).name)}</b><span>Tap a lit bed.</span><button type="button" class="link" data-place="${S.placeFor}">Cancel</button></div>` : '';
    return `<div class="fpx${pick ? ' pick' : ''}" role="dialog" aria-modal="true" aria-label="${pick ? 'Pick your room' : 'Floor plan'}">
      <div class="fpx-bar"><button type="button" class="fpx-x" data-a="fpclose" aria-label="Close the floor plan">×</button>${bar}</div>
      <div class="fpx-main"><div class="fpx-floor"><div class="floor${pick ? ' pick' : ''}${flCls()}">${floorInner(pick ? 'pick' : 'super')}</div></div><div class="fpx-side">${hint}${side}</div></div></div>`;
  }

  // ---------- PHONE FLOOR PLAN, ZOOM AND PAN (the user, 20 Nov 2026: "zoom and pan please") ----------
  // The map sits upright on the Floor Plan tab (and Pick your room): pinch or +/- to zoom, drag to move around, tap a bed
  // as usual. It's drawn at a fixed size (FZW x FZH, room for the exit labels) and scaled with a transform kept in S.fpz,
  // so the polls' redraws keep the view. A drag or pinch never counts as a tap.
  // With the Emergency wing the drawing is bigger at the same scale (floor 1369 x 631 instead of 760 x 549, and no
  // "To Emergency" label on the right): chart-phone.css .fpz.er matches these sizes.
  const FZW_MAIN = 880, FZH_MAIN = 613, FZW_ER = 1399, FZH_ER = 695, FZMAX = 1.5; let FZW = FZW_MAIN, FZH = FZH_MAIN;
  const fpzBlock = (mode) => `<div class="fpz${flWrap()}" data-mode="${mode}"><div class="fpz-in"${fzSty(0)}><div class="floor${mode === 'pick' ? ' pick' : ''}${flCls()}"${fzSty(1)} aria-label="${mode === 'pick' ? 'Pick your room' : esc(zTitle()) + ' floor plan'}">${floorInner(mode)}</div></div>
    <div class="fpz-ctl"><button type="button" data-fpz="in" aria-label="Zoom in">+</button><button type="button" data-fpz="out" aria-label="Zoom out">−</button><button type="button" data-fpz="fit" class="fit-b" aria-label="Show the whole ward">Fit</button></div>
    <button type="button" class="fpz-full" data-a="${mode === 'pick' ? 'fppick' : 'fpopen'}">Full screen</button></div>`;
  const fzSty = (f) => (plainMain() ? '' : f ? ` style="width:${FZW - 30}px;height:${FZH - 64}px"` : ` style="width:${FZW}px;height:${FZH}px"`);   // sizes for any zones but the main ward alone
  const fpzView = () => { const v = $('.fpz'); return v ? { v, w: v.clientWidth, h: v.clientHeight } : null; };
  const fitK = (w, h) => Math.min(w / FZW, h / FZH);
  function fpzApply(reset) {
    const r = fpzView(); if (!r || !r.w) return; const kf = fitK(r.w, r.h);
    // first view: zoomed so the map fills the box's height (readable), from the left; Fit (reset) shows the whole ward
    if (reset === true) S.fpz = { k: kf, x: 0, y: 0, fit: true };
    else if (!S.fpz || S.fpz.auto) { const k0 = Math.min(FZMAX, Math.max(kf, r.h / FZH)); S.fpz = { k: k0, x: 0, y: 0, auto: true, fit: k0 <= kf + 1e-6 }; }   // left edge: rooms 101-107 (the middle is the Central Hub)
    const z = S.fpz; z.k = Math.max(kf, Math.min(FZMAX, z.k));
    const sw = FZW * z.k, sh = FZH * z.k;
    z.x = sw <= r.w ? (r.w - sw) / 2 : Math.min(0, Math.max(r.w - sw, z.x));
    z.y = sh <= r.h ? (r.h - sh) / 2 : Math.min(0, Math.max(r.h - sh, z.y));
    r.v.querySelector('.fpz-in').style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.k})`;
    r.v.classList.toggle('zoomed', !z.fit);
  }
  function fpzZoom(f, cx, cy) {
    const r = fpzView(); if (!r) return; const kf = fitK(r.w, r.h), z = S.fpz || { k: kf, x: 0, y: 0 };
    if (cx == null) { cx = r.w / 2; cy = r.h / 2; }
    const k = Math.max(kf, Math.min(FZMAX, z.k * f)), px = (cx - z.x) / z.k, py = (cy - z.y) / z.k;
    S.fpz = { k, x: cx - px * k, y: cy - py * k, fit: k <= kf + 1e-6 }; fpzApply();
  }
  const pzPts = new Map(); let pzS = null, pzMoved = false;
  const pzSnap = (moved) => { const r = fpzView(); if (!r) { pzS = null; return; }
    pzS = { rect: r.v.getBoundingClientRect(), z: { ...(S.fpz || { k: fitK(r.w, r.h), x: 0, y: 0 }) }, p: [...pzPts.values()].map((q) => ({ ...q })), moved: !!moved }; };
  function wireFpz() {   // called once the Chart's root element (app) exists
  app.addEventListener('toggle', (e) => { if (e.target.matches && e.target.matches('.ph-sess')) S.phSess = e.target.open; }, true);
  app.addEventListener('pointerdown', (e) => { if (!e.target.closest('.fpz') || e.target.closest('.fpz-ctl, .fpz-full')) return;
    pzPts.set(e.pointerId, { x: e.clientX, y: e.clientY }); pzSnap(pzS && pzS.moved); });
  window.addEventListener('pointermove', (e) => {
    if (!pzPts.has(e.pointerId) || !pzS) return; pzPts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const p = [...pzPts.values()], s0 = pzS, r = fpzView(); if (!r) return;
    if (p.length === 1) { const dx = p[0].x - s0.p[0].x, dy = p[0].y - s0.p[0].y; if (!s0.moved && Math.hypot(dx, dy) < 8) return;
      s0.moved = true; S.fpz = { ...s0.z, x: s0.z.x + dx, y: s0.z.y + dy, fit: false, auto: false }; }
    else if (s0.p.length >= 2) {
      const d0 = Math.hypot(s0.p[0].x - s0.p[1].x, s0.p[0].y - s0.p[1].y) || 1, d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      const m0x = (s0.p[0].x + s0.p[1].x) / 2 - s0.rect.left, m0y = (s0.p[0].y + s0.p[1].y) / 2 - s0.rect.top;
      const mx = (p[0].x + p[1].x) / 2 - s0.rect.left, my = (p[0].y + p[1].y) / 2 - s0.rect.top;
      const kf = fitK(r.w, r.h), k = Math.max(kf, Math.min(FZMAX, s0.z.k * d / d0)), px = (m0x - s0.z.x) / s0.z.k, py = (m0y - s0.z.y) / s0.z.k;
      s0.moved = true; S.fpz = { k, x: mx - px * k, y: my - py * k, fit: k <= kf + 1e-6 }; }
    else return;
    e.preventDefault(); fpzApply();
  }, { passive: false });
  const pzEnd = (e) => { if (!pzPts.has(e.pointerId)) return; pzPts.delete(e.pointerId); const moved = pzS && pzS.moved;
    if (pzPts.size) pzSnap(moved); else { pzS = null; if (moved) { pzMoved = true; setTimeout(() => { pzMoved = false; }, 0); } } };
  window.addEventListener('pointerup', pzEnd); window.addEventListener('pointercancel', pzEnd);
  app.addEventListener('wheel', (e) => { const v = e.target.closest('.fpz'); if (!v) return; e.preventDefault(); const r = v.getBoundingClientRect(); fpzZoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  ['resize', 'orientationchange'].forEach((ev) => window.addEventListener(ev, () => { if ($('.fpz')) fpzApply(); }));
  }
  // the asks, a bed's actions, room settings and a person: a sheet over the bottom of the phone screen
  const phSheet = () => { const h = `${S.endSess ? endSessionPanel() : ''}${svPanel()}${bayPanel()}${pdPanel()}${teamWarnPanel()}${whoPanel()}${pendRoomPanel()}${movePanel()}${bedActPanel()}${S.roomPanel ? roomPanel() : ''}${S.face ? facePanel() : ''}`;
    return h ? `<div class="fpx-sheet fpz-sheet" role="dialog" aria-label="Floor plan">${h}</div>` : ''; };

  // ---------- PHONE (staff): one thing per screen ----------
  const top = () => S.ph[S.ph.length - 1];
  const go = (s, extra = {}) => { S.ph.push({ s, ...extra }); };
  const back = () => { if (S.ph.length > 1) S.ph.pop(); };
  const phHead = (t, sub) => `<div class="ph-head">${S.ph.length > 1 ? '<button type="button" class="ph-back" data-pb aria-label="Back">‹</button>' : ''}<div><h2>${t}</h2>${sub ? `<p>${sub}</p>` : ''}</div></div>`;
  function phone() {
    const gp = gate(); if (gp) return `<div class="phone-ui">${svOffRole()}${gp}</div>${svAlert()}`;
    const t = top(), p = t.id && byId(t.id); let h = '';
    const plist = (list, attrs, extra) => `<ul class="ph-list">${list.map((x) => `<li style="--u:${x.urgency ? U(x.urgency).colour : '#9aa9c4'}"><button type="button" class="ph-row" ${attrs(x)}><span class="ubar"></span><span><b>${esc(x.name)}</b><small>${extra(x)}</small></span></button></li>`).join('')}</ul>`;
    if (S.fp && (S.fp === 'pick' ? !S.pick : S.role !== 'super')) S.fp = false;
    if (t.s === 'plan') { const q = upNext(), ppl = D.STAFF.filter((x) => !x.you && !isAdminOnly(x.id));
      const grp = [['room', 'Room'], ['oncall', 'On call'], ['road', 'Road'], ['orders', 'Lab and Pharmacy'], ['reception', 'Reception'], ['break', 'On a break'], ['off', 'Off the Chart']];
      h = `${phHead('Floor Plan', `${esc(zTitle())} · ${bedsInUse()}`)}${mapSwitch()}${tabBar()}
      <details class="ph-sess"${S.phSess ? ' open' : ''}><summary data-a="phsess">Session settings</summary><div class="ph-sess-in">
        <button type="button" class="dm-t${S.recOpen ? ' on' : ''}" data-a="recopen" aria-pressed="${S.recOpen}">Allow Reception</button>
        <button type="button" class="dm-t${S.online ? ' on' : ''}" data-a="online" aria-pressed="${S.online}">Online check-in open</button>
        <button type="button" class="dm-t${S.npcOk ? ' on' : ''}" data-a="npcallow" aria-pressed="${!!S.npcOk}">Allow NPC patients</button>
        ${S.session ? '<button type="button" class="btn small warn" data-a="endsess">End session…</button>' : '<span class="muted small">No session running</span>'}</div></details>
      <div class="fpx-q fpz-q" aria-label="Up next"><span class="pq-l">Up next <i>${q.length}</i></span>${q.length ? q.map((p) => `<button type="button" class="q-chip${S.placeFor === p.id ? ' sel' : ''}" style="--u:${U(p.urgency).colour}" data-place="${p.id}" aria-pressed="${S.placeFor === p.id}">${p.room ? bell : ''}<b>${esc(p.name)}</b><small>${ago(p.queuedAt)}</small></button>`).join('') : '<span class="muted small">Nobody waiting</span>'}</div>
      ${S.placeFor && byId(S.placeFor) ? `<div class="fpx-hint"><b>Place ${esc(byId(S.placeFor).name)}</b><span>Tap a lit bed.</span><button type="button" class="link" data-place="${S.placeFor}">Cancel</button></div>` : ''}
      ${fpzBlock('super')}
      <div class="fpx-ppl fpz-ppl plan-s">${grp.map(([k, l]) => { const xs = ppl.filter((x) => S.staffRole[x.id] === k); return xs.length ? `<span class="ps-l">${l}</span>${xs.map(staffChip).join('')}` : ''; }).join('') || '<p class="muted small">Nobody else is on the Chart.</p>'}${admBox()}</div>
      ${S.fp ? '' : phSheet()}`; }
    if (t.s === 'myroom') h = myRoomSection();
    if (t.s === 'reqs') h = reqSection();
    if (t.s === 'road') h = roadSection();
    if (t.s === 'board') h = `${phHead('Ward Board', `${inCare().length} being seen · ${upNext().length} waiting`)}${incomingStrip()}${upNext().length ? `<div class="q-strip"><span>Up next</span>${upNext().map((x) => `<span class="q-chip ro" style="--u:${U(x.urgency).colour}">${x.room ? bell : ''}${esc(x.name)}</span>`).join('')}</div>` : ''}
      ${S.role === 'room' ? `<h4 class="ph-sub">Mine</h4>${mine().length ? plist(mine(), (x) => `data-popen="${x.id}"`, (x) => `${esc(x.room || '')} · ${esc(status(x))}`) : '<p class="muted">No patients.</p>'}` : ''}
      <h4 class="ph-sub">${S.role === 'room' ? 'Everyone else' : 'Being seen'}</h4>${plist(inCare().filter((x) => S.role !== 'room' || x.nurse !== 'me'), (x) => `data-popen="${x.id}"`, (x) => `${esc(x.room || x.where || '')} · ${esc(first(x.nurse))} · ${esc(status(x))}`)}`;
    if (t.s === 'desk') h = `${phHead('Front Desk', `They wait in ${esc(D.WAITING_ROOM)}`)}${incomingStrip()}${callOuts().map((x) => `<div class="callout" style="--u:${U(x.urgency).colour}"><span class="co-say">Call them in · say in game</span><b>“${esc(say(x))}”</b><button type="button" class="btn" data-called="${x.id}">Called</button></div>`).join('')}
        <div class="ph-tiles"><button type="button" class="cx-tile" data-pgo="pcheckin"><b>Check in ${toConfirm().length ? `<i>${toConfirm().length}</i>` : ''}</b><span>Walk-ins and online check-ins</span></button>
        <button type="button" class="cx-tile" data-pgo="pqueue"><b>Up next</b><span>${upNext().length} waiting</span></button>
        <button type="button" class="cx-tile" data-pgo="pcheckout"><b>Came back</b><span>Discharged patients at the desk</span></button>
        </div>`;
    if (t.s === 'pcheckin') h = `${phHead('Check in')}<button type="button" class="btn big" data-pgo="new1">+ Walk-in patient</button>${toConfirm().length ? `<h4 class="ph-sub">Checked in online</h4>${plist(toConfirm(), (x) => `data-pgo="pconf" data-pid="${x.id}"`, (x) => `said “${esc(x.said)}” · ${ago(x.arrived)}`)}` : `<p class="muted">${S.online ? 'Nobody to confirm.' : 'Online check-in is closed: walk-ins only.'}</p>`}`;
    if (t.s === 'pconf' && p) h = `${phHead('Their colour', esc(p.name) + ' said “' + esc(p.said) + '”')}${urgPicker(null, `data-cconf="${p.id}" data-c`)}`;
    if (t.s === 'pqueue') h = `${phHead('Up next', 'Given out in this order')}${plist(upNext(), (x) => `data-pgo="pq" data-pid="${x.id}"`, (x) => `${x.room ? bell + 'Waiting in ' + esc(x.room) : ago(x.queuedAt)}${tooLong(x) ? ' · re-check' : ''}${x.bumped ? ' · bumped' : ''}${x.lost ? ' · lost nurse' : ''}`)}`;
    if (t.s === 'pq' && p && p.stage === 'queue') h = `${phHead(esc(p.name), `${nth(place(p))} in line · waited ${ago(p.queuedAt)}`)}${handbackFlag(p)}<div class="ph-tiles"><button type="button" class="cx-tile" data-bump="${p.id}"><b>${p.bumped ? 'Unbump' : 'Bump to the top'}</b><span>For someone who can't wait</span></button>
      <button type="button" class="cx-tile" data-pgo="prc" data-pid="${p.id}"><b>Re-check colour</b><span>Now ${esc(U(p.urgency).name)}</span></button><button type="button" class="cx-tile ghost" data-lbbs="${p.id}"><b>Left</b><span>Left before being seen</span></button><button type="button" class="cx-tile" data-edit="${p.id}"><b>Edit</b><span>Teams and colour</span></button></div>${S.editFor === p.id ? editBox(p) : ''}`;
    if (t.s === 'prc' && p) h = `${phHead('Re-check', 'Ask how they are now')}${urgPicker(p.urgency, `data-rc="${p.id}" data-c`)}`;
    if (t.s === 'pcheckout') h = `${phHead('Came back', 'Only if they come back to the desk')}${checkouts().length ? plist(checkouts(), (x) => `data-pgo="pco" data-pid="${x.id}"`, (x) => `${esc(x.diagnosis || '')} · from ${esc(first(x.nurse))}`) : '<p class="muted">Nobody is ready to leave.</p>'}`;
    if (t.s === 'pco' && p && checkouts().includes(p)) { const c = S.checkout[p.id] || (S.checkout[p.id] = { follow: '', rating: 0 });
      h = `${phHead('Check out', esc(p.name))}${papers(p, p.outcome, c.follow)}<div class="f"><span>Follow-up <em>(optional)</em></span>${c.follow ? `<span class="res-v">${esc(c.follow)} <button type="button" class="link" data-furm="${p.id}">Change</button></span>` : fbox('fu' + p.id, 'follow', '', 'e.g. come back if it gets worse', 'Save')}</div>
        ${ratingField(p, c)}<button type="button" class="btn big" data-out-done="${p.id}">Done</button>`; }
    const d = S.draft;
    if (t.s === 'new1') h = `${phHead('Walk-in', 'Step 1 of 3')}<label class="f"><span>Name</span><input id="d-name" value="${esc(d.name)}" placeholder="e.g. Anna S."></label><label class="f"><span>Roblox username (optional)</span><input id="d-roblox" value="${esc(d.roblox)}"></label><label class="f"><span>Age</span><input id="d-age" type="number" inputmode="numeric" value="${esc(d.age)}" placeholder="under 18 goes to a Children only room"></label><div class="grow"></div><button type="button" class="btn big" data-pgo="new2"${d.name.trim() ? '' : ' disabled'} data-needname>Next</button>`;
    if (t.s === 'new2') h = `${phHead('What\u2019s wrong?', 'Step 2 of 3 · type each thing')}${tagList(d.symptoms, 'data-dsymrm')}${fbox('sym', 'sym', '', 'e.g. headache', 'Add')}<div class="grow"></div><button type="button" class="btn big" data-pgo="new3">Next</button>`;
    if (t.s === 'new3') h = `${phHead('Their colour', 'Step 3 of 3')}${urgPicker(d.urgency, 'data-durg')}<button type="button" class="btn big" data-a="padd"${d.urgency ? '' : ' disabled'}>Check in to Up next</button>`;
    if (t.s === 'rooms') h = `${phHead('Rooms', `${esc(zTitle())} · ${bedsInUse()}`)}${D.ROOMS.map((r) => `<h4 class="ph-sub">${esc(roomName(r.id))} · ${S.roomCfg[r.id].kids ? 'Paediatric' : esc(S.roomDept[r.id] || '')}${S.roomCfg[r.id].closed ? ' · closed' : ''}</h4><div class="ph-beds">${D.BEDS.filter((b) => roomIdOf(b) === r.id).map((b) => bedCell(b, r.beds > 1 ? `${roomName(r.id)} · ${unitOf(r.id)} ${b.slice(-1)}` : roomName(r.id))).join('')}</div>`).join('')}`;
    if (t.s === 'patient' && p && p.stage === 'care') { const l = latest(p), un = p.orders.filter((o) => !o.done).length, mineP = p.nurse === 'me';
      h = `${phHead(esc(p.name) + (p.age ? `<small>, ${p.age}</small>` : ''), `${upill(p.urgency)} ${esc(p.room || p.where || '')} · ${esc(status(p))}`)}
${nextBarHtml(p)}${S.pd && S.pd.pid === p.id ? pdPanel() : ''}
        ${canReq(p) ? `<button type="button" class="btn ghost r-req2" data-pgo="p-req" data-pid="${p.id}">Request</button>` : ''}${reqBlock(p)}${symBlock(p)}<div class="ph-tiles">
        <button type="button" class="cx-tile" data-pgo="p-urg" data-pid="${p.id}" style="--u:${U(p.urgency).colour}"><b>Triage colour ${p.colourConfirmed ? '' : '<i>Confirm</i>'}</b><span><span class="udot"></span>${U(p.urgency).name} · ${U(p.urgency).label}</span></button>
        <button type="button" class="cx-tile" data-pgo="p-num" data-pid="${p.id}"><b>Vitals</b><span>${p.vitals.length ? `HR ${l.hr ?? '–'} · BP ${l.sys ?? '–'}/${l.dia ?? '–'} · ${l.temp ?? '–'}°F` : 'None yet'}</span></button>
        <button type="button" class="cx-tile" data-pgo="p-did" data-pid="${p.id}"><b>Care given</b><span>${p.did.length ? p.did.length + ' recorded' : 'Nothing recorded yet'}</span></button>
        <button type="button" class="cx-tile" data-pgo="p-ord" data-pid="${p.id}"><b>Orders & results</b><span>${p.orders.length ? `${p.orders.length} asked${un ? ` · ${un} to do` : ''}` : 'None'}${p.diagnosis ? ' · ' + esc(p.diagnosis) : ''}</span></button>
        ${S.role === 'super' && !S.calls.some((c) => c.pid === p.id) ? `<button type="button" class="cx-tile tc-tile" data-tc="new" data-tcpid="${p.id}"><b>Trauma call</b><span>Call a team to ${esc(p.room || 'their bed')}</span></button>` : ''}${S.role === 'super' && p.room ? `<button type="button" class="cx-tile" data-pd="change" data-pdpid="${p.id}"><b>Change nurse</b><span>Now ${esc(first(p.nurse))}</span></button>` : ''}${S.role === 'super' ? `<button type="button" class="cx-tile navy" data-pgo="p-leave" data-pid="${p.id}"><b>Discharge</b><span>Or close the case: left or died</span></button>` : ''}
        ${mineP ? `<button type="button" class="cx-tile ghost" data-hb="${p.id}"><b>Hand over</b><span>Back to the queue; they stay in their bed</span></button>` : ''}</div>${S.handbackFor === p.id ? handbackBox(p) : ''}${voidBlock(p)}`; }
    if (t.s === 'p-urg' && p) h = `${phHead('Triage colour', p.colourConfirmed ? 'Confirmed' : 'Set at check-in: confirm or change')}${urgPicker(p.urgency, 'data-purg')}${p.colourConfirmed ? '' : `<button type="button" class="btn big" data-a="pconfirm">Confirm ${esc(U(p.urgency).name)}</button>`}`;
    if (t.s === 'p-num' && p) h = `${phHead('Vitals', 'Copy them from the monitor')}${vitalForm()}`;
    if (t.s === 'p-did' && p) h = `${phHead('Care given', 'Type it, then Add')}${fbox('did', 'did', '', 'e.g. bandaged left arm', 'Add')}${didList(p)}`;
    if (t.s === 'p-ord' && p) h = `${phHead('Orders & results', esc(p.name))}${p.orders.length ? `<ul class="olist">${p.orders.map((o, i) => `<li class="${o.done ? 'done' : ''}"><div><b>${esc(o.what)}</b><small>${o.done ? (o.result ? 'Result: ' + esc(o.result) : 'Done') : forWho(o.who).replace(/^./, (c) => c.toUpperCase()) + (ordReq(o) ? ` · ${ordWhere(ordReq(o))}` : '')}</small></div>${o.done ? '' : ordBtns(o, i)}</li>`).join('')}</ul>` : '<p class="muted">Nothing asked for yet.</p>'}
      ${p.orders.some((o) => o.done) ? `<h4 class="ph-sub">Results</h4>${resultsBlock(p)}` : ''}
      ${S.role === 'orders' ? '' : `<button type="button" class="btn ghost" data-pgo="p-ask" data-pid="${p.id}">New order</button><button type="button" class="btn ghost" data-pgo="p-dx" data-pid="${p.id}">Diagnosis${p.diagnosis ? ': ' + esc(p.diagnosis) : ''}</button>`}`;
    if (t.s === 'p-ask' && p) h = `${phHead('New order', 'Type what you need')}${whoPick()}${fbox('ord', 'order', '', 'e.g. blood sample', 'Ask')}`;
    if (t.s === 'p-dx' && p) h = `${phHead('Diagnosis', 'In your own words')}${dxBlock(p)}<button type="button" class="btn big ghost" data-pb>Done</button>`;
    if (t.s === 'p-req' && p) h = `${phHead('Request', esc(p.name))}${reqMenu(p)}`;
    if (t.s === 'p-leave' && p) h = `${phHead('Discharge', esc(p.name))}${nextBarHtml(p)}${leaveBody(p)}`;
    const NAV = { reception: [['desk', 'Front Desk', deskCount()]], room: [['myroom', 'My Room', mine().filter((x) => x.phase === 'assigned').length], ['board', 'Ward Board', 0]],
      oncall: [['reqs', 'Requests', openReqCount()], ['board', 'Ward Board', 0]], orders: [['reqs', 'Orders', openReqCount()], ['board', 'Ward Board', 0]], road: [['road', 'Incoming', 0], ['board', 'Ward Board', 0]],
      super: [['plan', 'Floor Plan', upNext().length], ['desk', 'Front Desk', deskCount()], ['reqs', 'Requests', openReqCount()], ['board', 'Board', 0]] };
    const nav = NAV[S.role];
    return `${codeBar()}${sndStrip()}<div class="phone-ui"><div class="ph-screen">${tcBars()}${S.role === 'room' && t.s === 'myroom' ? mine().filter((x) => x.phase === 'assigned').map((x) => `<div class="gotit sticky" style="--u:${U(x.urgency).colour}"><span class="lab">${x.inRoom ? 'Waiting in your room' : 'New patient'}</span><b>${esc(x.name)}${x.age ? ', ' + x.age : ''}</b>${upill(x.urgency)}<span>${esc(x.room)} · ${esc(x.symptoms.join(', ') || 'no symptoms given')}</span><button type="button" class="btn big" data-gotit="${x.id}">Accept patient <small class="gi-t">${countdown(x.assignedAt, 60)}</small></button></div>`).join('') : ''}${S.ph.length === 1 && !(S.role === 'room' && mine().some((x) => x.phase === 'assigned')) ? `<div class="ph-role">${roleCard('small', '<button type="button" class="rc-change" data-a="changerole">Change role</button>')}</div>${pushOffer()}` : ''}${h || phHead('Not here any more', 'That patient has moved on.')}</div><nav class="ph-nav" style="grid-template-columns:repeat(${nav.length}, 1fr)">${nav.map(([k, l, n]) => `<button type="button" class="${S.ph[0].s === k ? 'on' : ''}" data-proot="${k}">${l}${n ? ` <i>${n}</i>` : ''}</button>`).join('')}</nav></div>${S.fp ? fpView() : ''}${tcSheet()}${svAlert()}${tcAlert()}`;
  }

  // ---------- TRAUMA CALL (Alpha, 21 Nov 2026; Bravo's 0096 chart_call_*) ----------
  // A supervisor calls a team to one bed (mainly the Trauma Bays): a number of places per department (Medical,
  // Surgical, Paramedicine, Nursing), some named, the rest open. Named people get a red full-screen alert with sound
  // until they answer; then a "Going to …" bar with Arrived. Open places show as a banner with Join to clinical staff of
  // that department. The bay shows "Trauma call · 5 of 7" and a count per department in its colour, with the faces on
  // their way and arrived; the beds of people away at it show "Away: at trauma". The server decides every rule; the
  // client only draws what the poll says.
  S.calls = []; S.myCall = null; S.canJoin = []; S.staffCall = {}; S.bedAway = {}; S.tcd = null; S.tcLater = new Set();
  const TC_DEPTS = ['Medical', 'Surgical', 'Paramedicine', 'Nursing'];
  const tcZero = () => Object.fromEntries(TC_DEPTS.map((k) => [k, 0]));
  const tcNums = (o) => Object.assign(tcZero(), ...Object.entries(o || {}).filter(([k]) => TC_DEPTS.includes(k)).map(([k, v]) => ({ [k]: +v || 0 })));
  function tcIngest(s) {
    const me = s.me || {};
    S.calls = (s.calls || []).map((c) => ({ id: c.id, status: c.status, pid: c.case_id || null, patient: c.patient || null,
      bed: c.bed ? BED_LABEL[c.bed] || String(c.bed) : null, room: c.room != null ? String(c.room) : c.bed ? BED_ROOM[BED_LABEL[c.bed]] || null : null, note: c.note || '',
      want: tcNums(c.want), open: tcNums(c.open), by: c.started_by ? person(c.started_by.discord_id, c.started_by.name) : null, at: c.started_at,
      members: (c.members || []).map((m) => ({ sid: person(m.discord_id, m.name, m.department), dept: m.department || m.kind, named: !!m.named, state: m.state, at: m.arrived_at || m.answered_at || m.called_at })) }));
    S.myCall = me.call || null; S.canJoin = (me.can_join || []).map(Number);
    // an answer just given wins over a poll that left before the server had it (for up to 20 s)
    const ans = S.tcAnswered; if (ans && Date.now() - ans.at < 20000 && S.myCall && S.myCall.id === ans.id && S.myCall.state === 'called') S.myCall = ans.state === 'declined' ? null : { ...S.myCall, state: ans.state };
    if (!(S.myCall && S.myCall.state === 'called')) tcSilence();
    S.staffCall = {}; (s.staff || []).forEach((x) => { S.staffCall[sidOf(x.discord_id)] = x.call || null; });
    S.bedAway = {}; (s.beds || []).forEach((b) => { if (b.away) S.bedAway[BED_LABEL[b.id] || b.id] = true; });
    if (S.tcd && S.tcd.id && !S.calls.some((c) => c.id === S.tcd.id)) S.tcd = null;   // ended elsewhere
  }
  const callById = (id) => S.calls.find((c) => c.id === +id);
  const tcDeptOf = (sid) => staffDept(sid);   // the department they're working this shift
  const tcClinical = (sid) => TC_DEPTS.includes(tcDeptOf(sid));
  const tcJoinable = () => (S.myCall ? [] : S.canJoin.map(callById).filter((c) => c && !c.members.some((m) => m.sid === 'me' && m.state === 'declined')));
  const tcLive = (c) => c.members.filter((m) => m.state !== 'declined');
  const tcIn = (c, k) => c.members.filter((m) => m.dept === k && (m.state === 'on_way' || m.state === 'arrived')).length;
  const tcComing = (c) => c.members.filter((m) => m.state === 'on_way' || m.state === 'arrived').length;
  const tcSum = (o) => TC_DEPTS.reduce((n, k) => n + (o[k] || 0), 0);
  const tcWhere = (c) => (c.room ? roomWord(c.room) : c.bed || 'the ER');
  const tcCallOf = (sid) => (sid === 'me' ? S.myCall : S.staffCall[sid]);
  const tcAt = (c) => (c.bed && D.roomOfBed(c.bed) && D.roomOfBed(c.bed).beds > 1 ? c.bed : tcWhere(c));   // "101 Bed A" in a shared room
  // what's coming: an ambulance with its ETA, or the patient in the bed
  const tcWhat = (c) => { const p = c.pid && byId(c.pid);
    if (p && p.stage === 'incoming') { const left = p.etaAt ? Math.ceil((new Date(p.etaAt) - Date.now() - SKEW) / 60000) : null;
      return `ambulance ${left == null ? 'on the way' : left > 0 ? left + ' min' : 'arriving now'}`; }
    return p ? `${p.name}${p.urgency ? ' · ' + U(p.urgency).name : ''}` : c.patient || ''; };
  const tcList = (o) => TC_DEPTS.filter((k) => o[k] > 0).map((k) => `${o[k]} ${k}`).join(', ');   // "2 Medical, 1 Nursing"
  // the per-department count in each department's colour: "Medical 2/4"
  const tcCounts = (c) => TC_DEPTS.filter((k) => c.want[k] > 0).map((k) => `<span class="tc-dc${tcIn(c, k) >= c.want[k] ? ' full' : ''}" style="--dc:${deptColour(k)}">${k} ${tcIn(c, k)}/${c.want[k]}</span>`).join('');
  const TC_ST = { called: ['Called', 'called'], on_way: ['On the way', 'go'], arrived: ['Here', 'here'], declined: ['Can’t come', 'no'] };
  const tcFace = (m) => `<span class="face tc-f ${TC_ST[m.state][1]}" style="--dc:${deptColour(m.dept || staffDept(m.sid))}" title="${esc(nm(m.sid))} · ${esc(m.dept || '')} · ${TC_ST[m.state][0]}">${esc(initial(m.sid))}</span>`;

  // the bay on the floor plan
  // The call takes over the whole room (the user, 21 Nov 2026): TRAUMA CALL, what's coming, a row per department in its
  // colour (here or on the way / wanted), then the faces. The room's beds are hidden while it runs.
  const tcBay = (r) => { const c = S.calls.find((x) => x.room === r.id); if (!c) return '';
    const order = ['arrived', 'on_way', 'called'], live = tcLive(c).sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
    const rows = TC_DEPTS.filter((k) => c.want[k] > 0).map((k) => `<span class="tc-r-row${tcIn(c, k) >= c.want[k] ? ' full' : ''}" style="--dc:${deptColour(k)}"><i><span class="tc-lg">${k}</span><span class="tc-sh" aria-hidden="true">${{ Medical: 'Med', Surgical: 'Surg', Paramedicine: 'Para', Nursing: 'Nurs' }[k]}</span></i><b>${tcIn(c, k)}/${c.want[k]}</b></span>`).join('');
    const inner = `<span class="tc-r-h"><span class="tc-r-l">Trauma call</span><b class="tc-r-n">${tcComing(c)} of ${tcSum(c.want)}</b></span>${tcWhat(c) ? `<small class="${c.pid ? 'tc-r-pt' : 'tc-r-what'}">${esc(tcWhat(c))}</small>` : ''}
      <span class="tc-r-rows">${rows}</span><span class="tc-faces">${live.map(tcFace).join('')}</span>`;
    const g = geo(r.id) || [0, 0, 0, 200], sz = g[3] >= 120 ? '' : g[3] >= 75 ? ' mid' : ' small';   // what fits: by the room's height on the plan
    return S.role === 'super' ? `<button type="button" class="tc-room${sz}" data-tc="edit" data-tcid="${c.id}" data-bayroom="${r.id}" aria-label="Trauma call in ${esc(roomWord(r.id))}: ${tcComing(c)} of ${tcSum(c.want)} coming. Manage the call">${inner}</button>` : `<div class="tc-room${sz}">${inner}</div>`; };
  const tcBayBtn = (r, mode) => (mode === 'super' && S.role === 'super' && /^TB\d$/.test(r.id) && !S.calls.some((x) => x.room === r.id) ? `<button type="button" class="tc-start" data-tc="new" data-tcroom="${r.id}">Trauma call</button>` : '');
  const tcAway = (bed) => (S.bedAway[bed] ? '<span class="tc-away">Away: at trauma</span>' : '');

  // the bars at the top of every Chart screen: going / arrived / an open call to join / the supervisor's calls
  function tcBars() {
    let h = svCards();
    const mc = S.myCall && callById(S.myCall.id);
    if (mc && S.myCall.state === 'on_way') h += `<div class="tc-bar going" role="status"><span class="tc-pulse" aria-hidden="true"></span><div><b>Going to ${esc(tcAt(mc))}</b><small>Trauma call${tcWhat(mc) ? ' · ' + esc(tcWhat(mc)) : ''} · ${tcComing(mc)} of ${tcSum(mc.want)} coming</small></div><button type="button" class="btn" data-tc="arrived" data-tcid="${mc.id}">Arrived</button></div>`;
    if (mc && S.myCall.state === 'arrived') h += `<div class="tc-bar here" role="status"><span class="tc-ic" aria-hidden="true">+</span><div><b>At the trauma call · ${esc(tcAt(mc))}</b><small>${tcComing(mc)} of ${tcSum(mc.want)} here or on the way</small></div></div>`;
    if (S.role !== 'super') tcJoinable().filter((c) => !S.tcLater.has(c.id)).forEach((c) => {
      h += `<div class="tc-bar open" role="alert"><span class="tc-ic" aria-hidden="true">+</span><div><b>Trauma call · ${esc(tcAt(c))}</b><small>Needs ${esc(tcList(c.open))}${tcWhat(c) ? ' · ' + esc(tcWhat(c)) : ''}</small></div><button type="button" class="btn" data-tc="join" data-tcid="${c.id}">Join</button><button type="button" class="link" data-tc="later" data-tcid="${c.id}">Not now</button></div>`; });
    if (S.role === 'super') S.calls.forEach((c) => { const no = c.members.filter((m) => m.state === 'declined').length, open = tcSum(c.open);
      const cpq = callPt(c) && callPt(c).stage === 'queue' && !(callPt(c).room && roomIdOf(callPt(c).room) === c.room) ? callPt(c) : null;
      h += `<div class="tc-bar sup" role="status"><span class="tc-ic" aria-hidden="true">+</span><div><b>Trauma call · ${esc(tcAt(c))} · ${tcComing(c)} of ${tcSum(c.want)}</b><small>${[tcWhat(c), open ? `${tcList(c.open)} open` : '', no ? `${no} can’t come` : ''].filter(Boolean).map(esc).join(' · ') || 'Everyone is called'}</small></div><span class="tc-dcs">${tcCounts(c)}</span>${cpq ? `<button type="button" class="btn small" data-bay="${bayFreeBed(c.room) ? 'place' : 'pick'}" data-baypid="${cpq.id}" data-bayroom="${c.room}">${bayFreeBed(c.room) ? `Place ${esc(cpq.name)}` : `${esc(cpq.name)}: pick a bed`}</button>` : ''}<button type="button" class="btn small" data-tc="edit" data-tcid="${c.id}">Manage</button></div>`; });
    return h ? `<div class="tc-bars">${h}</div>` : '';
  }

  // the called person's full-screen alert (any tab, any role) until On my way or Can't come
  function tcAlert() {
    const c = S.myCall && S.myCall.state === 'called' && callById(S.myCall.id); if (!c) return '';
    const mine = c.members.find((m) => m.sid === 'me'), k = (mine && mine.dept) || tcDeptOf('me');
    return `<div class="tc-alert" role="alertdialog" aria-modal="true" aria-labelledby="tc-al-h" aria-describedby="tc-al-d"><div class="tc-al-in">
      <span class="tc-al-l">Trauma call</span><h2 id="tc-al-h">${esc(tcAt(c))}</h2>${tcWhat(c) ? `<p class="tc-al-what">${esc(tcWhat(c).replace(/^a/, 'A'))}</p>` : ''}
      <p class="tc-al-sub" id="tc-al-d">You're called for ${esc(k || 'the team')} · team: ${esc(tcList(c.want))}${c.by ? ` · from ${esc(c.by === 'me' ? 'you' : nm(c.by))}` : ''}${c.note ? `<br>“${esc(c.note)}”` : ''}</p>
      <div class="tc-al-btns"><button type="button" class="btn big tc-yes" data-tc="going" data-tcid="${c.id}">On my way</button><button type="button" class="btn big tc-no" data-tc="cant" data-tcid="${c.id}">Can’t come</button></div></div></div>`;
  }

  // the supervisor's sheet: where, how many from each department, and (optionally) who
  function tcOpen(o) {   // o: { id } to manage a call, or { room, pid, bed } for a new one
    const c = o.id && callById(o.id);
    if (c) S.tcd = { id: c.id, room: c.room, bed: c.bed, pid: c.pid, want: { ...c.want }, sel: tcLive(c).map((m) => m.sid), note: c.note };
    else { const p = o.pid && byId(o.pid), bed = o.bed || (p && p.room) || null;
      const room = o.room || (bed && roomIdOf(bed)) || (erOn() ? ['TB1', 'TB2'].find((t) => !S.calls.some((x) => x.room === t)) || 'TB1' : null);
      S.tcd = { id: null, room, bed: bed && roomIdOf(bed) === room ? bed : null, pid: o.pid || null, want: tcZero(), sel: [], note: '' }; }
    Object.assign(S, { open: null, face: null, roomPanel: null, bedAct: null, who: null });
    if (S.fp) fpClose();
  }
  const tcPerson = (sid) => ({ id: idOf(sid), department: tcDeptOf(sid) });   // they fill a place in the department they're working
  const tcNamed = (d, k) => d.sel.filter((s) => tcDeptOf(s) === k).length;
  const tcAdd = (sid) => { const d = S.tcd; if (!d || d.sel.includes(sid) || !tcClinical(sid)) return false; d.sel.push(sid);
    const k = tcDeptOf(sid); if (tcNamed(d, k) > d.want[k]) d.want[k] = tcNamed(d, k); return true; };
  function tcSheet() {
    const d = S.tcd; if (!d) return '';
    const c = d.id && callById(d.id), mem = (sid) => c && c.members.find((m) => m.sid === sid);
    const ppl = D.STAFF.filter((x) => !x.you && tcClinical(x.id) && !['break', 'off'].includes(S.staffRole[x.id]));
    const row = (x) => { const on = d.sel.includes(x.id), m = mem(x.id), [st] = personStatus(x.id), cl = tcCallOf(x.id), other = cl && cl.id !== d.id;
      return `<button type="button" class="tc-p${on ? ' on' : ''}" data-tc="pick" data-tcsid="${x.id}" data-dragsid="${x.id}" aria-pressed="${on}"${other ? ' disabled' : ''}>${face(x.id)}<span><b>${esc(x.name)}</b><small>${esc(m ? TC_ST[m.state][0] : other ? 'On another trauma call' : st)}</small></span><i class="tc-tick" aria-hidden="true"></i></button>`; };
    const dept = (k) => { const xs = ppl.filter((x) => tcDeptOf(x.id) === k).sort((a, b) => (personStatus(a.id)[1] === 'ok' ? 0 : 1) - (personStatus(b.id)[1] === 'ok' ? 0 : 1)), n = tcNamed(d, k);
      return `<div class="tc-dept${d.want[k] ? ' on' : ''}" style="--dc:${deptColour(k)}"><div class="tc-step"><span class="tc-dn">${k}</span><small>${d.want[k] ? `${n} named${d.want[k] > n ? ` · ${d.want[k] - n} open` : ''}` : xs.length ? `${xs.length} on shift` : 'Nobody on shift'}</small>
        <button type="button" data-tc="minus" data-tck="${k}" aria-label="Fewer from ${k}"${d.want[k] <= n ? ' disabled' : ''}>−</button><b aria-live="polite" aria-label="${k} places">${d.want[k]}</b><button type="button" data-tc="plus" data-tck="${k}" aria-label="More from ${k}"${d.want[k] >= 12 ? ' disabled' : ''}>+</button></div>
        ${xs.length ? `<div class="tc-ppl">${xs.map(row).join('')}</div>` : ''}</div>`; };
    const bays = erOn() ? ['TB1', 'TB2'] : [], rooms = D.ROOMS.map((r) => r.id).filter((id) => !bays.includes(id));
    const where = c ? `<p class="tc-where"><b>${esc(tcAt(c))}</b>${tcWhat(c) ? ` · ${esc(tcWhat(c))}` : ''}</p>`
      : `<div class="f"><span>Where</span><div class="chips">${bays.map((id) => chip(roomName(id), d.room === id, `data-tc="room" data-tcroom="${id}"`)).join('')}<select id="tc-room" aria-label="Another room"><option value="">${bays.length ? 'Another room…' : 'Pick a room…'}</option>${rooms.map((id) => `<option value="${id}"${d.room === id ? ' selected' : ''}>${esc(roomWord(id))}</option>`).join('')}</select></div>
        ${d.pid && byId(d.pid) ? `<small class="muted">For ${esc(byId(d.pid).name)}${byId(d.pid).stage === 'incoming' ? ' · ' + esc(tcWhat({ pid: d.pid })) : ''}</small>` : ''}</div>`;
    const total = tcSum(d.want), open = TC_DEPTS.reduce((n, k) => n + Math.max(0, d.want[k] - tcNamed(d, k)), 0);
    return `<div class="tc-sheet-bg" data-tc="close" aria-hidden="true"></div><aside class="tc-sheet" role="dialog" aria-modal="true" aria-label="Trauma call">
      <div class="tc-sh-h"><span class="tc-ic" aria-hidden="true">+</span><b>${c ? `Trauma call · ${tcComing(c)} of ${tcSum(c.want)}` : 'Trauma call'}</b><button type="button" class="x" data-tc="close" aria-label="Close">×</button></div>
      <div class="tc-sh-b">${where}<div class="f"><span>Who's needed <em>tick names, or leave places open${isPhone() ? '' : '; faces can be dragged onto the bay'}</em></span>${TC_DEPTS.map(dept).join('')}</div></div>
      <div class="tc-sh-f"><small class="muted">${total ? `${total} place${total === 1 ? '' : 's'} · ${d.sel.length} named${open ? ` · ${open} open to anyone in that department` : ''}` : 'Add at least one place.'}</small>
        ${c ? `<button type="button" class="btn tc-send" data-tc="save">Save changes</button><div class="row-btns"><button type="button" class="btn ghost" data-tc="finish">Finish call</button><button type="button" class="btn ghost tc-cancel" data-tc="cancel">Cancel call</button></div>`
          : `<button type="button" class="btn tc-send" data-tc="send"${d.room && total ? '' : ' disabled'}>Send trauma call</button>`}</div></aside>`;
  }
  async function tcSave() {
    const d = S.tcd; if (!d) return; const c = d.id && callById(d.id);
    const p = d.pid && byId(d.pid), inBed = p && p.room && roomIdOf(p.room) === d.room;
    const bed = d.bed && roomIdOf(d.bed) === d.room ? d.bed : D.BEDS.find((b) => roomIdOf(b) === d.room && !roomsInUse()[b]) || D.BEDS.find((b) => roomIdOf(b) === d.room);
    if (!c) { const r = await call('chart_call_start', { p_case: d.pid || null, p_bed: inBed ? null : bedId(bed), p_want: d.want, p_people: d.sel.map(tcPerson) },
      `Trauma call sent: ${esc(roomWord(d.room))}.`); if (r) S.tcd = null; render(); return; }
    const was = tcLive(c).map((m) => m.sid), add = d.sel.filter((s) => !was.includes(s)), rm = was.filter((s) => !d.sel.includes(s));
    try {
      for (const s of rm) await rpc('chart_call_remove', { p_call: c.id, p_person: idOf(s) });
      if (TC_DEPTS.some((k) => d.want[k] !== c.want[k]) && TC_DEPTS.some((k) => d.want[k] > c.want[k])) await rpc('chart_call_set', { p_call: c.id, p_want: d.want });   // grow first so the new names fit
      if (add.length) await rpc('chart_call_add', { p_call: c.id, p_people: add.map(tcPerson) });
      if (TC_DEPTS.some((k) => d.want[k] < c.want[k])) await rpc('chart_call_set', { p_call: c.id, p_want: d.want });
      S.tcd = null; toast('Trauma call updated.');
    } catch (e) { toast(esc(e.message)); }
    await poll(true);
  }
  // every trauma button (data-tc="…")
  function tcClick(ds) {
    const id = ds.tcid ? +ds.tcid : S.tcd && S.tcd.id, d = S.tcd;
    switch (ds.tc) {
      case 'new': tcOpen({ room: ds.tcroom, pid: ds.tcpid ? +ds.tcpid : null, bed: ds.tcbed || null }); break;
      case 'edit': if (S.placeFor && callById(id)) { const pid = S.placeFor; S.placeFor = null; bayDrop(pid, callById(id).room); break; } tcOpen({ id }); break;
      case 'close': S.tcd = null; break;
      case 'room': if (d) { d.room = ds.tcroom; d.bed = null; } break;
      case 'plus': if (d) d.want[ds.tck] = Math.min(12, d.want[ds.tck] + 1); break;
      case 'minus': if (d) d.want[ds.tck] = Math.max(tcNamed(d, ds.tck), d.want[ds.tck] - 1); break;
      case 'pick': if (d) { const s = ds.tcsid; if (d.sel.includes(s)) d.sel = d.sel.filter((x) => x !== s); else tcAdd(s); } break;
      case 'send': case 'save': tcSave(); return;
      case 'finish': call('chart_call_end', { p_call: id, p_cancel: false }, 'Trauma call finished. Everyone is free again.').then((r) => { if (r) { S.tcd = null; render(); } }); return;
      case 'cancel': call('chart_call_end', { p_call: id, p_cancel: true }, 'Trauma call cancelled.').then((r) => { if (r) { S.tcd = null; render(); } }); return;
      case 'going': case 'join': tcStop(id, 'on_way'); render(); call('chart_call_answer', { p_call: id, p_coming: true }, ds.tc === 'join' ? 'You joined the trauma call. Press Arrived when you get there.' : 'On your way. Press Arrived when you get there.'); return;
      case 'cant': tcStop(id, 'declined'); render(); call('chart_call_answer', { p_call: id, p_coming: false }, 'Thanks. The supervisor has been told.'); return;
      case 'arrived': call('chart_call_arrived', { p_call: id, p_person: null }, 'Marked as arrived.'); return;
      case 'later': S.tcLater.add(id); break;
      default: return;
    }
    render();
  }
  function tcFocus() {
    const onPlan = S.role === 'super' && (isPhone() ? !S.fp && (top() || {}).s === 'plan' : S.sec === 'plan');
    if (!onPlan) { S.tcFocused = new Set(); return; }
    const done = S.tcFocused || (S.tcFocused = new Set()), c = S.calls.find((x) => x.room && !done.has(x.id)); if (!c) return;
    const el = app.querySelector(`.fp-room[data-room="${CSS.escape(c.room)}"]`); if (!el) return;
    done.add(c.id);
    const fz = el.closest('.fpz'), er = el.getBoundingClientRect();
    if (fz) { const r = fpzView(), inr = fz.querySelector('.fpz-in').getBoundingClientRect(), k0 = (S.fpz && S.fpz.k) || 1; if (!r) return;
      const k = Math.min(FZMAX, Math.max(fitK(r.w, r.h), r.h / FZH)), ox = (er.left - inr.left) / k0, oy = (er.top - inr.top) / k0;
      S.fpz = { k, x: r.w / 2 - (ox + er.width / k0 / 2) * k, y: r.h / 2 - (oy + er.height / k0 / 2) * k, fit: false, auto: false }; fpzApply();
      try { fz.scrollIntoView({ block: 'nearest' }); } catch { /* fine */ } return; }
    const w = el.closest('.floor-wrap'); if (!w) return; const wr = w.getBoundingClientRect();
    w.scrollLeft += (er.left - wr.left) - (wr.width - er.width) / 2; w.scrollTop += (er.top - wr.top) - (wr.height - er.height) / 2;
  }
  // a face dragged onto a room (desktop supervisor): into the open sheet's names, or onto a bay with a live call
  function tcDrop(sid, room) {
    if (S.tcd) { if (!tcClinical(sid)) { toast(`${esc(nm(sid))} isn't working a care department.`); return true; } if (!S.tcd.id && !S.tcd.room) S.tcd.room = room; tcAdd(sid); return true; }
    const c = S.calls.find((x) => x.room === room); if (!c) return false;
    if (c.members.some((m) => m.sid === sid && m.state !== 'declined')) { toast(`${esc(nm(sid))} is already on the call.`); return true; }
    call('chart_call_add', { p_call: c.id, p_people: [tcPerson(sid)] }, `${esc(nm(sid))} called to ${esc(roomWord(room))}.`); return true;
  }
  // The siren (about 6 s), then the advisory read out. Called: over and over until they answer. Could join: once.
  let tcRun = null, tcRest = 0;
  const tcOnce = new Map();   // call id -> when it came in: still to play once (it waits up to a minute for sound to unlock)
  function tcHush() { const r = tcRun; if (!r) return; tcRun = null; r.timers.forEach(clearTimeout); r.outs.forEach((o) => { if (o) o.disconnect(); });
    try { speechSynthesis.cancel(); } catch { /* no voice */ } }
  // "Attention. Trauma call. Trauma Bay 1. Ambulance, 4 minutes. Needed: 2 Medical, 1 Nursing." Never a patient's name.
  const tcWords = (c) => { const p = callPt(c), amb = p && p.stage === 'incoming' ? tcWhat(c).replace(/^ambulance (\d+) min$/, (_, n) => `ambulance, ${n} minute${n === '1' ? '' : 's'}`) : '';
    return ['Attention', 'Trauma call', tcAt(c), amb, tcSum(c.want) ? `Needed: ${tcList(c.want)}` : ''].filter(Boolean).join('. ') + '.'; };
  function tcSay(c, done) {
    if (!('speechSynthesis' in window)) { done(); return; }
    const u = new SpeechSynthesisUtterance(tcWords(c)); u.lang = /^en/i.test(navigator.language) ? navigator.language : 'en-US'; u.rate = .95; u.volume = 1;
    u.onend = done; u.onerror = done; if (tcRun) tcRun.say = u;   // kept, or some browsers drop it before onend
    if (LOCAL) SND.plays.push({ kind: 'advisory', text: u.text, at: Date.now() });
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  function tcPlay(c, picked) {
    tcHush(); const run = tcRun = { id: c.id, picked, outs: [0, 1.9, 3.8].map((at) => tone('trauma', at)), timers: [] };
    const done = () => { if (tcRun !== run) return; tcHush(); tcRest = Date.now() + 1000; };
    run.timers = [setTimeout(() => { if (tcRun === run) tcSay(callById(c.id) || c, done); }, 5900), setTimeout(done, 25000)];
  }
  function tcTick() {
    const picked = S.myCall && S.myCall.state === 'called' ? callById(S.myCall.id) : null;
    if (tcRun && (tcRun.picked ? !picked : picked || S.myCall || S.tcLater.has(tcRun.id) || !callById(tcRun.id))) tcHush();   // answered, joined, Not now, or over
    if (picked) { tcOnce.clear(); try { if (navigator.vibrate && Date.now() - tcBuzz >= 3000) { tcBuzz = Date.now(); navigator.vibrate([300, 120, 300, 120, 300]); } } catch { /* fine */ } }
    [...tcOnce].forEach(([id, at]) => { if (S.myCall || S.tcLater.has(id) || !callById(id) || Date.now() - at > 60000) tcOnce.delete(id); });
    if (tcRun || Date.now() < tcRest || !(picked || tcOnce.size)) return;
    if (!audioOk()) { arm(); return; }
    if (picked) { tcPlay(picked, true); return; }
    const id = tcOnce.keys().next().value; tcOnce.delete(id); tcPlay(callById(id), false);
  }
  let tcBuzz = 0;
  const tcStop = (id, state) => { tcHush(); if (id) { S.tcAnswered = { id: +id, state, at: Date.now() }; if (S.myCall && S.myCall.id === +id) S.myCall = state === 'declined' ? null : { ...S.myCall, state }; } tcSilence(); };
  const W_TC = { ready: false, called: new Set(), join: new Set() };
  function tcWatch() {
    const called = new Set(S.myCall && S.myCall.state === 'called' ? [S.myCall.id] : []), join = new Set(tcJoinable().map((c) => c.id));
    if (W_TC.ready) {
      [...called].filter((id) => !W_TC.called.has(id)).forEach((id) => { const c = callById(id); if (c) alertMe('trauma', 'TRAUMA CALL', `${tcAt(c)}${tcWhat(c) ? ' · ' + tcWhat(c) : ''}`, c.pid); });
      [...join].filter((id) => !W_TC.join.has(id)).forEach((id) => { const c = callById(id); if (c && S.role !== 'super') { tcOnce.set(id, Date.now()); alertMe('tcjoin', 'Trauma call', `${tcAt(c)} needs ${tcList(c.open)}`, c.pid); } });
      tcTick();
    }
    Object.assign(W_TC, { ready: true, called, join });
  }

  // ---------- the trauma bay takes patients (supervisor-v2 §8; Bravo's 0101 chart_call_place) ----------
  // The red bay is always a patient drop target (drag, or tap it while placing on a phone). A drop places the patient in
  // the bay and ties the call to them; "Place in Trauma Bay 1" does the same in one click for an arrived ambulance
  // patient. If the call is for someone else, or the bay is in use, a small ask says what to do instead.
  S.bay = null;
  const openBayCall = () => S.calls.find((c) => !c.pid && c.room);
  const bayFreeBed = (room) => D.BEDS.find((b) => roomIdOf(b) === room && !roomsInUse()[b] && !bedUsable(b));
  const callPt = (c) => (c.pid && byId(c.pid)) || null;
  function bayDrop(pid, room) {
    const c = S.calls.find((x) => x.room === room), p = byId(pid); if (!c || !p) return;
    S.sv = null;
    if (c.pid && c.pid !== pid) { S.bay = { pid, room, call: c.id, step: 'other' }; return; }
    if (p.room && roomIdOf(p.room) === room) { toast(`${esc(p.name)} is already in ${esc(roomWord(room))}.`); return; }
    callPlace(c, p);
  }
  function callPlace(c, p) {
    S.bay = null;
    call('chart_call_place', { p_call: c.id, p_case: p.id },
      (r) => (r.placed ? `${esc(p.name)} is in ${esc(r.placed.bay_name || roomWord(c.room))}.${r.placed.nurse ? '' : ' Their nurse is the first Nursing team member to arrive.'}`
        : r.linked ? `The ${esc(roomWord(c.room))} call is now for ${esc(p.name)}. They go straight in when they arrive.` : `${esc(p.name)}: done.`),
      { call_has_patient: (e) => { S.bay = { pid: p.id, room: c.room, call: c.id, step: 'other', msg: e.message }; },
        bay_busy: (e) => { S.bay = { pid: p.id, room: c.room, call: c.id, step: 'busy', msg: e.message }; },
        // a patient who has a nurse moves into the bay with their nurse (an ordinary move)
        has_nurse: () => { const b = bayFreeBed(c.room); if (b) planMove(p.id, b); else S.bay = { pid: p.id, room: c.room, call: c.id, step: 'busy' }; } });
  }
  function bayPanel() {
    const v = S.bay; if (!v) return ''; const p = byId(v.pid), c = callById(v.call); if (!p) return '';
    const x = '<button type="button" class="link" data-bay="cancel">Cancel</button>', where = esc(roomWord(v.room));
    let h;
    if (v.step === 'other') { const cp = c && callPt(c);
      h = `<b>${where}'s call is for ${esc(cp ? cp.name : (c && c.patient) || 'another patient')}</b><span>Put ${esc(p.name)} in ${where} anyway, or pick another bed?</span>
        <div class="row-btns"><button type="button" class="btn small" data-bay="anyway"${bayFreeBed(v.room) ? '' : ' disabled title="No free bed in the bay"'}>Put here anyway</button><button type="button" class="btn small ghost" data-bay="pick">Pick another bed</button>${x}</div>`; }
    else h = `<b>${esc(v.msg || `${roomWord(v.room)} is in use`)}</b><span>Where should ${esc(p.name)} go?</span><div class="row-btns"><button type="button" class="btn small" data-bay="pick">Pick a bed</button>${x}</div>`;
    return `<div class="move-ask sv-ask" role="dialog" aria-label="Trauma bay">${h}</div>`;
  }
  const bayPop = () => { const v = S.bay; if (!v || isPhone()) return ''; const h = bayPanel(); return h ? `<div class="sv-pop" data-room="${esc(v.room)}">${h}</div>` : ''; };
  // one click for an arrived (or incoming) ambulance patient while a bay call has no patient
  const bayPlaceBtn = (p) => { const c = S.role === 'super' && openBayCall(); return c && p && !S.calls.some((x) => x.pid === p.id) && (p.source === 'incoming' || p.stage === 'incoming')
    ? `<button type="button" class="tc-chip bay-place" data-bay="place" data-baypid="${p.id}" data-bayroom="${c.room}">Place in ${esc(roomWord(c.room))}</button>` : ''; };
  function bayClick(ds) {
    const v = S.bay;
    switch (ds.bay) {
      case 'cancel': S.bay = null; break;
      case 'place': { const c = S.calls.find((x) => x.room === ds.bayroom), p = byId(+ds.baypid); S.bedAct = null; if (c && p) callPlace(c, p); return; }
      case 'anyway': { const b = v && bayFreeBed(v.room); S.bay = null; if (b) dropOnBed(v.pid, b); else toast('No free bed in the bay.'); break; }
      case 'pick': { const pid = (v && v.pid) || +ds.baypid; S.bay = null; S.placeFor = pid; if (!isPhone()) toast('Lit beds can take them: click one.'); break; }
      default: return;
    }
    render();
  }
  // the team (and the Supervisor) hear when the call's patient is in the bay
  const W_BAY = { ready: false, placed: new Set() };
  function bayWatch() {
    const placed = new Set(S.calls.filter((c) => { const p = callPt(c); return p && p.room && roomIdOf(p.room) === c.room; }).map((c) => c.id));
    if (W_BAY.ready) [...placed].filter((id) => !W_BAY.placed.has(id)).forEach((id) => { const c = callById(id), p = callPt(c);
      if (S.role === 'super' || (S.myCall && S.myCall.id === id)) { tone('arrival'); toast(`${esc(p.name)} has arrived in ${esc(roomWord(c.room))}.`, 6000); } });
    Object.assign(W_BAY, { ready: true, placed });
  }

  // ---------- patients dragged onto beds and people (supervisor-v2 §8b; Bravo's chart_patient_drop / chart_set_nurse) ----------
  //   Q9 nobody to take them: seat them with "Needs a nurse" · Q10 a patient with a nurse onto a bed another nurse holds:
  //   "Hand Max to Sam / Keep Ava as nurse" · Q11 an incoming ambulance onto a bed reserves it · Q13 a nurse's face onto a
  //   patient (or the record's Change nurse) makes them the nurse · Q16 an adult into a children's room asks first.
  S.pd = null; S.bedRes = {};
  const resOf = (bed) => S.bedRes[bed] || null;
  const resWords = (r) => { const left = r.eta_at ? Math.ceil((new Date(r.eta_at) - Date.now() - SKEW) / 60000) : null;
    return `Reserved: ${r.name || 'ambulance'}${left == null ? '' : left > 0 ? ` · ambulance ${left} min` : ' · arriving now'}`; };
  const pdHints = (v) => ({ holder_nurse: (e) => { S.pd = { ...v, step: 'holder', msg: e.message }; }, kids_room: () => { S.pd = { ...v, step: 'kids' }; },
    not_their_team: (e) => { S.pd = { ...v, step: 'team', msg: e.message }; }, on_break: () => { S.pd = { ...v, step: 'break' }; }, on_trauma: () => { S.pd = { ...v, step: 'trauma' }; } });
  function pdDrop(v) {   // any patient onto a bed, through the one server call
    const p = byId(v.pid); S.pd = null; if (!p) return;
    call('chart_patient_drop', { p_case: p.id, p_bed: bedId(v.bed), ...(v.handto != null ? { p_handto_holder: v.handto } : {}), ...(v.anyway ? { p_anyway: true } : {}), ...(v.override ? { p_override: true } : {}) },
      (r) => (r.reserved ? `${esc(BED_LABEL[r.reserved] || v.bed)} is reserved for ${esc(p.name)}. They go straight in when they arrive.`
        : r.needs_nurse ? `${esc(p.name)} is in ${esc(BED_LABEL[r.bed] || v.bed)}: Needs a nurse. The next free nurse gets them first.`
        : `${esc(p.name)} is in ${esc(BED_LABEL[r.bed] || v.bed)}${r.nurse ? ` with ${esc(first(sidOf(r.nurse)))}` : ''}.`), pdHints(v));
  }
  function setNurse(v) {
    const p = byId(v.pid); S.pd = null; if (!p) return;
    call('chart_set_nurse', { p_case: p.id, p_person: idOf(v.sid), ...(v.anyway ? { p_anyway: true } : {}), ...(v.pull ? { p_pull: true } : {}) },
      `${esc(nm(v.sid))} is now ${esc(p.name)}'s nurse. They have a minute to accept.`, pdHints(v));
  }
  function pdPanel() {
    const v = S.pd; if (!v) return ''; const p = byId(v.pid); if (!p) return '';
    const x = '<button type="button" class="link" data-pd="cancel">Cancel</button>', pn = esc(p.name);
    const hold = v.bed && ownerOf(v.bed), hn = hold ? esc(first(hold)) : 'them', nn = p.nurse ? esc(first(p.nurse)) : 'their nurse', who = v.sid ? esc(first(v.sid)) : '';
    let h = '';
    if (v.step === 'holder') h = `<b>${hn} holds ${esc(v.bed)}</b><span>Hand ${pn} to ${hn}, or keep ${nn} as nurse?</span><div class="row-btns"><button type="button" class="btn small" data-pd="handto">Hand ${pn} to ${hn}</button><button type="button" class="btn small ghost" data-pd="keep">Keep ${nn} as nurse</button>${x}</div>`;
    else if (v.step === 'kids') h = `<b>${esc(roomWord(roomIdOf(v.bed)))} is for children</b><span>Send ${pn} (adult) anyway?</span><div class="row-btns"><button type="button" class="btn small" data-pd="anyway">Send anyway</button>${x}</div>`;
    else if (v.step === 'team') h = `<b>Not their team</b><span>${esc(v.msg || '')}</span><div class="row-btns"><button type="button" class="btn small" data-pd="override">Give anyway</button>${x}</div>`;
    else if (v.step === 'break') h = `<b>${who} is on a break</b><span>Make them the nurse anyway? Their break ends.</span><div class="row-btns"><button type="button" class="btn small" data-pd="anyway">Yes</button>${x}</div>`;
    else if (v.step === 'trauma') h = `<b>${who} is at the trauma call</b><span>Pull them off it?</span><div class="row-btns"><button type="button" class="btn small warn" data-pd="pull">Pull them off</button>${x}</div>`;
    else if (v.step === 'nurse') h = `<b>${who} onto ${pn}</b><span>${pn} is ${nn}'s patient.</span><div class="row-btns"><button type="button" class="btn small" data-pd="setnurse">Make ${who} the nurse</button><button type="button" class="btn small ghost" data-pd="help">Send ${who} to help</button>${x}</div>`;
    else if (v.step === 'confirm') h = `<b>Make ${who} ${pn}'s nurse?</b>${p.nurse ? `<span>${nn} is told.</span>` : ''}<div class="row-btns"><button type="button" class="btn small" data-pd="setnurse">Make ${who} the nurse</button>${x}</div>`;
    else if (v.step === 'pick') { const xs = D.STAFF.filter((y) => !y.you && y.id !== p.nurse && S.staffRole[y.id] === 'room');
      h = `<b>Change ${pn}'s nurse</b><span class="muted small">Now: ${nn}</span><div class="chips">${xs.map((y) => `<button type="button" class="chip" data-pd="picksid" data-pdsid="${y.id}">${face(y.id)} ${esc(first(y.id))} · ${mine(y.id).length} of ${D.LIMIT}</button>`).join('') || '<span class="muted small">Nobody else is on Room.</span>'}</div><div class="row-btns">${x}</div>`; }
    return h ? `<div class="move-ask sv-ask" role="dialog" aria-label="Patient">${h}</div>` : '';
  }
  const pdPop = () => { const v = S.pd; if (!v || isPhone()) return ''; const h = pdPanel(); if (!h) return '';
    const room = v.bed ? roomIdOf(v.bed) : roomIdOf((byId(v.pid) || {}).room || '') || '';
    return S.open && !v.bed ? '' : `<div class="sv-pop" data-room="${esc(room)}">${h}</div>`; };
  function pdClick(ds) {
    const v = S.pd; if (!v && ds.pd !== 'change') return;
    switch (ds.pd) {
      case 'cancel': S.pd = null; break;
      case 'handto': pdDrop({ ...v, handto: true }); break;
      case 'keep': pdDrop({ ...v, handto: false }); break;
      case 'anyway': if (v.sid) setNurse({ ...v, anyway: true }); else pdDrop({ ...v, anyway: true }); break;
      case 'pull': setNurse({ ...v, pull: true }); break;
      case 'override': pdDrop({ ...v, override: true }); break;
      case 'setnurse': setNurse(v); break;
      case 'help': { const p = byId(v.pid); S.pd = null; S.sv = { kind: 'help', sid: v.sid, room: roomIdOf(p.room), bed: p.room, pid: p.id }; svNext(); break; }
      case 'picksid': setNurse({ ...v, sid: ds.pdsid }); break;
      case 'change': S.pd = { pid: +ds.pdpid, step: 'pick' }; S.sv = null; S.bay = null; break;
      default: return;
    }
    render();
  }
  // the call followed its patient to another room (Q12): a short sound for the team and the Supervisor
  const W_MOVE = {};
  function callMoveWatch() { S.calls.forEach((c) => { const was = W_MOVE[c.id];
    if (was && c.room && was !== c.room && (S.role === 'super' || (S.myCall && S.myCall.id === c.id))) { tone('arrival'); toast(`Trauma call moved to ${esc(roomWord(c.room))}.`, 6000); }
    W_MOVE[c.id] = c.room; }); }

  // ---------- SUPERVISOR v2 (Alpha, 21 Nov 2026; Plans/CareBeyond/chart/supervisor-v2.md, Bravo's 0097) ----------
  // One bed per person (the Supervisor can give a second). Drag a face onto a bed or room: Room staff are placed (asked:
  // department clash, Move / Give this bed too, patients still there); admins and On call doctors are sent to VISIT with
  // a reason. Double-click a face on a room to take them off. The person moved gets an orange order card; a visitor gets
  // the same card with OK → Arrived → Done; a bed holder gets a partner request (Accept / No, 60 s). The hover cards and
  // the Admins on shift box are Delta's chart-hover.js, fed by CBHChart.person / admins (below). The server decides.
  const SV = { place: 'chart_person_place', off: 'chart_person_off', orderOk: 'chart_order_ok', orderSeen: 'chart_order_seen', visitSend: 'chart_visit_send',
    visitStep: 'chart_visit_step', visitRemove: 'chart_visit_remove', partner: 'chart_partner_answer', doctor: 'chart_doctor_send' };
  S.sInfo = {}; S.visits = []; S.order = null; S.myVisit = null; S.partner = null; S.partnerWait = null; S.sv = null; S.adminIds = []; S.orderSeen = new Set();
  const VREASON = { help: ['Help with patient', 'Help'], complaint: ['Patient complaint', 'Complaint'], check_staff: ['Check on staff', 'Staff check'],
    second_opinion: ['Second opinion', '2nd opinion'], medical: ['Medical request', 'Medical'], custom: ['Message', 'Visit'] };
  const vWords = (v) => (v.reason === 'custom' ? v.note || 'Visit' : (VREASON[v.reason] || ['Visit'])[0]);
  function svIngest(s) {
    const me = s.me || {};
    S.sInfo = {};
    (s.staff || []).forEach((x) => { const sid = sidOf(x.discord_id); S.sInfo[sid] = { avatar: x.avatar_url || '', rank: x.rank || '', admin: !!x.admin, since: x.shift_started_at || null }; });
    // admins, execs and Directors on shift (some have no Chart role, so they're only here): they can be sent to visit
    // someone on the Chart keeps their Chart department (staff[].department); only role-less admins take their shift's (Delta, 0.47.0)
    S.adminIds = (s.admins || []).map((x) => { const sid = person(x.discord_id, x.name, S.sInfo[sidOf(x.discord_id)] ? null : x.shift_department), o = S.sInfo[sid] || {};
      S.sInfo[sid] = Object.assign(o, { avatar: x.avatar_url || o.avatar || '', rank: x.rank || o.rank || '', admin: true, adminKind: x.admin_kind || 'admin', since: x.shift_started_at || o.since || null });
      if (sid !== 'me' && !S.staffRole[sid]) S.staffRole[sid] = x.role ? ROLE_IN[x.role] || 'off' : 'off';
      return sid; });
    S.sInfo.me = Object.assign(S.sInfo.me || {}, { avatar: me.avatar_url || (S.sInfo.me || {}).avatar || '', rank: me.rank || '', admin: !!me.admin, since: me.shift_started_at || null });
    S.visits = (s.visits || []).map((v) => { const sid = person(v.person, v.name); if (v.avatar_url && !(S.sInfo[sid] || {}).avatar) (S.sInfo[sid] = S.sInfo[sid] || {}).avatar = v.avatar_url;
      return { id: v.id, sid, room: String(v.room), reason: v.reason, note: v.note || '', state: v.state, at: v.sent_at, arrivedAt: v.arrived_at, by: v.by_name || '' }; });
    S.order = me.order || null; S.myVisit = me.visit || null;
    if (S.order && S.order.id !== S.orderGot) { S.orderGot = S.order.id; if (S.pick || S.pickSel || S.fp === 'pick') pickClose(supPutYou()); } S.partner = me.partner_ask || null; S.partnerWait = me.partner_wait || null;
  }
  const info = (sid) => S.sInfo[sid] || {};
  const visitOf = (sid) => S.visits.find((v) => v.sid === sid);
  const canVisit = (sid) => !!info(sid).admin || S.staffRole[sid] === 'oncall';
  const avatarSrc = (sid, size) => { const a = info(sid).avatar; return a ? a.replace(/\?size=\d+$/, '') + (/cdn\.discordapp\.com/.test(a) ? `?size=${size || 64}` : '') : ''; };
  const isAdminOnly = (sid) => S.adminIds.includes(sid) && (!S.staffRole[sid] || S.staffRole[sid] === 'off');   // shown only in Delta's Admins box

  // ----- the asks (small popovers by the room; a sheet on phones) -----
  const bedFree = (b) => !ownerOf(b) && !bedUsable(b);
  const roomDeptClash = (sid, room) => { const d = S.roomDept[room]; return d && d !== 'Any' && d !== 'Paediatric' && staffDept(sid) && d !== staffDept(sid) && !(S.roomCfg[room] || {}).kids ? d : ''; };
  const ptsLeft = (sid, keep) => mine(sid).filter((p) => p.room && p.room !== keep && bedsOf(sid).includes(p.room));
  // A face dropped on a bed or a room (desktop drag, or the face sheet's Move to / Send to visit).
  // Every drop case (supervisor-v2.md §7, the user, 21 Nov 2026). A face onto a bed or a room:
  //   closed room → refused · a room with a Trauma call → added to the call · on a break / at a trauma call → asked first
  //   Room nurse: free bed → takes it · waiting patient, no nurse → takes the bed AND the patient · patient with a nurse →
  //   sent to help (no picker) · bed held by someone, no patient → Share the room / Give this bed to them
  //   On call doctor onto a patient → an accepted doctor request · admins (and doctors onto an empty bed) → a visit with a reason
  const onBreakNow = (sid) => S.staffStatus[sid] === 'break' || S.staffRole[sid] === 'break';
  const atTrauma = (sid) => { const t = S.staffCall[sid]; return !!(t && t.state !== 'declined' && callById(t.id)); };
  const extra = (v) => ({ ...(v.force ? { p_anyway: true } : {}), ...(v.pull ? { p_pull: true } : {}) });   // only sent when used
  // the server's refusals reopen the matching ask (0099)
  const svHints = (v) => ({ dept_clash: () => { S.sv = { ...v, deptOk: false, step: 'clash' }; }, has_patients: () => { S.sv = { ...v, handTo: undefined, step: 'pts' }; },
    on_break: () => { S.sv = { ...v, force: false, step: 'break' }; }, on_trauma: () => { S.sv = { ...v, pull: false, step: 'trauma' }; },
    not_their_team: (e) => { S.sv = { ...v, step: 'team', teamMsg: e.message }; },
    held: () => { S.sv = { ...v, kind: 'held', holder: ownerOf(v.bed) || v.holder, step: 'held' }; },
    has_nurse: () => { S.sv = { ...v, kind: 'help' }; svNext(); render(); } });
  function svDrop(sid, room, bed) {
    if (sid === 'me') { toast('Pick your own bed from Pick your room.'); return; }
    const who = esc(first(sid)), rc = S.roomCfg[room] || {};
    if (rc.closed) { toast(`${esc(roomWord(room))} is closed${rc.why ? `: ${esc(rc.why)}` : ''}.`); return; }
    if (S.calls.some((x) => x.room === room)) { tcDrop(sid, room); return; }   // the phone's Move to / Send to visit lands here too
    const role = S.staffRole[sid] === 'break' ? 'room' : S.staffRole[sid];
    const usable = D.BEDS.filter((x) => roomIdOf(x) === room && !bedUsable(x)), pt = (x) => roomsInUse()[x];
    const b = bed && roomIdOf(bed) === room ? bed
      : usable.find((x) => pt(x) && !pt(x).nurse) || usable.find((x) => !ownerOf(x) && !pt(x)) || usable.find((x) => pt(x)) || usable.find((x) => ownerOf(x) && ownerOf(x) !== sid) || null;
    const p = b && pt(b);
    // dropped on a room where they already hold a bed: only a waiting patient there is news; otherwise nothing to do
    if (!bed && role === 'room' && !(p && !p.nurse) && usable.some((x) => ownerOf(x) === sid)) { toast(`${who} is already in ${esc(roomWord(room))}.`); return; }
    let base = { sid, room, bed: b, pid: p ? p.id : null };
    if (role === 'room') {
      if (!b) { toast(`Every bed in ${esc(roomWord(room))} is closed or off.`); return; }
      const no = bedUsable(b); if (no) { toast(`${esc(no)}.`); return; }
      if (p && p.nurse === sid) { toast(`${who} already has ${esc(p.name)}.`); return; }
      if (p && p.nurse) { S.sv = null; S.pd = { pid: p.id, sid, bed: b, step: 'nurse' }; return; }   // Q13: make them the nurse, or send them to help
      else if (ownerOf(b) === sid && !p) { toast(`${who} already has ${esc(b)}.`); return; }
      else if (ownerOf(b) && ownerOf(b) !== sid && !p) base = { ...base, kind: 'held', holder: ownerOf(b) };
      else if (ownerOf(b) === sid) base = { ...base, kind: 'place', patient: p.name, mode: 'add', deptOk: true, handTo: undefined };   // their own bed: just take the patient waiting in it (Delta, A5)
      else base = { ...base, kind: 'place', patient: p && !p.nurse ? p.name : null, mode: bedsOf(sid).length ? null : 'move', deptOk: !roomDeptClash(sid, room), handTo: undefined };
    } else if (role === 'oncall' && p) base = { ...base, kind: 'doctor' };
    else if (canVisit(sid)) base = { ...base, kind: 'visit', reason: null, note: '' };
    else { toast(`${who} is on ${esc(roleWord(sid) || 'another role')}. Only Room staff hold beds; admins and On call doctors can be sent to visit.`); return; }
    S.sv = base; svNext();
  }
  // the next question, or send it
  function svNext() {
    const v = S.sv; if (!v) return;
    if (['place', 'held', 'help', 'doctor', 'visit'].includes(v.kind)) {
      if (onBreakNow(v.sid) && !v.force) { v.step = 'break'; return; }
      if (atTrauma(v.sid) && !v.pull) { v.step = 'trauma'; return; }
    }
    if (v.kind === 'held') { v.step = 'held'; return; }   // Share the room / Give this bed to them
    if (v.kind === 'visit') { v.step = 'visit'; return; }
    if (v.kind === 'help') { S.sv = null;
      call(SV.visitSend, { p_person: idOf(v.sid), p_room: v.room, p_reason: 'help', p_note: null, ...(v.pid ? { p_case: v.pid } : {}), ...extra(v) }, `${esc(nm(v.sid))} sent to help in ${esc(roomWord(v.room))}.`, svHints(v)); return; }
    if (v.kind === 'doctor') { S.sv = null; const p = byId(v.pid);
      call(SV.doctor, { p_person: idOf(v.sid), p_case: v.pid, ...extra(v) }, `${esc(nm(v.sid))} is the doctor for ${esc(p ? p.name : 'the patient')}. They've been told.`, svHints(v)); return; }
    if (v.kind === 'place') {
      if (!v.deptOk) { v.step = 'clash'; return; }
      if (!v.mode) { v.step = 'how'; return; }
      if (v.mode === 'move' && v.handTo === undefined && ptsLeft(v.sid, v.bed).length) { v.step = 'pts'; return; }
      S.sv = null;
      call(SV.place, { p_person: idOf(v.sid), p_bed: bedId(v.bed), p_mode: v.mode, p_hand_to: v.handTo ? idOf(v.handTo) : null, p_move_anyway: !!v.anyway, p_override_dept: !!v.override,
        ...(v.share ? { p_share: true } : {}), ...(v.swap ? { p_swap: true } : {}), ...extra(v) },
        (r) => (r.patient_waiting ? `${esc(nm(v.sid))} has ${esc(v.share ? 'a bed in ' + roomWord(v.room) : v.bed)}. ${esc(r.reason || 'The patient isn’t ready to be given out yet.')}`
          : r.patient || v.patient ? `${esc(nm(v.sid))} now has ${esc(BED_LABEL[r.bed] || r.bed || v.bed)} and ${esc(r.patient || v.patient)}. They've been told.`
          : `${esc(nm(v.sid))} ${v.share ? `shares ${esc(roomWord(v.room))} (${esc(BED_LABEL[r.bed] || r.bed || 'the other bed')})` : v.mode === 'add' ? 'also has ' + esc(v.bed) : 'is now in ' + esc(v.bed)}. They've been told.`), svHints(v));
      return; }
    if (v.kind === 'off') {
      if (!v.sure) { v.step = 'sure'; return; }
      if (v.handTo === undefined && ptsLeft(v.sid, null).some((p) => v.beds.includes(p.room))) { v.step = 'pts'; return; }
      S.sv = null;
      call(SV.off, { p_person: idOf(v.sid), p_bed: v.beds.length === 1 ? bedId(v.beds[0]) : null, p_hand_to: v.handTo ? idOf(v.handTo) : null, p_move_anyway: !!v.anyway },
        `${esc(nm(v.sid))} is off ${esc(v.beds.join(' and '))}.`, { has_patients: () => { S.sv = { ...v, handTo: undefined, step: 'pts' }; } });
    }
  }
  const handToChips = (v) => { const xs = D.STAFF.filter((x) => !x.you && x.id !== v.sid && S.staffRole[x.id] === 'room');
    return `<div class="chips">${xs.map((x) => `<button type="button" class="chip" data-sv="handto" data-svsid="${x.id}">${face(x.id)} ${esc(first(x.id))} · ${mine(x.id).length} of ${D.LIMIT}</button>`).join('') || '<span class="muted small">Nobody else is on Room.</span>'}</div>`; };
  function svPanel() {
    const v = S.sv; if (!v) return ''; const who = esc(first(v.sid)), x = '<button type="button" class="link" data-sv="cancel">Cancel</button>';
    let h = '';
    if (v.step === 'break') h = `<b>${who} is on a break</b><span>Send them anyway? Their break ends.</span><div class="row-btns"><button type="button" class="btn small" data-sv="force">Send anyway</button>${x}</div>`;
    else if (v.step === 'trauma') h = `<b>${who} is at the trauma call</b><span>Pull them off it?</span><div class="row-btns"><button type="button" class="btn small warn" data-sv="pull">Pull them off</button>${x}</div>`;
    else if (v.step === 'team') h = `<b>Not ${who}'s team</b><span>${esc(v.teamMsg || 'The patient needs another team.')}</span><div class="row-btns"><button type="button" class="btn small" data-sv="team">Give anyway</button>${x}</div>`;
    else if (v.step === 'held') { const other = D.BEDS.find((y) => roomIdOf(y) === v.room && y !== v.bed && !ownerOf(y) && !bedUsable(y)), hn = esc(first(v.holder)), wp = roomsInUse()[v.bed];
      h = `<b>${esc(v.bed)} is ${hn}'s</b><span>${wp && !wp.nurse ? `${esc(wp.name)} is waiting there with no nurse: giving the bed gives ${esc(wp.name)} too.` : 'No patient in it.'}</span>
        <div class="row-btns"><button type="button" class="btn small" data-sv="share"${other ? '' : ` disabled title="No other free bed in ${esc(roomWord(v.room))}"`}>Share the room with ${hn}</button><button type="button" class="btn small ghost" data-sv="swap">Give this bed to ${who}</button>${x}</div>
        ${other ? '' : `<small class="muted">No other free bed in ${esc(roomWord(v.room))} to share.</small>`}`; }
    else if (v.kind === 'place' && v.step === 'clash') { const d = roomDeptClash(v.sid, v.room) || S.roomDept[v.room];
      h = `<b>${esc(roomWord(v.room))} is ${esc(d)}</b><span>Send ${who} (${esc(staffDept(v.sid))}) anyway?</span>
        <div class="row-btns"><button type="button" class="btn small" data-sv="anyway">Send anyway</button><button type="button" class="btn small ghost" data-sv="roomdept">Change room to ${esc(staffDept(v.sid))}</button>${x}</div>`; }
    else if (v.kind === 'place' && v.step === 'how') {
      h = `<b>${who} has ${esc(bedsOf(v.sid).join(' and '))}</b><span>And ${esc(v.bed)}?</span>
        <div class="row-btns"><button type="button" class="btn small" data-sv="move">Move ${who} here</button><button type="button" class="btn small ghost" data-sv="add">Give ${who} this bed too</button>${x}</div>`; }
    else if (v.step === 'pts') { const ps = v.kind === 'off' ? ptsLeft(v.sid, null).filter((p) => v.beds.includes(p.room)) : ptsLeft(v.sid, v.bed);
      h = `<b>${who} has ${ps.length > 1 ? `${ps.length} patients` : 'a patient'} in ${esc([...new Set(ps.map((p) => p.room))].join(' and ') || 'their bed')}</b>${ps.length ? `<span>${esc(ps.map((p) => p.name).join(', '))}</span>` : ''}
        ${v.handPick ? `<span class="muted small">Hand the bed and patients to:</span>${handToChips(v)}` : ''}
        <div class="row-btns"><button type="button" class="btn small" data-sv="anyway">${v.kind === 'off' ? 'Take off anyway' : 'Move anyway'}</button>${v.handPick ? '' : '<button type="button" class="btn small ghost" data-sv="handpick">Hand them to…</button>'}${x}</div>
        <small class="muted">Anyway: they go back to Up next, still in their bed.</small>`; }
    else if (v.kind === 'off' && v.step === 'sure') {
      h = `<b>Take ${who} off ${esc(v.beds.join(' and '))}?</b><div class="row-btns"><button type="button" class="btn small warn" data-sv="offyes">Take off</button>${x}</div>`; }
    else if (v.kind === 'unvisit') {
      h = `<b>End ${who}'s visit to ${esc(roomWord(v.room))}?</b><div class="row-btns"><button type="button" class="btn small warn" data-sv="unvisityes">End visit</button>${x}</div>`; }
    else if (v.kind === 'visit') {
      h = `<b>Send ${who} to visit ${esc(roomWord(v.room))}</b><span class="muted small">They don't take a bed. Why?</span>
        <div class="chips">${Object.entries(VREASON).filter(([k]) => k !== 'custom').map(([k, [l]]) => `<button type="button" class="chip${v.reason === k ? ' on' : ''}" aria-pressed="${v.reason === k}" data-sv="reason" data-svr="${k}">${l}</button>`).join('')}
          <button type="button" class="chip${v.reason === 'custom' ? ' on' : ''}" aria-pressed="${v.reason === 'custom'}" data-sv="reason" data-svr="custom">Message…</button></div>
        ${v.reason === 'custom' ? `<input id="sv-note" maxlength="120" placeholder="e.g. Talk to the family in 102" value="${esc(v.note)}" autocomplete="off">` : ''}
        <div class="row-btns"><button type="button" class="btn small" data-sv="visitgo"${v.reason && (v.reason !== 'custom' || v.note.trim()) ? '' : ' disabled'}>Send</button>${x}</div>`; }
    return h ? `<div class="move-ask sv-ask" role="dialog" aria-label="Supervisor">${h}</div>` : '';
  }
  // desktop: the ask sits beside the room it's about
  const svPop = () => { const v = S.sv; if (!v || isPhone()) return ''; const h = svPanel(); return h ? `<div class="sv-pop" data-room="${esc(v.room || '')}">${h}</div>` : ''; };
  function placeSvPop() { const pop = $('.sv-pop'), plan = $('.plan'); if (!pop || !plan) return; const a = $(`.fp-room[data-room="${CSS.escape(pop.dataset.room)}"]`); if (!a) return;
    const r = a.getBoundingClientRect(), pr = plan.getBoundingClientRect(), w = pop.offsetWidth, right = r.right - pr.left + 10;
    pop.style.left = Math.max(8, Math.min(right + w < plan.clientWidth ? right : r.left - pr.left - w - 10, plan.clientWidth - w - 8)) + 'px';
    pop.style.top = Math.max(8, Math.min(r.top - pr.top, plan.clientHeight - pop.offsetHeight - 8, innerHeight - pr.top - pop.offsetHeight - 12)) + 'px'; }   // stays on screen
  function svClick(ds) {
    const v = S.sv;
    switch (ds.sv) {
      case 'cancel': S.sv = null; break;
      case 'anyway': if (v.step === 'clash') { v.deptOk = true; v.override = true; } else { v.handTo = null; v.anyway = true; } svNext(); break;
      case 'roomdept': { v.deptOk = true; roomSet(v.room, { p_department: staffDept(v.sid) }).then((r) => { if (r && S.sv === v) { svNext(); render(); } }); break; }
      case 'move': v.mode = 'move'; svNext(); break;
      case 'add': v.mode = 'add'; svNext(); break;
      case 'handpick': v.handPick = true; break;
      case 'handto': v.handTo = ds.svsid; svNext(); break;
      case 'offyes': v.sure = true; svNext(); break;
      case 'unvisityes': S.sv = null; call(SV.visitRemove, { p_visit: v.id }, `${esc(nm(v.sid))}'s visit ended.`); break;
      case 'reason': v.reason = ds.svr; if (ds.svr === 'custom') setTimeout(() => { const i = $('#sv-note'); if (i) i.focus(); }, 0); break;
      case 'force': v.force = true; svNext(); break;
      case 'pull': v.pull = true; svNext(); break;
      case 'share': S.sv = { ...v, kind: 'place', share: true, step: null, mode: bedsOf(v.sid).length ? null : 'move', deptOk: !roomDeptClash(v.sid, v.room), handTo: undefined }; svNext(); break;
      case 'swap': S.sv = { ...v, kind: 'place', swap: true, step: null, mode: bedsOf(v.sid).length ? null : 'move', deptOk: !roomDeptClash(v.sid, v.room), handTo: undefined }; svNext(); break;
      case 'team': v.override = true; v.deptOk = true; v.step = null; svNext(); break;
      case 'visitgo': S.sv = null; call(SV.visitSend, { p_person: idOf(v.sid), p_room: v.room, p_reason: v.reason, p_note: v.reason === 'custom' ? v.note.trim() : null, ...extra(v) },
        `${esc(nm(v.sid))} sent to ${esc(roomWord(v.room))}: ${esc(vWords(v))}.`, svHints(v)); break;
      // the face sheet (phone and keyboard)
      case 'off': S.face = null; svOff(ds.svsid, ds.svroom || null); break;
      case 'unvisit': S.face = null; { const vi = visitOf(ds.svsid); if (vi) S.sv = { kind: 'unvisit', id: vi.id, sid: vi.sid, room: vi.room }; } break;
      // the person's own cards
      case 'orderok': { const o = S.order; S.order = null; svSilence(); if (S.role === 'room') { S.sec = 'myroom'; S.ph = [{ s: 'myroom' }]; } if (o) call(SV.orderOk, { p_order: o.id }); break; }
      case 'vstep': { const vi = S.myVisit; if (vi) { svSilence(); S.myVisit = ds.svstep === 'done' ? null : { ...vi, state: ds.svstep }; call(SV.visitStep, { p_visit: vi.id, p_step: ds.svstep }, ds.svstep === 'done' ? 'Visit done.' : ds.svstep === 'arrived' ? 'Marked as arrived.' : `On your way to ${esc(roomWord(String(vi.room)))}.`); } break; }
      case 'partner': { const pa = S.partner; S.partner = null; svSilence(); if (pa) call(SV.partner, { p_ask: pa.id, p_yes: ds.svyes === '1' }, (r) => (r.taken === false ? esc(r.reason || 'They can’t take it any more.') : ds.svyes === '1' ? `You're sharing ${esc(roomWord(String(pa.room)))} with ${esc((pa.from || {}).name || 'them')}.` : 'Said no. They’ll pick another bed.')); break; }
      default: return;
    }
    render();
  }
  // double-click a face on a room: take them off (owner) or end their visit (visitor)
  function svOff(sid, room) {
    const vi = visitOf(sid); if (vi && (!room || vi.room === room) && !bedsOf(sid).some((b) => roomIdOf(b) === room)) { S.sv = { kind: 'unvisit', id: vi.id, sid, room: vi.room }; return; }
    const beds = bedsOf(sid).filter((b) => !room || roomIdOf(b) === room); if (!beds.length) return;
    S.sv = { kind: 'off', sid, room: roomIdOf(beds[0]), beds, sure: false, handTo: undefined }; svNext();
  }
  // the face sheet's moves (phone, keyboard): Move to a free bed, Send to visit, Take off, End visit
  const svFaceActs = (sid) => { if (S.role !== 'super') return ''; const role = S.staffRole[sid], beds = bedsOf(sid), vi = visitOf(sid);
    const free = D.BEDS.filter((b) => bedFree(b));
    return `<div class="sv-acts">${role === 'room' ? `<select data-svmv="${sid}" aria-label="Move ${esc(first(sid))} to a bed"><option value="">${beds.length ? 'Move to a bed…' : 'Give a bed…'}</option>${free.map((b) => `<option value="${esc(b)}">${esc(b)}</option>`).join('')}</select>` : ''}
      ${canVisit(sid) ? `<select data-svvis="${sid}" aria-label="Send ${esc(first(sid))} to visit a room"><option value="">Send to visit…</option>${D.ROOMS.map((r) => `<option value="${r.id}">${esc(roomWord(r.id))}</option>`).join('')}</select>` : ''}
      ${beds.length ? `<button type="button" class="btn small ghost" data-sv="off" data-svsid="${sid}">Take off ${esc(beds.map(shortBed).join(' and '))}</button>` : ''}
      ${vi ? `<button type="button" class="btn small ghost" data-sv="unvisit" data-svsid="${sid}">End visit</button>` : ''}</div>`; };

  // ----- the orange card (orders and visits), the partner request and your own wait: the top of every Chart screen -----
  function svCards() {
    let h = '';
    const vi = S.myVisit;
    if (vi && vi.state !== 'sent') { const step = { on_way: ['arrived', 'Arrived'], arrived: ['done', 'Done'] }[vi.state] || ['done', 'Done'];
      h += `<div class="ord-card" role="${vi.state === 'sent' ? 'alert' : 'status'}"><span class="oc-ic" aria-hidden="true">${vi.state === 'arrived' ? '✓' : '→'}</span><div><b>${vi.state === 'arrived' ? 'Visiting' : 'Visit'} ${esc(roomWord(String(vi.room)))}: ${esc(vWords(vi))}</b><small>${vi.state === 'sent' ? 'From the supervisor. You don’t take a bed.' : vi.state === 'on_way' ? 'On your way' : 'Press Done when you’ve finished'}</small></div><button type="button" class="btn" data-sv="vstep" data-svstep="${step[0]}">${step[1]}</button></div>`; }
    const pa = S.partner;
    if (pa) h += `<div class="ord-card" role="alert"><span class="oc-ic" aria-hidden="true">+</span><div><b>${esc((pa.from || {}).name || 'Someone')} wants to partner with you in ${esc(roomWord(String(pa.room)))}</b><small>${pa.expires_at ? `<span class="cd" data-cd="${new Date(pa.expires_at).toISOString()}" data-secs="0">${mmss(new Date(pa.expires_at) - Date.now() - SKEW)}</span> to answer` : 'Answer within a minute'}</small></div><button type="button" class="btn" data-sv="partner" data-svyes="1">Accept</button><button type="button" class="btn ghost" data-sv="partner" data-svyes="0">No</button></div>`;
    const pw = S.partnerWait;
    if (pw) h += `<div class="ord-card wait" role="status"><span class="oc-ic" aria-hidden="true">…</span><div><b>Waiting for ${esc((pw.holder || {}).name || 'them')} to share ${esc(roomWord(String(pw.room)))}</b><small>${pw.expires_at ? `<span class="cd" data-cd="${new Date(pw.expires_at).toISOString()}" data-secs="0">${mmss(new Date(pw.expires_at) - Date.now() - SKEW)}</span> left` : 'Up to a minute'} · if they say no, pick another bed</small></div></div>`;
    return h;
  }
  // A supervisor order or a new visit: an orange full-screen takeover (the Trauma call's is red) until OK. The softer
  // "order" alarm repeats until the tab is seen.
  function svAlert() {
    const o = S.order, vi = S.myVisit && S.myVisit.state === 'sent' ? S.myVisit : null; if (!o && !vi) return '';
    let lab, big, line, btn;
    if (o) { const bed = o.bed ? BED_LABEL[o.bed] || o.bed_label || o.bed : null, room = o.room ? String(o.room) : bed ? roomIdOf(bed) : null, d = bed && D.roomOfBed(bed), by = o.by_name || 'The supervisor';
      const where = `${room ? roomWord(room) : 'Your beds'}${bed && d && d.beds > 1 ? ` · ${unitOf(room)} ${bed.slice(-1)}` : ''}`;
      lab = 'Supervisor order'; btn = '<button type="button" class="btn big tc-yes" data-sv="orderok">OK</button>';
      if (o.kind === 'off') { big = `Off ${where}`; line = `${by} took you off ${bed && d && d.beds > 1 ? 'this bed' : room ? 'this room' : 'your beds'}.`; }
      else if (o.kind === 'handover') { big = where; line = `${by} handed you this bed and its patients.`; }
      else if (o.kind === 'add') { big = where; line = `${by} gave you this bed as well.`; }
      else if (o.kind === 'patient') { big = where; line = `${o.patient || 'Your patient'} is waiting for you.`; }
      else if (o.kind === 'request') { big = where; line = `${by} sent you as the doctor for ${String(o.patient || 'the patient').replace(/\.$/, '')}.`; }
      else { big = where; line = `${by} moved you here.`; } }
    else { lab = 'Visit'; big = roomWord(String(vi.room)); line = vWords(vi); btn = '<button type="button" class="btn big tc-yes" data-sv="vstep" data-svstep="on_way">OK</button>'; }
    return `<div class="tc-alert ord-alert" role="alertdialog" aria-modal="true" aria-labelledby="ord-al-h" aria-describedby="ord-al-d"><div class="tc-al-in">
      <span class="tc-al-l">${esc(lab)}</span><h2 id="ord-al-h">${esc(big)}</h2><p class="tc-al-what" id="ord-al-d">${esc(line)}</p>
      ${vi && !o ? `<p class="tc-al-sub">From ${esc(vi.by || 'the supervisor')}. You don't take a bed.</p>` : ''}<div class="tc-al-btns one">${btn}</div></div></div>`;
  }
  // admins with no Chart role still get their visit (the steps after OK), above "What are you doing this session?"
  const svOffRole = () => (S.onShift && SNAP && (S.myVisit || S.order || S.partner) ? `<div class="tc-bars off-role">${svCards()}</div>` : '');
  const W_SV = { ready: false, keys: new Set() };
  const W_FOLLOW = {};   // what I'm on my way to help with -> the room it was in
  function followWatch() {
    const now = {};
    if (S.myVisit && S.myVisit.state !== 'done') now['v' + S.myVisit.id] = { room: String(S.myVisit.room), what: null };
    S.reqs.filter((r) => isOpenReq(r) && r.acceptedBy === 'me').forEach((r) => { const p = byId(r.pid); if (p && p.room) now['r' + r.id] = { room: roomIdOf(p.room), what: p.name, bed: p.room }; });
    Object.entries(now).forEach(([k, x]) => { const was = W_FOLLOW[k];
      if (was && was.room !== x.room) { tone('arrival'); toast(x.what ? `${esc(x.what)} moved to ${esc(roomWord(x.room))}${x.bed && D.roomOfBed(x.bed) && D.roomOfBed(x.bed).beds > 1 ? ` (${esc(x.bed)})` : ''}. Go there instead.` : `Your visit moved to ${esc(roomWord(x.room))}. Go there instead.`, 7000); } });
    Object.keys(W_FOLLOW).forEach((k) => delete W_FOLLOW[k]); Object.assign(W_FOLLOW, now);
  }
  function svWatch() {
    followWatch();
    if (S.order && S.order.state !== 'seen' && looking() && !S.orderSeen.has(S.order.id)) { S.orderSeen.add(S.order.id); rpc(SV.orderSeen, { p_order: S.order.id }).catch(() => {}); }
    const now = new Set([S.order && S.order.state !== 'seen' ? 'o' + S.order.id : '', S.myVisit && S.myVisit.state === 'sent' ? 'v' + S.myVisit.id : '', S.partner ? 'p' + S.partner.id : ''].filter(Boolean));
    if (W_SV.ready) [...now].filter((k) => !W_SV.keys.has(k)).forEach((k) => {
      if (k[0] === 'o') alertMe('order', 'Supervisor order', `Go to ${roomWord(String(S.order.room))}`);
      else if (k[0] === 'v') alertMe('order', 'Visit', `${roomWord(String(S.myVisit.room))}: ${vWords(S.myVisit)}`);
      else alertMe('req', 'Partner request', `${(S.partner.from || {}).name || 'Someone'} · ${roomWord(String(S.partner.room))}`); });
    Object.assign(W_SV, { ready: true, keys: now });
  }
  const svSilence = () => { [...pending].forEach(([k, x]) => { if (x.kind === 'order') pending.delete(k); }); unflash(); };

  // ----- the room: visitor faces and one short reason tag -----
  const svVisitors = (room, mode) => (mode === 'pick' ? '' : S.visits.filter((v) => v.room === room).map((v) => face(v.sid, { cls: `vis ${v.state === 'arrived' ? 'here' : 'going'}`, drag: mode === 'super', room })).join(''));
  const svTag = (room, mode) => { const vs = S.visits.filter((v) => v.room === room); if (!vs.length || mode === 'pick') return '';
    const v = vs[0]; return `<span class="vis-tag" title="${esc(vs.map((y) => `${nm(y.sid)}: ${vWords(y)}`).join(' · '))}">${esc(VREASON[v.reason] ? VREASON[v.reason][1] : 'Visit')}${vs.length > 1 ? ` +${vs.length - 1}` : ''}</span>`; };

  // ----- for Delta's hover cards and Admins box (chart-hover.js) -----
  function personData(id) {
    const sid = id === 'me' || String(id) === String(ME_ID) ? 'me' : String(id), x = staff(sid); if (!x) return null;
    const i = info(sid), role = sid === 'me' ? S.role : S.staffRole[sid] || null, vi = visitOf(sid), ps = sid === 'me' ? ['', 'ok'] : personStatus(sid);
    return { sid, discord_id: idOf(sid), you: sid === 'me', name: x.name, avatar_url: avatarSrc(sid, 128) || null, rank: i.rank || '', department: staffDept(sid) || '', colour: deptColour(staffDept(sid)),
      role, role_name: roleWord(sid) || (i.admin ? 'Admin on shift' : ''), beds: bedsOf(sid), where: bedsOf(sid).length ? bedsOf(sid).join(', ') : null, patients: mine(sid).length, status: ps[0], tone: ps[1],
      visit: vi ? { room: vi.room, room_name: roomWord(vi.room), reason: vi.reason, note: vi.note, reason_words: vWords(vi), state: vi.state } : null,
      admin: !!i.admin, admin_kind: i.adminKind || (i.admin ? 'admin' : null), shift_started_at: i.since || null };
  }
  const admBox = () => { try { return window.CBHChart && typeof window.CBHChart.renderAdmins === 'function' ? window.CBHChart.renderAdmins() || '' : ''; } catch (e) { console.error('CBH Chart admins box:', e); return ''; } };

  // ---------- delete a chart made by mistake (delete-chart.md; Bravo's 0104) ----------
  // A quiet link at the end of the record: the Supervisor and execs any time (with a short reason); the person who made it
  // while it's fresh (the server says why not). A confirm, then a 10 s "Undo" for the person who deleted it.
  S.voidFor = null;
  const voidCan = (p) => { const r = RECS[p.id], can = (r && r.can) || {}, boss = S.role === 'super' || !!window.execReal;
    if (can.delete !== undefined) return { show: !!can.delete || !!can.delete_why || boss, ok: !!can.delete, why: can.delete_why || '', reason: can.delete_reason_needed != null ? !!can.delete_reason_needed : boss };
    return { show: boss, ok: boss, why: '', reason: boss }; };
  function voidBlock(p) {
    const v = voidCan(p); if (!v.show) return '';
    if (S.voidFor !== p.id) return `<div class="void-row"><button type="button" class="link void-link" data-void="${p.id}"${v.ok ? '' : ' disabled'}>Delete chart</button>${!v.ok && v.why ? `<small class="muted">${esc(v.why)}</small>` : ''}</div>`;
    return `<div class="void-row"><div class="move-ask void-ask" role="alertdialog" aria-label="Delete chart"><b>Delete ${esc(p.name)}'s chart?</b><span>It comes off the Chart for everyone. A record stays in the log.</span>
      ${v.reason ? `<input id="void-why" maxlength="120" placeholder="Why? e.g. checked in twice by mistake" autocomplete="off">` : ''}
      <div class="row-btns"><button type="button" class="btn small warn" data-voidgo="${p.id}">Delete chart</button><button type="button" class="link" data-a="voidx">Cancel</button></div></div></div>`;
  }
  function voidGo(p) {
    const v = voidCan(p), why = (($('#void-why') || {}).value || '').trim();
    if (v.reason && why.length < 3) { toast('Say why in a few words (at least 3 letters).'); const i = $('#void-why'); if (i) i.focus(); return; }
    const name = p.name, id = p.id; S.voidFor = null;
    call('chart_case_void', { p_case: id, p_reason: why || null })
      .then((r) => { if (!r) return; if (S.open === id) S.open = null; if (isPhone() && (top() || {}).id === id) S.ph = [S.ph[0]]; toast(`${esc(name)}'s chart deleted · <button type="button" class="toast-undo" data-unvoid="${id}">Undo</button>`, 10000); render(); });
  }

  // ---------- render (keeps every scroll area and the focus) ----------
  const app = document.createElement('div'); app.className = 'chx'; app.id = 'chx';
  if (POP) document.body.classList.add('cbh-pop');
  wireFpz();
  const AREAS = ['.pane-sec', '.pp-screen', '.ph-screen'];
  const areaKey = (sel) => (sel === '.pane-work' ? `${S.open}|${S.tab}` : sel === '.pane-sec' ? S.sec + S.deskTab : sel === '.pp-screen' ? 'pp' : sel === 'page' || sel === '.ph-screen' ? (isPhone() ? JSON.stringify(top()) : 'c') : 'same');
  const sig = (el) => { if (!el || el === document.body) return null; if (el.id) return '#' + CSS.escape(el.id);
    const a = [...el.attributes].filter((x) => x.name.startsWith('data-') && x.name !== 'data-since').map((x) => `[${x.name}="${CSS.escape(x.value)}"]`).join('');
    return a ? el.tagName.toLowerCase() + a : null; };
  // On phones .ph-screen is what scrolls, so a redraw keeps that element and swaps what's in and around it: replacing it
  // would stop a scroll halfway (the Chart can redraw every 3 s).
  function drawView(html) {
    const v = $('#chx-view'), old = v.querySelector(':scope > .phone-ui > .ph-screen'), t = document.createElement('div');
    if (old) t.innerHTML = html;
    const nw = old && t.querySelector(':scope > .phone-ui > .ph-screen');
    if (!nw) { v.innerHTML = html; return; }
    const around = (o, n) => { const box = o.parentNode; [...box.childNodes].forEach((x) => { if (x !== o) x.remove(); });
      while (n.previousSibling) box.prepend(n.previousSibling); while (n.nextSibling) box.append(n.nextSibling); o.className = n.className; };
    around(old.parentNode, nw.parentNode); around(old, nw); old.replaceChildren(...nw.childNodes);
  }
  function render() {
    drawnWithData = !!SNAP;
    const se = document.scrollingElement;
    const K0 = render.keys || {}, before = { page: [se.scrollTop, K0.page], ...Object.fromEntries(AREAS.map((sel) => { const e = $(sel); return [sel, e ? [e.scrollTop, K0[sel]] : null]; })) };
    const focusSig = sig(document.activeElement), keep = document.activeElement && document.activeElement.id;
    const fw0 = $('.plan .floor-wrap'), fwS = fw0 ? [fw0.scrollLeft, fw0.scrollTop] : null;
    // The page redraws into #view; the record drawer lives in #dhost and STAYS mounted (owner, 19 Nov 2026: no flash on
    // every click). It slides in only when a different patient opens; otherwise only its content is swapped, and only
    // when something in it actually changed (ticking timers don't count), keeping its scroll and focus.
    if (!$('#chx-view')) app.innerHTML = '<div id="chx-view"></div><div id="chx-dhost"></div><div class="cx-toast" id="chx-toast" role="status" hidden></div>';
    drawView(isPhone() ? phone() : computer());
    // Supervisors on the floor plan: the record docks beside the plan and shrinks it, so the beds stay in view (audit #6).
    const dock = !isPhone() && S.role === 'super' && S.sec === 'plan' && !!S.open;
    $('#chx-view').classList.toggle('docked-view', dock); $('#chx-dhost').classList.toggle('docked', dock); document.body.classList.toggle('phone', isPhone());
    drawer();
    app.classList.toggle('is-phone', isPhone()); document.body.classList.toggle('fp-open', !!S.fp);
    if (!POP) alertWatch();   // a pop-out window stays quiet: the main window sounds the alerts
    AREAS.forEach((sel) => { const e = $(sel), b = before[sel]; if (e) e.scrollTop = b && b[1] === areaKey(sel) ? b[0] : 0; });
    se.scrollTop = before.page[1] === areaKey('page') ? before.page[0] : 0;
    render.keys = { page: areaKey('page'), ...Object.fromEntries(AREAS.map((sel) => [sel, areaKey(sel)])) };
    if (!isPhone()) { sizeBoard(); placePop(); placeSvPop(); }
    if (S.fp) { sizeFp(); requestAnimationFrame(sizeFp); }
    if ($('.fpz')) fpzApply();
    // a scrolling tab row (phones) keeps the chosen view tab in sight
    document.querySelectorAll('.chx .zn-tabs').forEach((zt) => { const t = zt.querySelector('[aria-selected="true"]'); if (t && zt.scrollWidth > zt.clientWidth) zt.scrollLeft = t.offsetLeft - (zt.clientWidth - t.offsetWidth) / 2; });
    const fw1 = $('.plan .floor-wrap'); if (window.CBHZoom && fw1) { try { window.CBHZoom.attach(fw1); } catch (e) { console.error('CBH Chart zoom:', e); } }   // Delta's zoom (chart-zoom.js), before the scroll comes back
    if (fw1 && fwS) { fw1.scrollLeft = fwS[0]; fw1.scrollTop = fwS[1]; }
    tcFocus();
    try { const el = keep ? document.getElementById(keep) : focusSig && app.querySelector(focusSig); if (el) { el.focus({ preventScroll: true }); if (keep && el.setSelectionRange && el.type === 'text') el.setSelectionRange(el.value.length, el.value.length); } } catch { /* fine */ }
  }
  function placePop() { placeRoomPop(); const pop = $('.popover'), plan = $('.plan'); if (!pop || !plan) return;
    const a = $(`.staff-drop[data-sid="${CSS.escape(pop.dataset.anchor)}"]`); if (!a) return;
    const r = a.getBoundingClientRect(), pr = plan.getBoundingClientRect(), w = pop.offsetWidth;
    pop.style.left = Math.max(8, r.left - pr.left - w - 10) + 'px'; pop.style.top = Math.max(8, Math.min(r.top - pr.top, plan.clientHeight - pop.offsetHeight - 8)) + 'px'; }
  function placeRoomPop() { const pop = $('.room-pop'), plan = $('.plan'); if (!pop || !plan) return; const a = $(`.fp-room[data-room="${CSS.escape(pop.dataset.room)}"]`); if (!a) return;
    const r = a.getBoundingClientRect(), pr = plan.getBoundingClientRect(), w = pop.offsetWidth, right = r.right - pr.left + 10;
    pop.style.left = (right + w < plan.clientWidth ? right : Math.max(8, r.left - pr.left - w - 10)) + 'px'; pop.style.top = Math.max(8, Math.min(r.top - pr.top, plan.clientHeight - pop.offsetHeight - 8)) + 'px'; }
  function drawer() {
    const dh = $('#chx-dhost'), p = !isPhone() && S.role && S.open && byId(S.open);
    if (!p) { if (dh.dataset.pid) { dh.innerHTML = ''; dh.dataset.pid = ''; dh._sig = ''; } return; }
    const html = recordPane(p), sig = html.replace(/<span class="cd"[^>]*>[^<]*<\/span>/g, '');
    if (dh.dataset.pid !== String(p.id)) {
      dh.innerHTML = `<button type="button" class="drawer-bg" data-a="closerec" aria-label="Close the record" tabindex="-1"></button><aside class="drawer" role="dialog" aria-label="Patient record">${html}</aside>`;
      dh.dataset.pid = p.id; dh.dataset.tab = S.tab; dh._sig = sig; return; }
    if (dh._sig === sig) return;
    const d = dh.querySelector('.drawer'), top = d.scrollTop; d.innerHTML = html; dh._sig = sig;
    if (dh.dataset.tab !== S.tab) { d.scrollTop = 0; dh.dataset.tab = S.tab; } else d.scrollTop = top;
  }
  function sizeBoard() { const b = $('#board'); if (!b) return; const w = b.clientWidth; b.dataset.size = w >= 860 ? 'xl' : w >= 680 ? 'l' : w >= 520 ? 'm' : w >= 380 ? 's' : 'xs'; }
  function wireDivider() {
    const dv = $('#divider'), split = $('#split'); if (!dv) return;
    const clamp = (px) => Math.max(360, Math.min(split.clientWidth - 200, px));
    const set = (px) => { S.right = clamp(px); split.style.setProperty('--right', S.right + 'px'); dv.setAttribute('aria-valuenow', S.right); sizeBoard(); };
    dv.onpointerdown = (e) => { e.preventDefault(); dv.setPointerCapture(e.pointerId); document.body.classList.add('dragging'); const r = split.getBoundingClientRect();
      dv.onpointermove = (ev) => set(r.right - ev.clientX); dv.onpointerup = () => { dv.onpointermove = null; document.body.classList.remove('dragging'); save('right', S.right); }; };
    dv.onkeydown = (e) => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { e.preventDefault(); set((S.right || split.clientWidth / 2) + (e.key === 'ArrowLeft' ? 40 : -40)); save('right', S.right); } };
    dv.ondblclick = () => { set(split.clientWidth / 2); save('right', S.right); };
    if (S.right) set(S.right);
  }

  // ---------- events ----------
  app.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'd-name') { S.draft.name = t.value; const b = app.querySelector('[data-a="add"], [data-needname]'); if (b) b.disabled = !(t.value.trim() && (b.dataset.needname !== undefined || S.draft.urgency)); }
    else if (t.id === 'd-roblox') S.draft.roblox = t.value;
    else if (t.id === 'd-age') S.draft.age = t.value;
    else if (t.id === 'd-care') S.draft.care = t.value;
    else if (t.id === 'sv-note' && S.sv) { S.sv.note = t.value; const b = app.querySelector('[data-sv="visitgo"]'); if (b) b.disabled = !t.value.trim(); }
    else if (t.id === 'npc-name') S.npc.name = t.value;
    else if (/^i-(name|age|what|hr|bp)$/.test(t.id)) { const k = t.id.slice(2); S.inc[k] = t.value; if (k === 'name') { const b = app.querySelector('[data-a="incgo"]'); if (b) b.disabled = !(t.value.trim() && S.inc.urgency); } }
    else if (t.id === 'pd-name') { S.pdraft.name = t.value; const b = app.querySelector('[data-a="pdgo"]'); if (b) b.disabled = !(t.value.trim() && S.pdraft.said); }
    else if (t.id === 'p-notes') { const p = byId(S.open); if (p) p.notes = t.value; }
    else if (/^lv-(follow|admit|left)$/.test(t.id)) { S.lv[t.id.slice(3)] = t.value; render(); }
    else if (/^dth-(time|note)$/.test(t.id)) { S.dth[t.id.slice(4)] = t.value; const b = $('[data-a="deathgo"]'); if (b) b.disabled = !(S.dth.note || '').trim(); }
    else if (/^rqf-\d+$/.test(t.id)) S.rqf[t.id.slice(4)] = t.value;
    else if (t.dataset.vol !== undefined) { A.vol = +t.value; saveA(); clearTimeout(t._v); t._v = setTimeout(() => { arm(); const was = A.on; A.on = true; tone('patient'); A.on = was; }, 150); }
    else if (t.dataset.fb) { (S.fb || (S.fb = {}))[t.dataset.fb] = t.value; const sg = $('#sg-' + CSS.escape(t.dataset.fb)); if (sg) sg.innerHTML = suggChips(t.dataset.fb, t.dataset.fbkind, t.dataset.fbkey, t.value); }
    else if (t.dataset.v && t.closest('.vin')) { S.vdraft[t.dataset.v] = t.value; const v = D.VITALS.find((x) => x.key === t.dataset.v), lab = t.closest('.vin'); lab.className = 'vin ' + vstate(v, t.value); lab.querySelector('small').textContent = vrange(v, t.value, `${v.lo}–${v.hi}`); }
  });
  app.addEventListener('change', (e) => {
    if (e.target.id === 'p-notes') { const p = byId(S.open), v = e.target.value.trim(), last = ((RECS[S.open] || {}).p || {}).notes || ''; if (p && v && v !== last) chartIt(p, 'note', { text: v }, 'Note saved.'); return; }
    if (e.target.id === 'dth-by') { S.dth.by = e.target.value; return; }
    if (e.target.dataset.svmv) { const sid = e.target.dataset.svmv, b = e.target.value; S.face = null; if (b) svDrop(sid, roomIdOf(b), b); render(); return; }
    if (e.target.dataset.svvis) { const sid = e.target.dataset.svvis, r = e.target.value; S.face = null; if (r) svDrop(sid, r); render(); return; }
    if (e.target.id === 'tc-room') { if (S.tcd && e.target.value) { S.tcd.room = e.target.value; S.tcd.bed = null; } render(); return; }
    if (e.target.id !== 'p-room') return;
    const bed = e.target.value.replace(' (children only)', '');
    if (S.role === 'super') S.sec = 'plan'; planMove(S.open, bed); render();
  });
  // save what was typed into a box (Enter or the button, or a tapped suggestion)
  function fbSave(id, kind, val) {
    const v = String(val || '').trim(); if (!v) return false;
    kind = kind || ({ did: 'did', ord: 'order', dx: 'dx', sym: 'sym', psym: 'sym', adv: 'advice' }[id] || (id.startsWith('res') ? 'result' : id.startsWith('fu') ? 'follow' : ''));
    if (id === 'sym') { if (!S.draft.symptoms.includes(v)) S.draft.symptoms.push(v); return true; }
    if (id === 'npcsym') { if (S.npc && !S.npc.symptoms.includes(v)) S.npc.symptoms.push(v); return true; }
    if (id === 'rsym') { const p = byId(S.symEdit); if (!p) return false; const next = [...new Set([...(p.symptoms || []), v])];
      p.symptoms = next; p.symKnown = true; call('chart_case_update', { p_case: p.id, p_changes: { symptoms: next } }, `Added: ${esc(v)}.`); return true; }
    if (id === 'psym') { if (!S.pdraft.symptoms.includes(v)) S.pdraft.symptoms.push(v); return true; }
    if (kind === 'follow') { const pid = +id.slice(2); S.checkout[pid].follow = v; byId(pid).follow = v; return true; }
    if (/^rq\d+$/.test(id)) { req.done(reqById(id.slice(2)), v); return true; }
    const p = isPhone() ? byId(top().id) : byId(S.open); if (!p) return false;
    if (kind === 'advice') { p.advice = v; return true; }   // goes out with the discharge
    if (kind === 'did') chartIt(p, 'intervention', { text: v });
    if (kind === 'lab' || kind === 'pharmacy') req.order(p, kind, v);
    else if (kind === 'order' && isOrdDept(S.orderWho)) req.order(p, S.orderWho.toLowerCase(), v);
    else if (kind === 'order') chartIt(p, 'order', { text: v, who: S.orderWho || 'Anyone' }, `Ordered: ${esc(v)}.`);
    if (kind === 'result') { const o = p.orders[+id.slice(3)]; if (o && o.id) touch(p).then(() => call('chart_order_done', { p_entry: o.id, p_result: v }, 'Result saved.')); }
    if (kind === 'dx') { chartIt(p, 'diagnosis', { text: v }, 'Diagnosis saved.'); S.dxEdit = false; }
    return true;
  }
  app.addEventListener('keydown', (e) => { const t = e.target; if (e.key === 'Enter' && t.dataset && t.dataset.fb) { e.preventDefault(); const b = app.querySelector(`[data-fbadd="${CSS.escape(t.dataset.fb)}"]`); if (b) b.click(); } });
  // ---- Supervisor drag and drop (mouse, pen and touch: pointer events). A patient onto a bed or a person; a person onto a room. ----
  let drag = null, justDragged = false;
  app.addEventListener('pointerdown', (e) => {
    if (S.role !== 'super' || e.button > 0 || isPhone()) return;
    const src = e.target.closest('[data-drag], [data-dragsid]'); if (!src) return;
    drag = { pid: src.dataset.drag ? +src.dataset.drag : null, sid: src.dataset.drag ? null : src.dataset.dragsid, x: e.clientX, y: e.clientY, src, ghost: null, over: null, marked: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    if (!drag.ghost) { if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6) return;
      const p = drag.pid && byId(drag.pid); drag.ghost = document.createElement('div'); drag.ghost.className = 'drag-ghost'; drag.ghost.style.setProperty('--u', p ? U(p.urgency).colour : deptColour(staffDept(drag.sid)));
      drag.ghost.textContent = p ? p.name : nm(drag.sid); document.body.append(drag.ghost); document.body.classList.add('dragging-p'); drag.src.classList.add('drag-src'); }
    e.preventDefault();
    drag.ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 12}px)`;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const tg = el && (drag.pid ? (el.closest('.bed[data-bed]') || el.closest('.tc-room[data-bayroom]') || el.closest('.staff-drop[data-sid]')) : (el.closest('.bed[data-bed]') || el.closest('.fp-room[data-room]')));
    if (drag.pid && !drag.marked) { drag.marked = true; const dp = byId(drag.pid); app.querySelectorAll('.bed[data-bed]').forEach((x) => { const why = dp.room === x.dataset.bed ? '' : dropWhy(dp, x.dataset.bed); if (why) { x.classList.add('no-drop'); x.dataset.why = why; } }); }
    if (drag.over && drag.over !== tg) drag.over.classList.remove('drop-over');
    if (tg && !tg.classList.contains('no-drop') && (!drag.pid || tg.dataset.sid || byId(drag.pid).room !== tg.dataset.bed)) { tg.classList.add('drop-over'); drag.over = tg; } else drag.over = null;
  }, { passive: false });
  window.addEventListener('pointerup', () => {
    if (!drag) return;
    const d = drag; drag = null;
    if (!d.ghost) return;   // a plain click
    d.ghost.remove(); document.body.classList.remove('dragging-p'); d.src.classList.remove('drag-src');
    app.querySelectorAll('.no-drop').forEach((x) => { x.classList.remove('no-drop'); delete x.dataset.why; });
    justDragged = true; setTimeout(() => { justDragged = false; }, 0);
    if (!d.over) return;
    d.over.classList.remove('drop-over');
    if (d.sid) { const rm = (d.over.closest('.fp-room') || d.over).dataset.room, bd = d.over.dataset.bed; if (!tcDrop(d.sid, rm)) svDrop(d.sid, rm, bd); }
    else if (d.over.dataset.bayroom) bayDrop(d.pid, d.over.dataset.bayroom);
    else if (d.over.dataset.sid) dropOnPerson(d.pid, d.over.dataset.sid);
    else dropOnBed(d.pid, d.over.dataset.bed);
    render();
  });
  // double-click a face on a room: take them off, or end their visit (Supervisor)
  app.addEventListener('dblclick', (e) => { if (S.role !== 'super') return; const f = e.target.closest('[data-svface]'); if (!f) return; e.preventDefault(); svOff(f.dataset.dragsid, f.dataset.svface || null); render(); });
  const hl = (sid, on) => app.querySelectorAll('.fp-room[data-people]').forEach((r) => { if (r.dataset.people.split(' ').includes(sid)) r.classList.toggle('hl', on || S.face === sid); });
  app.addEventListener('mouseover', (e) => { const x = e.target.closest('.plan-s .staff-drop'); if (x && !drag) hl(x.dataset.sid, true); });
  app.addEventListener('mouseout', (e) => { const x = e.target.closest('.plan-s .staff-drop'); if (x && !x.contains(e.relatedTarget)) hl(x.dataset.sid, false); });
  app.addEventListener('focusin', (e) => { const x = e.target.closest('.plan-s .staff-drop'); if (x) hl(x.dataset.sid, true); });
  app.addEventListener('focusout', (e) => { const x = e.target.closest('.plan-s .staff-drop'); if (x) hl(x.dataset.sid, false); });
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || !app.isConnected) return;
    if (S.fp) { fpClose(); render(); return; }
    if (S.tcd) { S.tcd = null; render(); return; }
    if (S.sv) { S.sv = null; render(); return; }
    if (S.bay) { S.bay = null; render(); return; }
    if (S.pd) { S.pd = null; render(); return; }
    if (S.sessMenu || S.face || S.railOpen) { S.sessMenu = false; S.face = null; S.roleAsk = null; S.railOpen = false; }
    else if (S.teamWarn || S.who || S.pendRoom || S.roomPanel || S.endSess || S.moveFor || S.pending) Object.assign(S, { teamWarn: null, who: null, pendRoom: null, roomPanel: null, endSess: false, moveFor: null, pending: null });
    else if (S.open && !isPhone()) { S.open = null; S.reqMenu = false; S.handbackFor = null; } else return;
    render(); });
  app.addEventListener('keydown', (e) => { if ((e.key === 'm' || e.key === 'M') && e.target.matches('.bed[data-drag]')) { e.preventDefault(); S.moveFor = +e.target.dataset.drag; render(); } });
  app.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.bed[data-open]')) { e.preventDefault(); e.target.click(); } });
  app.addEventListener('click', (e) => {
    if (justDragged || pzMoved) { e.preventDefault(); return; }
    let closed = false;
    if (S.sessMenu && !e.target.closest('.sess-m')) { S.sessMenu = false; closed = true; }
    if (S.face && !e.target.closest('.popover, .staff-drop, .fpx-sheet')) { S.face = null; S.roleAsk = null; closed = true; }
    if (S.roomPanel && !e.target.closest('.room-pop, .rh-edit, .fpx-sheet')) { S.roomPanel = null; closed = true; }
    if (S.sv && !e.target.closest('.sv-pop, .fpx-sheet, [data-sv]')) { S.sv = null; closed = true; }
    if (S.bay && !e.target.closest('.sv-pop, .fpx-sheet, [data-bay]')) { S.bay = null; closed = true; }
    if (S.pd && !e.target.closest('.sv-pop, .fpx-sheet, .drawer, [data-pd]')) { S.pd = null; closed = true; }
    if (S.railOpen && !e.target.closest('.rail')) { S.railOpen = false; S.alertSet = false; closed = true; }
    const b = e.target.closest('button, tr[data-open], li[data-open], div[data-open]'); if (!b || b.disabled) { if (closed) render(); return; }
    S.lastAct = Date.now();
    const ds = b.dataset, cur = () => (isPhone() ? byId(top().id) : byId(S.open));
    const home = () => { S.ph = [{ s: SECTIONS[S.role][0][0] }]; };
    const openP = (id) => { S.urgOpen = false; if (isPhone()) go('patient', { id }); else { S.open = id; S.tab = 'chart'; S.vopen = false; S.outcome = null; S.reqMenu = false; S.rq = null; } };
    const sure = (v, msg) => { if (String(v || '').trim()) return true; toast(msg); return false; };
    if (ds.void) { S.voidFor = +ds.void; render(); setTimeout(() => { const i = $('#void-why'); if (i) i.focus(); }, 0); return; }
    if (ds.voidgo) { const p = byId(+ds.voidgo); if (p) voidGo(p); return; }
    if (ds.a === 'voidx') { S.voidFor = null; render(); return; }
    if (ds.tc) { tcClick(ds); return; }
    if (ds.sv) { svClick(ds); return; }
    if (ds.bay) { bayClick(ds); return; }
    if (ds.pd === 'seat') { S.who = null; pdDrop({ pid: +ds.pdpid, bed: ds.pdbed }); render(); return; }
    if (ds.pd) { pdClick(ds); return; }
    // the phone floor plan (full screen)
    if (ds.a === 'fpopen' || ds.a === 'fppick' || ds.fpplace) { fpOpen(ds.a === 'fppick' ? 'pick' : 'super', ds.fpplace ? +ds.fpplace : null); render(); return; }
    if (ds.a === 'fpclose') { fpClose(); render(); return; }
    if (ds.a === 'bedactx') { S.bedAct = null; render(); return; }
    if (ds.fpz) { if (ds.fpz === 'fit') fpzApply(true); else fpzZoom(ds.fpz === 'in' ? 1.4 : 1 / 1.4); return; }
    if ((S.fp === 'super' || (S.role === 'super' && isPhone() && b.closest('.fpz'))) && b.matches('.bed[data-open]')) { Object.assign(S, { bedAct: +ds.open, face: null, roomPanel: null, moveFor: null, placeFor: null }); render(); return; }
    if (ds.fprec) { const id = +ds.fprec; fpClose(); openP(id); render(); return; }
    if (ds.fpwho) { const p = byId(+ds.fpwho); S.bedAct = null; if (p) S.who = { pid: p.id, bed: p.room }; render(); return; }
    if (ds.a === 'pickdone' && S.fp) fpClose();
    // roles and Ready
    if (ds.role) pickRole(ds.role, ds.rdept);
    else if (ds.a === 'changerole') { if (mine().length) { S.endShift = 'role'; if (S.role === 'room') { S.sec = 'myroom'; S.ph = [{ s: 'myroom' }]; } toast('Hand over or finish your patients before changing role.'); }
      else { Object.assign(S, { open: null, pick: false }); leaveRole(); } }
    else if (ds.a === 'rail') S.railOpen = !S.railOpen;
    else if (ds.a === 'sndtoggle') { A.on = !A.on; saveA(); arm(); if (A.on) tone('patient'); toast(A.on ? 'Routine sounds on.' : 'Routine sounds muted. Trauma calls and Code Blue still play.'); }
    else if (ds.a === 'alertset') { S.alertSet = !S.alertSet; if (S.alertSet) S.railOpen = true; }
    else if (ds.a === 'sndtest') { arm(); const was = A.on; A.on = true; tone('patient'); A.on = was; }
    else if (ds.a === 'sndunlock') { arm(); S.sndStripGone = true; setTimeout(() => { if (audioOk()) { tone('arrival'); toast('Alarm sounds are on.'); } }, 150); }
    else if (ds.a === 'sndtestcode') { arm(); const was = A.on; A.on = true; tone('code'); A.on = was; }
    else if (ds.a === 'desktoggle') { if (notifOn()) { A.desk = false; saveA(); PUSH.off && PUSH.off().catch((er) => { console.error('CBH notifications:', er); toast('Notifications couldn\u2019t be turned off. Try again.'); }); } else { askDesk(); return; } }
    else if (ds.a === 'deskyes') { askDesk(); return; }
    else if (ds.a === 'deskno') { A.asked = A.pushAsked = true; saveA(); }
    else if (ds.a === 'sessmenu') S.sessMenu = !S.sessMenu;
    else if (ds.a === 'pplx') S.peopleOpen = !pplOpen();
    else if (ds.discharge) { const id = +ds.discharge; Object.assign(S, { outcome: null, lv: {}, forceAsk: false }); if (isPhone()) go('p-leave', { id }); else { if (S.open !== id) openP(id); S.tab = 'leave'; } }
    else if (ds.rqfinish) { const r = reqById(ds.rqfinish), v = ((S.rqf || {})[r.id] || '').trim();
      if (!v && !ds.force) S.finishAsk = r.id; else { req.done(r, v); S.finishAsk = null; delete S.rqf[r.id]; } }
    else if (ds.a === 'finishno') { S.finishAsk = null; setTimeout(() => { const t = $('.rqf'); if (t) t.focus(); }, 0); }
    else if (ds.skipvit) S.skipVit[+ds.skipvit] = true;
    else if (ds.a === 'focusdid') { if (isPhone()) go('p-did', { id: top().id }); else { S.tab = 'chart'; setTimeout(() => { const i = $('#fb-did'); if (i) { i.scrollIntoView({ block: 'center' }); i.focus(); } }, 0); } }
    else if (ds.a === 'forceask') S.forceAsk = true; else if (ds.a === 'forceno') S.forceAsk = false;
    else if (ds.a === 'leaveforce') { act.leave(cur(), S.outcome, true); if (isPhone()) home(); }
    else if (ds.a === 'deathopen') { S.deathFor = cur().id; S.dth = { time: nowHM(), by: 'me', note: '' }; }
    else if (ds.a === 'deathx') { S.deathFor = null; S.dth = {}; }
    else if (ds.a === 'deathgo') { const p = cur(); if ((S.dth.note || '').trim()) { act.death(p, { time: S.dth.time || nowHM(), by: S.dth.by || 'me', note: S.dth.note }); if (isPhone()) home(); } }
    else if (ds.a === 'mvbedopen') S.mvBed = S.mvBed === S.open || S.mvBed === (top() || {}).id ? null : (isPhone() ? top().id : S.open);
    else if (ds.a === 'mvbedx') S.mvBed = null;
    else if (ds.mvbed) { const id = S.mvBed; S.mvBed = null; const bc = S.calls.find((x) => x.room === roomIdOf(ds.mvbed)); if (bc) bayDrop(id, bc.room); else planMove(id, ds.mvbed); }
    else if (ds.place) { S.placeFor = S.placeFor === +ds.place ? null : +ds.place; if (S.placeFor && !isPhone()) toast('Lit beds can take them: click one.'); }
    else if (ds.placebed) { const id = S.placeFor; S.placeFor = null; dropOnBed(id, ds.placebed); }
    else if (ds.rqchase) req.chase(reqById(ds.rqchase));
    else if (ds.a === 'incnew') S.incDone = false;
    else if (ds.a === 'urgopen') S.urgOpen = true;
    else if (ds.a === 'urgx') S.urgOpen = false;
    else if (ds.a === 'ready') act.ready();
    else if (ds.a === 'notready') act.notReady();
    else if (ds.a === 'stayready') act.stayReady();
    else if (ds.gotit) { const p = byId(+ds.gotit); if (p && p.phase === 'assigned') { act.gotIt(p); openP(p.id); } }
    else if (ds.withpt) { const p = byId(+ds.withpt); if (p) { act.withPatient(p); if (!isPhone()) openP(p.id); } }
    else if (ds.noshow) { act.noShow(byId(+ds.noshow)); if (isPhone()) home(); }
    else if (ds.takeover) call('chart_offer_take', {}, `You took ${esc((S.offer && (S.offer.beds || []).length === 1 ? BED_LABEL[S.offer.beds[0]] || S.offer.beds[0] : 'the room'))}.`);
    else if (ds.a === 'pick') { S.pick = true; S.pickSel = bedsOf('me').slice(); S.pickSnap = bedsOf('me').join('|'); }
    else if (ds.a === 'pickdone') pickDone();
    else if (ds.pickbed) pickBed(ds.pickbed);
    else if (ds.a === 'npc') S.npc = { name: '', symptoms: [] }; else if (ds.a === 'npcx') S.npc = null;
    else if (ds.npcbed) act.npc(S.npc.name, ds.npcbed);
    // requests
    else if (ds.a === 'reqmenu') { S.reqMenu = !S.reqMenu; S.rq = null; }
    else if (ds.rqpick) S.rq = S.rq === ds.rqpick ? null : ds.rqpick;
    else if (ds.ordto) S.ordTo = ds.ordto;
    else if (ds.rqmode) S.rqMode = ds.rqmode;
    else if (ds.rqgo) { req.ask(byId(+ds.rqgo), S.rq, ($('#rq-note') || {}).value, S.rq === 'surgery' ? S.rqMode : undefined); S.reqMenu = false; S.rq = null; if (isPhone()) back(); }
    else if (ds.rqcode) { req.ask(byId(+ds.rqcode), 'code'); if (isPhone()) back(); }
    else if (ds.codeclear) call('chart_code_clear', { p_case: +ds.codeclear }, 'Code Blue cleared.');
    else if (ds.accept) { const r = reqById(ds.accept); if (r) req.accept(r).then((ok) => { if (ok) { if (isOrd(r)) { if (isPhone()) home(); else { S.open = null; S.sec = 'reqs'; } } else openP(r.pid); render(); } }); }
    else if (ds.here) req.here(reqById(ds.here));
    else if (ds.transfer) req.transfer(reqById(ds.transfer));
    else if (ds.rqdone) req.done(reqById(ds.rqdone));
    else if (ds.rqagain) req.again(reqById(ds.rqagain));
    else if (ds.rqcancel) req.cancel(reqById(ds.rqcancel));
    else if (ds.rqkeep) reqById(ds.rqkeep).kept = true;
    else if (ds.rqwithout) req.cancel(reqById(ds.rqwithout), 'Continued without');
    else if (ds.rqhelp) { const r = reqById(ds.rqhelp); call('chart_request_cancel', { p_id: r.id, p_reason: 'Asked for assistance instead' }).then(() => req.ask(byId(r.pid), 'help', `Instead of a ${REQ[r.type][0].toLowerCase()}${r.note ? ': ' + r.note : ''}`)); }
    else if (ds.sendto) S.sendFor = S.sendFor === +ds.sendto ? null : +ds.sendto;
    else if (ds.sendsid) { const r = reqById(S.sendFor); S.sendFor = null; if (r) req.send(r, ds.sendsid); }
    // supervisor
    else if (ds.zpop) { popOut(ds.zpop); return; }
    else if (ds.ztab) { S.ztab = ds.ztab; try { localStorage.setItem(ZTAB, ds.ztab); } catch { /* private window: this visit only */ } S.fpz = null; setMap(); }
    else if (ds.class != null) { const c = S.classroom, mine = c && String(c.by) === ME_ID;
      if (!c) call('chart_classroom', { p_book: true }, 'The classroom is booked out to you for this session.');
      else if (mine || S.role === 'super') call('chart_classroom', { p_book: false }, mine ? 'The classroom is handed back.' : `The classroom is handed back from ${esc(c.name)}.`);
      else toast(`${esc(c.name)} has the classroom booked.`); return; }
    else if (ds.zone) { const z = +ds.zone, o = zOpen(), n = o.includes(z) ? o.filter((x) => x !== z) : [...o, z];
      if (!n.length) { toast('Keep at least one zone open.'); return; }
      S.fpz = null; call('chart_set_map', { p_map: zMap(n) }, o.includes(z) ? `Zone ${z}, ${esc(zName(z))}, is closed.` : `Zone ${z}, ${esc(zName(z))}, is open: its rooms can be picked and used.`); return; }
    else if (ds.myzone) { const z = +ds.myzone, o = zOpen(), h = zHidden().filter((x) => o.includes(x)), n = h.includes(z) ? h.filter((x) => x !== z) : [...h, z];
      if (n.length >= o.length) { toast('Keep at least one zone on your plan.'); return; }
      S.zHide = n; try { localStorage.setItem(HIDEZ, JSON.stringify(n)); } catch { /* private window: kept for this visit only */ } S.fpz = null; setMap(); }
    else if (ds.map) { if (ds.map !== S.map) { S.fpz = null; call('chart_set_map', { p_map: ds.map }, ds.map === 'main_er' ? 'The Emergency wing is on the map: its rooms can be picked and used.' : 'Back to the main ward only.'); } return; }
    else if (ds.roomcfg) { S.roomPanel = S.roomPanel === ds.roomcfg ? null : ds.roomcfg; S.face = null; }
    else if (ds.a === 'roompx') S.roomPanel = null;
    else if (ds.rdset) roomSet(S.roomPanel, { p_department: ds.rdset });
    else if (ds.rrestr !== undefined) roomSet(S.roomPanel, { p_who: ds.rrestr === 'kids' ? 'kids' : ds.rrestr === 'adults' ? 'adults' : 'anyone' });
    else if (ds.bedoff && !(S.roomCfg[S.roomPanel] || { off: {} }).off[ds.bedoff] && roomsInUse()[ds.bedoff]) toast('Someone is in that bed: move them first.');
    else if (ds.bedoff) { const off = !!(S.roomCfg[S.roomPanel] || { off: {} }).off[ds.bedoff]; call('chart_bed_set', { p_bed: bedId(ds.bedoff), p_available: off, p_reason: off ? null : 'Switched off by the supervisor' }, off ? `${esc(ds.bedoff)} is available again.` : `${esc(ds.bedoff)} is switched off.`); }
    else if (ds.a === 'roomclose' && closeWhy(S.roomPanel)) toast(esc(closeWhy(S.roomPanel)));
    else if (ds.a === 'roomclose') { const why = (($('#rc-why') || {}).value || '').trim(); if (why.length < 3) toast('Say why the room is closed (at least 3 letters).'); else roomSet(S.roomPanel, { p_closed: true, p_closed_reason: why }); }
    else if (ds.a === 'roomopen') roomSet(S.roomPanel, { p_closed: false, p_closed_reason: null });
    else if (ds.unown) toast('Ask them to leave the bed, or use They\u2019ve gone.');
    else if (ds.sid) { S.face = S.face === ds.sid ? null : ds.sid; S.roleAsk = null; S.roomPanel = null; }
    else if (ds.a === 'facex') { S.face = null; S.roleAsk = null; }
    else if (ds.setrole) setRole(S.face, ds.setrole);
    else if (ds.a === 'roleyes') setRole(S.face, S.roleAsk, true);
    else if (ds.a === 'roleno') S.roleAsk = null;
    else if (ds.setready) toast('Only they can set themselves Ready.');
    else if (ds.gone) gone(ds.gone);
    else if (ds.whosid) { const { pid, bed } = S.who; S.who = null; giveTo(byId(pid), ds.whosid, bed); }
    else if (ds.a === 'twyes') { const w = S.teamWarn; giveTo(byId(w.pid), w.sid, w.bed, true); }
    else if (ds.a === 'twno') S.teamWarn = null;
    else if (ds.a === 'whox') S.who = null;
    else if (ds.a === 'pryes') giveRoom(S.pendRoom.sid, S.pendRoom.id, true);
    else if (ds.a === 'prno') S.pendRoom = null;
    else if (ds.a === 'recopen') { S.sessMenu = false; call('chart_switches', { p_reception_open: !S.recOpen, p_online_mode: S.online ? 'open' : 'walk_ins_only' }, S.recOpen ? 'Reception closed: everyone is Patient Care.' : 'Reception allowed: someone can now pick the Reception role.'); }
    else if (ds.a === 'phsess') { e.preventDefault(); S.phSess = !S.phSess; }
    else if (ds.a === 'npcallow') { S.sessMenu = false; call('chart_npc_allow', { p_on: !S.npcOk }, S.npcOk ? 'NPC patients are off during sessions again.' : 'NPC patients allowed: Room staff can add them during the session.'); }
    else if (ds.a === 'online') { S.sessMenu = false; call('chart_switches', { p_reception_open: S.recOpen, p_online_mode: S.online ? 'walk_ins_only' : 'open' }, S.online ? 'Walk-ins only: online check-in is paused.' : 'Online check-in is open again.'); }
    else if (ds.a === 'endsess') { S.endSess = !S.endSess; S.sessMenu = false; } else if (ds.a === 'endsessx') S.endSess = false;
    else if (ds.endcase) toast('Use Close all at the bottom, or Finish now for this one.');
    else if (ds.finish) { S.open = +ds.finish; S.tab = 'leave'; S.outcome = null; }
    else if (ds.a === 'endall') endSession();
    // road
    else if (ds.iurg) S.inc.urgency = +ds.iurg;
    else if (ds.ieta) S.inc.eta = +ds.ieta;
    else if (ds.a === 'incgo') { const d = S.inc, [sy, di] = String(d.bp || '').split('/');
      call('chart_checkin', { p_patient: { name: d.name.trim(), age: d.age ? +d.age : null, symptoms: d.what ? [d.what] : [], eta_minutes: d.eta, note: d.what || '', vitals: { ...(d.hr ? { hr: +d.hr } : {}), ...(sy ? { sys: +sy } : {}), ...(di ? { dia: +di } : {}) } }, p_source: 'incoming', p_esi: d.urgency, p_teams: ['Any'] }, `${esc(d.name.trim())} is on the way. The ER sees them as Incoming.`);
      S.inc = null; S.incDone = false; }
    else if (ds.handover) handover(+ds.handover);
    // front desk
    else if (ds.lbbs) { act.lbbs(byId(+ds.lbbs)); if (isPhone()) back(); }
    else if (ds.back) S.backFor = S.backFor === +ds.back ? null : +ds.back;
    else if (ds.edit) { S.editFor = S.editFor === +ds.edit ? null : +ds.edit; S.recheckFor = null; }
    else if (ds.a === 'editx') S.editFor = null;
    else if (ds.eteam) editTeam(byId(S.editFor), ds.eteam);
    else if (ds.ecol) editColour(byId(S.editFor), +ds.ecol);
    else if (ds.dpain !== undefined) S.draft.pain = S.draft.pain === +ds.dpain ? null : +ds.dpain;
    else if (ds.donset) S.draft.onset = S.draft.onset === ds.donset ? null : ds.donset;
    else if (ds.ddept) S.draft.teams = toggleTeam(S.draft.teams || [], ds.ddept);
    else if (ds.cdeptp) S.cdept[+ds.cdeptp] = toggleTeam(S.cdept[+ds.cdeptp] || [], ds.v);
    else if (ds.fbadd || ds.fbpick) { const id = ds.fbadd || ds.fbpick, inp = $('#fb-' + CSS.escape(id)); const val = ds.fbpick ? ds.fbval : (inp && inp.value);
      if (fbSave(id, inp ? inp.dataset.fbkind : '', val)) { (S.fb || (S.fb = {}))[id] = ''; if (isPhone() && ['ord', 'dx', 'lab', 'pharmacy'].includes(id)) back(); } }
    else if (ds.dsymrm) S.draft.symptoms.splice(+ds.dsymrm, 1);
    else if (ds.npcsymrm && S.npc) S.npc.symptoms.splice(+ds.npcsymrm, 1);
    else if (ds.symadd) { S.symEdit = +ds.symadd; }
    else if (ds.symx) S.symEdit = null;
    else if (ds.pdsymrm) S.pdraft.symptoms.splice(+ds.pdsymrm, 1);
    else if (ds.furm) { S.checkout[+ds.furm].follow = ''; byId(+ds.furm).follow = ''; }
    else if (ds.advrm !== undefined) delete cur().advice;
    else if (ds.didrm) { const d = cur().did[+ds.didrm]; if (d && d.id) call('chart_entry_error', { p_entry: d.id, p_reason: 'Removed by the author' }, 'Removed.'); }
    else if (ds.ow) S.orderWho = ds.ow;
    else if (ds.reschange) { const o = cur().orders[+ds.reschange]; if (o) o.result = null; }
    else if (ds.a === 'dxedit') S.dxEdit = true;
    else if (ds.mvTo) { const id = S.moveFor; S.moveFor = null; dropOnBed(id, ds.mvTo); }
    else if (ds.mvYes !== undefined) doMove(S.pending.pid, S.pending.bed);
    else if (ds.mvSwap !== undefined) doMove(S.pending.pid, S.pending.bed, S.pending.swap);
    else if (ds.mvNo !== undefined) { S.pending = null; S.moveFor = null; }
    else if (ds.mvopen) { S.moveFor = +ds.mvopen; S.bedAct = null; }
    else if (ds.a === 'moveto') { S.sec = 'plan'; S.moveFor = S.open; S.open = null; }
    else if (ds.a === 'arrive') toast('Online check-ins come from patients on the #visit page.');
    else if (ds.a === 'npopen') S.npOpen = true; else if (ds.a === 'npx') S.npOpen = false;
    else if (ds.a === 'add') act.add(S.draft);
    else if (ds.a === 'padd') { act.add(S.draft); S.ph = [{ s: S.role === 'room' ? 'myroom' : 'desk' }]; }
    else if (ds.a === 'closerec') { S.open = null; S.vopen = false; S.outcome = null; S.handbackFor = null; S.reqMenu = false; }
    else if (ds.a === 'vopen') { S.vopen = true; S.vdraft = {}; }
    else if (ds.a === 'vsave') { const p = cur(); const vals = Object.fromEntries(Object.entries(S.vdraft).filter(([, v]) => v !== '').map(([k, v]) => [k, +v]));
      if (Object.keys(vals).length) chartIt(p, 'vitals', vals, 'Vitals saved.'); S.vopen = false; S.vdraft = {}; if (isPhone()) back(); }
    else if (ds.a === 'pconfirm') { const p = cur(); touch(p).then(() => call('chart_colour', { p_case: p.id, p_esi: p.urgency, p_confirm: true }, `Triage colour confirmed: ${esc(U(p.urgency).name)}.`)); if (isPhone() && top().s === 'p-urg') back(); }
    else if (ds.a === 'leavego') { const p = cur(); act.leave(p, S.outcome); if (isPhone()) home(); }
    else if (ds.a === 'endshift') S.endShift = !S.endShift; else if (ds.a === 'endx') S.endShift = false;
    else if (ds.a === 'hball') { const note = ($('#hb-all') || {}).value; if (sure(note, 'Add a short note for whoever takes over.')) { Promise.all(mine().map((p) => rpc('chart_hand_back', { p_case: p.id, p_note: note.trim() }).catch(() => null)))
      .then(() => { if (S.endShift === 'role') { S.endShift = false; return leaveRole().then((r) => { if (r) toast('Handed over. Pick your new role.'); }); } return rpc('chart_leave_beds', {}).catch(() => null).then(endMyShift); }); } }
    else if (ds.a === 'endgo') { rpc('chart_leave_beds', {}).catch(() => null).then(endMyShift); }
    else if (ds.a === 'hbx') S.handbackFor = null;
    else if (ds.a === 'phone') S.phone = !S.phone; else if (ds.a === 'phonex') S.phone = false;
    else if (ds.a === 'pdgo') toast('Patients check in on the #visit page.');
    else if (ds.a === 'pdreset') S.pid = null;
    else if (ds.copycode !== undefined) { try { navigator.clipboard.writeText(D.JOIN_CODE); } catch { /* fine */ } S.copied = true; setTimeout(() => { S.copied = false; if (!typing()) render(); }, 2000); toast('Join code copied.'); }
    else if (ds.pdsaid) S.pdraft.said = ds.pdsaid;
    else if (ds.prate) toast('Patients rate on their visit page.');
    else if (ds.durg) S.draft.urgency = +ds.durg;
    else if (ds.confirm) S.confirmFor = S.confirmFor === +ds.confirm ? null : +ds.confirm;
    else if (ds.cconf) { act.confirm(byId(+ds.cconf), +ds.c); if (isPhone()) back(); }
    else if (ds.rc) { act.recheck(byId(+ds.rc), +ds.c); if (isPhone()) back(); }
    else if (ds.recheck) S.recheckFor = S.recheckFor === +ds.recheck ? null : +ds.recheck;
    else if (ds.bump) act.bump(byId(+ds.bump));
    else if (ds.called) act.calledOut(byId(+ds.called));
    else if (ds.star) { if (!byId(+ds.star).rating) S.checkout[+ds.star].rating = +ds.v; }
    else if (ds.outDone) { act.checkedOut(byId(+ds.outDone)); if (isPhone()) back(); }
    else if (ds.hb) S.handbackFor = S.handbackFor === +ds.hb ? null : +ds.hb;
    else if (ds.hbgo) { const note = ($('#hb-note') || {}).value; if (sure(note, 'Add a short note first: it\u2019s needed.')) { act.handback(byId(+ds.hbgo), note); if (isPhone()) home(); } }
    else if (ds.purg) { const p = cur(), n = +ds.purg; if (n !== p.urgency) touch(p).then(() => call('chart_colour', { p_case: p.id, p_esi: n, p_confirm: p.nurse === 'me', p_reason: 'Changed after checking them' }, `Colour changed to ${esc(U(n).name)}. It's in the colour history.`)); }
    else if (ds.odone) { const o = cur().orders[+ds.odone]; if (o && o.id) call('chart_order_done', { p_entry: o.id }, `${esc(o.what)}: done.`); }
    else if (ds.out) { S.outcome = ds.out; S.forceAsk = false; }
    else if (ds.tab) { S.tab = ds.tab; S.vopen = false; }
    else if (ds.dtab) { S.deskTab = ds.dtab; S.confirmFor = null; S.recheckFor = null; }
    else if (ds.sec) S.sec = ds.sec;
    else if (ds.open) { const p = byId(+ds.open); if (p && S.noRec && S.noRec.has(p.id) && p.nurse !== 'me' && !reqFor(p.id)) toast(boardLine(p)); else if (p && (p.stage === 'care' || (p.stage === 'queue' && S.role === 'super' && !isPhone()))) openP(p.id); else if (p) toast(`${esc(p.name)}: ${esc(status(p).toLowerCase())}.`); }
    else if (ds.popen) { go('patient', { id: +ds.popen }); S.outcome = null; }
    else if (ds.pgo) { if (ds.pgo === 'p-num') S.vdraft = {}; go(ds.pgo, { id: ds.pid ? +ds.pid : top().id }); }
    else if (ds.proot) S.ph = [{ s: ds.proot }];
    else if (ds.pb !== undefined) back();
    else return;
    render();
  });
  // Timers: Got it (60 s), Ready running out (10 min), and requests crossing 3 / 8 min redraw the screen once; the
  // countdowns tick every second without a redraw.
  setInterval(() => {
    if (!app.isConnected) { if (SNAP && S.onShift) tcTick(); return; }   // the Trauma siren repeats on any page
    let dirty = false;
    const sig2 = [...S.reqs.filter(isOpenReq).map(reqLevel), ...P().filter((p) => p.phase === 'called').map((p) => (since(p.calledAt) >= SEC(300) ? 1 : 0)), ...S.incoming.map((x) => (since(x.at) >= SEC(x.eta * 60) ? 1 : 0))].join();
    if (sig2 !== tickSig) { tickSig = sig2; dirty = true; }
    tcTick();
    if (dirty && !typing() && !drag) render();
    app.querySelectorAll('[data-cd]').forEach((el) => { el.textContent = mmss((SEC(+el.dataset.secs) - since(el.dataset.cd)) * K()); });
    app.querySelectorAll('[data-up]').forEach((el) => { el.textContent = mmss(since(el.dataset.up) * K()); });
  }, 1000);
  let tickSig = '';
  setInterval(() => app.querySelectorAll('[data-since]').forEach((el) => { el.textContent = ago(el.dataset.since); }), 20000);
  let wasPhone = isPhone();
  window.addEventListener('resize', () => { if (!app.isConnected) return; if (isPhone() !== wasPhone) { wasPhone = isPhone(); render(); } else if (!isPhone()) sizeBoard(); });
  app.addEventListener('click', (e) => { const u = e.target.closest('[data-unvoid]'); if (!u) return; $('#chx-toast').hidden = true; call('chart_case_unvoid', { p_case: +u.dataset.unvoid }, 'Chart restored.'); });
  app.addEventListener('click', (e) => { const u = e.target.closest('[data-undocall]'); if (!u) return; const p = byId(+u.dataset.undocall); if (p) { $('#chx-toast').hidden = true; act.calledOut(p, true); } });
  if (window.ResizeObserver) new ResizeObserver(() => { if (!isPhone()) sizeBoard(); }).observe(app);
  // Test hook (prototype only): the room-rule self-test in the console uses these.
  if (LOCAL) window.__cbh = { pollDelay, idleFor: (ms) => { lastInput = Date.now() - ms; }, S, D, A, SND, pending, looking, svDrop, svOff, render, byId, act, bedUsable, alertMe, tone, dropOnBed, dropOnPerson, giveRoom, giveTo, pickBed, planMove, doMove, canHave, bestFor, bedsOf, roomsInUse, myRoomSection, roomPanel };
  // ---------- hooks for the entry points outside chart.js (sidebar badge, shift card, phone tab) ----------
  window.CBHChart = Object.assign(window.CBHChart || {}, {
    summary: () => (!SNAP ? null : {
      on_shift: !!S.onShift, role: ROLE_OUT[S.role] || null, department: S.rdept,
      assigned: mine().filter((p) => p.phase === 'assigned').map((p) => ({ id: p.id, short_name: p.name, expires_at: p.assignExp })),
      to_confirm: S.role === 'reception' || S.role === 'super' ? toConfirm().length : 0,
      open_requests_for_me: S.reqs.filter((r) => isOpenReq(r) && !r.acceptedBy && r.type !== 'imaging' && canAccept(r)).length,
      queue: upNext().length, codes: S.codes.length }),
    open: (id) => { S.open = +id; S.tab = 'chart'; if (location.hash !== '#chart') location.hash = '#chart'; else render(); },
    URG: D.URGENCY, COLOUR_QUESTIONS: D.COLOUR_QUESTIONS,
    person: (id) => personData(id), admins: () => S.adminIds.map(personData).filter(Boolean), canDrag: () => S.role === 'super' && !isPhone(),
  });
  // ---------- the site page (#chart) ----------
  PAGES.push({ id: 'chart', aud: 'chart', title: 'CBH Chart', icon: 'stethoscope', layout: 'chart' });
  if (typeof TOOL_FOLDER === 'object') TOOL_FOLDER.chart = 'operations';
  // Shown in menus, search and Home only once the server says this person may use it. Until the first poll a
  // direct #chart link stays reachable (it shows Loading, then the Chart or "opens soon").
  const visible = () => !!SNAP && (S.launched || S.canSuper || !!window.execReal);
  window.CBHChart.visible = visible;
  const openAccess = () => { access.chart = SNAP ? visible() : location.hash.startsWith('#chart'); };
  let wasVisible = null;
  document.addEventListener('cbh-chart-poll', () => { const v = visible(); if (v !== wasVisible) { wasVisible = v; openAccess(); if (typeof window.deskRefresh === 'function') window.deskRefresh(); if (v && location.hash.startsWith('#chart') && !app.isConnected && typeof route === 'function') route(); } });
  const deskDraw = window.deskDraw;
  if (deskDraw) window.deskDraw = (d) => { const done = deskDraw(d); openAccess(); if (!pollT && !polling) poll(true); if (location.hash.startsWith('#chart') && $('#page').hidden) route(); return done; };
  openAccess();
  LIVE.chart = (body) => {
    document.body.classList.add('in-chart'); setPageTitle('stethoscope', 'CBH Chart', 'staff');
    body.replaceChildren(app); try { render(); } catch (e) { console.error('CBH Chart:', e); } poll(true);   // a drawing error: poll shows the message
  };
  window.addEventListener('hashchange', () => { if (!location.hash.startsWith('#chart')) { document.body.classList.remove('in-chart'); if (S.fp) fpClose(); } setTimeout(globalAlert, 0); });
  // ---------- on any other CBH page (the user, 21 Nov 2026: "orders are important") ----------
  // A Trauma call, a Supervisor order or a new visit takes over the screen on whatever page you're on (only while on
  // shift), with the same alarm. Answering here does the same as on the Chart; OK and On my way open the Chart.
  let gHost = null;
  function globalAlert() {
    // the Chart may still be in the page but hidden (you came from it): what counts is the page you're looking at
    const chartShown = app.isConnected && location.hash.startsWith('#chart');
    const on = !chartShown && SNAP && S.onShift && (S.myCall && S.myCall.state === 'called' || S.order || (S.myVisit && S.myVisit.state === 'sent'));
    if (!on) { if (gHost) { gHost.remove(); gHost = null; } return; }
    if (!gHost) { gHost = document.createElement('div'); gHost.className = 'chx cbh-global'; gHost.addEventListener('click', globalClick); document.body.append(gHost); }
    const html = tcAlert() || svAlert();
    if (gHost._h !== html) { gHost.innerHTML = html; gHost._h = html; }
  }
  async function globalClick(e) {
    const b = e.target.closest('button'); if (!b || b.disabled) return; const ds = b.dataset; b.disabled = true;
    const go = () => { if (!location.hash.startsWith('#chart')) location.hash = '#chart'; };
    try {
      if (ds.tc === 'going' || ds.tc === 'cant') { tcStop(+ds.tcid, ds.tc === 'going' ? 'on_way' : 'declined'); await rpc('chart_call_answer', { p_call: +ds.tcid, p_coming: ds.tc === 'going' }); if (ds.tc === 'going') go(); }
      else if (ds.sv === 'orderok') { const o = S.order; S.order = null; svSilence(); if (o) await rpc(SV.orderOk, { p_order: o.id }); if (S.role === 'room') { S.sec = 'myroom'; S.ph = [{ s: 'myroom' }]; } go(); }
      else if (ds.sv === 'vstep') { const vi = S.myVisit; if (vi) { svSilence(); S.myVisit = { ...vi, state: 'on_way' }; await rpc(SV.visitStep, { p_visit: vi.id, p_step: 'on_way' }); } go(); }
    } catch (err) { console.error('CBH Chart:', err); go(); }   // the Chart shows what went wrong and lets them try again
    globalAlert(); poll(true);
  }

})();
