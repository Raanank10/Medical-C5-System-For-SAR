// Several phones, one casualty (WP-46, owner 2026-12-27). Three pages of the real app push to and pull from a
// small in-memory server that keeps events and projects tourniquet rows as database/100 does (named row,
// last check pushed wins). No Supabase, no RLS: those need the live two-phone run (WP-21).
//
// - A "דימום נשלט" by a medic whose phone showed "bleeding continues" closes it on both phones, silently.
// - One made without seeing it keeps "bleeding continues" and shows the conflict on every phone; any
//   medic who sees it closes it.
// - After a conversion the app asks if the bleeding is controlled; never "controlled" by itself. "No"
//   offers a new tourniquet, and its check closes the bleeding on both phones.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const URL = 'file://' + path.join(__dirname, '..', 'index.html');
const PID = 'eeeeeeee-0000-4000-8000-00000000aa01';

function server() {
  const events = []; const rows = []; let n = 0;
  const target = (e) => rows.filter((r) => { const p = e.payload_json;
    if (p.tourniquet_row_id) return r.id === p.tourniquet_row_id;
    if (p.tourniquet_applied_local_event_id) { const a = events.find((x) => x.id === r.applied_event_id); return a.local_event_id === p.tourniquet_applied_local_event_id && a.device_id === p.tourniquet_applied_device_id; }
    return r.limb === p.limb; }).filter((r) => r.is_active);
  return { events, rows,
    push(list) { list.forEach((e) => {
      e.id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`; events.push(e);
      const p = e.payload_json;
      if (e.type === 'TOURNIQUET_APPLIED') rows.push({ id: `11111111-0000-4000-8000-${String(n).padStart(12, '0')}`, patient_id: e.patient_id, limb: p.limb, applied_at: p.application_time, is_active: true, tourniquet_status: 'applied', time_source: p.time_source, applied_event_id: e.id, last_reassessed_event_id: null, released_event_id: null, released_at: null });
      if (e.type === 'TOURNIQUET_REASSESSMENT') target(e).forEach((r) => { r.tourniquet_status = p.tourniquet_status; r.last_reassessed_event_id = e.id; });
      if (e.type === 'TOURNIQUET_RELEASED') target(e).forEach((r) => { r.is_active = false; r.tourniquet_status = 'released'; r.released_event_id = e.id; r.released_at = e.local_timestamp; });
    }); } };
}
async function phone(browser, name, errors) {
  const page = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
  await page.goto(URL); await page.waitForTimeout(800);
  await page.evaluate(({ name, PID }) => {
    window.getDeviceId = () => name; window.confirm = () => true;
    window.scheduleSyncPush = () => {};
    currentUser = { id: 'user-' + name, role: 'paramedic', name }; activeRoleDashboard = 'medic';
    window.INC = Object.keys(INCIDENT_ID_TO_SITE).find((k) => INCIDENT_ID_TO_SITE[k] === 'SITE_A') || 'inc-a';
    INCIDENT_ID_TO_SITE[INC] = 'SITE_A';
    getOutbox().forEach((e) => { e.synced = true; });
    patients.push({ id: PID, visualId: 'P-T1', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A', events: [], vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: [], marchReviews: [], ...(name === 'phone-a' ? {} : { sourcedFromRemote: true }) });
    // The real pulls against rows handed over by the test: the select's aliases are applied here.
    window.DB = { events: [], tourniquets: [], watchdog_alerts: [] };
    window.getSupabaseClient = () => ({ from: (table) => { let list = (DB[table] || []).slice(); let cols = '*';
      const get = (r, c) => { const [col, ...rest] = c.split(/->>?/); let v = r[col]; rest.forEach((k) => { v = v == null ? v : v[k]; }); return /->>/.test(c) && v != null ? String(v) : v; };
      const q = { select(c) { cols = c; return q; }, eq(c, v) { if (c !== 'incident_id') list = list.filter((r) => get(r, c) === v); return q; }, in(c, v) { list = list.filter((r) => v.includes(r[c])); return q; },
        not(c) { list = list.filter((r) => get(r, c) != null); return q; }, is(c, v) { list = list.filter((r) => (r[c] ?? null) === v); return q; }, order() { return q; }, limit() { return q; }, range(a, b) { list = list.slice(a, b + 1); return q; },
        then(ok, no) { const data = list.map((r) => { const o = {}; cols.split(',').forEach((c) => { const m = /^(\w+):(.+)$/.exec(c.trim()); if (m) o[m[1]] = get(r, m[2]); else o[c.trim()] = r[c.trim()]; }); return o; }); return Promise.resolve({ data: JSON.parse(JSON.stringify(data)), error: null }).then(ok, no); } };
      return q; } });
    window.pushNow = () => { const l = getOutbox().filter((e) => !e.synced && e.patient_id === PID0); l.forEach((e) => { e.synced = true; });
      return JSON.parse(JSON.stringify(l.map((e) => ({ type: e.type, device_id: name, local_event_id: e.local_event_id, actor_role: currentUser.role, local_timestamp: e.local_timestamp, patient_id: e.patient_id, payload_json: e.payload_json })))); };
    window.PID0 = PID;
    window.pullNow = async (db) => { DB = window.DB = { ...db, watchdog_alerts: [] };
      await pullRemoteMarchReviews(INC); await new Promise((r) => setTimeout(r, 60));
      const act = DB.tourniquets.filter((r) => r.is_active);
      applyServerTourniquets(act, INC, act, Date.now() + 1); };
    window.view = () => { const p = patients.find((x) => x.id === PID); const t = activeTourniquets(p);
      openPatient(PID); const scr = document.getElementById('screen-patient');
      return { tq: t.map((x) => x.effectiveness), conflict: t.some((x) => !!x.checkConflict), box: scr.querySelectorAll('[data-tq-conflict]').length, status: hemorrhageControlStatus(p), flag: !!p.activeBleeding,
        question: [...scr.querySelectorAll('[data-bleed-question]')].map((x) => x.innerText).join('|'), notices: [...document.querySelectorAll('#tq-remote-notice .tq-remote-notice-row')].map((x) => x.textContent), m: patientMarchReview(p).m || null }; };
    window.check = (eff) => { const p = patients.find((x) => x.id === PID); const t = activeTourniquets(p); recheckTourniquet(PID, t[t.length - 1].id, eff); };
  }, { name, PID });
  return page;
}

async function main() {
  const browser = await chromium.launch(); const errors = [];
  try {
    const srv = server();
    const a = await phone(browser, 'phone-a', errors), b = await phone(browser, 'phone-b', errors), c = await phone(browser, 'phone-c', errors);
    const push = async (p) => srv.push(await p.evaluate(() => pushNow()));
    const pull = async (...ps) => { for (const p of ps) await p.evaluate((db) => pullNow(db), { events: srv.events, tourniquets: srv.rows }); };
    const check = (p, eff) => p.evaluate((e) => check(e), eff);
    const view = (p) => p.evaluate(() => view());
    const bleeding = (v) => v.tq[0] === 'bleeding_continues' && v.status === 'bleeding_continues';
    const is = (ok, msg, v) => assert(ok, `${msg}, got ${JSON.stringify(v)}`);

    await a.evaluate((PID) => { const p = patients.find((x) => x.id === PID); const t = { id: 'TQ-001', limb: 'right_leg', limbLabel: 'רגל ימין', appliedAt: Date.now() - 30 * 60000, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
      p.tourniquets.push(t); queueTourniquetAppliedEvent(p, t); }, PID);
    await push(a); await pull(a, b, c);
    let v = await view(b); is(v.tq.length === 1, 'B sees A\'s tourniquet', v);

    // 1. Teamwork: B sees A's "bleeding continues", treats it, marks controlled. No conflict anywhere.
    await check(a, 'bleeding_continues'); await push(a); await pull(b, c);
    v = await view(b); is(bleeding(v), 'B sees the bleeding', v);
    await check(b, 'effective'); await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await view(p); is(v.tq[0] === 'effective' && v.status !== 'bleeding_continues' && !v.flag && !v.conflict && !v.notices.some((x) => x.includes('סתירה')), 'controlled everywhere, no conflict', v); }

    // The other way round, and with B's clock an hour behind.
    await check(b, 'bleeding_continues'); await push(b); await pull(a, c);
    v = await view(a); is(bleeding(v), 'A follows B\'s bleeding', v);
    await check(a, 'effective'); await push(a); await pull(a, b, c);
    v = await view(b); is(v.tq[0] === 'effective' && !v.conflict, 'B follows A', v);
    await check(a, 'bleeding_continues'); await push(a); await pull(b);
    await b.evaluate(() => { window.realNow = Date.now; Date.now = () => realNow() - 3600000; });
    await check(b, 'effective');
    const late = await b.evaluate(() => { getOutbox().filter((e) => !e.synced).forEach((e) => { e.local_timestamp = new Date(Date.now()).toISOString(); }); Date.now = realNow; return true; });
    assert(late); await push(b); await pull(a, b, c);
    v = await view(a); is(v.tq[0] === 'effective' && !v.conflict && !v.flag, 'a slow clock does not matter when B saw it', v);

    // 2. B is offline and marks "controlled" without having received A's "bleeding continues".
    await check(b, 'effective'); // not pushed yet
    await check(a, 'bleeding_continues'); await push(a);
    await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await view(p); is(bleeding(v) && v.conflict && v.box === 1 && v.m === 'treated', 'every phone keeps bleeding and shows the conflict', v); }
    v = await view(a); is(v.notices.filter((x) => x.includes('סתירה')).length === 1, 'one notice', v);
    await pull(a, b, c); v = await view(a); is(v.notices.filter((x) => x.includes('סתירה')).length === 1, 'not repeated', v);
    // A third medic (the נאפ״ל) sees it and closes it by a tap; every phone follows.
    await c.click('[data-tq-conflict] [data-tq-recheck="effective"]'); await push(c); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await view(p); is(v.tq[0] === 'effective' && !v.conflict && !v.flag && v.box === 0, 'closed everywhere by any medic', v); }

    // A "controlled" the bleeding phone already knew is not a conflict, only older.
    await check(a, 'bleeding_continues'); await a.evaluate(() => pushNow()).then((l) => { srv.push(l); srv.rows[0].tourniquet_status = 'effective'; srv.rows[0].last_reassessed_event_id = srv.events.filter((e) => e.device_id === 'phone-c').pop().id; });
    await pull(b); v = await view(b); is(bleeding(v) && !v.conflict, 'a row read a moment early raises no false conflict', v);
    srv.rows[0].tourniquet_status = 'bleeding_continues'; srv.rows[0].last_reassessed_event_id = srv.events[srv.events.length - 1].id;
    await pull(a, b, c); await check(b, 'effective'); await push(b); await pull(a, b, c);

    // 3. B converts A's tourniquet. Nobody is told "controlled" before someone checked.
    await b.evaluate((PID) => { const p = patients.find((x) => x.id === PID); convertTourniquetToDirectPressure(PID, activeTourniquets(p)[0].id); }, PID);
    v = await view(b); is(v.tq.length === 0 && v.status === 'unknown' && v.question.includes('האם הדימום נשלט') && v.question.includes('רגל ימין'), 'B is asked', v);
    await push(b); await pull(a, b, c);
    for (const p of [a, c]) { v = await view(p); is(v.tq.length === 0 && v.status === 'unknown' && v.question.includes('האם הדימום נשלט'), 'A and C are asked too', v); }
    is(v.m === 'treated', 'M waits for the check', v);
    // "No": bleeding on every phone, a new tourniquet is offered.
    await view(b); await b.click('[data-bleed-question] [data-bleed-answer="bleeding_continues"]');
    v = await view(b); is(v.status === 'bleeding_continues' && v.flag && v.question.includes('הנח חסם חדש'), 'B: bleeding, a new tourniquet is offered', v);
    await push(b); await pull(a, b, c);
    v = await view(a); is(v.status === 'bleeding_continues' && v.flag && v.notices.some((x) => x.includes('דימום ממשיך אחרי הסרת חסם')), 'A sees it, with a notice', v);
    // The new tourniquet alone does not close it; its check does.
    await view(b); await b.click('[data-tq-after-conversion="right_leg"]');
    v = await view(b); is(v.tq.length === 1 && v.status === 'bleeding_continues' && v.question.includes('הונח חסם חדש') && v.box === 0, 'still bleeding until checked', v);
    await push(b); await pull(a, b, c); v = await view(a); is(v.status === 'bleeding_continues' && v.flag, 'A still bleeding', v);
    await check(b, 'effective'); await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await view(p); is(v.status !== 'bleeding_continues' && !v.flag && v.question === '' && !v.conflict, 'closed on every phone', v); }

    // 4. The new one is converted too, and this time pressure holds.
    await b.evaluate((PID) => { const p = patients.find((x) => x.id === PID); convertTourniquetToDirectPressure(PID, activeTourniquets(p)[0].id); }, PID);
    await push(b); await pull(a, b, c); v = await view(c); is(v.status === 'unknown' && v.question.includes('האם הדימום נשלט'), 'asked again for the new conversion', v);
    await c.click('[data-bleed-question] [data-bleed-answer="effective"]'); await push(c); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await view(p); is(v.status !== 'bleeding_continues' && !v.flag && v.question === '' && v.m === 'treated', 'controlled; M still waits for its own reassessment', v); }
    const notes = srv.events.filter((e) => e.type === 'NOTE_ADDED' && e.payload_json.kind === 'bleeding_check');
    is(notes.length === 2 && notes.every((e) => e.payload_json.after_conversion.length), 'the answers are notes', notes);

    // Pressure fails later: "הדימום חזר" stays on the screen; another medic sees it and closes it.
    await view(a); await a.click('[data-bleed-controlled] [data-bleed-answer="bleeding_continues"]'); await push(a); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await view(p); is(v.status === 'bleeding_continues' && v.flag && v.question.includes('דימום ממשיך'), 'bleeding again on every phone', v); }
    await b.click('[data-bleed-question] [data-bleed-answer="effective"]'); await push(b); await pull(a, b, c);
    v = await view(a); is(v.status !== 'bleeding_continues' && !v.flag && v.question === '', 'closed again', v);

    // 4b. The review's cases (2026-12-27). Another limb, recorded by A.
    const place = (limb, eff) => a.evaluate(({ PID, limb, eff }) => { const p = patients.find((x) => x.id === PID); const t = { id: 'TQ-L' + (p.tourniquets.length + 1), limb, limbLabel: tourniquetLimbMeta(limb).label, appliedAt: Date.now() - 20 * 60000 - p.tourniquets.length * 60000, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
      p.tourniquets.push(t); queueTourniquetAppliedEvent(p, t); if (eff) recheckTourniquet(PID, t.id, eff); return t.id; }, { PID, limb, eff });
    const release = (p, limb, how) => p.evaluate(({ PID, limb, how }) => { const q = patients.find((x) => x.id === PID); const t = activeTourniquets(q).filter((x) => x.limb === limb)[0]; window[how](...(how === 'cancelLastTourniquetEntry' ? [t.id, PID] : [PID, t.id])); }, { PID, limb, how });
    const on = (x, limb) => x.evaluate(({ PID, limb }) => { const p = patients.find((q) => q.id === PID); const t = activeTourniquets(p).find((q) => q.limb === limb); return { eff: t ? t.effectiveness : null, conflict: !!t?.checkConflict, ask: convertedLimbs(p).find((g) => g.limb === limb)?.status || null, status: hemorrhageControlStatus(p) }; }, { PID, limb });
    // The server refuses a release: the row stays active, the alert names the event.
    const refuse = async (p) => { const before = srv.rows.map((r) => ({ ...r })); await push(p); srv.rows.forEach((r, i) => { if (before[i] && before[i].is_active && !r.is_active) Object.assign(r, before[i]); });
      const e = srv.events.filter((x) => x.type === 'TOURNIQUET_RELEASED').pop(); return e; };

    // "Yes" answered for a refused conversion does not answer the next one.
    await place('left_leg', 'effective'); await push(a); await pull(a, b, c);
    await release(b, 'left_leg', 'convertTourniquetToDirectPressure'); await b.evaluate((PID) => answerConversionCheck(PID, 'left_leg', 'effective'), PID);
    await refuse(b); await pull(a, b, c);
    v = await on(b, 'left_leg'); is(v.eff === 'effective' && v.ask === null, 'refused: on again', v);
    await release(b, 'left_leg', 'convertTourniquetToDirectPressure');
    v = await on(b, 'left_leg'); is(v.ask === 'unchecked' && v.status === 'unknown', 'asked again for the second conversion', v);
    // "No" for a refused conversion stays with the tourniquet, also on the phone that recorded it.
    await b.evaluate((PID) => answerConversionCheck(PID, 'left_leg', 'bleeding_continues'), PID);
    await refuse(b); await pull(a, b, c); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_leg'); is(v.eff === 'bleeding_continues' && !v.conflict && v.status === 'bleeding_continues', '"no" is kept after a refusal', v); }
    await a.evaluate((PID) => { const p = patients.find((x) => x.id === PID); recheckTourniquet(PID, activeTourniquets(p).find((t) => t.limb === 'left_leg').id, 'effective'); }, PID); await push(a); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_leg'); is(v.eff === 'effective' && v.status !== 'bleeding_continues', 'closed by a check that saw it', v); }

    // A typo-cancel by a phone that never got the "bleeding continues" does not erase it.
    await place('left_arm'); await push(a); await pull(a, b, c);
    await a.evaluate((PID) => { const p = patients.find((x) => x.id === PID); recheckTourniquet(PID, activeTourniquets(p).find((t) => t.limb === 'left_arm').id, 'bleeding_continues'); }, PID); await push(a);
    await release(b, 'left_arm', 'cancelLastTourniquetEntry'); await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_arm'); is(v.eff === null && v.ask === 'bleeding' && v.status === 'bleeding_continues', 'bleeding outlives the cancelled entry', v); }
    await c.evaluate((PID) => answerConversionCheck(PID, 'left_arm', 'effective'), PID); await push(c); await pull(a, b, c);
    v = await on(a, 'left_arm'); is(v.ask === null && v.status !== 'bleeding_continues', 'and closes when checked', v);

    // Two tourniquets on one limb: taking one off still asks.
    await place('right_arm', 'effective'); await place('right_arm', 'effective'); await push(a); await pull(a, b, c);
    await release(b, 'right_arm', 'convertTourniquetToDirectPressure'); await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'right_arm'); is(v.eff === 'effective' && v.ask === 'unchecked' && v.status === 'unknown', 'asked although one is still on', v); }
    await a.evaluate((PID) => answerConversionCheck(PID, 'right_arm', 'effective'), PID); await push(a); await pull(a, b, c);

    // A check made before this phone read the events (it knows the server row only) still counts.
    const d = await phone(browser, 'phone-d', errors);
    const rowsOnly = (p) => p.evaluate((rows) => { const act = rows.filter((r) => r.is_active); applyServerTourniquets(act, INC, act, Date.now() + 1); }, srv.rows);
    const mark = (p, eff) => p.evaluate(({ PID, eff }) => { const q = patients.find((x) => x.id === PID); recheckTourniquet(PID, activeTourniquets(q).find((t) => t.limb === 'left_leg').id, eff); }, { PID, eff });
    await rowsOnly(d); await mark(d, 'bleeding_continues'); await push(d);
    await mark(c, 'effective'); await push(c); // C never saw it
    await pull(a, b, c, d);
    for (const p of [a, b, c, d]) { v = await on(p, 'left_leg'); is(v.eff === 'bleeding_continues' && v.conflict, 'an early check is not lost', v); }
    await mark(a, 'effective'); await push(a); await pull(a, b, c, d); await mark(a, 'bleeding_continues'); await push(a);
    const d2 = await phone(browser, 'phone-e', errors); await rowsOnly(d2); await mark(d2, 'effective'); await push(d2); await pull(a, b, c, d2);
    for (const p of [a, b, c, d2]) { v = await on(p, 'left_leg'); is(v.eff === 'effective' && !v.conflict, 'an early "controlled" that saw the bleeding closes it', v); }

    // 5. Kept after a reload, and gone for a finished casualty.
    const kept = await a.evaluate((PID) => { const p = patients.find((x) => x.id === PID); const q = JSON.parse(JSON.stringify(p)); q.conversions.push({ id: 'x:z', names: ['tq:x:y'], limb: 'left_arm' });
      const asked = convertedLimbs(q).filter((g) => g.status === 'unchecked').length; const html = conversionCheckHtml(q); q.patientStatus = 'handed_over'; return { asked, open: /data-bleed-answer/.test(html), done: /data-bleed-answer/.test(conversionCheckHtml(q)), final: !C5Rules.canChangePatientStatus(q) }; }, PID);
    is(kept.asked === 1 && kept.open && kept.final && !kept.done, 'survives a reload, no buttons after handover', kept);

    // 6. Review of 2026-12-27 (second round). "Saw it" means it was on the screen, not in the phone's memory.
    const open = (p) => p.evaluate((PID) => { openPatient(PID); goTo('patient'); }, PID);
    await mark(a, 'effective'); await push(a); await pull(a, b, c);
    // 6a. The patient screen stays open during a pull: it follows by itself.
    await open(b); await mark(a, 'bleeding_continues'); await push(a); await pull(b);
    const shows = () => b.evaluate(() => [...document.querySelectorAll('#detail-bleeding .sweep-tq-card')].filter((x) => x.innerText.includes('רגל שמאל')).map((x) => x.querySelector('.sweep-tq-sub').innerText).join('|'));
    v = await shows(); is(v.includes('דימום ממשיך'), 'the open screen shows the new bleeding', v);
    await mark(a, 'effective'); await push(a); await pull(a, b, c);
    // 6b. A tap that lands on a button drawn before the bleeding arrived records nothing and shows it.
    const stale = async (p, sel, change) => { await open(p); await p.evaluate((sel) => { window.OLD = document.querySelector(sel).cloneNode(true); }, sel); await change(); await pull(p);
      const before = srv.events.length; await p.evaluate(() => { document.body.appendChild(OLD); OLD.click(); OLD.remove(); }); await push(p); return srv.events.length - before; };
    v = await b.evaluate((PID) => activeTourniquets(patients.find((x) => x.id === PID)).find((t) => t.limb === 'left_leg').id, PID);
    let sent = await stale(b, `[data-tq-recheck="effective"][onclick*="${v}"]`, async () => { await mark(a, 'bleeding_continues'); await push(a); });
    is(sent === 0, 'a stale "controlled" is not recorded', sent);
    v = await on(b, 'left_leg'); is(v.eff === 'bleeding_continues', 'B still shows the bleeding', v);
    await mark(b, 'effective'); await push(b); await pull(a, b, c); v = await on(a, 'left_leg'); is(v.eff === 'effective' && !v.conflict, 'the next tap, on what is shown, closes it', v);
    await release(a, 'left_leg', 'convertTourniquetToDirectPressure'); await push(a); await pull(a, b, c);
    sent = await stale(b, '[data-bleed-question="left_leg"] [data-bleed-answer="effective"]', async () => { await a.evaluate((PID) => answerConversionCheck(PID, 'left_leg', 'bleeding_continues'), PID); await push(a); });
    v = await on(b, 'left_leg'); is(sent === 0 && v.ask === 'bleeding', 'the same for the question after a conversion', { sent, v });
    await b.evaluate((PID) => answerConversionCheck(PID, 'left_leg', 'effective'), PID); await push(b); await pull(a, b, c);

    // 6c. "No" after a refused conversion of a tourniquet nobody had checked stays on the recording phone.
    await place('left_arm'); await push(a); await pull(a, b, c);
    await release(b, 'left_arm', 'convertTourniquetToDirectPressure'); await b.evaluate((PID) => answerConversionCheck(PID, 'left_arm', 'bleeding_continues'), PID);
    await refuse(b); await pull(a, b, c); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_arm'); is(v.eff === 'bleeding_continues' && v.status === 'bleeding_continues', '"no" is kept, never-checked tourniquet', v); }

    // 6d. Bleeding named only by the server row survives a release named only by the event.
    const f = await phone(browser, 'phone-f', errors); await place('right_leg'); await push(a); await rowsOnly(f);
    await f.evaluate((PID) => { const p = patients.find((x) => x.id === PID); recheckTourniquet(PID, activeTourniquets(p).find((t) => t.limb === 'right_leg').id, 'bleeding_continues'); }, PID); await push(f);
    await release(a, 'right_leg', 'cancelLastTourniquetEntry'); await push(a); await pull(a, b, c, f); await pull(a, b, c, f);
    for (const p of [a, b, c, f]) { v = await on(p, 'right_leg'); is(v.ask === 'bleeding' && v.status === 'bleeding_continues', 'a check known by its row outlives the release', v); }

    // 6e. Limb unknown twice is not the same limb: a check on one does not close the other.
    await place('unknown'); await push(a); await pull(a, b, c);
    await release(b, 'unknown', 'convertTourniquetToDirectPressure'); await b.evaluate((PID) => answerConversionCheck(PID, 'unknown', 'bleeding_continues'), PID); await push(b); await pull(a, b, c);
    await place('unknown', 'effective'); await push(a); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'unknown'); is(v.eff === 'effective' && v.ask === 'bleeding', 'another unknown limb does not close it', v); }
    v = await b.evaluate((PID) => { openPatient(PID); return !!document.querySelector('[data-bleed-question^="unknown-"] [data-bleed-answer="effective"]'); }, PID); is(v, 'and it can still be answered', v);

    // The new tourniquet for an unknown limb is offered once.
    v = await b.evaluate((PID) => { const p = patients.find((x) => x.id === PID); const n = () => activeTourniquets(p).length; const k = convertedLimbs(p).find((g) => g.limb === 'unknown').key; const before = n();
      addTourniquetAfterConversion(PID, k); addTourniquetAfterConversion(PID, k); openPatient(PID); return { added: n() - before, button: !!document.querySelector(`[data-tq-after-conversion="${k}"]`), answer: !!document.querySelector(`[data-bleed-question="${k}"] [data-bleed-answer="effective"]`) }; }, PID);
    is(v.added === 1 && !v.button && v.answer, 'one new tourniquet for one question', v); await push(b); await pull(a, b, c);

    // 6g. "Yes", "bleeding came back", a new tourniquet checked and then cancelled: the old "yes" does not return.
    await place('left_leg', 'effective'); await push(a); await pull(a, b, c); await release(b, 'left_leg', 'convertTourniquetToDirectPressure');
    const answer = (p, eff) => p.evaluate(({ PID, eff }) => answerConversionCheck(PID, 'left_leg', eff), { PID, eff });
    await answer(b, 'effective'); await answer(b, 'bleeding_continues'); await b.evaluate((PID) => addTourniquetAfterConversion(PID, 'left_leg'), PID);
    await mark(b, 'effective'); await release(b, 'left_leg', 'cancelLastTourniquetEntry');
    await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_leg'); is(v.eff === null && v.ask === 'unchecked', 'asked again, never controlled by itself', v); }
    await answer(c, 'effective'); await push(c); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_leg'); is(v.ask === 'controlled', 'one "yes" closes it everywhere', v); }

    // The same with the new tourniquet added and marked bleeding in the sweep (its own check, not an answer).
    await place('left_leg', 'effective'); await push(a); await pull(a, b, c); await release(b, 'left_leg', 'convertTourniquetToDirectPressure'); await answer(b, 'effective');
    await b.evaluate((PID) => { const p = patients.find((x) => x.id === PID); const t = { id: 'TQ-SW', limb: 'left_leg', limbLabel: 'רגל שמאל', appliedAt: Date.now(), timeSource: 'phone', status: 'active', effectiveness: 'unknown' }; p.tourniquets.push(t); queueTourniquetAppliedEvent(p, t); }, PID);
    await mark(b, 'bleeding_continues'); await mark(b, 'effective'); await push(b); await pull(a, b, c);
    // The phone that opened the casualty lists it, with its timer, and never says pressure holds.
    v = await a.evaluate((PID) => { openPatient(PID); const p = patients.find((x) => x.id === PID); const t = activeTourniquets(p).find((x) => x.limb === 'left_leg'); return { listed: !!t, server: t?.source, own: p.tourniquets.filter((x) => x.source !== 'server').length > 0, pressure: !!document.querySelector('[data-bleed-controlled="left_leg"]'), card: document.getElementById('detail-bleeding').innerText.includes('רגל שמאל') }; }, PID);
    is(v.listed && v.server === 'server' && v.own && !v.pressure && v.card, 'the opening phone lists another phone\'s tourniquet', v);
    await release(b, 'left_leg', 'cancelLastTourniquetEntry'); await push(b); await pull(a, b, c);
    for (const p of [a, b, c]) { v = await on(p, 'left_leg'); is(v.eff === null && v.ask === 'unchecked', 'asked again after it was cancelled', v); }
    await answer(c, 'effective'); await push(c); await pull(a, b, c); for (const p of [a, b, c]) { v = await on(p, 'left_leg'); is(v.ask === 'controlled', 'one "yes" closes it everywhere (2)', v); }

    // Closed by a new tourniquet that an old version then took off without a word: the card keeps its answers.
    await place('left_leg', 'effective'); await push(a); await pull(a, b, c); await release(b, 'left_leg', 'convertTourniquetToDirectPressure'); await answer(b, 'bleeding_continues');
    await b.evaluate((PID) => addTourniquetAfterConversion(PID, 'left_leg'), PID); await mark(b, 'effective'); await push(b);
    for (const r of srv.rows) r.is_active = false;
    await pull(a, b, c); await pull(a, b, c);
    v = await c.evaluate((PID) => { openPatient(PID); const el = document.querySelector('[data-bleed-replaced="left_leg"]'); return { card: !!el, buttons: el ? el.querySelectorAll('[data-bleed-answer]').length : 0 }; }, PID);
    is(v.card && v.buttons === 2, 'the "new tourniquet on another phone" card can be answered', v);
    await answer(c, 'bleeding_continues'); v = await on(c, 'left_leg'); is(v.ask === 'bleeding', 'bleeding reported from it', v);
    await answer(c, 'effective'); await push(c); await pull(a, b, c); v = await on(a, 'left_leg'); is(v.ask === 'controlled', 'and closed', v);

    // 6k. Another phone's tourniquet came and went in the opening phone's list: ids are never reused, and a
    // button for a tourniquet that is gone never acts on another one.
    const add = (p, limb) => p.evaluate(({ PID, limb }) => { activeSweepPatientId = PID; const q = patients.find((x) => x.id === PID); q.mstart = q.mstart || {}; const n = new Set(q.tourniquets); recordSweepTreatment('tourniquet', { limb }); return q.tourniquets.find((t) => !n.has(t))?.id; }, { PID, limb });
    await add(b, 'left_arm'); await push(b); await pull(a);
    const first = await add(a, 'right_arm'); await push(a); await pull(b); await release(b, 'left_arm', 'cancelLastTourniquetEntry'); await push(b); await pull(a);
    const second = await add(a, 'left_leg'); await push(a);
    is(first && second && first !== second, 'a new id each time', { first, second });
    v = await a.evaluate(({ PID, second }) => { const p = patients.find((x) => x.id === PID); const on = () => activeTourniquets(p).map((t) => `${t.id}/${t.limb}`); const before = on();
      convertTourniquetToDirectPressure(PID, second); const after = on(); cancelLastTourniquetEntry('SRV-gone', PID); setSweepTourniquetLimb('right_leg', 'SRV-gone', PID);
      return { gone: before.filter((x) => !after.includes(x)), ids: new Set(before).size === before.length, same: on().join() === after.join() }; }, { PID, second });
    is(v.gone.join() === `${second}/left_leg` && v.ids && v.same, 'converts the one that was tapped, and nothing for one that is gone', v);
    const act = (limb) => srv.rows.filter((r) => r.is_active && r.limb === limb).length, arms = act('right_arm');
    await push(a); await pull(b, c); is(act('left_leg') === 0 && act('right_arm') === arms, 'the server released the right one', srv.rows.filter((r) => r.is_active));
    await answer(a, 'effective'); await a.evaluate(({ PID, first }) => cancelLastTourniquetEntry(first, PID), { PID, first }); await push(a); await pull(a, b, c);

    // 6l. Bleeding marked by an old version (no check kept), "controlled" elsewhere without seeing it, then the
    // tourniquet is taken off there: this phone keeps its bleeding.
    v = await a.evaluate((PID) => { const p = patients.find((x) => x.id === PID); const keep = JSON.stringify([p.bleedChecks, p.conversions]);
      TQ_EVENT_META.set('ev-late', { device: 'phone-b', leid: 'late', role: 'medic', type: 'TOURNIQUET_REASSESSMENT', at: Date.now() });
      p.bleedChecks = [{ key: 'phone-b:late', ev: 'ev-late', effective: true, seen: [], on: ['tq:x:old'], at: 1 }]; p.conversions = [];
      noteConversion(p, { id: 'TQ-OLD', limb: 'left_leg', status: 'ineffective', effectiveness: 'bleeding_continues', bleedEventKey: 'phone-a:old', lastCheckEventId: 'ev-late', appliedDeviceId: 'x', appliedLocalEventId: 'old' }, 'phone-b:rel', true);
      const out = p.bleedChecks.filter((c) => !c.effective).map((c) => c.key); [p.bleedChecks, p.conversions] = JSON.parse(keep); return out; }, PID);
    is(v.join() === 'phone-a:old', 'bleeding of an old version is not lost to a later "controlled"', v);
    // The same when that "controlled" is read only after the conversion was noted.
    v = await a.evaluate((PID) => { const p = patients.find((x) => x.id === PID); const keep = JSON.stringify([p.bleedChecks, p.conversions]);
      p.bleedChecks = []; p.conversions = []; TQ_EVENT_META.delete('ev-unread');
      noteConversion(p, { id: 'TQ-OLD', limb: 'left_leg', status: 'ineffective', effectiveness: 'bleeding_continues', bleedEventKey: 'phone-a:old', lastCheckEventId: 'ev-unread', appliedDeviceId: 'x', appliedLocalEventId: 'old' }, 'phone-b:rel2', true);
      const row = { id: 'ev-unread', patient_id: PID, device_id: 'phone-b', local_event_id: 'late2', actor_role: 'medic', type: 'TOURNIQUET_REASSESSMENT', status: 'effective', seen: [], tq_key: 'tq:x:old', local_timestamp: new Date().toISOString() };
      ingestBleedingEvents([row], null);
      const out = { bleeding: p.bleedChecks.filter((c) => !c.effective).length, read: p.bleedChecks.some((c) => c.key === 'phone-b:late2') }; [p.bleedChecks, p.conversions] = JSON.parse(keep); saveDemoState(); return out; }, PID);
    is(v.bleeding === 1 && v.read, 'nor to one that is read later', v);

    // 6h. "Bleeding continues" tapped on a tourniquet converted elsewhere meanwhile answers the question.
    await place('left_leg', 'effective'); await push(a); await pull(a, b, c);
    v = await b.evaluate((PID) => activeTourniquets(patients.find((x) => x.id === PID)).find((t) => t.limb === 'left_leg').id, PID);
    sent = await stale(b, `[data-tq-recheck="bleeding_continues"][onclick*="${v}"]`, async () => { await release(a, 'left_leg', 'convertTourniquetToDirectPressure'); await push(a); });
    v = await on(b, 'left_leg'); is(sent === 1 && v.ask === 'bleeding', 'the tap is not lost', { sent, v });
    await pull(a, c); v = await on(c, 'left_leg'); is(v.ask === 'bleeding', 'and reaches the others', v);
    await answer(c, 'effective'); await push(c); await pull(a, b, c);

    // 6i. Bleeding closed and the tourniquet converted by a phone that knew only the server row: not reopened.
    await place('left_leg', 'bleeding_continues'); await push(a);
    const g2 = await phone(browser, 'phone-g', errors); await rowsOnly(g2); await mark(g2, 'effective'); await release(g2, 'left_leg', 'convertTourniquetToDirectPressure'); await push(g2);
    await pull(a, b, c, g2); await pull(a, b, c, g2);
    for (const p of [a, b, c, g2]) { v = await on(p, 'left_leg'); is(v.ask === 'unchecked', 'closed bleeding stays closed on the recording phone', v); }
    await answer(c, 'effective'); await push(c); await pull(a, b, c, g2);
    for (const p of [a, b, c, g2]) { v = await on(p, 'left_leg'); is(v.ask === 'controlled', 'and "yes" closes it everywhere', v); }

    // 6j. Converted by a phone that knew the bleeding by the row only; another phone's "yes" closes it there too.
    await place('left_leg', 'bleeding_continues'); await push(a); await pull(c);
    const h = await phone(browser, 'phone-h', errors); await rowsOnly(h); await h.evaluate(({ PID, rows }) => applyServerTourniquets(rows.filter((r) => r.is_active), INC, rows, Date.now() + 1), { PID, rows: srv.rows });
    await release(h, 'left_leg', 'convertTourniquetToDirectPressure'); v = await on(h, 'left_leg'); is(v.ask === 'bleeding', 'still bleeding on the converting phone', v);
    await push(h); await pull(a, b, c, h); await answer(c, 'effective'); await push(c); await pull(a, b, c, h);
    for (const p of [a, b, c, h]) { v = await on(p, 'left_leg'); is(v.ask === 'controlled' && !v.conflict, 'closed everywhere, also there', v); }

    // 6f. Marked bleeding by an older version (no check kept), cancelled elsewhere: the recording phone keeps it.
    v = await a.evaluate((PID) => { const p = { id: 'x', tourniquets: [], bleedChecks: [], conversions: [{ id: 'q:1', names: ['tq:phone-a:old'], limb: 'left_leg', cancelled: true, others: [] }] };
      const t = { id: 'TQ-9', limb: 'left_leg', status: 'ineffective', effectiveness: 'bleeding_continues', appliedLocalEventId: 'old', appliedDeviceId: 'phone-a', appliedAt: Date.now() };
      noteConversion(p, t, 'q:1', true); return convertedLimbs(p).map((g) => g.status); }, PID); is(v[0] === 'bleeding', 'old bleeding is kept', v);

    assert(errors.length === 0, `uncaught page error(s): ${errors.join(' | ')}`);
    console.log('index.html: two phones, bleeding checks and conversion browser test passed');
  } finally { await browser.close(); }
}
main().catch((err) => { console.error(err.message || err); process.exit(1); });
