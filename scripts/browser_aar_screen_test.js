// Real-browser test of the live summary screen ("סיכום אירוע חי", renderAar) - WP-34. The stored report
// after a close has its own test (browser_incident_close_report_test.js).
// Known casualties in, the numbers on the cards out; the timeline's order, limit and server rows; the
// notes for each role; an empty incident; the way in and out by tapping.
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_aar_screen_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';
function assert(ok, message) { if (!ok) throw new Error(message); }

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login', { timeout: 5000 });

    const read = () => page.evaluate(() => ({
      cards: Object.fromEntries([...document.querySelectorAll('#aar-kpis .aar-card')].map((c) => [c.querySelector('.aar-label').textContent.trim(), c.querySelector('.aar-num').textContent.trim()])),
      timeline: [...document.querySelectorAll('#aar-timeline .timeline-entry')].map((e) => e.innerText),
      empty: document.getElementById('aar-timeline').innerText,
      insights: Object.fromEntries([...document.querySelectorAll('#aar-insights .aar-note')].map((n) => [n.querySelector('.aar-note-title').textContent.trim(), n.querySelector('.aar-note-body').textContent.trim()])),
      active: document.querySelector('.screen.active')?.id,
    }));

    // 1. No casualties: zeros, no NaN / undefined, and the timeline says it is empty.
    await page.evaluate(() => { patients.length = 0; reinforcementRequests.length = 0; getOutbox().length = 0; _pulledEvents.length = 0; goTo('aar'); });
    let s = await read();
    assert(s.active === 'screen-aar' && s.cards['סה״כ פצועים'] === '0' && s.empty.includes('אין אירועים להצגה'), `an empty incident shows zeros and an empty timeline (got ${JSON.stringify(s.cards)} / ${s.empty})`);
    const bad = Object.entries(s.cards).filter(([, v]) => /NaN|undefined|null|Infinity/.test(v));
    assert(bad.length === 0, `no broken number on an empty incident (got ${JSON.stringify(bad)})`);

    // 2. Four casualties: two red (one with two tourniquets, one of them not effective), a yellow that
    // left with a vehicle, a green.
    await page.evaluate(() => {
      const now = Date.now(), M = 60000;
      const full = { pulse: 90, spo2: 97, bp_estimate: 'radial', rr: 18, avpu: 'A' };
      const mk = (n, triage, x) => patients.push({ id: `aar-${n}`, visualId: `P-0${n}`, triage, patientStatus: 'observing', siteId: 'SITE_A', location: `קומה ${n}`,
        createdAt: new Date(now - 50 * M).toISOString(), lastVitalsAt: now, vitals: { ...full }, vitalsHistory: [], events: [], tourniquets: [], ...x });
      const tq = (id, limb, min, x) => ({ id, limb, limbLabel: limb, appliedAt: now - min * M, status: 'active', effectiveness: 'unknown', timeSource: 'phone', ...x });
      mk(1, 'red', { tourniquets: [tq('TQ-1', 'right_leg', 48, { status: 'ineffective', effectiveness: 'bleeding_continues', effectivenessUpdatedAt: now - 40 * M }), tq('TQ-2', 'right_leg', 33)],
        events: [{ type: 'TOURNIQUET_APPLIED', time: '10:00', detail: 'חסם ראשון', warn: true, at: now - 48 * M }] });
      mk(2, 'red', { vitals: { ...full, pulse: 130 }, lastVitalsAt: now - 25 * M, alertAcknowledgedAt: new Date(now - 5 * M).toISOString() });
      mk(3, 'yellow', { patientStatus: 'evacuated' });
      mk(4, 'green', {});
      patients.forEach((p) => syncLegacyTourniquetAlias(p));
      _pulledEvents.length = 0;
      _pulledEvents.push({ type: 'VITALS_RECORDED', patient_id: '99999999-1111-4111-8111-111111111111', payload_json: { detail: 'מטלפון אחר' }, server_timestamp: new Date(now + 1000).toISOString() });
      goTo('aar');
    });
    s = await read();
    const want = { 'סה״כ פצועים': '4', 'אדומים פעילים': '2', 'הועברו': '1', 'חסמים פעילים': '2', 'חסמים שנרשמו': '2', 'פצועים עם כמה חסמים': '1', 'חסמים לא יעילים': '1',
      'חסמים ללא גפה': '0', 'דק׳ מכשל לחסם נוסף': '7', 'חסם פעיל ארוך ביותר · דק׳': '48', 'ירוק ראשון': '✓', 'סיום סריקת MSTART': '—', 'אישורי חוג"ד להתראות': '1', 'פצועים עם מידע ישן': '1' };
    for (const [k, v] of Object.entries(want)) assert(s.cards[k] === v, `card "${k}" must be ${v} (got ${s.cards[k]}; all: ${JSON.stringify(s.cards)})`);
    assert(s.insights['פינוי']?.startsWith('1/4') && s.insights['חובש']?.includes('1 פצועים'), `the role notes follow the same numbers (got ${JSON.stringify(s.insights)})`);
    assert(s.timeline[0].includes('99999999…') && s.timeline[0].includes('מטלפון אחר') && !s.timeline[0].includes('99999999-1111'), `the newest row is the other phone's, with a short id (got ${s.timeline[0]})`);
    assert(s.timeline.some((t) => t.includes('P-01') && t.includes('חסם ראשון')), `this phone's event is listed by the casualty's number (got ${JSON.stringify(s.timeline)})`);

    // 2b. A red counts until a vehicle takes him (WP-33, owner 2026-12-28), so one on the way to the
    // evacuation point or waiting there is still an active red; "transferred" follows database/037. The handover goes through the app's own function, so the
    // status it writes is the one the screen has to know.
    const counts = async () => { await page.evaluate(() => goTo('aar')); const r = await read(); return [r.cards['אדומים פעילים'], r.cards['הועברו'], r.insights['פינוי'].split(' ')[0]].join(' '); };
    await page.evaluate(() => handoverPatient('aar-2', { destination: 'יעד בדיקה' }));
    const status = await page.evaluate(() => patients.find((p) => p.id === 'aar-2').patientStatus);
    let c = await counts();
    assert(status === 'handed_over' && c === '1 2 2/4', `a red casualty handed over is transferred, not an active red (status ${status}; active red / transferred / note: ${c})`);
    const lines = () => page.evaluate(() => ['demo-status-line', 'cmd-demo-line'].map((id) => document.getElementById(id).textContent));
    assert((await lines()).every((l) => l.endsWith(' 2 הועברו')), `the status line on the medic's board and the command screen counts the handover too (got ${JSON.stringify(await lines())})`);
    const box = await page.evaluate(() => { goTo('commander'); return document.getElementById('cmd-evac-summary').textContent.replace(/\s+/g, ' '); });
    assert(box.includes('מחולץ: 2') && box.includes('50%'), `the command screen's evacuation box agrees with its status line (got ${box})`);
    for (const [st, want2b] of [['evacuating', '1 3 3/4'], ['evacuated', '0 3 3/4'], ['handed_over', '0 3 3/4'], ['closed', '0 2 2/4'], ['self_evacuated', '0 2 2/4'], ['deceased', '0 2 2/4'], ['stabilizing', '1 2 2/4'], ['observing', '1 2 2/4']]) {
      await page.evaluate((v) => { patients.find((p) => p.id === 'aar-1').patientStatus = v; }, st);
      c = await counts();
      assert(c === want2b, `a red casualty with status ${st}: active red / transferred / note must be ${want2b} (got ${c})`);
    }
    // Waiting at the evacuation point, or in an ambulance before the MIST handover: still counted, as in the WP-33 alert.
    for (const dest of ['evac_point', 'ambulance']) {
      await page.evaluate((d) => Object.assign(patients.find((p) => p.id === 'aar-1'), { patientStatus: 'evacuating', transitDestination: d, evacPointArrivedAt: Date.now() }), dest);
      c = await counts();
      assert(c === '1 3 3/4', `a red who arrived (${dest}) and was not handed over is still an active red (got ${c})`);
    }
    await page.evaluate(() => Object.assign(patients.find((p) => p.id === 'aar-1'), { patientStatus: 'observing', transitDestination: null, evacPointArrivedAt: null }));

    // 3. Never more than ten rows, newest first.
    await page.evaluate(() => { const now = Date.now(); for (let i = 0; i < 14; i++) _pulledEvents.push({ type: 'NOTE_ADDED', patient_id: null, payload_json: { detail: `שורה ${i}` }, server_timestamp: new Date(now + 60000 + i * 1000).toISOString() }); renderAar(); });
    s = await read();
    assert(s.timeline.length === 10 && s.timeline[0].includes('שורה 13') && s.timeline[9].includes('שורה 4'), `ten rows, newest first (got ${s.timeline.length}: ${s.timeline[0]})`);

    // 4. Out by the button.
    await page.click('#screen-aar .demo-actions button:has-text("חזרה לחפ״ק")');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-commander', { timeout: 5000 });
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    console.log('index.html: live summary screen browser test passed');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
