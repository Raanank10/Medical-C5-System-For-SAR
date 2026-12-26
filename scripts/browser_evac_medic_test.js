// Real-browser test: the PC sends a medic to the נאפ״ל when the first patient leaves for it (owner
// 2026-12-25, database/109). Reminder and its escalation to the CC after 5 minutes, choosing the medic,
// "sent" shown to everyone and overdue after 10 minutes, the medic's own phone (arrived / cannot), the
// PC asked whether a medic is there, a real no-medic alert kept until a medic takes the patient, and the
// signed-in reads (incident medics, server row). Demo mode and a stubbed server; synthetic data only.
//
// Run: npm install && node scripts/browser_evac_medic_test.js   (EVAC_MEDIC_SHOTS=<dir> saves screenshots)
const path = require('path');
const { chromium } = require('playwright');
const file = path.resolve(__dirname, '..', 'index.html');
const SHOTS = process.env.EVAC_MEDIC_SHOTS;
function assert(c, m) { if (!c) throw new Error(m); }

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1 });
    const page = await context.newPage();
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    const errors = []; page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#screen-pin-gate.active');
    await page.fill('#pin-gate-setup-new', '135790'); await page.fill('#pin-gate-setup-confirm', '135790'); await page.click('#pin-gate-setup-btn');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login');
    const shot = async (n) => { if (SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, n) }); } };
    const card = () => page.evaluate(() => { const c = document.querySelector('.screen.active [data-evac-medic-card="SITE_A"]'); return c ? { state: c.dataset.evacMedicState, text: c.innerText, btn: !!c.querySelector('button') } : null; });
    const show = (role) => page.evaluate((r) => { goTo('demo'); startRoleDashboard(r); }, role);
    await page.evaluate(() => {
      window.__p = (id) => patients.find((x) => x.id === id);
      window.__ev = (t) => state.localEvents.filter((e) => e.type === t && e.payload_json.resourceType === 'evac_point_medic').map((e) => e.payload_json);
      window.__alerts = (r) => roleAlertRows(r).filter((a) => /^EVAC_POINT_(MEDIC|NO)/.test(a.type)).map((a) => `${a.type}:${a.severity}`).join();
      window.__min = (n) => n * 60000;
      patients.splice(0, patients.length);
      const base = { events: [], location: 'בניין 3', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', trapStatus: 'not_trapped', accessibility: 'full', vitals: {}, vitalsHistory: [], txHistory: [], injuryZones: [], tourniquets: [] };
      patients.push({ ...base, id: 'p1', visualId: 'P001', triage: 'yellow', patientStatus: 'stabilizing' },
        { ...base, id: 'p2', visualId: 'P002', triage: 'red', patientStatus: 'stabilizing', assignedMedicId: 'USR-COHEN' });
    });
    await show('pc');
    assert(await card() === null, 'nothing before a patient leaves');
    await page.evaluate(() => { const p = __p('p1'); p.patientStatus = 'evacuating'; startTransit(p, 'ambulance', Date.now()); });
    await show('pc');
    assert(await card() === null, 'a patient going straight to an ambulance needs no medic at the נאפ״ל');

    // The first patient leaves for the נאפ״ל.
    await page.evaluate(() => startTransit(__p('p1'), 'evac_point', Date.now() - __min(1)));
    await show('pc');
    let c = await card();
    assert(c && c.state === 'send' && c.text.includes('פצוע ראשון בדרך לנאפ״ל') && c.text.includes('P001') && c.btn, `the PC is asked to send a medic (${JSON.stringify(c)})`);
    assert(await page.evaluate(() => __alerts('pc') === 'EVAC_POINT_MEDIC_NEEDED:high' && __alerts('cc') === ''), 'PC only at first');
    await shot('1_pc_reminder.png');
    await page.click('[data-cmd-tab="supply"]');
    assert(await page.locator('[data-evac-medic-card="SITE_A"]').isVisible(), 'the reminder stays on every tab');
    await show('rcc'); await page.evaluate(() => { rccDemoIncidentOpen = true; renderRoleDashboard('rcc'); });
    c = await card();
    assert(c && c.text.includes('עדיין לא נשלח חובש') && !c.btn, `the rescue chain sees that nobody was sent, with no button (${JSON.stringify(c)})`);
    await page.evaluate(() => { __p('p1').evacSentAt -= __min(5); });
    assert(await page.evaluate(() => __alerts('pc') === 'EVAC_POINT_MEDIC_NEEDED:critical' && __alerts('cc') === 'EVAC_POINT_MEDIC_NEEDED:critical'), 'after 5 minutes the CC too');
    await show('cc'); c = await card();
    assert(c && c.btn, 'the CC can send one after the escalation');

    // Choose.
    await show('pc'); await page.click('[data-evac-medic-send="SITE_A"]'); await page.waitForSelector('#transit-sheet'); await page.waitForTimeout(400);
    const sheet = await page.evaluate(() => [...document.querySelectorAll('#transit-sheet [data-transit-choice]')].map((b) => ({ k: b.dataset.transitChoice, t: b.innerText, h: b.getBoundingClientRect().height, b: b.getBoundingClientRect().bottom })));
    assert(sheet.map((x) => x.k).join() === 'm0,m1,there,cancel' && sheet.every((x) => x.h >= 48 && x.b <= 844), `medics, "already there", cancel (${JSON.stringify(sheet)})`);
    assert(sheet[0].t.includes('אחד אדום') && sheet[1].t.includes('בלי פצועים'), `each medic with the patients still at the site (${JSON.stringify(sheet)})`);
    await shot('2_pick_medic.png');
    await page.click('[data-transit-choice="m0"]');
    let e = await page.evaluate(() => __ev('MEDICAL_REINFORCEMENT_REQUESTED'));
    assert(e.length === 1 && e[0].assignedTo === 'USR-COHEN' && await page.evaluate(() => __alerts('pc') === '' && __alerts('cc') === ''), `sent (${JSON.stringify(e)})`);
    for (const role of ['pc', 'cc', 'rcc']) {
      await show(role); if (role === 'rcc') await page.evaluate(() => { rccDemoIncidentOpen = true; renderRoleDashboard('rcc'); });
      c = await card();
      assert(c && c.state === 'sent' && c.text.includes('חובש בדרך לנאפ״ל') && c.text.includes('עדיין לא אישר הגעה') && c.btn === (role === 'pc'), `${role} sees a medic on the way (${JSON.stringify(c)})`);
      if (role === 'pc') await shot('3_medic_on_the_way.png');
    }
    // The PC changes the medic at once: the second one is called, the first no longer is.
    await show('pc'); await page.click('[data-evac-medic-send="SITE_A"]'); await page.waitForSelector('#transit-sheet'); await page.click('[data-transit-choice="m1"]');
    const swap = await page.evaluate(() => { const first = evacPointMedicOf('SITE_A').assignedTo; const r = { first, called: __ev('MEDICAL_REINFORCEMENT_REQUESTED').map((x) => x.assignedTo).sort().join(), mine: !!myEvacMedicCall() }; return r; });
    assert(swap.first !== 'USR-COHEN' && swap.called.split(',').length === 2 && !swap.mine, `another medic replaces the first (${JSON.stringify(swap)})`);
    await page.click('[data-evac-medic-send="SITE_A"]'); await page.waitForSelector('#transit-sheet'); await page.click('[data-transit-choice="m0"]');
    await page.evaluate(() => { evacPointMedicOf('SITE_A').sentAt -= __min(10); });
    await show('pc'); c = await card();
    assert(c.btn && c.text.includes('10 דק׳') && await page.evaluate(() => __alerts('pc') === 'EVAC_POINT_MEDIC_UNCONFIRMED:high'), `10 minutes with no confirmation alerts the PC (${JSON.stringify(c)})`);
    assert(await page.evaluate(() => __alerts('cc') === ''), 'not the CC yet');
    await page.evaluate(() => { evacPointMedicOf('SITE_A').sentAt -= __min(5); });
    assert(await page.evaluate(() => __alerts('pc') === 'EVAC_POINT_MEDIC_UNCONFIRMED:critical' && __alerts('cc') === 'EVAC_POINT_MEDIC_UNCONFIRMED:critical'), 'after 15 minutes the CC too');
    await show('cc'); c = await card();
    assert(c.btn && c.text.includes('15 דק׳'), `the CC can send another medic (${JSON.stringify(c)})`);
    await show('pc');

    // Sent is not there: the patient arrives first.
    await page.evaluate(() => { markPatientArrivedAtEvacPoint('p1'); }); // no question for a medic; the PC gets one
    assert(await page.locator('#transit-sheet [data-transit-choice="no_medic"]').isVisible(), 'the PC is asked whether a medic is there');
    await shot('5_pc_arrival.png');
    assert(await page.evaluate(() => !__p('p1').evacPointArrivedAt), 'nothing is recorded before the answer');
    await page.click('#transit-sheet [data-transit-choice="no_medic"]');
    let s = await page.evaluate(() => ({ ev: state.localEvents.find((x) => x.type === 'PATIENT_EVAC_POINT_ARRIVED').payload_json, a: ['pc', 'cc', 'rcc', 'medic'].map(__alerts) }));
    assert(s.ev.medic_present === false && s.a.every((x) => x.includes('EVAC_POINT_NO_MEDIC:critical')), `no medic there: everyone is alerted although one was sent (${JSON.stringify(s)})`);

    // The medic's phone.
    await page.evaluate(() => { activeRoleDashboard = 'medic'; goTo('dashboard'); refreshActiveScreenData(); });
    assert((await page.locator('#evac-medic-banner').innerText()).includes('נשלחת לנאפ״ל'), 'the medic who was sent sees it');
    await shot('4_medic_phone.png');
    await page.click('[data-evac-medic-answer="denied"]');
    assert(await page.evaluate(() => document.getElementById('evac-medic-banner').style.display === 'none' && __ev('MEDICAL_REINFORCEMENT_STATUS_UPDATED')[0].status === 'denied'), 'cannot: recorded and closed');
    await show('pc'); c = await card();
    assert(c.state === 'send' && c.text.includes('לא יכול') && c.btn, `back to the PC (${JSON.stringify(c)})`);
    await page.click('[data-evac-medic-send="SITE_A"]'); await page.waitForSelector('#transit-sheet'); await page.click('[data-transit-choice="m0"]');
    await page.evaluate(() => { goTo('dashboard'); refreshActiveScreenData(); });
    await page.click('[data-evac-medic-answer="arrived"]');
    assert(await page.evaluate(() => __alerts('pc') === 'EVAC_POINT_NO_MEDIC:critical'), 'arrived: the reminder closes, the patient alert waits for the medic to take the patient');
    await page.evaluate(() => { activeRoleDashboard = 'medic'; markPatientArrivedAtEvacPoint('p1'); });
    assert(await page.evaluate(() => __alerts('pc') === '' && !document.getElementById('transit-sheet')), 'the medic took the patient: no alert, no question');
    await page.evaluate(() => { const p = __p('p2'); p.patientStatus = 'evacuating'; startTransit(p, 'evac_point', Date.now() - __min(9)); });
    assert(await page.evaluate(() => __alerts('pc') === ''), 'a medic is there: no reminder for the next patient');
    // The first patient was handed over: the point is empty and p2 is still on the way, so the PC is asked again.
    await page.evaluate(() => { const p = __p('p1'), d = evacPointMedicOf('SITE_A'); p.evacPointArrivedAt = p.evacPointMedicAt = Date.now() - __min(6); d.sentAt = Date.now() - __min(8); d.updatedAt = Date.now() - __min(7); handoverPatient('p1'); p.handedOverAt = Date.now() - __min(2); });
    await show('pc'); c = await card();
    assert(c && c.state === 'send' && c.text.includes('הנאפ״ל התרוקן ופצוע נוסף בדרך') && c.text.includes('P002') && c.text.includes('2 דק׳') && c.btn, `the point emptied: asked again, counted from then (${JSON.stringify(c)})`);
    await shot('6_point_emptied.png');
    assert(await page.evaluate(() => __alerts('pc') === 'EVAC_POINT_MEDIC_NEEDED:high' && __alerts('cc') === ''), 'the PC first, again');
    await page.click('[data-evac-medic-send="SITE_A"]'); await page.waitForSelector('#transit-sheet'); await page.click('[data-transit-choice="there"]');
    assert(await page.evaluate(() => __alerts('pc') === ''), 'one tap when the medic stayed');

    // Signed in: who can be sent, and the server's row.
    s = await page.evaluate(async () => {
      const out = {}, calls = [];
      const data = { incident_memberships: [{ profile_id: 'u2' }, { profile_id: 'u3' }], profiles: [{ id: 'u2', display_name: 'חובש <b>ב', role: 'medic' }], patients: [{ created_by: 'u2', current_triage: 'red', current_status: 'identified' }, { created_by: 'u2', current_triage: 'red', current_status: 'handed_over' }] };
      const q = (t) => { const o = { then: (r) => r({ data: data[t], error: null }) }; ['select', 'eq', 'is', 'in', 'order'].forEach((m) => { o[m] = (...a) => { calls.push([t, m, ...a].join()); return o; }; }); return o; };
      getSupabaseClient = () => ({ from: q });
      currentUser = { id: 'u1', role: 'pc', display_name: 'חוג״ד' }; activeIncident = { id: 'x' };
      out.list = await loadEvacMedicChoices('SITE_A'); out.readOnly = calls.includes('incident_memberships,is,read_only_since,');
      getSupabaseClient = () => ({ from: () => { throw new Error('offline'); } }); out.offline = await loadEvacMedicChoices('SITE_A');
      await openEvacMedicSheet('SITE_A'); out.offText = document.getElementById('transit-sheet').innerText; closeTransitSheet();
      getOutbox().forEach((e) => { e.synced = true; });
      patients.forEach((p) => { p.evacPointMedicAt = null; });
      const ago = (m) => new Date(Date.now() - m * 60000).toISOString(), row = { id: 'r1', assigned_to: 'u2', medic_name: 'חובש ב', status: 'assigned', sent_at: ago(2), sent_by_name: 'חוג״ד', updated_at: ago(2) };
      applyEvacPointMedic(row, 'SITE_A'); out.applied = evacPointMedicOf('SITE_A').name;
      currentUser = { id: 'u3', role: 'medic' }; out.other = !!myEvacMedicCall();
      currentUser = { id: 'u2', role: 'medic' }; out.mine = !!myEvacMedicCall(); answerEvacMedic('arrived');
      const last = getOutbox().filter((e) => e.type === 'MEDICAL_REINFORCEMENT_STATUS_UPDATED').pop(); out.sent = [last.payload_json.server_request_id, last.payload_json.status, last.synced];
      applyEvacPointMedic(row, 'SITE_A'); out.keepsLocal = evacPointMedicOf('SITE_A').status;
      // A medic was there and the patient was handed over: known from the server, also on the CC's overview.
      const trip = { ...patients.find((x) => x.id === 'p2'), patientStatus: 'evacuating', tripPending: false, evacPointArrivedAt: null, evacPointMedicAt: null, transitDestination: 'evac_point', evacSentAt: Date.now() - 8 * 60000 };
      out.overview = [evacPointMedicAlertObjects([trip], null, 'x', null).length, evacPointMedicAlertObjects([trip], null, 'x', Date.now() - 60 * 60000).length];
      applyEvacPointMedic({ id: null, medic_seen_at: ago(60) }, 'SITE_A'); getOutbox().forEach((e) => { e.synced = true; });
      applyEvacPointMedic({ id: null, medic_seen_at: ago(60) }, 'SITE_A'); out.seen = [!!evacMedicSeenAt(), evacPointMedicOf()];
      // The server says the point emptied (database/110), with or without a medic ever sent.
      out.left = [null, 'r9'].map((id) => { const n = evacPointMedicNeedOf([trip], evacPointMedicFromRow({ id, status: 'left', updated_at: ago(3), sent_at: id ? ago(50) : null }), null); return [n.kind, n.again, n.minutes].join(); });
      // Destination never received: no medic is asked for.
      out.unknown = evacPointMedicNeedOf([{ ...trip, transitDestination: undefined, tripPending: true, tripPendingSince: 1 }], null);
      // A reply that lands after the incident was switched is dropped.
      getSupabaseClient = () => ({ rpc: async () => ({ data: [{ id: 'zz', status: 'arrived', sent_at: ago(1), updated_at: ago(1) }], error: null }) });
      await pullEvacPointMedic('incident-left-behind'); out.late = evacPointMedicOf();
      // Another company's medic is said, not hidden.
      data.incident_memberships = [{ profile_id: 'u9', role_at_incident: 'medic' }]; data.profiles = []; currentUser = { id: 'u1', role: 'pc' };
      getSupabaseClient = () => ({ from: q }); await openEvacMedicSheet('SITE_A'); out.hidden = document.getElementById('transit-sheet').innerText; closeTransitSheet();
      return out;
    });
    assert(s.overview.join() === '1,0' && s.left.join('|') === 'send,true,3|send,true,3' && s.seen[0] && s.seen[1] === null && s.unknown === null && s.late === null && s.hidden.includes('חובש אחד מפלוגה אחרת'), `medic seen outlives the handover; unknown destination, late reply and hidden medics (${JSON.stringify(s)})`);
    assert(s.list.length === 1 && s.list[0].note === 'פצוע אחד באתר · אחד אדום' && s.readOnly, `signed in: the incident's working medics, with what is still at the site (${JSON.stringify(s)})`);
    assert(s.offline === null && s.offText.includes('אין חיבור לשרת') && s.offText.includes('כבר יש חובש'), `offline is said (${s.offText})`);
    assert(s.applied === 'חובש ב' && s.mine && !s.other && s.sent.join() === 'r1,arrived,false' && s.keepsLocal === 'arrived', `only the medic who was sent is called; the answer waits for the push (${JSON.stringify(s)})`);
    assert(!errors.length, `page errors: ${errors.join(' | ')}`);
    console.log('browser_evac_medic_test: passed - reminder on the first patient, CC after 5 minutes, choice with load, sent is not there, 10 minute alert, medic answers, PC asked on arrival, signed-in reads');
  } finally { await browser.close(); }
})().catch((e) => { console.error('browser_evac_medic_test: FAILED -', e.message); process.exit(1); });
