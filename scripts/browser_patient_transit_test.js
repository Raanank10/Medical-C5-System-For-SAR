// Real-browser test of WP-32 step 4 (owner 2026-11-26 / 2026-12-25, database/109): following a patient
// from the extraction to the destination.
// 1. RCC: "חולץ" asks where to. Cancel records nothing; ambulance / נאפ״ל goes into the event.
// 2. RPC/RCC mark the arrival and say whether a medic is there. No medic: an alert at once to medics,
//    PC, CC, RPC and RCC, until a medic takes over; the arrival time does not move.
// 3. Ambulance: the rescue chain stops the clock, the patient stays open for the MIST handover; no
//    ambulance there: the same sheet puts the patient at the נאפ״ל.
// 4. Medic: "יצא לפינוי" asks where to; on the way to an ambulance the bar offers the handover and,
//    under "עוד", "אין אמבולנס"; "קיבלתי את הפצוע" takes over from the rescue team.
// 5. Another phone (get_patient_transit rows): clocks, sender, banner once per problem; an ended trip
//    clears the rescue clock; a patient whose trip was not pulled yet raises nothing; black never.
// 6. RCC in the all-incidents table gets the alert too.
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_patient_transit_test.js
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';
const SHOTS = process.env.TRANSIT_SHOTS || '';

function assert(condition, message) { if (!condition) throw new Error(message); }

async function freshPage(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => { errors.push(`unexpected dialog: ${d.message()}`); d.accept(); });
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  await page.fill('#pin-gate-setup-new', PIN); await page.fill('#pin-gate-setup-confirm', PIN); await page.click('#pin-gate-setup-btn');
  await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login', null, { timeout: 5000 });
  await page.evaluate(() => {
    window.__add = (id, extra) => patients.push({ events: [], location: 'בניין 3', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', trapStatus: 'not_trapped', accessibility: 'full', vitals: {}, vitalsHistory: [], txHistory: [], injuryZones: [], tourniquets: [],
      lastVitalsAt: Date.now() - 60000, createdAt: new Date().toISOString(), patientStatus: 'stabilizing', triage: 'yellow', id, visualId: id.toUpperCase(), ...extra });
    window.__p = (id) => patients.find((x) => x.id === id);
    window.__ev = (id, type) => getOutbox().filter((e) => e.patient_id === id && e.type === type).map((e) => e.payload_json);
    window.__alerts = (role) => roleAlertRows(role).filter((a) => a.patientId && /^EVAC_/.test(a.type)).map((a) => `${a.patientId}:${a.type}:${a.severity}`).sort();
    window.__rcc = () => { activeRoleDashboard = 'rcc'; rccDemoIncidentOpen = true; rescueActiveSiteId = 'SITE_A'; goTo('role-dashboard'); renderRoleDashboard('rcc'); };
  });
  return { context, page, errors };
}
const choose = (page, key) => page.click(`#transit-sheet [data-transit-choice="${key}"]`);
const shot = async (page, name, sel) => {
  if (!SHOTS) return;
  if (sel) await page.evaluate((s) => { const e = document.querySelector(s); if (e) window.scrollTo(0, e.getBoundingClientRect().top + scrollY - 330); }, sel);
  await page.waitForTimeout(400); await page.screenshot({ path: path.join(SHOTS, name) });
};

async function rescue(browser) {
  const { context, page, errors } = await freshPage(browser);
  await page.evaluate(() => {
    patients.splice(0, patients.length);
    ensureSiteStatusFields('SITE_A').t0 = new Date(Date.now() - 25 * 60000).toISOString();
    __add('r1', { trapStatus: 'trapped', triage: 'red' }); __add('r2', { trapStatus: 'trapped' });
    __rcc();
  });
  await page.click('[data-rescue-extract="r1"]');
  await page.waitForTimeout(400); // the sheet slides up for 0.2 s
  await shot(page, '1_destination.png');
  const layout = await page.evaluate(() => { const b = [...document.querySelectorAll('#transit-sheet button')].map((x) => x.getBoundingClientRect()); return b.every((r) => r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight && r.height >= 48); });
  assert(layout, 'every sheet button is inside a 390x844 screen and at least 48px high');
  await choose(page, 'cancel');
  assert(await page.evaluate(() => __p('r1').trapStatus === 'trapped' && !__ev('r1', 'PATIENT_EXTRACTED').length && !document.getElementById('transit-sheet')), 'cancel records nothing');
  await page.click('[data-rescue-extract="r1"]'); await choose(page, 'evac_point');
  await page.click('[data-rescue-extract="r2"]'); await choose(page, 'ambulance');
  let s = await page.evaluate(() => ({ e1: __ev('r1', 'PATIENT_EXTRACTED'), e2: __ev('r2', 'PATIENT_EXTRACTED'), t1: document.querySelector('[data-rescue-transit="r1"]').innerText, t2: document.querySelector('[data-rescue-transit="r2"]').innerText, a: __alerts('rcc') }));
  assert(s.e1.length === 1 && s.e1[0].next === 'evac_point' && s.e2[0].next === 'ambulance', `the destination is in the event (${JSON.stringify([s.e1, s.e2])})`);
  assert(s.t1.includes('בדרך לנאפ״ל · 0 דק׳') && s.t1.includes('מ״פ חילוץ') && s.t2.includes('בדרך לאמבולנס') && !s.a.length, `the clock starts, with who sent the patient (${JSON.stringify(s)})`);

  // 12 minutes with no arrival: everyone is alerted.
  await page.evaluate(() => { __p('r1').evacSentAt -= 12 * 60000; __p('r2').evacSentAt -= 21 * 60000; __rcc(); });
  s = await page.evaluate(() => ({ roles: Object.fromEntries(['medic', 'pc', 'cc', 'rpc', 'rcc', 'physician'].map((r) => [r, __alerts(r)])), issue: document.querySelector('[data-rescue-transit="r1"]').dataset.transitIssue }));
  Object.entries(s.roles).forEach(([r, a]) => assert([...a].sort().join() === 'r1:EVAC_TRANSIT_LONG:high,r2:EVAC_TRANSIT_LONG:critical', `${r} is alerted: 10 minutes warns, 20 is critical (got ${a})`));
  assert(s.issue === 'transit', 'the row shows the problem');
  await shot(page, '2_on_the_way.png', '[data-rescue-transit="r1"]');

  // Arrival with no medic.
  await page.click('[data-rescue-arrived="r1"]');
  await shot(page, '3_arrival.png');
  await choose(page, 'no_medic');
  s = await page.evaluate(() => ({ e: __ev('r1', 'PATIENT_EVAC_POINT_ARRIVED'), text: document.querySelector('[data-rescue-transit="r1"]').innerText, medic: __alerts('medic'), at: __p('r1').evacPointArrivedAt }));
  assert(s.e.length === 1 && s.e[0].medic_present === false && s.e[0].place === 'evac_point', `arrival without a medic is recorded as such (${JSON.stringify(s.e)})`);
  assert(s.text.includes('בלי חובש') && s.medic.includes('r1:EVAC_POINT_NO_MEDIC:critical'), `no medic: an alert at once (${JSON.stringify(s)})`);
  await page.evaluate(() => { __p('r1').evacPointArrivedAt -= 4 * 60000; __rcc(); });
  await shot(page, '4_no_medic.png', '[data-rescue-transit="r1"]');

  // Ambulance: the sheet also covers "no ambulance there".
  await page.click('[data-rescue-arrived="r2"]');
  assert(await page.evaluate(() => [...document.querySelectorAll('#transit-sheet [data-transit-choice]')].map((b) => b.dataset.transitChoice).join()) === 'ambulance,medic,no_medic,cancel', 'ambulance arrival also offers the נאפ״ל');
  await choose(page, 'ambulance');
  s = await page.evaluate(() => ({ st: __p('r2').patientStatus, text: document.querySelector('[data-rescue-transit="r2"]').innerText, a: __alerts('pc').filter((x) => x.startsWith('r2')), btn: !!document.querySelector('[data-rescue-arrived="r2"]'), stage: rescueEvacStage(__p('r2')), place: __ev('r2', 'PATIENT_EVAC_POINT_ARRIVED')[0].place }));
  assert(s.st === 'evacuating' && s.stage === 'moving' && s.text.includes('ממתין למסירת MIST') && !s.a.length && !s.btn && s.place === 'ambulance', `at the ambulance the clock stops and the patient stays open (${JSON.stringify(s)})`);
  await page.evaluate(() => { __p('r2').evacPointArrivedAt -= 31 * 60000; });
  s = await page.evaluate(() => roleAlertRows('pc').find((a) => a.patientId === 'r2' && a.type === 'EVAC_POINT_WAIT_LONG'));
  assert(s && s.title.includes('חסרה מסירת MIST') && s.actionRequired === 'complete_handover', `30 minutes later the missing handover is an alert (${JSON.stringify(s)})`);

  // A wrong "at the ambulance" can be corrected; the first arrival time stays.
  await page.evaluate(() => __rcc());
  const ambAt = await page.evaluate(() => __p('r2').evacPointArrivedAt);
  await page.click('[data-rescue-not-ambulance="r2"]'); await choose(page, 'no_medic');
  s = await page.evaluate(() => ({ at: __p('r2').evacPointArrivedAt, e: __ev('r2', 'PATIENT_EVAC_POINT_ARRIVED').map((x) => x.place + x.medic_present).sort().join(), a: __alerts('cc').filter((x) => x.startsWith('r2')), ack: renderAlertCard(roleAlertRows('cc').find((x) => x.patientId === 'r2' && x.type === 'EVAC_POINT_NO_MEDIC')).includes('ack-btn') }));
  assert(s.at === ambAt && s.e === 'ambulancefalse,evac_pointfalse' && s.a.join() === 'r2:EVAC_POINT_NO_MEDIC:critical' && !s.ack, `not at the ambulance: no-medic alert, arrival time kept, no "בטיפול" on a trip alert (${JSON.stringify(s)})`);

  // The medic takes over; the arrival time stays.
  const before = await page.evaluate(() => __p('r1').evacPointArrivedAt);
  await page.evaluate(() => { activeRoleDashboard = 'medic'; openPatient('r1'); });
  await page.click('#detail-bottom-bar .bar-main-btn:has-text("קיבלתי את הפצוע")');
  s = await page.evaluate(() => ({ at: __p('r1').evacPointArrivedAt, medicAt: __p('r1').evacPointMedicAt, a: __alerts('medic').filter((x) => x.startsWith('r1')), label: patientStatusLabel(__p('r1')) }));
  assert(s.at === before && s.medicAt && !s.a.length && s.label.includes('בנאפ״ל'), `a medic took over: alert gone, arrival time kept (${JSON.stringify(s)})`);

  // Overview: the alert is seen without opening the incident.
  await page.evaluate(() => { __p('r1').evacPointMedicAt = null; activeRoleDashboard = 'rcc'; rccDemoIncidentOpen = false; goTo('role-dashboard'); renderRoleDashboard('rcc'); });
  assert(await page.locator('[data-rcc-transit-alert="r1"]').isVisible(), 'the all-incidents table shows the open trip alert');
  assert(!errors.length, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

async function medic(browser) {
  const { context, page, errors } = await freshPage(browser);
  await page.evaluate(() => { patients.splice(0, patients.length); activeRoleDashboard = 'medic'; __add('m1', {}); __add('m2', { triage: 'black' }); openPatient('m1'); });
  await page.click('[data-transit-send="m1"]');
  assert((await page.textContent('#transit-sheet')).includes('עדיף שחובש ילווה את הפצוע עד האמבולנס'), 'the ambulance option recommends a medic along');
  await choose(page, 'ambulance');
  let s = await page.evaluate(() => ({ e: __ev('m1', 'PATIENT_STATUS_UPDATED'), label: patientStatusLabel(__p('m1')), bar: document.querySelectorAll('#detail-bottom-bar .btn-primary')[1].innerText }));
  assert(s.e.length === 1 && s.e[0].status === 'evacuating' && s.e[0].destination === 'ambulance' && s.label === 'בדרך לאמבולנס' && s.bar.includes('הועבר למד״א'), `to the ambulance: handover is the main action (${JSON.stringify(s)})`);
  await page.click('#detail-bar-more-btn'); await page.click('[data-transit-to-point="m1"]');
  s = await page.evaluate(() => ({ at: isAtEvacPoint(__p('m1')), e: __ev('m1', 'PATIENT_EVAC_POINT_ARRIVED'), no: C5Rules.evacPointWithoutMedic(__p('m1')) }));
  assert(s.at && s.e[0].place === 'evac_point' && s.e[0].medic_present === true && !s.no, `no ambulance: at the נאפ״ל with a medic (${JSON.stringify(s)})`);
  // A treatment on the way keeps the trip running.
  s = await page.evaluate(() => { __add('m3', { patientStatus: 'evacuating', evacSentAt: Date.now() - 12 * 60000, transitDestination: 'ambulance', mstart: {} }); activeSweepPatientId = 'm3'; recordSweepTreatment('airway'); const el = document.createElement('div'); el.innerHTML = renderCasualtyLocationBoard(['SITE_A']); return { st: __p('m3').patientStatus, a: __alerts('medic').filter((x) => x.startsWith('m3:EVAC')), toPoint: el.innerHTML.includes("markPatientArrivedAtEvacPoint('m3')"), listed: el.innerHTML.includes('לאמבולנס') }; });
  assert(s.st === 'evacuating' && s.a.length === 1, `a treatment does not end the trip (${JSON.stringify(s)})`);
  assert(s.listed && !s.toPoint, `the location board has no one-tap "at the נאפ״ל" for a patient going to an ambulance (${JSON.stringify(s)})`);
  s = await page.evaluate(() => { markPatientAtCollectionPoint('m2'); __p('m2').evacSentAt = Date.now() - 90 * 60000; return __alerts('pc').filter((x) => x.startsWith('m2')); });
  assert(!s.length, 'black never alerts');
  assert(!errors.length, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

async function otherPhone(browser) {
  const { context, page, errors } = await freshPage(browser);
  const s = await page.evaluate(async () => {
    const out = {}, ago = (m) => new Date(Date.now() - m * 60000).toISOString();
    patients.splice(0, patients.length);
    currentUser = { id: 'u1', role: 'medic', display_name: 'חובש' };
    const rec = (id) => remotePatientRecord({ id, incident_id: 'x', visual_id: id, current_triage: 'red', current_status: 'evacuating', status_recorded_at: ago(45), access_status: 'free' });
    patients.push(rec('o1'), rec('o2'));
    out.beforePull = __alerts('medic');
    applyPatientTransit([{ id: 'o1', destination: 'evac_point', sent_at: ago(45), sent_by_name: 'מ״מ <b>בדיקה</b>', sent_by_role: 'rpc', arrived_at: ago(5), arrived_role: 'rpc', medic_at: null },
      { id: 'o2', destination: 'ambulance', sent_at: ago(12), sent_by_name: 'חובש ב', sent_by_role: 'medic' }], 'SITE_A');
    out.after = __alerts('medic'); out.sender = transitSenderText(__p('o1'));
    await new Promise((r) => setTimeout(r, 400));
    out.banner = document.getElementById('evac-point-banner')?.innerText || '';
    closeEvacPointBanner(); checkTransitIssues(); await new Promise((r) => setTimeout(r, 400));
    out.again = !!document.getElementById('evac-point-banner');
    // The trip lands after the "sent" banner is drawn: the open lines say where to, in place (same
    // banner, no new buzz, same closing time). n3's trip did not come, n4 is already
    // back at the site so neither gets a guessed destination. n6 has an unsent vitals
    // entry, which does not hold back where it goes.
    patients.splice(0, patients.length); patients.push(rec('n1'), rec('n2'), rec('n3'), rec('n4'), rec('n6'));
    patients.forEach((p) => { p.evacSentAt = Date.now() - 60000; }); // just left: no overdue alert, which has its own banner
    const line = () => ['n1', 'n2', 'n3', 'n4', 'n6'].map((id) => document.querySelector(`#evac-point-banner [data-evac-text="${id}"]`)?.textContent);
    patients.forEach((p) => noteEvacPointNews(p, 'sent', Date.now()));
    await new Promise((r) => setTimeout(r, 400)); out.lateBefore = line();
    const el = document.getElementById('evac-point-banner'), timer = _evacPointBannerTimer, buzz = haptic; let buzzes = 0; haptic = () => { buzzes++; };
    __p('n4').patientStatus = 'stabilizing';
    const pend = patientsWithPendingLocalEdits; patientsWithPendingLocalEdits = () => new Set(['n6']); // an edit not sent yet
    applyPatientTransit([{ id: 'n1', destination: 'evac_point', sent_at: ago(1) }, { id: 'n2', destination: 'ambulance', sent_at: ago(1) }, { id: 'n4', destination: 'evac_point', sent_at: ago(1) }, { id: 'n6', destination: 'ambulance', sent_at: ago(1) }], 'SITE_A');
    out.labels = ['n1', 'n2', 'n3', 'n6'].map((id) => patientStatusLabel(__p(id)));
    out.queue = companyEvacuationPriorityRows(patients.filter((p) => p.id === 'n2' || p.id === 'n3'));
    // What this phone recorded about the trip itself still wins until it is sent.
    patients.push(rec('m1'), rec('m2')); startTransit(__p('m1'), 'ambulance', Date.now()); markPatientArrivedAtEvacPoint('m2');
    patientsWithPendingLocalEdits = () => new Set(['m1', 'm2']);
    applyPatientTransit([{ id: 'm1', destination: 'evac_point', sent_at: ago(9) }, { id: 'm2', destination: 'ambulance', sent_at: ago(9) }], 'SITE_A');
    out.own = ['m1', 'm2'].map((id) => patientStatusLabel(__p(id))); patients.splice(patients.length - 2, 2);
    patientsWithPendingLocalEdits = pend;
    out.lateAfter = line(); await new Promise((r) => setTimeout(r, 400));
    out.lateSame = [document.getElementById('evac-point-banner') === el, _evacPointBannerTimer === timer, buzzes].join(); haptic = buzz;
    // The trip says it already arrived: the line never turns into "on the way"; the arrival has its own banner.
    closeEvacPointBanner(); patients.splice(0, patients.length); patients.push(rec('n5'));
    noteEvacPointNews(__p('n5'), 'sent', Date.now()); await new Promise((r) => setTimeout(r, 400));
    applyPatientTransit([{ id: 'n5', destination: 'evac_point', sent_at: ago(4), arrived_at: ago(1), arrived_role: 'medic', medic_at: ago(1) }], 'SITE_A');
    out.arrivedLine = document.querySelector('#evac-point-banner [data-evac-text="n5"]')?.textContent;
    await new Promise((r) => setTimeout(r, 400)); out.arrivedBanner = document.getElementById('evac-point-banner')?.innerText || ''; closeEvacPointBanner();
    // The same before the banner is drawn: an ambulance arrival has no banner of its own to correct it.
    patients.splice(0, patients.length); patients.push(rec('n7')); noteEvacPointNews(__p('n7'), 'sent', Date.now());
    applyPatientTransit([{ id: 'n7', destination: 'ambulance', sent_at: ago(4), arrived_at: ago(1), arrived_role: 'medic', medic_at: ago(1) }], 'SITE_A');
    await new Promise((r) => setTimeout(r, 400)); out.arrivedFirst = document.querySelector('#evac-point-banner [data-evac-text="n7"]')?.textContent; closeEvacPointBanner();
    // The trip answers before the status: the status pull asks for it again, once, not 45 seconds later.
    // While a trip pull is still running (the usual order) there is no second call.
    const client = getSupabaseClient, inc = SITE_TO_INCIDENT_ID.SITE_A; let calls = 0, hold = null;
    const row = (id) => ({ id, incident_id: inc, visual_id: id, version: 1, current_triage: 'red', current_status: 'evacuating', status_recorded_at: ago(1), access_status: 'free' });
    const run = async (id, tripFirst) => {
      patients.splice(0, patients.length); calls = 0; hold = null;
      const q = { select: () => q, eq: () => q, then: (ok) => Promise.resolve({ error: null, data: q.t === 'patients' ? [row(id)] : [] }).then(ok) };
      getSupabaseClient = () => ({ from: (t) => { q.t = t; return q; }, rpc: async (name) => {
        if (name !== 'get_patient_transit') return { error: { message: 'no function' } };
        calls++; if (!tripFirst) await new Promise((r) => { hold = r; });
        return { error: null, data: [{ id, destination: 'ambulance', sent_at: ago(1) }] }; } });
      const trip = pullPatientTransit(inc); if (tripFirst) await trip;
      await pullProjectedPatientState(inc); if (hold) hold(); await trip; await new Promise((r) => setTimeout(r, 400));
      const text = document.querySelector(`#evac-point-banner [data-evac-text="${id}"]`)?.textContent; closeEvacPointBanner(); return [calls, text].join();
    };
    // Answered while running, read before the send (no row): looked at again when it answers.
    const early = async () => {
      patients.splice(0, patients.length); calls = 0; hold = null;
      const q = { select: () => q, eq: () => q, then: (ok) => Promise.resolve({ error: null, data: q.t === 'patients' ? [row('n10')] : [] }).then(ok) };
      getSupabaseClient = () => ({ from: (t) => { q.t = t; return q; }, rpc: async () => { if (++calls === 1) { await new Promise((r) => { hold = r; }); return { error: null, data: [] }; } return { error: null, data: calls === 2 && window.__never ? [] : [{ id: 'n10', destination: 'ambulance', sent_at: ago(1) }] }; } });
      const trip = pullPatientTransit(inc); await pullProjectedPatientState(inc); hold(); await trip; await new Promise((r) => setTimeout(r, 400));
      const label = patientStatusLabel(__p('n10')); closeEvacPointBanner(); return [calls, label].join();
    };
    out.early = await early(); window.__never = true; out.earlyNever = await early(); window.__never = false;
    // An arrival marked here and already sent while an older trip answer was on its way is not undone.
    patients.splice(0, patients.length); patients.push(rec('s1')); startTransit(__p('s1'), 'evac_point', Date.now() - 60000); __p('s1').evacPointArrivedAt = Date.now();
    applyPatientTransit([{ id: 's1', destination: 'evac_point', sent_at: ago(1) }], 'SITE_A', { at: Date.now() - 1000, pending: new Set(['s1']) });
    out.sentWhileReading = Number.isFinite(__p('s1').evacPointArrivedAt);
    // The arrival came without its trip and an entry is unsent: the trip still says where and with whom.
    patients.push(rec('s2')); applyEvacPointArrivals([{ id: 's2', evac_point_arrived_at: ago(3), evac_point_arrived_role: 'rpc' }]);
    const pend2 = patientsWithPendingLocalEdits; patientsWithPendingLocalEdits = () => new Set(['s2']);
    applyPatientTransit([{ id: 's2', destination: 'ambulance', sent_at: ago(4), arrived_at: ago(3), arrived_role: 'rpc' }], 'SITE_A');
    patientsWithPendingLocalEdits = pend2; __p('s2').evacPointMedicUnknownSince = null;
    out.arrivedNoTrip = [patientStatusLabel(__p('s2')), transitIssue(__p('s2'))?.kind || ''].join();
    // Sent again after coming back: the earlier trip's ambulance and medic are not reused.
    patients.push(rec('s3')); Object.assign(__p('s3'), { patientStatus: 'stabilizing', tripPending: false, transitDestination: 'ambulance', evacPointMedicAt: 5, _serverVersion: 1 });
    applyProjectedPatientState([{ ...row('s3'), version: 9 }]);
    out.second = [__p('s3').transitDestination, __p('s3').evacPointMedicAt, patientStatusLabel(__p('s3'))];
    await new Promise((r) => setTimeout(r, 400)); closeEvacPointBanner();
    out.tripFirst = await run('n8', true); out.tripLast = await run('n9', false); getSupabaseClient = client;
    // The trip data never comes: after two minutes the phone says so instead of staying silent.
    patients.splice(0, patients.length); patients.push(rec('o3'));
    __p('o3').tripPendingSince -= 3 * 60000; out.noData = transitIssue(__p('o3'))?.title || '';
    // The arrival lands before the trip row: no false "no medic", but not for ever.
    applyEvacPointArrivals([{ id: 'o3', evac_point_arrived_at: ago(3), evac_point_arrived_role: 'rpc' }]);
    out.unknownMedic = transitIssue(__p('o3')); __p('o3').evacPointMedicUnknownSince -= 3 * 60000; out.stillUnknown = transitIssue(__p('o3'))?.kind;
    applyPatientTransit([{ id: 'o3', destination: 'evac_point', sent_at: ago(20), arrived_at: ago(3), arrived_role: 'rpc', medic_at: ago(3) }], 'SITE_A'); out.medicThere = transitIssue(__p('o3'));
    // A patient this phone knew turns evacuating: nothing about the arrival until it is pulled.
    __p('o3').patientStatus = 'stabilizing'; __p('o3').evacSentAt = null; __p('o3').evacPointArrivedAt = null; __p('o3')._serverVersion = 1;
    applyProjectedPatientState([{ id: 'o3', incident_id: SITE_TO_INCIDENT_ID.SITE_A, visual_id: 'o3', version: 9, current_triage: 'red', current_status: 'evacuating', status_recorded_at: ago(25), access_status: 'free' }]);
    out.known = [__p('o3').patientStatus, __p('o3').tripPending, transitIssue(__p('o3'))];
    // The rescue chain: the board says evacuating, the clock comes from the trip row only.
    currentUser = { id: 'u2', role: 'rcc', display_name: 'מ״פ' }; activeIncident = { id: 'x' }; patients.splice(0, patients.length);
    patients.push({ id: 'q1', visualId: 'Q1', siteId: 'SITE_A', sourcedFromRemote: true, rescueEvacState: 'evacuating', rescueEvacPointAt: null, rescuePriority: 'urgent', events: [], vitals: {}, trapStatus: 'not_trapped' });
    out.rescueNoRow = transitIssue(__p('q1'));
    applyPatientTransit([{ id: 'q1', destination: 'evac_point', sent_at: ago(13), sent_by_name: 'חובש ב', sent_by_role: 'medic' }], 'SITE_A');
    out.rescue = transitIssue(__p('q1'))?.kind; out.rescueBanner = document.getElementById('rcc-evac-banner').innerText; out.may = rescueMayMarkArrival(__p('q1'));
    applyPatientTransit([], 'SITE_A'); out.ended = transitIssue(__p('q1')); out.endedMay = rescueMayMarkArrival(__p('q1'));
    return out;
  });
  assert(!s.beforePull.length, `nothing is claimed before the trip is pulled (got ${s.beforePull})`);
  assert(s.after.join() === 'o1:EVAC_POINT_NO_MEDIC:critical,o2:EVAC_TRANSIT_LONG:high', `the other phone's alerts (got ${s.after})`);
  assert(s.sender === 'נשלח ע״י מ״מ bבדיקה/b · מ״מ חילוץ', `sender shown as text (got ${s.sender})`);
  assert(s.banner.includes('בלי חובש') && s.banner.includes('לאמבולנס') && !s.again, `one banner per problem, not on every check (${JSON.stringify([s.banner, s.again])})`);
  assert(s.lateBefore.join() === Array(5).fill('יצא לפינוי').join(), `before the trip is pulled no destination is claimed (${s.lateBefore})`);
  assert(s.lateAfter.join() === 'בדרך לנאפ״ל,בדרך לאמבולנס,יצא לפינוי,יצא לפינוי,בדרך לאמבולנס' && s.lateSame === 'true,true,0', `the open banner says where to once the trip comes, in place (${JSON.stringify([s.lateAfter, s.lateSame])})`);
  assert(s.labels.join() === 'בדרך לנאפ״ל,בדרך לאמבולנס,יצא לפינוי · היעד לא ידוע,בדרך לאמבולנס', `the status names the real destination, or says it is not known (${s.labels})`);
  assert(!s.queue.includes('בדרך לנאפ״ל') && s.queue.includes('בדרך לאמבולנס') && s.queue.includes('היעד לא ידוע'), `the PC's evacuation queue too (${s.queue.replace(/<[^>]*>/g, ' ')})`);
  assert(s.own[0] === 'בדרך לאמבולנס' && s.own[1].startsWith('בנאפ״ל'), `an unsent trip or arrival recorded here is not overwritten (${s.own})`);
  assert(s.arrivedLine === 'יצא לפינוי' && s.arrivedBanner.includes('הגיע לנאפ״ל'), `a casualty who already arrived is never shown on the way (${JSON.stringify([s.arrivedLine, s.arrivedBanner])})`);
  assert(s.arrivedFirst === 'יצא לפינוי', `... nor when the arrival is known before the banner opens (${s.arrivedFirst})`);
  assert(s.tripFirst === '2,בדרך לאמבולנס' && s.tripLast === '1,בדרך לאמבולנס', `the destination is shown in either order, asked again only when missing (${JSON.stringify([s.tripFirst, s.tripLast])})`);
  assert(s.early === '2,בדרך לאמבולנס' && s.earlyNever === '2,יצא לפינוי · היעד לא ידוע', `a trip read before the send is asked again once, never in a loop (${JSON.stringify([s.early, s.earlyNever])})`);
  assert(s.sentWhileReading, 'an older trip answer does not undo an arrival sent meanwhile');
  assert(s.arrivedNoTrip === 'באמבולנס · ממתין למסירת MIST,', `an arrival whose trip comes later is not called the נאפ״ל without a medic (${s.arrivedNoTrip})`);
  assert(s.second[0] === null && s.second[1] === null && s.second[2] === 'יצא לפינוי · היעד לא ידוע', `a second trip does not reuse the first one's destination (${JSON.stringify(s.second)})`);
  assert(s.noData.includes('אין מידע על הגעה'), `missing trip data is said, not hidden (got ${s.noData})`);
  assert(s.unknownMedic === null && s.stillUnknown === 'no_medic' && s.medicThere === null, `arrival before the trip row (${JSON.stringify([s.unknownMedic, s.stillUnknown, s.medicThere])})`);
  assert(s.known[0] === 'evacuating' && s.known[1] === true && s.known[2] === null, `a known patient that was sent waits for the arrival data (${JSON.stringify(s.known)})`);
  assert(s.rescueNoRow === null && s.rescue === 'transit' && s.rescueBanner.includes('לא סומנה הגעה') && s.may, `the rescue chain's clock (${JSON.stringify(s)})`);
  assert(s.ended === null && !s.endedMay, 'an ended trip clears the rescue clock');
  assert(!errors.length, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await rescue(browser); await medic(browser); await otherPhone(browser);
    console.log('browser_patient_transit_test: passed - destination sheet (cancel records nothing), 10 / 20 minutes on the way for medics, PC, CC, RPC, RCC and physician, arrival with / without a medic, takeover keeps the arrival time, ambulance stays open for MIST, no-ambulance fallback, black never, other phones, banner once, RCC overview');
  } finally { await browser.close(); }
})().catch((e) => { console.error('browser_patient_transit_test: FAILED -', e.message); process.exit(1); });
