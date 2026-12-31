// Real-browser test of the חמ״ל רפואי (role key chamal) panel (V2.99.96) and the three picture-quality fixes that came with it:
// - chamal gets its own panel (one card per site, clinical alerts apart from picture-quality alerts,
//   devices, open requests) instead of the generic role page; responsibilities sit behind a chip
// - suspected duplicates: by the recorded zone (locDetail, as the field flows write it; location is the
//   site address), never across sites, never from an unknown zone, never from "both not trapped";
//   same site + same zone + both trapped / no access still flags; titles use the visual id
// - the full command screen never shows a raw missing-data key (missing_vitals, ...)
// - the external-report gap alert is per site and needs that site's report
// - golden-hour line leaves out black casualties and says how many injury times are estimates; pending triage shown
// Checked at 412x915 (phone) and 1440x900 (laptop: sites and alert columns side by side).
// Local demo mode, synthetic data only. Run: npm install && node scripts/browser_chamal_panel_test.js
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const file = path.join(root, 'index.html');
const PIN = '135790';

const siteNameByIdSafe = (id) => ({ SITE_A: 'מוקד A', SITE_B: 'מוקד B' }[id]);

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function open(browser, viewport) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-pin-gate.active', { timeout: 5000 });
  await page.fill('#pin-gate-setup-new', PIN); await page.fill('#pin-gate-setup-confirm', PIN); await page.click('#pin-gate-setup-btn');
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
    const base = { vitals: { pulse: 110, spo2: 94, rr: 24, avpu: 'V' }, events: [], patientStatus: 'identified', createdAt: ago(20) };
    // Unknown sector, different sites, same injury and both not trapped: the old check flagged all of these.
    patients.push({ ...base, id: 'cp-a1', visualId: 'A-01', triage: 'red', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', location: 'הרצל 12', locDetail: 'לובי', injury: 'פגיעת מעיכה', trapStatus: 'not_trapped' });
    patients.push({ ...base, id: 'cp-a2', visualId: 'A-02', triage: 'yellow', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', location: 'הרצל 12', locDetail: 'חניה', injury: 'פגיעת מעיכה', trapStatus: 'not_trapped' });
    patients.push({ ...base, id: 'cp-b1', visualId: 'B-01', triage: 'red', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'מרתף', injury: 'פגיעת מעיכה', trapStatus: 'not_trapped' });
    // Same site, same zone (a description after " · " is not part of it), trapped + no access: a suspected duplicate.
    patients.push({ ...base, id: 'cp-a3', visualId: 'A-03', triage: 'yellow', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', location: 'הרצל 12', locDetail: 'קומה 2 / דירה 5', injury: 'שבר', trapStatus: 'trapped' });
    patients.push({ ...base, id: 'cp-a4', visualId: 'A-04', triage: 'green', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', location: 'הרצל 12', locDetail: 'קומה 2 / דירה 5 · חולצה כחולה', injury: 'חתך', trapStatus: 'access_blocked' });
    // Same zone and trapped, but on the other site: never a duplicate. A black casualty and one waiting for triage.
    patients.push({ ...base, id: 'cp-b3', visualId: 'B-03', triage: 'black', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'קומה 3', injury: 'מעיכה', createdAt: ago(90), tInjury: Date.now() - 90 * 60000, tInjurySource: 'entered' });
    patients.push({ ...base, id: 'cp-b4', visualId: 'B-04', triage: 'pending', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'חצר', injury: 'לא ידוע' });
    patients.push({ ...base, id: 'cp-b2', visualId: 'B-02', triage: 'yellow', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'קומה 2 / דירה 5', injury: 'שבר', trapStatus: 'trapped' });
    // Same zone, both registered without an injury (placeholder text), not trapped: never a duplicate.
    // A-07's injury time is in the future (wrong device clock): named on the golden-hour line, not counted.
    patients.push({ ...base, id: 'cp-a6', visualId: 'A-06', triage: 'green', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', location: 'הרצל 12', locDetail: 'קומה 4', injury: 'לא תועד', trapStatus: 'not_trapped' });
    patients.push({ ...base, id: 'cp-a7', visualId: 'A-07', triage: 'green', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', location: 'הרצל 12', locDetail: 'קומה 4', injury: 'לא תועד', trapStatus: 'not_trapped', tInjury: Date.now() + 3 * 3600000, tInjurySource: 'entered' });
    // A true pair by injury: same site and zone, not trapped, "שבר ירך" / "חשד לשבר בירך" (prefix ב).
    // The last injury typed on this phone is the same words: it must not hide the pair.
    patients.push({ ...base, id: 'cp-b5', visualId: 'B-05', triage: 'yellow', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'חדר מדרגות', injury: 'שבר ירך', trapStatus: 'not_trapped' });
    patients.push({ ...base, id: 'cp-b6', visualId: 'B-06', triage: 'yellow', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'חדר מדרגות', injury: 'חשד לשבר בירך', trapStatus: 'not_trapped' });
    // Same zone, both with the MSTART sweep's template injury: not a pair.
    patients.push({ ...base, id: 'cp-b7', visualId: 'B-07', triage: 'green', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'קומה 1', injury: 'פגיעת קריסה / לכידה', trapStatus: 'not_trapped' });
    patients.push({ ...base, id: 'cp-b8', visualId: 'B-08', triage: 'green', siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', location: 'ב.ג. 45', locDetail: 'קומה 1', injury: 'פגיעת קריסה / לכידה', trapStatus: 'not_trapped' });
    siteData.lastMechanism = 'שבר ירך';
    createMedicalResourceRequest({ resourceType: 'doctor_treatment', siteId: 'SITE_A', targetLocation: 'לובי' });
    startRoleDashboard('chamal');
  });
  await page.waitForTimeout(400);
  return { page, context, errors };
}

async function checkPanel(browser, viewport) {
  const tag = `${viewport.width}x${viewport.height}`;
  const { page, context, errors } = await open(browser, viewport);

  const info = await page.evaluate(() => {
    const body = document.getElementById('role-dashboard-body');
    const text = body.innerText;
    const sites = [...body.querySelectorAll('[data-chamal-site]')].map((el) => ({ id: el.dataset.chamalSite, rect: el.getBoundingClientRect().toJSON() }));
    const clinical = body.querySelector('[data-chamal-clinical]');
    const quality = body.querySelector('[data-chamal-quality]');
    const alertTitles = (el) => [...el.querySelectorAll('.cmd-strip-alert-title')].map((t) => t.textContent);
    return {
      active: document.querySelector('.screen.active')?.id,
      sticky: !!body.querySelector('#command-sticky'),
      sites,
      clinicalTitles: alertTitles(clinical),
      qualityTitles: alertTitles(quality),
      clinicalRect: clinical.getBoundingClientRect().toJSON(),
      qualityRect: quality.getBoundingClientRect().toJSON(),
      devices: body.querySelectorAll('[data-chamal-device]').length,
      deviceNames: [...body.querySelectorAll('[data-chamal-device] .device-name')].map((e) => e.textContent),
      unknownSilent: !!body.querySelector('[data-chamal-device="UNKNOWN"].offline'),
      dmsLabels: computeWatchdogRows(getSitePatients('ALL')).filter((w) => w.name === "Dead Man's Switch").map((w) => w.label),
      devicesHeader: [...body.querySelectorAll('.role-section-title, .role-section h3, .role-section-head')].map((e) => e.textContent).find((t) => t.includes('מכשירים')) || body.innerText.split('\n').find((t) => t.includes('מכשירים ·')) || '',
      pageText: document.body.innerText,
      goldenA: body.querySelector('[data-chamal-site="SITE_A"] [data-chamal-golden]')?.textContent || '',
      title: document.querySelector('#screen-role-dashboard .header-title, #screen-role-dashboard h1, #role-dashboard-title')?.textContent || document.getElementById('screen-role-dashboard').innerText.slice(0, 200),
      golden: body.querySelector('[data-chamal-site="SITE_B"] [data-chamal-golden]')?.textContent || '',
      pendingB: body.querySelector('[data-chamal-site="SITE_B"] [data-chamal-pending]')?.textContent || '',
      responsibilitiesShown: text.includes('אמינות נתונים ו-Sync'),
      hasChip: !!body.querySelector('[data-chamal-responsibilities]'),
      hasGenericMetrics: !!body.querySelector('.role-top-grid'),
      rawKey: /missing_vitals|stale_vitals|pending_handover|missing_trap_status/.test(text),
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1 ? [...document.querySelectorAll('body *')].filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&(r.right>window.innerWidth+1||r.left<-1)}).slice(0,5).map(e=>e.tagName+'.'+e.className+':'+Math.round(e.getBoundingClientRect().left)+'/'+Math.round(e.getBoundingClientRect().right)+' '+(e.textContent||'').slice(0,40)).join(' ;; ') : false,
      evacLine: body.querySelector('[data-chamal-site="SITE_A"] [data-chamal-evac]')?.textContent || '',
      externalLine: body.querySelector('[data-chamal-site="SITE_A"] [data-chamal-external]')?.textContent || '',
    };
  });

  assert(info.active === 'screen-role-dashboard', `${tag}: expected the role dashboard, got ${info.active}`);
  assert(info.sticky, `${tag}: the shared command status strip is missing`);
  assert(!info.hasGenericMetrics, `${tag}: chamal still renders the generic metrics row`);
  assert(info.sites.map((s) => s.id).join(',') === 'SITE_A,SITE_B', `${tag}: expected one card per site, got ${info.sites.map((s) => s.id)}`);
  assert(info.evacLine.includes('בזירה 6') && info.evacLine.includes('בנאפ״ל'), `${tag}: site A evacuation line wrong: ${info.evacLine}`);
  assert(info.externalLine.includes('אין'), `${tag}: site A has no external report, line says: ${info.externalLine}`);
  assert(!info.responsibilitiesShown && info.hasChip, `${tag}: responsibilities must sit behind the chip, not at the top`);
  assert(info.devices >= 1, `${tag}: no device rows`);
  // Owner 2026-12-11: no raw English id for casualties with no known device; this phone is marked.
  assert(!info.deviceNames.includes('UNKNOWN') && info.deviceNames.includes('ללא מכשיר מזוהה'), `${tag}: casualties with no known device are shown in Hebrew: ${info.deviceNames}`);
  assert(info.deviceNames.some((n) => n.endsWith('(מכשיר זה)')), `${tag}: this phone is marked in the device list: ${info.deviceNames}`);
  // The no-device group keeps the silence rule (review 2026-12-11: signed in before device presence
  // loads, it is a real stale signal); counted with the devices, as on the full screen.
  assert(info.unknownSilent && /מכשירים · 1 שקטים מתוך 2/.test(info.devicesHeader), `${tag}: the no-device group is still marked silent and counted: ${info.devicesHeader} / silent ${info.unknownSilent}`);
  // The Dead Man's Switch row uses the same Hebrew name, never the raw id.
  assert(info.dmsLabels.length >= 1 && !info.dmsLabels.some((l) => !l || l.includes('UNKNOWN')) && info.dmsLabels.some((l) => (l || '').includes('ללא מכשיר מזוהה')), `${tag}: Dead Man's Switch rows must use the device names: ${info.dmsLabels}`);
  assert(!/V2\.995[^0-9]/.test(info.pageText), `${tag}: a stale version number (V2.995) is on screen`);
  assert(info.title.includes('חמ״ל רפואי'), `${tag}: the role is shown as חמ״ל רפואי: ${info.title}`);
  assert(info.goldenA.includes('בדוק שעון'), `${tag}: a future injury time must be named on the golden-hour line: ${info.goldenA}`);
  assert(info.pendingB.includes('ממתינים למיון: 1'), `${tag}: site B has one casualty waiting for triage, card says: ${info.pendingB}`);
  // Site B: B-01, B-02, B-04..B-08 have no injury time and the demo has no incident time; B-03 (black, 90 min) is left out.
  assert(info.golden.includes('אף פצוע לא מעל 45') && info.golden.includes('7 נספרו מהרישום (לפחות)'), `${tag}: golden-hour line must leave out the 90-min black casualty and name the 7 casualties with no known injury time: ${info.golden}`);
  assert(!info.rawKey, `${tag}: a raw missing-data key is on screen`);
  assert(!info.overflowX, `${tag}: the page scrolls sideways: ${info.overflowX}`);

  // Red casualties are clinical; picture-quality alerts are in their own column, never mixed.
  assert(info.clinicalTitles.some((t) => t.includes('פצוע אדום')), `${tag}: red casualty alert missing from the clinical column: ${info.clinicalTitles}`);
  assert(!info.clinicalTitles.some((t) => t.includes('כפילות')), `${tag}: a duplicate alert is in the clinical column`);
  // Duplicates: exactly the same-sector trapped pair, by visual id, nothing across sites.
  const dupes = info.qualityTitles.filter((t) => t.includes('כפילות'));
  assert(dupes.length === 2, `${tag}: expected exactly two suspected duplicates (A-03/A-04 trapped, B-05/B-06 injury), got ${JSON.stringify(dupes)}`);
  assert(dupes.some((d) => /A-03 ↔ A-04|A-04 ↔ A-03/.test(d)), `${tag}: trapped pair A-03/A-04 missing: ${dupes}`);
  assert(dupes.some((d) => /B-05 ↔ B-06|B-06 ↔ B-05/.test(d)), `${tag}: injury pair B-05/B-06 missing (prefix or last-typed injury hid it): ${dupes}`);
  assert(!info.qualityTitles.some((t) => t.includes('פער דיווח חיצוני')), `${tag}: external-report gap alert with no report filed`);

  if (viewport.width >= 1024) {
    assert(Math.abs(info.sites[0].rect.top - info.sites[1].rect.top) < 2, `${tag}: site cards should sit side by side on a laptop`);
    assert(Math.abs(info.clinicalRect.top - info.qualityRect.top) < 2, `${tag}: clinical and picture-quality columns should sit side by side on a laptop`);
  } else {
    assert(info.qualityRect.top > info.clinicalRect.bottom - 1, `${tag}: on a phone the columns stack (clinical first)`);
  }

  // The chip opens and closes the responsibilities.
  await page.click('[data-chamal-responsibilities]');
  await page.waitForTimeout(150);
  assert(await page.evaluate(() => document.getElementById('role-dashboard-body').innerText.includes('אמינות נתונים ו-Sync')), `${tag}: chip did not open responsibilities`);
  await page.click('[data-chamal-responsibilities]');
  await page.waitForTimeout(150);

  // An external report that disagrees with the field raises the gap alert and the site line says so.
  // Site B reports exactly its field count; site A has no report: no gap alert at all (before, all
  // sites' casualties were compared with one site's report).
  const quiet = await page.evaluate(() => {
    const b = allSites.find((x) => x.id === 'SITE_B');
    const pb = getSitePatients('SITE_B');
    const n = (t) => pb.filter((p) => p.triage === t).length;
    b.externalReports = [{ id: 'ext-test-b', source: 'mda', red: n('red'), yellow: n('yellow'), green: n('green'), at: new Date().toISOString() }];
    renderRoleDashboard('chamal');
    return [...document.querySelectorAll('[data-chamal-quality] .cmd-strip-alert-title')].some((t) => t.textContent.includes('פער דיווח חיצוני'));
  });
  assert(!quiet, `${tag}: site B's matching report must not raise a gap alert for site A's casualties`);
  await page.evaluate(() => {
    siteData.externalReports = [{ id: 'ext-test-1', source: 'mda', red: 0, yellow: 0, green: 0, at: new Date().toISOString() }];
    renderRoleDashboard('chamal');
  });
  await page.waitForTimeout(150);
  const ext = await page.evaluate(() => ({
    line: document.querySelector('[data-chamal-site="SITE_A"] [data-chamal-external]')?.textContent || '',
    alert: [...document.querySelectorAll('[data-chamal-quality] .cmd-strip-alert-title')].some((t) => t.textContent.includes('פער דיווח חיצוני')),
  }));
  assert(ext.line.includes('פערים'), `${tag}: site A external line should report the gap: ${ext.line}`);
  assert(ext.alert, `${tag}: a report that disagrees with the field must raise the gap alert`);
  const extTitle = await page.evaluate(() => [...document.querySelectorAll('[data-chamal-quality] .cmd-strip-alert-title')].map((t) => t.textContent).find((t) => t.includes('פער דיווח חיצוני')) || '');
  assert(extTitle.includes(siteNameByIdSafe('SITE_A')), `${tag}: the gap alert names its site: ${extTitle}`);

  // "פתח מוקד במסך המלא" opens the full screen on that site, and it shows no raw missing-data key.
  await page.click('[data-chamal-site="SITE_B"] .chamal-site-open');
  await page.waitForTimeout(400);
  const full = await page.evaluate(() => ({
    active: document.querySelector('.screen.active')?.id,
    site: cmdActiveSite,
    role: commandRole,
  }));
  assert(full.active === 'screen-commander' && full.site === 'SITE_B' && full.role === 'chamal', `${tag}: site button should open the full screen on SITE_B as chamal: ${JSON.stringify(full)}`);
  await page.evaluate(() => { switchCmdSite('SITE_A'); });
  await page.waitForTimeout(300);
  const fullText = await page.evaluate(() => document.getElementById('screen-commander').innerText);
  assert(fullText.includes('יש לקחת מדדים:'), `${tag}: expected the missing-data line on the full screen`);
  assert(!/missing_vitals|stale_vitals|pending_handover|missing_trap_status|missing_evac/.test(fullText), `${tag}: raw missing-data key on the full command screen`);

  // The full screen's device panel and the חמ״ל panel read one list (commandDeviceRows): same devices
  // in both, demo path first, then the signed-in path with server presence rows (one silent).
  const sameDevices = async (label) => {
    const r = await page.evaluate(() => {
      goTo('commander'); renderCommander();
      const full = [...document.querySelectorAll('#cmd-device-panel .device-name')].map((e) => e.textContent).sort();
      startRoleDashboard('chamal');
      const panel = [...document.querySelectorAll('[data-chamal-device] .device-name')].map((e) => e.textContent).sort();
      const silent = [...document.querySelectorAll('[data-chamal-device].offline')].map((e) => e.dataset.chamalDevice);
      return { full, panel, silent };
    });
    assert(r.full.length >= 1 && JSON.stringify(r.full) === JSON.stringify(r.panel), `${tag} ${label}: device lists differ: full ${r.full} / panel ${r.panel}`);
    return r;
  };
  await sameDevices('demo');
  const signed = await page.evaluate(() => {
    currentUser = { id: 'USR-CHAMAL-TEST', role: 'chamal', email: 'chamal@example.test' };
    const inc = SITE_TO_INCIDENT_ID.SITE_A || 'INC-TEST';
    activeIncident = { id: inc, visual_id: 'INC-TEST' }; // inside an incident: with none open, chamal sees all incidents
    _remoteDevicePresence = [
      { device_id: 'PHONE-LIVE-1', incident_id: inc, last_heartbeat_at: new Date(Date.now() - 60000).toISOString(), sync_status: 'ok' },
      { device_id: 'PHONE-QUIET-2', incident_id: inc, last_heartbeat_at: new Date(Date.now() - 25 * 60000).toISOString(), sync_status: 'ok' },
      { device_id: 'PHONE-OTHER-3', incident_id: 'another-incident', last_heartbeat_at: new Date(Date.now() - 40 * 60000).toISOString(), sync_status: 'ok' },
    ];
    return true;
  });
  assert(signed, `${tag}: could not set the signed-in device state`);
  const live = await sameDevices('signed in');
  assert(live.panel.includes('PHONE-LIVE-1') && live.panel.includes('PHONE-QUIET-2'), `${tag}: server presence rows missing: ${live.panel}`);
  assert(!live.panel.includes('PHONE-OTHER-3'), `${tag}: a device of an incident opened earlier is not listed here: ${live.panel}`);
  assert(live.silent[0] === 'PHONE-QUIET-2', `${tag}: the silent device must be listed first and marked: ${live.silent}`);
  // No device of this incident reported: only this computer is listed, whether another incident's rows are held or none.
  const noDevices = await page.evaluate(() => {
    const kept = patients, rows = _remoteDevicePresence;
    patients = [{ ...patients[0], lastTouchedBy: '(remote)', medic: '(remote)', lastModifiedAt: new Date().toISOString() }];
    const ids = () => commandDeviceRows(patients).map((d) => d.id).join();
    _remoteDevicePresence = rows.filter((d) => d.incident_id === 'another-incident'); const other = ids();
    _remoteDevicePresence = []; const none = ids();
    patients = kept; _remoteDevicePresence = rows;
    return { other, none, me: getDeviceId() };
  });
  assert(noDevices.other === noDevices.me && noDevices.none === noDevices.me, `${tag}: no device is made up when none reported: ${JSON.stringify(noDevices)}`);
  await page.evaluate(() => { currentUser = null; activeIncident = null; _remoteDevicePresence = []; });

  // V2.99.135: the strip's colours plus "טרם מוין" add up to every casualty (B-04 is not sorted), and the
  // full screen marks the role it was opened for.
  const fixes = await page.evaluate(() => {
    startRoleDashboard('chamal');
    const n = (k) => Number(document.querySelector(`#command-status-strip [data-strip-count="${k}"] b`).textContent);
    const sum = ['red', 'yellow', 'green', 'black', 'pending'].reduce((a, k) => a + n(k), 0);
    const marked = () => [...document.querySelectorAll('#command-role-slicer .alert-slice.active')].map((b) => b.dataset.commandRole).join();
    const out = { sum, pending: n('pending'), all: patients.length, marks: {} };
    openChamalSite('SITE_A'); out.marks.chamal = marked();
    openLegacyForRole('cc'); out.marks.cc = marked();
    openLegacyForRole('pc'); out.marks.pc = marked();
    document.querySelector('[data-command-role="chamal"]').click(); out.marks.tap = marked();
    return out;
  });
  assert(fixes.pending === 1 && fixes.sum === fixes.all, `${tag}: strip totals must cover every casualty: ${JSON.stringify(fixes)}`);
  assert(JSON.stringify(fixes.marks) === JSON.stringify({ chamal: 'chamal', cc: 'cc', pc: 'pc', tap: 'chamal' }), `${tag}: the marked role button must follow the role: ${JSON.stringify(fixes.marks)}`);

  assert(errors.length === 0, `${tag}: page errors: ${errors.join(' | ')}`);
  await context.close();
  console.log(`  ${tag}: ok`);
}

// A site with an external report and no field casualty yet: the whole report is the gap, for the
// חמ״ל רפואי and on the full command screen (before, sites were only looked at through their casualties).
async function checkReportWithoutCasualties(browser) {
  const context = await browser.newContext({ viewport: { width: 412, height: 915 } });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-pin-gate.active', { timeout: 5000 });
  await page.fill('#pin-gate-setup-new', PIN); await page.fill('#pin-gate-setup-confirm', PIN); await page.click('#pin-gate-setup-btn');
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    patients.push({ id: 'cz-a1', visualId: 'A-01', triage: 'red', siteId: 'SITE_A', location: 'הרצל 12', locDetail: 'לובי', vitals: {}, events: [], patientStatus: 'identified', createdAt: new Date().toISOString() });
    allSites.find((x) => x.id === 'SITE_B').externalReports = [{ id: 'ext-z', source: 'mda', red: 3, yellow: 0, green: 0, at: new Date().toISOString() }];
    startRoleDashboard('chamal');
    const panel = [...document.querySelectorAll('[data-chamal-quality] .cmd-strip-alert-title')].map((t) => t.textContent);
    openLegacyForRole('chamal'); switchCmdSite('ALL'); renderCommander();
    const full = document.getElementById('screen-commander').innerText;
    // The count sits in the duplicates panel (collapsed by default), so read its text directly.
    const dupPanel = document.getElementById('cmd-duplicates').textContent;
    // The full screen was left on ALL as chamal; a PC dashboard opened now takes its scope from its
    // role, never from the last command screen state: every site of its own company (V2.99.110, owner
    // 2026-11-28; both demo platoons are its company's, so site B's gap is its own), and once site B's
    // platoon belongs to another company, never site B's.
    const gapSites = () => roleAlertRows('pc').filter((a) => a.type === 'EXTERNAL_REPORT_CONFLICT').map((a) => a.siteId);
    const pcSites = pcCompanySites();
    const pcGaps = gapSites();
    const pltB = DEMO_PLATOONS.find((pl) => pl.platoonId === 'PLT-B');
    const savedCompany = pltB.companyId; pltB.companyId = 'COMP-2';
    const pcSitesOther = pcCompanySites();
    const pcGapsOther = gapSites();
    pltB.companyId = savedCompany;
    return { panel, pcSites, pcGaps, pcSitesOther, pcGapsOther, fullGap: (dupPanel.match(/(\d+) פערי דיווח חיצוני מול שדה/) || [])[1] || null };
  });
  assert(r.panel.some((t) => t.includes('פער דיווח חיצוני') && t.includes('מוקד B')), `report with no casualties: no gap alert for site B: ${JSON.stringify(r.panel)}`);
  assert(r.pcGaps.includes('SITE_B') && r.pcGaps.every((id) => r.pcSites.includes(id)), `PC dashboard must see its company's external gaps and no other: ${r.pcGaps} (company sites ${r.pcSites})`);
  assert(!r.pcGapsOther.includes('SITE_B') && r.pcGapsOther.every((id) => r.pcSitesOther.includes(id)), `PC dashboard saw another company's external gap: ${r.pcGapsOther} (company sites ${r.pcSitesOther})`);
  assert(r.fullGap === '3', `report with no casualties: full screen should count 3 gaps (site B only), got ${r.fullGap}`);
  assert(errors.length === 0, `report with no casualties: page errors: ${errors.join(' | ')}`);
  await context.close();
  console.log('  report without casualties: ok');
}

// Golden-hour clock (owner 2026-11-27): with no injury time entered it starts when the casualty's own
// incident began, the earlier of T0 and the opening time; with neither, registration is a lower limit:
// "לפחות N דק׳", red on it once past 60, "prompt" while under 45, never "ok". The full screen's row says it counts everyone, and shows visual ids.
// Owner 2026-12-11: the medic's arrival (arriveAtSite) records the site's opening, and a casualty at
// that site with no other time then runs on it.
async function checkSiteOpeningOnArrival(browser) {
  const context = await browser.newContext({ viewport: { width: 412, height: 900 } });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-pin-gate.active', { timeout: 5000 });
  await page.fill('#pin-gate-setup-new', PIN); await page.fill('#pin-gate-setup-confirm', PIN); await page.click('#pin-gate-setup-btn');
  await page.waitForTimeout(300);
  const r = await page.evaluate(() => {
    const site = currentSiteId();
    ensureSiteStatusFields(site).t0 = null; siteData.siteOpenedAt = {};
    const before = Date.now();
    arriveAtSite();
    const openedMs = Date.parse(siteData.siteOpenedAt?.[site] || '');
    patients.push({ id: 'arr-1', visualId: 'A-46', siteId: site, triage: 'red', vitals: {}, events: [], patientStatus: 'identified' });
    const it = patientInjuryTime(patients.find((x) => x.id === 'arr-1'));
    // A second arrival keeps the first opening.
    siteData.siteOpenedAt[site] = new Date(Date.now() - 30 * 60000).toISOString(); arriveAtSite();
    const kept = Date.now() - Date.parse(siteData.siteOpenedAt[site]) > 29 * 60000;
    // An opening older than 12 h (an earlier drill) is replaced by the next arrival.
    siteData.siteOpenedAt[site] = new Date(Date.now() - 13 * 3600000).toISOString(); arriveAtSite();
    const replaced = Date.now() - Date.parse(siteData.siteOpenedAt[site]) < 60000;
    return { site, opened: Number.isFinite(openedMs) && openedMs >= before - 1000, src: it.source, same: it.ms === openedMs, kept, replaced };
  });
  await context.close();
  if (errors.length) throw new Error(`site opening on arrival: page errors: ${errors.join(' | ')}`);
  assert(r.opened && r.src === 'site_open' && r.same && r.kept && r.replaced, `arriveAtSite records the site's opening (kept on a second arrival) and a casualty with no other time runs on it as a lower limit: ${JSON.stringify(r)}`);
}
async function checkGoldenHourClock(browser) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-pin-gate.active', { timeout: 5000 });
  await page.fill('#pin-gate-setup-new', PIN); await page.fill('#pin-gate-setup-confirm', PIN); await page.click('#pin-gate-setup-btn');
  await page.waitForTimeout(300);
  const r = await page.evaluate(async () => {
    const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
    const base = { triage: 'red', siteId: 'SITE_A', location: 'הרצל 12', locDetail: 'לובי', vitals: {}, events: [], patientStatus: 'identified', createdAt: ago(5) };
    // Demo, no T0 on the site: no clock at all.
    // Registered 90 minutes ago with no injury or incident time: at least 90 minutes, so red.
    patients.push({ ...base, id: 'gh-demo', visualId: 'A-50', createdAt: ago(90) });
    const demo = computeWatchdogRows(patients).find((x) => x.patient === 'gh-demo' && x.name === 'Golden Hour');
    startRoleDashboard('chamal');
    const card = document.querySelector('[data-chamal-site="SITE_A"] [data-chamal-golden]')?.textContent || '';
    // Owner 2026-12-11: the golden hour starts at the alert or the incident's opening. A casualty with
    // neither and no registration either has no start: never counted from now ("within 45").
    patients.push({ ...base, id: 'gh-none', visualId: 'A-49', createdAt: undefined, lastModifiedAt: undefined, lastVitalsAt: undefined });
    const pNone = patients.find((x) => x.id === 'gh-none');
    const noneRow = computeWatchdogRows(patients).find((x) => x.patient === 'gh-none' && x.name === 'Golden Hour');
    startRoleDashboard('chamal');
    const noneCard = document.querySelector('[data-chamal-site="SITE_A"] [data-chamal-golden]')?.textContent || '';
    const vitRow = computeWatchdogRows(patients).find((x) => x.patient === 'gh-none' && /^Reassessment/.test(x.name));
    const none = { vit: vitRow, src: patientInjuryTime(pNone).source, row: noneRow, card: noneCard, mist: mistInjuryTimeText(pNone),
      short: injuryTimeShortLabel(pNone), rowHtml: patientInjuryTimeRowHtml(pNone), payload: mistSummaryPayload(pNone).injury_time };
    patients.splice(patients.indexOf(pNone), 1);
    // Clinical review 2026-12-11: a casualty made on this phone has no createdAt until the first pull;
    // its last change (90 min ago) is still a true lower limit, so the row stays red, never "unknown".
    patients.push({ ...base, id: 'gh-local', visualId: 'A-48', createdAt: undefined, lastModifiedAt: ago(90), trapStatus: 'trapped' });
    const localRows = computeWatchdogRows(patients).filter((x) => x.patient === 'gh-local');
    none.local = { src: patientInjuryTime(patients.find((x) => x.id === 'gh-local')).source,
      gh: localRows.find((x) => x.name === 'Golden Hour'), crush: localRows.find((x) => x.name !== 'Golden Hour' && /Crush/i.test(x.name)) };
    patients.splice(patients.findIndex((x) => x.id === 'gh-local'), 1);
    // Owner 2026-12-11: "use the opening site time if unknown". Site B opened (a medic's first arrival)
    // 80 min ago, no T0. Only a casualty with no time of its own uses it, as a lower limit (never firm,
    // never "ok"); one registered 5 min ago keeps its registration. 20 min ago: waiting, not ok.
    // Older than 12 h (an earlier drill): not used. Site A has no opening: unknown.
    const savedOpened = siteData.siteOpenedAt; const savedBt0 = siteAuthority.SITE_B.t0; siteAuthority.SITE_B.t0 = null;
    const savedAt0 = siteAuthority.SITE_A.t0; siteAuthority.SITE_A.t0 = null;
    const mk = (id, siteId, extra) => { patients.push({ ...base, id, visualId: id, siteId, createdAt: undefined, lastModifiedAt: undefined, lastVitalsAt: undefined, ...extra }); return id; };
    const ids = [mk('so-reg', 'SITE_B', { createdAt: ago(5) }), mk('so-none', 'SITE_B'), mk('so-a', 'SITE_A')];
    const rowOf = (id) => computeWatchdogRows(patients).find((x) => x.patient === id && x.name === 'Golden Hour');
    const srcOf = (id) => patientInjuryTime(patients.find((x) => x.id === id)).source;
    siteData.siteOpenedAt = { SITE_B: ago(80) };
    none.site = { reg: srcOf('so-reg'), regRow: rowOf('so-reg'), none: srcOf('so-none'), noneRow: rowOf('so-none'), a: srcOf('so-a'),
      mist: mistInjuryTimeText(patients.find((x) => x.id === 'so-none')) };
    startRoleDashboard('chamal');
    none.site.card = document.querySelector('[data-chamal-site="SITE_B"] [data-chamal-golden]')?.textContent || '';
    siteData.siteOpenedAt = { SITE_B: ago(3) };
    none.site.laterOpen = srcOf('so-reg');
    // A stored source that is only a lower limit is never trusted as a real injury time.
    none.site.storedLower = patientInjuryTime({ ...base, siteId: 'SITE_B', tInjury: Date.now() - 2 * 60000, tInjurySource: 'site_open', createdAt: ago(40) }).source;
    siteData.siteOpenedAt = { SITE_B: ago(20) };
    none.site.recent = rowOf('so-none');
    siteData.siteOpenedAt = { SITE_B: ago(13 * 60) };
    none.site.old = srcOf('so-none');
    ids.forEach((id) => patients.splice(patients.findIndex((x) => x.id === id), 1));
    siteData.siteOpenedAt = savedOpened; siteAuthority.SITE_B.t0 = savedBt0; siteAuthority.SITE_A.t0 = savedAt0;
    // The rescue commander's trapped-time line: the earlier of T0 and the opening (signed out: the
    // site's opening), "at least" only when it falls back to the first registration.
    const trappedP = { ...base, id: 'rt-1', trapStatus: 'trapped', patientStatus: 'identified', createdAt: ago(10) };
    none.rcc = {
      both: rccTrappedTiming({ t0: ago(30), openedAt: ago(75), pts: [trappedP] }),
      openOnly: rccTrappedTiming({ t0: null, openedAt: ago(75), pts: [trappedP] }),
      neither: rccTrappedTiming({ t0: null, openedAt: null, pts: [trappedP] }),
      futureOpen: rccTrappedTiming({ t0: null, openedAt: new Date(Date.now() + 5 * 60000).toISOString(), pts: [trappedP] }),
      lineOpen: rccTrappedLine({ t0: null, openedAt: ago(75), pts: [trappedP] }),
      lineT0: rccTrappedLine({ t0: ago(80), openedAt: ago(75), pts: [trappedP] }),
    };

    // Signed in: the active incident (T0 70 min ago) and another incident (no T0 known, opened 50 min
    // ago; and one whose T0 is earlier than its opening).
    currentUser = { id: 'USR-CHAMAL-TEST', role: 'chamal', email: 'chamal@example.test' };
    activeIncident = { id: 'INC-1', t_zero: ago(70), opened_at: ago(65) };
    _openIncidents = [activeIncident, { id: 'INC-2', t_zero: null, opened_at: ago(50) }, { id: 'INC-3', t_zero: ago(80), opened_at: ago(30) }];
    patients.push({ ...base, id: 'gh-1', visualId: 'A-51', incidentId: 'INC-1' });
    patients.push({ ...base, id: 'gh-2', visualId: 'A-52', incidentId: 'INC-2' });
    patients.push({ ...base, id: 'gh-3', visualId: 'A-53', incidentId: 'INC-3' });
    patients.push({ ...base, id: 'gh-4', visualId: 'A-54', incidentId: 'INC-UNKNOWN' });
    // Owner: "the earlier beats everything else" (2026-11-27), for Crush and every injury timer too
    // (2026-11-28). Injury time entered 20 min ago, incident began 70 min ago: both rows run on 70.
    patients.push({ ...base, id: 'gh-6', visualId: 'A-56', incidentId: 'INC-1', trapStatus: 'trapped', tInjury: Date.now() - 20 * 60000, tInjurySource: 'entered' });
    // Entered 65 min ago, incident opened 50 min ago (INC-2): the entered 65 counts (the earlier).
    patients.push({ ...base, id: 'gh-7', visualId: 'A-57', incidentId: 'INC-2', tInjury: Date.now() - 65 * 60000, tInjurySource: 'entered' });
    // An incident whose only time is 20 min in the future: not used. Registered 5 min ago: the
    // registration as a lower limit, waiting; registered 90 min ago: red on it; with an injury time
    // entered 70 min ago: that time, red.
    _openIncidents.push({ id: 'INC-4', t_zero: new Date(Date.now() + 20 * 60000).toISOString(), opened_at: null });
    patients.push({ ...base, id: 'gh-8', visualId: 'A-58', incidentId: 'INC-4' });
    patients.push({ ...base, id: 'gh-9', visualId: 'A-59', incidentId: 'INC-4', tInjury: Date.now() - 70 * 60000, tInjurySource: 'entered' });
    patients.push({ ...base, id: 'gh-10', visualId: 'A-60', incidentId: 'INC-4', createdAt: ago(90) });
    // Registered 50 min ago, incident T0 set only now (made official later): at least 50, amber.
    _openIncidents.push({ id: 'INC-5', t_zero: new Date().toISOString(), opened_at: null });
    patients.push({ ...base, id: 'gh-11', visualId: 'A-61', incidentId: 'INC-5', createdAt: ago(50) });
    // The server's stored default (incident_open = T0) ties with the incident start: not an estimate.
    patients.push({ ...base, id: 'gh-12', visualId: 'A-62', incidentId: 'INC-1', tInjury: Date.parse(activeIncident.t_zero), tInjurySource: 'incident_open' });
    // An entered time in the future with a valid incident: the incident's clock, and the row says so.
    patients.push({ ...base, id: 'gh-13', visualId: 'A-63', incidentId: 'INC-1', tInjury: Date.now() + 2 * 3600000, tInjurySource: 'entered' });
    // "אין גישה" counts as trapped for Crush (owner 2026-11-19/28).
    patients.push({ ...base, id: 'gh-14', visualId: 'A-64', incidentId: 'INC-1', trapStatus: 'access_blocked' });
    // A row pulled from before 088: its stored "injury time" is only the registration time.
    patients.push({ ...base, id: 'gh-5', visualId: 'A-55', incidentId: 'INC-1', tInjury: Date.now() - 5 * 60000, tInjurySource: 'event_time' });
    // First in the list, only a prompt: the panel must still open with a red row.
    patients.unshift({ ...base, id: 'gh-0', visualId: 'A-49', incidentId: 'INC-UNKNOWN' });
    const rows = computeWatchdogRows(patients);
    // The 60-minute extraction rule and the recorded-injury estimate (owner 2026-11-28).
    const extract = { g6: rescueTrappedMinutes(patients.find((x) => x.id === 'gh-6')), g11: rescueTrappedMinutes(patients.find((x) => x.id === 'gh-11')), g11Req: rescueExtractionRequirementOf(patients.find((x) => x.id === 'gh-6')) };
    const est11 = patientInjuryTime(patients.find((x) => x.id === 'gh-11'));
    // The site's official T0, earlier than the incident's T0 (e.g. a merge gave the target the
    // earlier official T0, database/098): it counts, as on the server (099). Reviewer's case:
    // trapped, sorted, incident T0 70 min ago, official T0 85 min ago.
    patients.push({ ...base, id: 'gh-15', visualId: 'A-65', incidentId: 'INC-1', trapStatus: 'trapped' });
    activeIncident.official_t0 = ago(85);
    const g15 = computeWatchdogRows(patients).find((x) => x.patient === 'gh-15' && x.name === 'Golden Hour');
    const x15 = rescueTrappedMinutes(patients.find((x) => x.id === 'gh-15'));
    delete activeIncident.official_t0;
    // Owner 2026-11-29: a sorted trapped casualty whose time cannot be known (registration and
    // incident both in the future: wrong clocks) needs a medic's check before extraction.
    const future = new Date(Date.now() + 3 * 3600000).toISOString();
    patients.push({ ...base, id: 'gh-16', visualId: 'A-66', incidentId: 'INC-4', trapStatus: 'trapped', createdAt: future });
    const p16 = patients.find((x) => x.id === 'gh-16');
    const unknownReq = rescueExtractionRequirementOf(p16);
    const unknownBoard = rescueExtractionBlockedHtml(p16);
    // The handover payload says where the injury time came from.
    const mistSrc = mistSummaryPayload(patients.find((x) => x.id === 'gh-11'))?.injury_time_source;
    // The incident list flags an incident that began over 12 hours ago (owner 2026-11-28).
    const savedOpen = _openIncidents;
    _openIncidents = [{ id: 'INC-OLD', visual_id: 'I-1', location_name: 'תרגיל ישן', status: 'active', t_zero: ago(13 * 60), opened_at: ago(13 * 60), is_member: true },
                      { id: 'INC-NEW', visual_id: 'I-2', location_name: 'תרגיל חדש', status: 'active', t_zero: ago(30), opened_at: ago(30), is_member: true }];
    renderIncidentPicker();
    const cards = [...document.querySelectorAll('#incident-picker-list .incident-card')].map((c) => ({ text: c.textContent, warn: !!c.querySelector('[data-incident-long-running]') }));
    _openIncidents = savedOpen;
    const reg11 = Date.parse(patients.find((x) => x.id === 'gh-11').createdAt);
    // The rescue board line: trapped, sorted (red), registered 65 min ago before a late T0, so the
    // minutes are a lower limit and the line says "לפחות" (clinical review 2026-11-28).
    const p11 = patients.find((x) => x.id === 'gh-11'); p11.trapStatus = 'trapped'; p11.createdAt = new Date(Date.now() - 65 * 60000).toISOString();
    const board11 = rescueExtractionBlockedHtml(p11);
    // Owner 2026-12-12: sorted, trapped, no incident time (incident not loaded), registered 20 min ago:
    // only a lower limit under 60, so a medic checks before extraction; the board says "לפחות 20".
    patients.push({ ...base, id: 'gh-17', visualId: 'A-67', incidentId: 'INC-UNKNOWN', trapStatus: 'trapped', createdAt: ago(20) });
    const p17 = patients.find((x) => x.id === 'gh-17');
    const low = { prio: rescuePriorityOf(p17), req: rescueExtractionRequirementOf(p17), board: rescueExtractionBlockedHtml(p17), needs: rescueExtractionNeedsMedic(p17) };
    // Its medic request carries the unknown-time reason (clinical review 2026-12-12).
    { const saved = createMedicalResourceRequest; let a = null; createMedicalResourceRequest = (x) => { a = x; };
      try { rescueRequestExtractionMedic('gh-17'); } catch (e) { /* render after the request */ }
      createMedicalResourceRequest = saved; low.reason = a && a.reasonCodes && a.reasonCodes[0]; low.urgency = a && a.urgency; }
    // Clock drift: a record time 3 min before the incident's start (a slow phone) is not an earlier
    // injury; the incident time stays the start and nothing is a lower limit.
    patients.push({ ...base, id: 'gh-18', visualId: 'A-68', incidentId: 'INC-1', trapStatus: 'trapped', createdAt: undefined, lastModifiedAt: new Date(Date.parse(incidentAlertTimeMs({ incidentId: 'INC-1' }) ? new Date(incidentAlertTimeMs({ incidentId: 'INC-1' })).toISOString() : '') - 3 * 60000).toISOString() });
    const p18 = patients.find((x) => x.id === 'gh-18');
    low.drift = { src: injuryTimerClock(p18).source, pit: patientInjuryTime(p18).source };
    patients.splice(patients.indexOf(p18), 1);
    patients.splice(patients.indexOf(p17), 1);
    const g = (id) => rows.find((x) => x.patient === id && x.name === 'Golden Hour');
    goTo('commander'); renderCommander();
    const panel = document.getElementById('cmd-watchdogs').textContent;
    const firstRowRed = document.querySelector('#cmd-watchdogs .watchdog-row')?.classList.contains('red');
    // The medic request for an unknown entrapment time has its own reason, not "unsorted".
    const savedCreate = createMedicalResourceRequest; let reqArgs = null;
    createMedicalResourceRequest = (a) => { reqArgs = a; };
    try { rescueRequestExtractionMedic('gh-16'); } catch (e) { /* toast / render after the request */ }
    // The same casualty not sorted yet: high (owner 2026-12-27).
    const urgent16 = reqArgs; reqArgs = null;
    const was16 = { t: p16.triage, r: p16.rescuePriority }; p16.triage = 'pending'; delete p16.rescuePriority;
    try { rescueRequestExtractionMedic('gh-16'); } catch (e) { /* as above */ }
    const unsortedUrgency = reqArgs && reqArgs.urgency;
    p16.triage = was16.t; if (was16.r !== undefined) p16.rescuePriority = was16.r; reqArgs = urgent16;
    createMedicalResourceRequest = savedCreate;
    const reqBlockedBy = !p16 ? 'no p16' : openExtractionMedicRequest(p16) ? 'open request' : !rescueExtractionRequirementOf(p16) ? 'no need' : null;
    const unknownReason = reqArgs && reqArgs.reasonCodes && reqArgs.reasonCodes[0];
    const unknownUrgency = reqArgs && reqArgs.urgency;
    // Clinical review 2026-11-29: the official T0 survives a re-entry (activateIncident rebuilds the
    // incident) and is saved to storage when the server sends it, so an offline reload keeps it.
    const savedPersist = persistActiveIncident; let persisted = 0;
    persistActiveIncident = () => { persisted++; };
    const incId = activeIncident.id, otT0 = ago(85);
    applyServerSiteAuthority({ incident_id: incId, official_t0: otT0 });
    const persistedOnServerT0 = persisted;
    try { await activateIncident({ id: incId, visual_id: activeIncident.visual_id, status: 'active', location_name: activeIncident.location_name, t_zero: activeIncident.t_zero, opened_at: activeIncident.opened_at }); } catch (e) { /* network parts may fail offline */ }
    const keptT0 = activeIncident?.official_t0 === otT0;
    persistActiveIncident = savedPersist;
    // The long-running notice stays on the incident strip, not only as the entry toast.
    const savedTz = activeIncident.t_zero, savedOa = activeIncident.opened_at;
    activeIncident.t_zero = ago(13 * 60); activeIncident.opened_at = ago(13 * 60);
    renderIncidentContext();
    const stripLong = document.querySelector('#incident-context-strip .incident-strip-long');
    const stripOld = stripLong && stripLong.style.display !== 'none' ? stripLong.textContent : '';
    activeIncident.t_zero = savedTz; activeIncident.opened_at = savedOa;
    renderIncidentContext();
    const stripNew = stripLong && stripLong.style.display !== 'none' ? stripLong.textContent : '';
    currentUser = null; _openIncidents = []; activeIncident = null;
    return { unsortedUrgency, unknownUrgency, low, none, reqBlockedBy, persistedOnServerT0, keptT0, unknownReason, unknownLabel: REINFORCEMENT_REASON_LABELS.unknown_entrapment_time || null, stripOld, stripNew, demo, card, firstRowRed, unknownReq, unknownBoard, mistSrc, cards, board11, g15, x15, extract, est11ok: est11.ms === reg11 && est11.source === 'event_time', c14: rows.find((x) => x.patient === 'gh-14' && x.name === 'Crush Syndrome'), g10: g('gh-10'), g11: g('gh-11'), g12: g('gh-12'), g13: g('gh-13'), g7: g('gh-7'), g8: g('gh-8'), g9: g('gh-9'), g6: g('gh-6'), c6: rows.find((x) => x.patient === 'gh-6' && x.name === 'Crush Syndrome'), g5: g('gh-5'), g1: g('gh-1'), g2: g('gh-2'), g3: g('gh-3'), g4: g('gh-4'), panel };
  });
  assert(r.none.src === 'unknown' && r.none.row && r.none.row.state === 'prompt' && r.none.row.detail.includes('לא ידועה'), `no alert, opening or registration time: the start is unknown and waiting, never "ok" from now: ${JSON.stringify(r.none.row)} / ${r.none.src}`);
  assert(r.none.local.src === 'event_time' && r.none.local.gh?.state === 'red' && r.none.local.gh.detail.includes('לפחות 90') && r.none.local.crush?.state === 'red', `no createdAt but a last change 90 min ago: still a red lower limit, Golden Hour and Crush: ${JSON.stringify(r.none.local)}`);
  assert(r.none.vit && r.none.vit.state === 'prompt' && r.none.vit.detail.includes('אין מדדים'), `no vitals and no record time: the reassessment row waits, never "ok" from now: ${JSON.stringify(r.none.vit)}`);
  assert(r.none.site.reg === 'site_open' && r.none.site.regRow?.state === 'red' && r.none.site.regRow.detail.includes('לפחות 80'), `no incident time: the earlier of registration (5 min) and site opening (80 min) is the lower limit: ${JSON.stringify(r.none.site.regRow)}`);
  assert(r.none.site.storedLower === 'event_time', `a stored lower-limit source (site_open, 2 min) is not an injury time; the registration (40 min) stays the lower limit: ${r.none.site.storedLower}`);
  assert(r.none.site.laterOpen === 'event_time', `a site opening after the registration: the registration stays the lower limit: ${r.none.site.laterOpen}`);
  assert(r.none.site.card.includes('נספרו מפתיחת המוקד (לפחות)'), `site card names site-opening lower limits: ${r.none.site.card}`);
  assert(r.none.site.none === 'site_open' && r.none.site.noneRow?.state === 'red' && r.none.site.noneRow.detail.includes('לפחות 80') && r.none.site.noneRow.detail.includes('מפתיחת המוקד') && r.none.site.mist.includes('המוקד נפתח'), `no time at all, site opened 80 min ago: a red lower limit from the site's opening: ${JSON.stringify(r.none.site)}`);
  assert(r.none.site.recent?.state === 'prompt' && r.none.site.recent.detail.includes('לפחות 20'), `site opened 20 min ago: a lower limit is waiting, never "ok": ${JSON.stringify(r.none.site.recent)}`);
  assert(r.none.site.old === 'unknown' && r.none.site.a === 'unknown', `a site opening older than 12 h, or another site's opening, is not used: ${r.none.site.old} / ${r.none.site.a}`);
  assert(r.none.rcc.both.minutes === 75 && !r.none.rcc.both.atLeast && r.none.rcc.openOnly.minutes === 75 && !r.none.rcc.openOnly.atLeast && r.none.rcc.neither.minutes === 10 && r.none.rcc.neither.atLeast && r.none.rcc.futureOpen.atLeast && r.none.rcc.futureOpen.minutes === 10 && r.none.rcc.lineOpen.includes('(מפתיחת האירוע)') && !r.none.rcc.lineOpen.includes('מ-T0') && r.none.rcc.lineT0.includes('(מ-T0)'), `rescue trapped time: earlier of T0 and opening, "at least" only from registration: ${JSON.stringify(r.none.rcc)}`);
  assert(r.none.card.includes('1 ללא שעה'), `site card names a casualty with no start ("ללא שעה"): ${r.none.card}`);
  assert(r.none.mist === 'לא ידועה' && r.none.short === 'לא ידועה' && r.none.rowHtml.includes('לא ידועה') && !/Invalid|NaN/.test(r.none.rowHtml + r.none.mist + r.none.short) && r.none.payload === null, `no start: MIST, label and patient row say "לא ידועה", no Invalid Date, payload time null: ${r.none.mist} / ${r.none.short} / ${r.none.payload}`);
  assert(r.demo && r.demo.state === 'red' && r.demo.detail.includes('לפחות 90 דק׳'), `no injury or incident time: registration is a lower limit, 90 min is red ("לפחות"): ${JSON.stringify(r.demo)}`);
  assert(r.card.includes('1 עברו 60') && r.card.includes('נספרו מהרישום (לפחות)') && !r.card.includes('ללא שעת פציעה ושעת אירוע'), `site card: a casualty with no clock is counted on its lower limit and named: ${r.card}`);
  assert(r.firstRowRed, `watchdog panel: red rows first`);
  assert(r.low.req === 'medic_check_unknown_time' && r.low.needs && r.low.board.includes('לכוד לפחות 20') && r.low.board.includes('נדרשת בדיקת חובש') && r.low.board.includes('החובש מסמן את החילוץ') && r.low.reason === 'unknown_entrapment_time' && r.low.drift.src === 'incident_open' && r.low.drift.pit === 'incident_open', `lower limit under 60 (registration 20 min, no incident time): medic check before extraction: ${JSON.stringify(r.low)}`);
  assert(r.unknownReq === 'medic_check_unknown_time' && r.unknownBoard.includes('זמן הלכידה לא ידוע'), `unknown entrapment time: medic check first: ${r.unknownReq} / ${r.unknownBoard.slice(0, 120)}`);
  assert(r.persistedOnServerT0 >= 1 && r.keptT0, `the official T0 is saved when the server sends it and survives a re-entry: persisted ${r.persistedOnServerT0}, kept ${r.keptT0}`);
  assert(r.low.urgency === 'high', `a known lower limit under 60 min keeps urgency high: ${r.low.urgency}`);
  assert(r.unsortedUrgency === 'high', `unsorted with no usable time stays high (owner 2026-12-27): ${r.unsortedUrgency}`);
  assert(r.unknownUrgency === 'immediate', `unknown entrapment time: the medic request is immediate, like 60 min and more (owner 2026-12-11): ${r.unknownUrgency}`);
  assert(r.unknownReason === 'unknown_entrapment_time' && r.unknownLabel && r.unknownLabel.includes('זמן הלכידה לא ידוע'), `unknown entrapment time: the medic request has its own reason: ${r.unknownReason} (${r.reqBlockedBy})`);
  assert(r.stripOld.includes('פתוח מעל 12 שעות') && r.stripNew === '', `incident strip: the 12-hour notice stays on screen while it holds, and only then: ${r.stripOld} / ${r.stripNew}`);
  assert(r.mistSrc === 'event_time', `the handover payload carries the injury-time source: ${r.mistSrc}`);
  const oldCard = r.cards.find((c) => c.text.includes('תרגיל ישן')), newCard = r.cards.find((c) => c.text.includes('תרגיל חדש'));
  assert(oldCard && oldCard.warn && oldCard.text.includes('פתוח מעל 12 שעות') && newCard && !newCard.warn, `incident list: only the incident over 12 hours old is flagged: ${JSON.stringify(r.cards)}`);
  assert(r.board11.includes('לכוד לפחות 65 דק׳'), `rescue board: a lower-limit entrapment time says "לפחות": ${r.board11.slice(0, 160)}`);
  assert(r.g15 && r.g15.detail.startsWith('85 דק׳') && r.x15 === 85, `the site's official T0 (85 min, earlier than the incident's 70) counts for the golden hour and the extraction rule: ${JSON.stringify(r.g15)} / ${r.x15}`);
  assert(r.c14 && r.c14.state === 'red' && r.c14.detail.startsWith('אין גישה') && r.c14.detail.includes('70 דק׳'), `crush fires for "אין גישה" too: ${JSON.stringify(r.c14)}`);
  assert(r.extract.g6 === 70 && r.extract.g11Req === 'medic_present', `the 60-minute extraction rule runs on the incident's 70 minutes, not the entered 20: ${JSON.stringify(r.extract)}`);
  assert(r.extract.g11 === 50, `extraction rule: registered 50 min before a late T0 counts 50 (lower limit): ${JSON.stringify(r.extract)}`);
  assert(r.est11ok, `an estimated injury time is never later than the registration`);
  assert(r.g6.state === 'red' && r.g6.detail.startsWith('70 דק׳'), `golden hour: a later entered injury time never shortens the incident's clock: ${JSON.stringify(r.g6)}`);
  assert(r.g7.state === 'red' && r.g7.detail.startsWith('65 דק׳') && r.g7.detail.includes('מאז הפציעה'), `golden hour: an entered injury time earlier than the incident counts: ${JSON.stringify(r.g7)}`);
  assert(r.g8.state === 'prompt' && r.g8.detail.includes('לפחות 5'), `golden hour: a future incident time is not used; the registration is the lower limit, waiting, never ok: ${JSON.stringify(r.g8)}`);
  assert(r.g10.state === 'red' && r.g10.detail.includes('לפחות 90'), `golden hour: a future incident time must not hide a 90-minute registration: ${JSON.stringify(r.g10)}`);
  assert(r.g11.state === 'amber' && r.g11.detail.includes('לפחות 50'), `golden hour: registered before the incident's T0: at least 50, amber: ${JSON.stringify(r.g11)}`);
  assert(r.g12.state === 'red' && r.g12.detail.includes('מאז תחילת האירוע') && !r.g12.detail.includes('משוערת'), `golden hour: a stored T0 default is the incident start, not an estimate: ${JSON.stringify(r.g12)}`);
  assert(r.g13.state === 'red' && r.g13.detail.startsWith('70 דק׳') && r.g13.detail.includes('שעת הפציעה שהוזנה בעתיד'), `golden hour: a future entered time is set aside and named: ${JSON.stringify(r.g13)}`);
  assert(r.g9.state === 'red' && r.g9.detail.startsWith('70 דק׳'), `golden hour: a future incident time does not hide a valid entered time: ${JSON.stringify(r.g9)}`);
  assert(r.c6 && r.c6.state === 'red' && r.c6.detail.includes('70 דק׳'), `crush runs on the same earliest clock as the golden hour: ${JSON.stringify(r.c6)}`);
  assert(r.g5.state === 'red' && r.g5.detail.startsWith('70 דק׳'), `a stored registration-time "injury time" must give way to the incident's start: ${JSON.stringify(r.g5)}`);
  assert(r.g1.state === 'red' && r.g1.detail.startsWith('70 דק׳') && r.g1.detail.includes('מאז תחילת האירוע'), `active incident: from its T0 (70 min): ${JSON.stringify(r.g1)}`);
  assert(r.g2.state === 'amber' && r.g2.detail.startsWith('50 דק׳'), `another incident with no T0: from its opening (50 min), not registration: ${JSON.stringify(r.g2)}`);
  assert(r.g3.state === 'red' && r.g3.detail.startsWith('80 דק׳'), `another incident: the earlier of T0 (80) and opening (30): ${JSON.stringify(r.g3)}`);
  assert(r.g4.state === 'prompt' && r.g4.detail.includes('לפחות 5 דק׳'), `incident unknown, registered 5 min ago: prompt with the lower limit, never ok: ${JSON.stringify(r.g4)}`);
  assert(r.panel.includes('כולל שפונו ושחורים') && r.panel.includes('A-5') && !r.panel.includes('gh-'), `full-screen rows: say they count everyone, show visual ids: ${r.panel.slice(0, 300)}`);
  assert(errors.length === 0, `golden-hour clock: page errors: ${errors.join(' | ')}`);
  await context.close();
  console.log('  golden-hour clock: ok');
}

// All-incidents view (V2.99.135): signed in, the חמ״ל רפואי starts with no incident open and sees every
// open incident from server rows. Reads that failed are named, never shown as 0.
async function checkAllIncidents(browser, viewport) {
  const tag = `all incidents ${viewport.width}x${viewport.height}`;
  const { page, context, errors } = await open(browser, viewport);
  const r = await page.evaluate(async () => {
    const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
    const row = (id, inc, v, triage, status, extra = {}) => ({ id, incident_id: inc, visual_id: v, current_triage: triage, current_status: status, access_status: 'free', last_vitals_at: ago(2), created_at: ago(10), ...extra });
    const B3 = '33333333-3333-4333-8333-333333333333';
    const tables = {
      patients: [
        row('a1', 'inc-a', 'P001-AA', 'red', 'identified'),
        row('a2', 'inc-a', 'P002-AA', 'unknown', 'identified'),
        row('b1', 'inc-b', 'P001-BB', 'yellow', 'stabilizing', { access_status: 'trapped' }),
        row('b2', 'inc-b', 'P002-BB', 'green', 'handed_over'),
        row(B3, 'inc-b', 'P003-BB', 'green', 'evacuating'),
        row('b4', 'inc-b', 'P004-BB', 'black', 'deceased'),
      ],
      tourniquets: [{ id: 't1', incident_id: 'inc-b', patient_id: 'b1', limb: 'right_leg', applied_at: ago(125), is_active: true, tourniquet_status: null, time_source: 'phone' },
        { id: 't2', incident_id: 'inc-a', patient_id: 'a2', limb: 'left_leg', applied_at: ago(5), is_active: true, tourniquet_status: null, time_source: 'unknown' }],
      watchdog_alerts: [],
      medical_resource_requests: [{ id: '11111111-1111-4111-8111-111111111111', incident_id: 'inc-b', request_kind: 'reinforcement', resource_type: 'one_medic', urgency: 'immediate', status: 'pending', reason_codes: [], linked_patient_ids: [], target_location: 'קומה 2', requested_at: ago(3) },
        { id: '22222222-2222-4222-8222-222222222222', incident_id: 'inc-b', request_kind: 'pc_review', resource_type: 'pc_review', urgency: 'high', status: 'pending', reason_codes: ['red_worsening'], linked_patient_ids: [B3], requested_by_name: 'Medic Demo', requested_at: ago(9) }],
      events: [{ type: 'WATCHDOG_ALERT', incident_id: 'inc-b', patient_id: 'b1', device_id: 'OTHER', actor_role: 'medic', local_timestamp: ago(1), payload_json: { reason: 'tourniquet_snoozed', level: 'critical', snoozed_until: ago(-4), escalated: true, by_name: 'Medic Demo' } }],
      device_presence: [
        { incident_id: 'inc-a', device_id: 'D1', last_heartbeat_at: ago(1) }, { incident_id: 'inc-a', device_id: 'D2', last_heartbeat_at: ago(30) },
        { incident_id: 'inc-a', device_id: getDeviceId(), last_heartbeat_at: ago(30) }, // this computer, from an earlier look inside
      ],
      sync_ingestion_errors: [{ id: 'e1', incident_id: 'inc-b' }, { id: 'e2', incident_id: 'inc-b' }],
      incident_site_authority: [{ incident_id: 'inc-b', official_t0: ago(50) }],
    };
    let trips = [];
    const failing = new Set(['get_patient_transit']);
    const selected = [];
    let listFails = false;
    const injury = [{ id: 'a1', incident_id: 'inc-a', t_injury: ago(70), t_injury_source: 'entered' }];
    const chain = (table) => {
      let ids = null, key = table, type = null, flat = false;
      const q = { select: (cols) => { selected.push(cols); if (cols.includes('payload_json->')) flat = true; if (table === 'patients' && cols.includes('t_injury')) key = 'injury'; if (table === 'tourniquets' && cols.includes('time_source')) key = 'tqTimes'; return q; }, in: (col, vals) => { if (col === 'incident_id') ids = vals; return q; },
        eq: (col, v) => { if (table === 'events' && col === 'type') { type = v; key = v; } return q; }, is: () => q, not: () => q, order: () => q, limit: () => q, maybeSingle: () => q,
        then: (res) => res(failing.has(key) ? { error: { message: 'offline' }, data: null } : { error: null, data: (key === 'injury' ? injury : tables[table] || []).filter((x) => (!ids || ids.includes(x.incident_id)) && (!type || x.type === type)).map((x) => { if (!flat) return x; const { payload_json, ...rest } = x; return { ...rest, ...payload_json }; }) }) };
      return q;
    };
    let incidents = [
      { id: 'inc-a', visual_id: 'INC-1', location_name: 'אתר א', status: 'active', t_zero: ago(20), opened_at: ago(20) },
      { id: 'inc-b', visual_id: 'INC-2', location_name: 'אתר ב', status: 'active', t_zero: null, opened_at: ago(15) },
    ];
    const client = { from: chain, rpc: async (fn) => {
      if (fn === 'list_open_incidents') return listFails ? { error: { message: 'offline' }, data: null } : { error: null, data: incidents.map((i) => ({ ...i })) };
      if (fn === 'get_patient_transit' && !failing.has(fn)) return { error: null, data: trips };
      return failing.has(fn) ? { error: { message: 'x' }, data: null } : { error: null, data: [] };
    } };
    getSupabaseClient = () => client;
    const settle = () => new Promise((done) => setTimeout(done, 150));
    const snap = () => {
      const body = document.getElementById('role-dashboard-body');
      const card = (id) => { const el = body.querySelector(`[data-chamal-incident="${id}"]`); return el ? { text: el.innerText, total: el.querySelector('.chamal-site-total').firstChild.textContent,
        golden: el.querySelector('[data-chamal-golden]')?.textContent || '', evac: el.querySelector('[data-chamal-evac]')?.textContent || '', devices: el.querySelector('[data-chamal-devices]')?.textContent || '',
        blocked: el.querySelector('[data-chamal-blocked]')?.textContent || '', pending: el.querySelector('[data-chamal-pending]')?.textContent || '' } : null; };
      return { text: body.innerText, counts: Object.fromEntries([...body.querySelectorAll('[data-strip-count]')].map((e) => [e.dataset.stripCount, e.querySelector('b').textContent])),
        total: body.querySelector('[data-chamal-overview-total]')?.textContent || '', a: card('inc-a'), b: card('inc-b'), c: card('inc-c'),
        alerts: [...body.querySelectorAll('[data-incident-alerts]')].map((e) => ({ id: e.dataset.incidentAlerts, text: e.textContent, click: e.getAttribute('onclick') })),
        tq: body.querySelector('[data-chamal-overview-tq]')?.textContent || '', blocked: body.querySelector('[data-chamal-overview-blocked]')?.textContent || '',
        tqUnknown: body.querySelector('[data-chamal-overview-tq-unknown]')?.textContent || '', issues: body.querySelector('[data-chamal-overview-issues]')?.textContent || '', conn: body.querySelector('#role-strip-conn').className,
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1 };
    };
    const out = {};
    // Nothing received yet and the list failing: never "no open incidents", never zeros.
    currentUser = { id: 'stub-chamal', role: 'chamal', email: 'chamal@example.test' };
    patients = []; activeIncident = null; _openIncidents = []; _openIncidentsAt = 0;
    const realStored = loadStoredActiveIncident; loadStoredActiveIncident = async () => null;
    listFails = true;
    await enterIncidentContextAfterLogin(); await settle();
    out.offline = snap();
    // Offline with an incident from before the reload: keep working in it, as before.
    loadStoredActiveIncident = async () => ({ ...incidents[0] });
    await enterIncidentContextAfterLogin(); await settle();
    out.offlineStored = activeIncident?.id;
    // Online the stored incident does not hold the control room in one site.
    listFails = false;
    selected.length = 0; // opening an incident above read its full rows; only the overview's reads count here
    await enterIncidentContextAfterLogin(); await settle();
    out.active = activeIncident; out.screen = document.querySelector('.screen.active').id;
    lastServerContactAt = Date.now() - 20 * 60000; await refreshOpenIncidents(); // only the overview's own reads
    out.groups = ccOverviewAlertGroups().map((g) => ({ inc: g.incident.id, types: (g.alerts || [g.top || g]).map((a) => a.type) }));
    out.live = snap(); out.working = patients.length; out.selected = selected.join('|');
    // Reads that fail afterwards keep their last rows; a new incident with no patients yet is a real 0.
    ['device_presence', 'sync_ingestion_errors', 'injury', 'incident_site_authority'].forEach((k) => failing.add(k));
    incidents = [...incidents, { id: 'inc-c', visual_id: 'INC-3', location_name: 'אתר ג', status: 'active', t_zero: ago(1), opened_at: ago(1) }];
    await refreshOpenIncidents();
    out.partial = snap();
    // An incident whose patients were never received.
    delete _allIncidentAlertData['inc-c']; renderRoleDashboard('chamal');
    out.noData = snap();
    // First load with the tourniquets and alerts unread and nothing kept: named, and no "no alerts".
    const keepData = _allIncidentAlertData, keepPatients = tables.patients;
    _allIncidentAlertData = {}; tables.patients = tables.patients.filter((p) => p.id === 'b1');
    ['tourniquets', 'watchdog_alerts', 'medical_resource_requests'].forEach((k) => failing.add(k));
    await refreshOpenIncidents(); out.unread = snap();
    // The longest tourniquet itself has no known time: a lower limit, never an exact number.
    ['tourniquets', 'watchdog_alerts', 'medical_resource_requests'].forEach((k) => failing.delete(k));
    tables.patients = keepPatients.filter((p) => p.id === 'a2');
    await refreshOpenIncidents(); out.unknownTq = snap();
    tables.patients = keepPatients; _allIncidentAlertData = keepData;
    // The four alerts routed to the חמ״ל רפואי (owner 2026-12-29).
    const keepTables = { patients: tables.patients, events: tables.events };
    const types = () => { const o = {}; ccOverviewAlertGroups().forEach((g) => { o[g.patientId] = g.alerts.map((a) => a.type); }); return o; };
    const reading = (pid, m, v) => ({ type: 'VITALS_RECORDED', incident_id: 'inc-a', patient_id: pid, device_id: 'OTHER', actor_role: 'medic', local_timestamp: ago(m), payload_json: { rr: 16, pulse: 90, spo2: 98, avpu: 'A', bp_estimate: 'radial', ...v } });
    tables.patients = [
      row('a1', 'inc-a', 'P001-AA', 'yellow', 'stabilizing'), // gets worse between two readings
      row('a2', 'inc-a', 'P002-AA', 'green', 'stabilizing', { is_pediatric: true, pediatric_age_years: 4 }), // 34/min is normal enough at 4
      row('a3', 'inc-a', 'P003-AA', 'black', 'deceased', { access_status: 'trapped', last_vitals_at: ago(40) }),
      row('b1', 'inc-b', 'P001-BB', 'yellow', 'stabilizing', { access_status: 'trapped', last_vitals_at: ago(12) }), // and a 125 min tourniquet
      row(B3, 'inc-b', 'P003-BB', 'green', 'evacuating'),
    ];
    tables.events = [reading('a1', 12, {}), reading('a1', 3, { spo2: 90 }), reading('a2', 3, { rr: 34 }), reading('a3', 3, { rr: 0 })];
    trips = [{ id: B3, destination: 'evac_point', sent_at: ago(25) }];
    failing.clear(); await refreshOpenIncidents();
    out.routed = types(); out.routedSnap = snap();
    out.clinicalLine = ccOverviewAlertGroups().find((g) => g.patientId === 'a1')?.alerts[0];
    // Handled ("בטיפול") on any phone: not listed again.
    tables.patients = tables.patients.map((p) => (p.id === 'a1' ? { ...p, alert_acknowledged_at: ago(1) } : p));
    await refreshOpenIncidents(); out.acked = types();
    // A worse reading after it is listed again (an ordinary flag never clears the acknowledgment on the server).
    tables.events = [...tables.events, reading('a1', 0, { spo2: 84 })]; await refreshOpenIncidents(); out.worseAfterAck = types();
    // A render while the next refresh is still reading keeps the alert.
    const realPull = pullChamalOverviewData; let release; pullChamalOverviewData = async () => { await new Promise((d) => { release = d; }); };
    const slow = refreshOpenIncidents(); await settle(); out.midRefresh = types(); release(); await slow; pullChamalOverviewData = realPull;
    // Vitals that cannot be read are named.
    failing.add('VITALS_RECORDED'); await refreshOpenIncidents(); out.vitalsFail = snap().issues; failing.clear();
    // The same rule inside an incident, for the chamal and the PC.
    const keepPts = patients;
    patients = [{ ...remotePatientRecord(row('in1', 'inc-a', 'P009-AA', 'yellow', 'stabilizing')), siteId: 'SITE_A' }];
    setVitalsReadings([reading('in1', 12, {}), reading('in1', 3, { avpu: 'P' })]);
    const line = (role) => commandAlertLineHtml(commandAlertGroups(buildAlertObjects(patients).filter((a) => a.audience.includes('chamal')))[0], role);
    // A pulse that check did not feel, carried on from 20 minutes earlier, is not a new drop; one felt now is.
    const weak = (age) => { setVitalsReadings([reading('in1', 12, { bp_estimate: 'radial_strong' }), reading('in1', 3, { bp_estimate: 'radial_weak', ...age })]);
      return buildAlertObjects(patients).filter((x) => x.type === 'CRITICAL_CLINICAL_ACTION').map((x) => x.detail).join(); };
    out.pulse = { carried: weak({ bp_estimate_age_min: 20 }), felt: weak({}) };
    setVitalsReadings([reading('in1', 12, {}), reading('in1', 3, { avpu: 'P' })]);
    out.ackBtn = { chamal: line('chamal').includes('acknowledgeAlert'), others: line(null).includes('acknowledgeAlert') };
    // The clinical line on screen: what changed and when, whole, also when the casualty has another alert.
    const box = document.createElement('div'); box.style.width = '340px'; document.querySelector('.screen.active').appendChild(box);
    const clin = (extra) => { const g = commandAlertGroups([...buildAlertObjects(patients).filter((a) => a.type === 'CRITICAL_CLINICAL_ACTION'), ...extra])[0];
      box.innerHTML = commandAlertLineHtml(g); const el = box.querySelector('.cmd-strip-alert-sub'); return { text: el.textContent, shown: el.clientWidth > 0, cut: el.scrollWidth > el.clientWidth + 1 }; };
    out.clinLine = { one: clin([]), two: clin([{ type: 'TRAPPED_NO_MEDIC_CONTACT', severity: 'critical', patientId: 'in1', title: 'P009-AA — לכוד ללא קשר חובש', detail: '' }]) };
    box.remove();
    const tqFor = (triage, patientStatus) => patientAlertObjects([{ ...patients[0], triage, patientStatus, tourniquets: [{ id: 'T', appliedAt: Date.now() - 130 * 60000, status: 'active' }], tourniquet: { id: 'T', appliedAt: Date.now() - 130 * 60000, status: 'active' } }]).find((a) => a.type === 'TOURNIQUET_CRITICAL')?.audience.includes('chamal');
    out.tqFor = { living: tqFor('yellow', 'stabilizing'), moving: tqFor('yellow', 'evacuating'), handed: tqFor('yellow', 'handed_over'), dead: tqFor('black', 'deceased') };
    const seen = (role) => buildAlertObjects(patients).filter((a) => a.audience.includes(role)).map((a) => a.type);
    out.inside = { chamal: seen('chamal'), pc: seen('pc'), cc: seen('cc') };
    // The PC (owner 2026-12-30): the real panel, "בטיפול", a fast clock on the measuring phone, unread vitals.
    const keepUser = currentUser, fresh = () => { patients = [{ ...remotePatientRecord(row('in1', 'inc-a', 'P009-AA', 'yellow', 'stabilizing')), siteId: 'SITE_A' }]; };
    const asRole = (role) => { currentUser = { ...keepUser, role }; fresh(); setVitalsReadings([reading('in1', 12, {}), reading('in1', -5, { avpu: 'P' })]); return !!patients[0].vitalsReadings; };
    out.keeps = { medic: asRole('medic'), cc: asRole('cc'), pc: asRole('pc') };
    const strip = () => renderCommandStatusStrip('pc', patients, buildAlertObjects(patients).filter((a) => a.audience.includes('pc')));
    const has = () => seen('pc').includes('CRITICAL_CLINICAL_ACTION');
    out.pcPanel = { before: has(), html: strip(), button: strip().includes("acknowledgeAlert('in1')") };
acknowledgeAlert('in1'); out.pcPanel.acked = has();
    // Phone A's clock is 5 min ahead; phone B's worse reading comes after the tap, stamped before A's.
    const A = [reading('in1', 12, {}), reading('in1', -5, { avpu: 'P' })];
    setVitalsReadings([...A, { ...reading('in1', -1, { avpu: 'U' }), device_id: 'dev-b' }]); out.pcPanel.worse = has();
    // Measured before the tap on an offline phone, received after it: never seen here, so it alerts.
    const okThen = () => { fresh(); setVitalsReadings([reading('in1', 12, {})]); };
    const lateRow = { ...reading('in1', 2, { avpu: 'U', rr: 0 }), device_id: 'dev-b' };
    okThen(); acknowledgeAlert('in1'); setVitalsReadings([reading('in1', 12, {}), lateRow]); out.pcPanel.late = has();
    // The same acknowledgment from another phone covers what was measured before it.
    patients[0].alertAckFromServer = true; out.pcPanel.otherPhone = has();
    // The PC's own open alert names the synced deterioration too.
    okThen(); patients[0].alert = true; setVitalsReadings([reading('in1', 12, {}), lateRow]);
    out.pcPanel.both = buildAlertObjects(patients).find((a) => a.type === 'CRITICAL_CLINICAL_ACTION').detail;
    // Re-measured on this phone with no connection: the older reading no longer alerts.
    fresh(); setVitalsReadings([reading('in1', 12, {}), lateRow]); out.pcPanel.beforeOwn = has();
    const own = reading('in1', 0, {}).payload_json;
const vitalsEvent = (v) => saveLocalEvent({ type: 'VITALS_RECORDED', patient_id: 'in1', payload_json: v, detail: '' });
    vitalsEvent({ ...own, avpu: 'U' }); state.localEvents[state.localEvents.length - 1].local_timestamp = ago(30);
    vitalsEvent(own); keepOwnVitalsReading(patients[0], own); out.pcPanel.afterOwn = has();
    fresh(); setVitalsReadings([reading('in1', 12, {}), lateRow]);
    failing.add('VITALS_RECORDED'); await pullRemoteVitals('inc-a'); out.pcPanel.issue = strip().includes('data-vitals-read-issue'); failing.clear();
    await pullRemoteVitals('inc-a'); out.pcPanel.issueGone = !strip().includes('data-vitals-read-issue');
    currentUser = keepUser; fresh();
    failing.add('VITALS_RECORDED'); await pullRemoteVitals('inc-a'); out.insideIssue = vitalsReadIssueHtml(); failing.clear();
    await pullRemoteVitals('inc-a'); out.insideIssueGone = vitalsReadIssueHtml();
    patients = keepPts;
    Object.assign(tables, keepTables); failing.add('get_patient_transit'); await refreshOpenIncidents();
    // Open one, come back.
    await enterIncidentFromPicker('inc-b'); await settle();
    out.opened = { id: activeIncident?.id, chip: !!document.querySelector('[data-chamal-all-incidents]'), cards: document.querySelectorAll('[data-chamal-site]').length };
    listFails = true; document.querySelector('[data-chamal-all-incidents]').click(); await settle();
    out.stayed = activeIncident?.id; listFails = false;
    document.querySelector('[data-chamal-all-incidents]').click(); await settle();
    out.back = { active: activeIncident, cards: document.querySelectorAll('[data-chamal-incident]').length };
    goHome(); await settle();
    const btn = document.getElementById('incident-picker-overview-btn');
    out.pickerBtn = getComputedStyle(btn).display !== 'none'; btn.click(); await settle();
    out.fromPicker = document.querySelectorAll('[data-chamal-incident]').length;
    // Really no open incidents, said by the server.
    incidents = []; await refreshOpenIncidents(); renderRoleDashboard('chamal');
    lastServerContactAt = Date.now() - 20 * 60000; await refreshOpenIncidents(); renderRoleDashboard('chamal');
    out.none = snap();
    // Signed out while a refresh is on its way: nothing is written back.
    _openIncidents = []; incidents = [{ id: 'inc-a', visual_id: 'INC-1', status: 'active' }];
    const late = refreshOpenIncidents(); currentUser = null; await late; out.late = _openIncidents.length;
    // The CC keeps its own view and routing.
    currentUser = { id: 'stub-cc', role: 'cc', email: 'cc@example.test' }; renderIncidentPicker();
    out.ccPickerBtn = btn.style.display; out.ccMode = isCcOverviewMode() && !isChamalOverviewMode();
    loadStoredActiveIncident = realStored; currentUser = null;
    return out;
  });
  const j = JSON.stringify;
  assert(r.offline.text.includes('טרם התקבלה מהשרת') && !r.offline.text.includes('אין אירועים פתוחים') && r.offline.counts.red === '—', `${tag}: with no server list, say so, no zeros: ${j(r.offline)}`);
  assert(r.offlineStored === 'inc-a', `${tag}: offline, the stored incident stays open (got ${r.offlineStored})`);
  assert(r.active === null && r.screen === 'screen-role-dashboard' && r.working === 0, `${tag}: online login opens the all-incidents view with no incident open: ${j([r.active, r.screen, r.working])}`);
  const { live } = r;
  assert(live.a && live.b && live.a.total === '2' && live.b.total === '4', `${tag}: one card per open incident: ${j(live)}`);
  assert(j(live.counts) === j({ red: '1', yellow: '1', green: '2', black: '1', pending: '1', trapped: '1' }), `${tag}: totals over every incident, unsorted included: ${j(live.counts)}`);
  assert(live.total.includes('6 פצועים') && live.total.includes('5 באתר') && live.total.includes('1 פונו'), `${tag}: total line: ${live.total}`);
  assert(live.a.pending.includes('1'), `${tag}: the unsorted casualty is named on its card: ${live.a.text}`);
  assert(live.a.golden.includes('1 עברו 60'), `${tag}: an injury time entered 70 min ago beats the incident's 20: ${live.a.golden}`);
  assert(live.b.golden.includes('2 מעל 45'), `${tag}: the official T0 (50 min) beats the opening (15): ${live.b.golden}`);
  assert(live.b.evac.includes('שלב לא ידוע 1') && live.b.evac.includes('לאמבולנס 0'), `${tag}: an unread trip is an unknown stage: ${live.b.evac}`);
  assert(live.a.devices.includes('1 שקטים מתוך 2') && live.b.devices.includes('אף מכשיר לא דיווח'), `${tag}: devices: ${live.a.devices} / ${live.b.devices}`);
  assert(live.b.blocked.includes('2') && live.a.blocked === '' && live.blocked.includes('2'), `${tag}: blocked records: ${j([live.a.blocked, live.b.blocked, live.blocked])}`);
  assert(live.tq.includes('125') && live.tq.includes('P001-BB') && live.tq.includes('INC-2'), `${tag}: the longest tourniquet of all incidents is in the strip: ${live.tq}`);
  assert(live.alerts.map((a) => a.id).sort().join() === 'inc-a,inc-b' && live.alerts.every((a) => a.click === `enterIncidentFromPicker('${a.id}')`), `${tag}: one alert line per incident, opens it: ${j(live.alerts)}`);
  assert(live.alerts.find((a) => a.id === 'inc-a').text.includes('פצוע אדום') && !live.alerts.some((a) => a.text.includes('ללא סטטוס פינוי')), `${tag}: only alerts routed to chamal: ${j(live.alerts)}`);
  const bGroups = r.groups.filter((g) => g.inc === 'inc-b').flatMap((g) => g.types);
  assert(bGroups.includes('PC_REVIEW_REQUEST') && bGroups.includes('TOURNIQUET_ALERT_SNOOZE_LIMIT'), `${tag}: an unanswered PC review and a tourniquet alert out of delays are listed: ${j(r.groups)}`);
  assert(live.alerts.find((a) => a.id === 'inc-b').text.includes('חוג'), `${tag}: the PC review is on the incident's line: ${j(live.alerts)}`);
  assert(r.none.conn.includes('fresh') && r.late === 0, `${tag}: contact is true with no incidents too, nothing written after sign-out: ${j([r.none.conn, r.late])}`);
  assert(!/optional_name|identifying_description/.test(r.selected), `${tag}: no name or description is read for the overview`);
  assert(!live.overflow, `${tag}: the page scrolls sideways`);
  assert(r.partial.a.devices.includes('1 שקטים מתוך 2') && r.partial.b.blocked.includes('2') && r.partial.a.golden.includes('1 עברו 60') && r.partial.b.golden.includes('2 מעל 45'), `${tag}: failed reads keep the last rows: ${j(r.partial)}`);
  assert(r.partial.c.total === '0' && r.partial.c.devices.includes('לא התקבל') && r.partial.c.blocked.includes('לא התקבל') && r.partial.c.text.includes('לא התקבלו'), `${tag}: never-received reads are named: ${j(r.partial.c)}`);
  assert(r.noData.c.total === '—' && r.noData.c.text.includes('טרם התקבלו') && r.noData.total.includes('אירוע אחד ללא נתונים'), `${tag}: an incident without data is "—" and left out of the totals by name: ${j([r.noData.c, r.noData.total])}`);
  assert(live.tqUnknown.includes('חסם אחד בשעה לא ידועה') && !live.tq.includes('לפחות'), `${tag}: a tourniquet with no known time is named beside the longest one: ${j([live.tq, live.tqUnknown])}`);
  assert(r.unknownTq.tq.includes('לפחות 5 דק׳'), `${tag}: an unknown tourniquet time is a lower limit: ${r.unknownTq.tq}`);
  assert(live.conn.includes('fresh'), `${tag}: a successful overview read keeps the connection label true: ${live.conn}`);
  assert(live.issues.includes('שלבי פינוי') && !live.issues.includes('חסמי עורקים'), `${tag}: only the failed read is named: ${live.issues}`);
  assert(r.unread.issues.includes('חסמי עורקים') && r.unread.issues.includes('התראות שרת') && r.unread.issues.includes('T0 רשמי') && r.unread.tq === '' && !r.unread.text.includes('אין התראות'), `${tag}: unread tourniquets and alerts are never "none": ${j(r.unread)}`);
  assert(r.partial.c.text.includes('T0 הרשמי לא התקבל') && !live.a.text.includes('T0 הרשמי'), `${tag}: a never-read official T0 is named on the card`);
  const rt = r.routed;
  assert(rt.a1?.includes('CRITICAL_CLINICAL_ACTION') && r.clinicalLine.severity === 'critical' && r.clinicalLine.detail.includes('98→90'), `${tag}: a casualty getting worse on another phone is listed: ${j([rt, r.clinicalLine])}`);
  assert(rt.b1?.includes('TOURNIQUET_CRITICAL') && rt.b1.includes('TRAPPED_NO_MEDIC_CONTACT'), `${tag}: critical tourniquet and trapped without a medic: ${j(rt)}`);
  assert(rt['33333333-3333-4333-8333-333333333333']?.includes('EVAC_TRANSIT_LONG'), `${tag}: an evacuation delay: ${j(rt)}`);
  assert(!rt.a2 && !rt.a3, `${tag}: no false alert for a 4 year old at 34/min, none for the dead: ${j(rt)}`);
  assert(r.pulse.carried === '' && r.pulse.felt.includes('החמרה במישוש הדופק'), `${tag}: carried pulse is not a new drop: ${j(r.pulse)}`);
  for (const c of ['bp_estimate_age_min', 'avpu_age_min', 'unsent_before', 'capture_mode']) assert(r.selected.includes(c), `${tag}: the overview reads ${c}`);
  assert(r.routedSnap.alerts.length === 2 && r.routedSnap.issues === '', `${tag}: shown on the incident lines: ${j(r.routedSnap.alerts)}`);
  assert(!r.acked.a1 && r.acked.b1, `${tag}: an acknowledged clinical alert is not listed: ${j(r.acked)}`);
  assert(r.worseAfterAck.a1?.includes('CRITICAL_CLINICAL_ACTION'), `${tag}: a worse reading after "בטיפול" is listed again: ${j(r.worseAfterAck)}`);
  assert(r.midRefresh.a1?.includes('CRITICAL_CLINICAL_ACTION'), `${tag}: a render during a refresh keeps the alert: ${j(r.midRefresh)}`);
  assert(r.keeps.pc && !r.keeps.medic && !r.keeps.cc, `${tag}: only the PC (and chamal) keep synced readings: ${j(r.keeps)}`);
  assert(r.pcPanel.before && r.pcPanel.button && r.pcPanel.html.includes('הידרדרות'), `${tag}: the PC strip shows the synced clinical alert with "בטיפול": ${r.pcPanel.html}`);
  assert(r.pcPanel.acked === false && r.pcPanel.worse, `${tag}: "בטיפול" closes it even with a fast clock, a later worse reading reopens it: ${j({ ...r.pcPanel, html: '' })}`);
  assert(r.pcPanel.late && !r.pcPanel.otherPhone, `${tag}: a reading received after "בטיפול" alerts even when measured before it: ${j({ ...r.pcPanel, html: '' })}`);
  assert(r.pcPanel.both.includes('נמדד'), `${tag}: the PC's own alert names the synced deterioration: ${r.pcPanel.both}`);
  assert(r.pcPanel.beforeOwn && !r.pcPanel.afterOwn, `${tag}: the PC's own newer reading replaces the older alert`);
  assert(r.pcPanel.issue && r.pcPanel.issueGone, `${tag}: the PC strip says when vitals were not read`);
  assert(r.insideIssue.includes('לא התקבלו') && r.insideIssueGone === '', `${tag}: inside an incident unread vitals are said: ${r.insideIssue}`);
  assert(!r.ackBtn.chamal && r.ackBtn.others, `${tag}: no "בטיפול" for the chamal on an awareness alert, other roles keep it: ${j(r.ackBtn)}`);
  for (const l of [r.clinLine.one, r.clinLine.two]) assert(l.shown && !l.cut && l.text.includes('AVPU') && l.text.includes('נמדד'), `${tag}: the clinical line shows the change and its time in full: ${j(r.clinLine)}`);
  assert(r.clinLine.two.text.includes('לכוד'), `${tag}: ... beside the casualty's other alert: ${j(r.clinLine.two)}`);
  assert(r.tqFor.living && r.tqFor.moving && r.tqFor.handed === false && r.tqFor.dead === false, `${tag}: critical tourniquet only while in field care: ${j(r.tqFor)}`);
  assert(r.vitalsFail.includes('מדדים'), `${tag}: unread vitals are named: ${r.vitalsFail}`);
  assert(r.inside.chamal.includes('CRITICAL_CLINICAL_ACTION') && r.inside.pc.includes('CRITICAL_CLINICAL_ACTION') && !r.inside.cc.includes('CRITICAL_CLINICAL_ACTION'), `${tag}: inside an incident the chamal and the PC get it, the CC does not: ${j(r.inside)}`);
  assert(r.stayed === 'inc-b', `${tag}: with no server answer "כל האירועים" stays in the incident (got ${r.stayed})`);
  assert(r.opened.id === 'inc-b' && r.opened.chip && r.opened.cards === 1, `${tag}: a card opens its incident, with a way back: ${j(r.opened)}`);
  assert(r.back.active === null && r.back.cards === 3, `${tag}: "כל האירועים" comes back: ${j(r.back)}`);
  assert(r.pickerBtn && r.fromPicker === 3 && r.ccPickerBtn === 'none', `${tag}: the incident list leads back too, for chamal only: ${j([r.pickerBtn, r.fromPicker, r.ccPickerBtn])}`);
  assert(r.none.text.includes('אין אירועים פתוחים'), `${tag}: an empty server list says no open incidents: ${r.none.text}`);
  assert(r.ccMode, `${tag}: the CC view is unchanged`);
  assert(errors.length === 0, `${tag}: page errors: ${errors.join(' | ')}`);
  await context.close();
  console.log(`  ${tag}: ok`);
}

(async () => {
  // Same preinstalled-Chromium fallback as the other browser tests.
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(require('fs').existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    await checkGoldenHourClock(browser);
    await checkSiteOpeningOnArrival(browser);
    await checkReportWithoutCasualties(browser);
    await checkAllIncidents(browser, { width: 412, height: 915 });
    await checkAllIncidents(browser, { width: 1440, height: 900 });
    await checkPanel(browser, { width: 412, height: 915 });
    await checkPanel(browser, { width: 1440, height: 900 });
    console.log('browser_chamal_panel_test: PASS');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error('browser_chamal_panel_test: FAIL\n' + (e.stack || e)); process.exit(1); });
