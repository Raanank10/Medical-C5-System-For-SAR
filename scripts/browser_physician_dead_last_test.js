// Real-browser test: on the physician's screen, alerts and requests about a dead casualty come after
// those about the living (owner 2026-12-27). Local demo mode. Checks:
// - a death certification comes after the requests about the living, whatever its urgency; closed ones last
// - a paramedic or doctor request is never moved, even if its linked casualties died (the app links them)
// - a medic call for a dead casualty raises no alert (the dead need no medic at the extraction, owner
//   2026-12-27); a corrected triage brings it back, among the living
// - nothing else is dropped: the line below the first eight says how many more, and how many about the dead
// - the medic call stays in the list and says no medic is needed; the CC's order does not change
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_physician_dead_last_test.js
const path = require('path');
const { chromium } = require('playwright');

const file = path.resolve(__dirname, '..', 'index.html');
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 412, height: 900 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#screen-pin-gate.active');
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForTimeout(300);

    const r = await page.evaluate(() => {
      const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
      const sa = ensureSiteStatusFields('SITE_A'); sa.t0 = null;
      patients.length = 0; reinforcementRequests.length = 0;
      const add = (id, triage, extra = {}) => patients.push({ events: [], location: 'בניין 3', patientStatus: triage === 'black' ? 'deceased' : 'in_treatment', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A',
        vitals: {}, triage, trapStatus: 'not_trapped', id, visualId: id.toUpperCase(), createdAt: ago(70), lastModifiedAt: ago(70), ...extra });
      add('dead1', 'black', { trapStatus: 'trapped' }); add('dead2', 'black'); add('live1', 'red'); add('live2', 'red');
      const req = (id, resourceType, urgency, linkedPatientIds, status = 'pending') => reinforcementRequests.push({ id, type: 'medical_reinforcement', resourceType, urgency, status, reasonCodes: [], linkedPatientIds, siteId: 'SITE_A', targetLocation: id, createdAt: ago(5) });
      req('CERT', 'doctor_death_cert', 'high', ['dead1']);
      req('CLOSED', 'doctor_treatment', 'high', ['live1'], 'resolved');
      req('DEADPARA', 'paramedic', 'immediate', ['dead2']);
      req('MEDICCALL', 'extraction_medic', 'immediate', ['dead1']);
      req('MIXED', 'paramedic', 'high', ['dead1', 'live1']);
      req('UNKNOWN', 'doctor_treatment', 'high', ['dead1', 'not-here']);
      req('LIVE', 'doctor_treatment', 'routine', ['live2']);
      const section = (t) => [...document.querySelectorAll('#role-dashboard-body .role-section')].find((s) => s.querySelector('.role-section-title')?.textContent.includes(t));
      const order = (t, ids) => { const text = section(t)?.textContent || ''; return ids.filter((x) => text.includes(x)).sort((a, b) => text.indexOf(a) - text.indexOf(b)); };
      const ids = ['CERT', 'CLOSED', 'DEADPARA', 'MIXED', 'UNKNOWN', 'LIVE'];
      const show = () => { startRoleDashboard('physician'); return { reqs: order('בקשות / הקצאות', ids), alerts: order('התראות', ['CERT', 'DEADPARA', 'MEDICCALL', 'MIXED', 'UNKNOWN', 'LIVE']) }; };
      const out = { first: show() };
      const mc = reinforcementRequests.find((x) => x.id === 'MEDICCALL');
      out.call = [requestUrgencyOf(mc), requestReasonText(mc), isRequestOpen(mc), mc.urgency];
      out.pts = roleScopedPatients('physician').map((p) => p.id);
      out.ccRaw = roleAlertRows('cc').map((a) => a.id); startRoleDashboard('cc'); out.ccAfter = roleAlertRows('cc').map((a) => a.id);
      const d = patients.find((p) => p.id === 'dead1'); d.triage = 'red'; d.patientStatus = 'in_treatment';
      out.corrected = show();
      d.triage = 'black'; d.patientStatus = 'deceased';
      for (let i = 1; i <= 7; i++) req(`MORE${i}`, 'doctor_treatment', 'routine', ['live2']);
      startRoleDashboard('physician');
      out.hidden = [...document.querySelectorAll('[data-physician-hidden]')].map((x) => x.textContent);
      out.total = { reqs: roleScopedRequests('physician').filter(isRequestOpen).length, alerts: roleAlertRows('physician').length };
      return out;
    });
    const living = ['DEADPARA', 'MIXED', 'UNKNOWN', 'LIVE'];
    assert(r.first.reqs.join() === [...living, 'CERT', 'CLOSED'].join(), `requests: living, dead, closed: ${r.first.reqs}`);
    assert(r.first.alerts.slice(0, 4).sort().join() === [...living].sort().join() && r.first.alerts.length === 5 && !r.first.alerts.includes('MEDICCALL'), `alerts: the living first, the certification still shown, no medic call for the dead: ${r.first.alerts}`);
    assert(r.call[0] === 'routine' && r.call[1].includes('לא נדרש חובש') && r.call[2] && r.call[3] === 'immediate', `the medic call for the dead says no medic is needed and stays open as sent: ${r.call}`);
    assert(r.pts.indexOf('dead1') > r.pts.indexOf('live2') && r.pts.indexOf('dead2') > r.pts.indexOf('live1'), `patients: the dead after the red: ${r.pts}`);
    assert(r.ccRaw.join() === r.ccAfter.join() && r.ccRaw[0] !== undefined, `the CC's alerts are not reordered`);
    assert(r.corrected.alerts.indexOf('MEDICCALL') < r.corrected.alerts.indexOf('LIVE') && r.corrected.alerts.at(-1) === 'CERT', `a corrected triage moves the medic call back up, not the certification: ${JSON.stringify([r.first.alerts, r.corrected.alerts])}`);
    assert(r.hidden.length === 2 && r.hidden.every((x) => /מהם \d+ על נפטרים/.test(x)), `both lists say what is below the cut: ${JSON.stringify(r.hidden)}`);
    assert(r.hidden[1].includes(`ועוד ${r.total.reqs - 8}`) && r.hidden[0].includes(`ועוד ${r.total.alerts - 8}`), `the counts are right: ${JSON.stringify([r.hidden, r.total])}`);
    assert(!errors.length, `no page errors: ${errors.join(' | ')}`);
    console.log('Physician dead-last browser test passed.');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
