// Real-browser test of the medic's patient list (V2.99.124, option B of the 2026-12-28 mock-ups):
// - at least four full casualties fit on a 412x915 phone screen; rows and buttons stay inside 360-412px
// - a casualty just marked in the sweep reads "לא נמדד", never a number of minutes counted from
//   1970 and never "Stable" / "מדדים יציבים"
// - late / due / warning clocks, the tourniquet strip per level, vitals marked by MSTART's red limits and a
//   weak radial pulse, unobserved vitals as "–"
// - colour filters and their counts, a filter from the "עוד" sheet is announced above the list
// - row opens the patient, the clock opens the vitals sheet, "עוד" reaches everything that left the
//   screen, the most urgent alert is open without a tap
// Runs in CI through scripts/run_tests.js; also on its own:
//   node scripts/browser_medic_patient_list_test.js [screenshot-folder]
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = path.resolve(__dirname, '..', 'index.html');
const shots = process.argv[2];
function assert(c, m) { if (!c) throw new Error(m); }

async function open(browser, width, height) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.fill('#pin-gate-setup-new', '135790');
  await page.fill('#pin-gate-setup-confirm', '135790');
  await page.click('#pin-gate-setup-btn');
  await page.waitForSelector('#screen-login.active');
  await page.evaluate(() => {
    const now = Date.now(); const m = 60000;
    siteData.name = 'מוקד בדיקה 1'; siteData.currentZone = 'קומה 2';
    const P = (id, triage, minAgo, vitals, extra) => ({ id, visualId: id, triage, location: 'קומה 2', locDetail: 'חדר מדרגות', patientStatus: 'in_treatment', trapStatus: 'not_trapped',
      events: [], txHistory: [], deterioration: [], createdAt: new Date(now - 30 * m).toISOString(), lastVitalsAt: now - minAgo * m, vitalsValuesAt: now - minAgo * m, vitals, vitalsHistory: [vitals], ...extra });
    const v = (pulse, rr, spo2, avpu, bp) => ({ pulse, rr, spo2, avpu, bp_estimate: bp });
    const tq = { id: 'TQ-001', limb: 'right_leg', appliedAt: now - 25 * m, status: 'active', timeSource: 'phone', timeCode: '1000' };
    patients = [
      P('P001', 'red', 13, v(122, 26, 93, 'V', 'radial'), { injury: 'קטיעה', tourniquet: { ...tq }, tourniquets: [{ ...tq }] }),
      P('P002', 'red', 4, v(116, 34, 94, 'A', 'carotid'), { injury: 'חזה', trapStatus: 'trapped' }),
      P('P004', 'green', 5, v(96, 22, 99, 'A', 'radial'), { injury: 'חתכים', patientAgeBand: 'child', patientAgeGroup: 'pediatric' }),
      P('P005', 'yellow', 9, v(98, 18, 97, 'A', 'radial'), { injury: 'כוויות', locDetail: 'דירה 5' }),
    ];
    ['P001', 'P002', 'P004'].forEach(markPatientHandled);
    goTo('sweep'); startSweepCasualtyMarker(); window.__swept = activeSweepPatient().id;
    goTo('dashboard');
  });
  await page.waitForTimeout(400); // the screen's fade-in
  return { page, errors, context };
}
const row = (page, id) => page.locator(`[data-patient-row="${id}"]`);

(async () => {
  const pre = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(pre) ? { executablePath: pre } : {});
  try {
    for (const [w, h] of [[412, 915], [375, 812], [360, 740]]) {
      const { page, errors, context } = await open(browser, w, h);
      const layout = await page.evaluate(() => {
        const bar = document.querySelector('#screen-dashboard .bottom-bar').getBoundingClientRect();
        const rows = [...document.querySelectorAll('.mrow')].map((r) => r.getBoundingClientRect());
        const small = [...document.querySelectorAll('#screen-dashboard button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < (b.closest('.mrow') ? 56 : 44) && !b.closest('.header')).map((b) => b.innerText);
        const wide = [...document.querySelectorAll('#screen-dashboard .mrow *, #screen-dashboard .mfilter')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < -1 || r.right > innerWidth + 1); }).length;
        const cut = [...document.querySelectorAll('.mrow-main,.mrow-timer,.mfilter')].filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.innerText);
        return { count: rows.length, fit: rows.filter((r) => r.bottom <= bar.top).length, small, wide, cut, scroll: document.documentElement.scrollWidth, vw: innerWidth, heights: rows.map((r) => Math.round(r.height)), top: Math.round(rows[0].top) };
      });
      console.log(`${w}x${h}`, JSON.stringify(layout));
      if (shots) await page.screenshot({ path: path.join(shots, `medic-list-${w}.png`) });
      assert(layout.count === 5, 'five rows expected');
      assert(layout.fit >= ({ 412: 4, 375: 3, 360: 2 })[w], `${w}: too few rows visible: ${layout.fit}`);
      assert(!layout.small.length && !layout.wide && !layout.cut.length && layout.scroll <= layout.vw, `${w}: layout ${JSON.stringify(layout)}`);
      if (w === 412) await behaviour(page);
      assert(!errors.length, errors.join(' | '));
      await context.close();
    }
  } finally { await browser.close(); }
  console.log('index.html: medic patient list browser test passed');
})().catch((e) => { console.error(e.message || e); process.exit(1); });

async function behaviour(page) {
  const swept = await page.evaluate(() => window.__swept);
  const text = async (id) => (await row(page, id).innerText()).replace(/\s+/g, ' ');
  const state = (id) => row(page, id).locator('.mrow-timer').getAttribute('data-vitals-state');
  // Clocks
  const s = await text(swept);
  assert(await state(swept) === 'not_measured' && s.includes('לא נמדד') && s.includes('ממתין סיווג'), `swept casualty: ${s}`);
  const list = await page.innerText('#patient-list');
  assert(!/\d{5,}/.test(list) && !list.includes('Stable') && !list.includes('יציבים'), `false number or stability: ${list}`);
  assert(await state('P001') === 'overdue' && /באיחור 3 דק/.test(await text('P001')), await text('P001'));
  assert(await state('P002') === 'ok' && /בדיקה בעוד 6 דק/.test(await text('P002')), await text('P002'));
  assert(/בדיקה בעוד 25 דק/.test(await text('P004')) && (await text('P004')).includes('ילד'), await text('P004'));
  // The same false number is gone from the shared label (PC tiles) and trend.
  const shared = await page.evaluate((id) => { const p = patients.find((x) => x.id === id); return { label: vitalsTimerLabel(p).label, trend: deteriorationIndex(p).label, zero: vitalsTimerLabel({ ...p, lastVitalsAt: null }).label }; }, swept);
  assert(shared.label.includes('לא נמדד') && shared.trend === 'לא נמדד' && shared.zero.includes('לא נמדד'), JSON.stringify(shared));
  // Vitals: marked only by MSTART's red limits; an unobserved one is a dash.
  const bad = (id) => row(page, id).locator('.mrow-vitals .bad').allInnerTexts();
  assert((await bad('P001')).length === 2 && (await bad('P001')).join().includes('93') && (await bad('P001')).join().includes('V'), 'P001: SpO₂ 93 and AVPU V marked');
  assert((await bad('P002')).length === 2, 'P002: breathing 34 and no radial pulse marked');
  assert(!(await text('P004')).includes('(לפני'), 'a counted value without its own time is not dated from the registration');
  assert((await bad('P004')).length === 0, 'P004: nothing marked');
  const partial = await page.evaluate(() => { const p = { id: 'X', triage: 'red', vitals: { pulse: 80, avpu: 'A' }, vitalsObserved: { avpu: { at: 1, src: 'mstart' } } }; return { row: medicRowVitals(p), reading: hasVitalsReading(p) }; });
  assert(!partial.row.includes('80') && partial.row.includes('–') && partial.reading === false, `an unobserved pulse is not shown: ${JSON.stringify(partial)}`);
  // The marks agree with MSTART: breathing 0, a range outside the band, SpO₂ below 94.
  const marks = await page.evaluate(() => {
    const at = Date.now(); const o = (...k) => Object.fromEntries(k.map((x) => [x, { at, src: 'sheet' }]));
    const m = (vitals, vitalsObserved, extra = {}) => { const d = document.createElement('div'); d.innerHTML = medicRowVitals({ id: 'X', triage: 'red', lastVitalsAt: at, vitals, vitalsObserved, ...extra }); return { bad: [...d.querySelectorAll('.bad')].map((e) => e.textContent).join('|'), text: d.textContent }; };
    return { zero: m({ rr: 0 }, {}), range: m({ rr_range: '>30' }, {}), okRange: m({ rr_range: '10-30' }, {}), spo2: m({ spo2: 80 }, o('spo2')), spo2ok: m({ spo2: 94 }, o('spo2')), none: m({ spo2_unavailable: true }, o('spo2')),
      weak: m({ bp_estimate: 'radial_weak' }, o('bp_estimate')), old: m({ pulse: 140, avpu: 'A' }, { pulse: { at: at - 90 * 60000, src: 'sheet' }, avpu: { at, src: 'sheet' } }) };
  });
  assert(marks.zero.bad.includes('0') && marks.range.bad.includes('>30') && !marks.okRange.bad && marks.spo2.bad.includes('80') && !marks.spo2ok.bad && marks.none.text.includes('אין מד') && marks.weak.bad.includes('חלש') && marks.old.text.includes('לפני 90 דק'), `marks ${JSON.stringify(marks)}`);
  // What counts as a reading, and the same answer on the PC tile and the trend.
  const reads = await page.evaluate(() => {
    const now = Date.now(); const empty = { pulse: null, spo2: null, rr: null, avpu: null, bp_estimate: null };
    const quick = { id: 'Q', triage: 'yellow', patientStatus: 'in_treatment', lastVitalsAt: now, vitals: empty, vitalsObserved: {}, vitalsHistory: [{ t: now, ...empty }], deterioration: [] };
    return { quick: [hasVitalsReading(quick), vitalsTimerLabel(quick).label, deteriorationIndex(quick).label], legacy: hasVitalsReading({ vitals: { pulse: 90 }, vitalsHistory: [{ pulse: 90 }] }), range: hasVitalsReading({ vitals: { rr_range: '>30' }, vitalsObserved: {} }), other: hasVitalsReading({ vitalsObserved: {}, serverVitalsAt: now }) };
  });
  assert(!reads.quick[0] && reads.quick[1].includes('לא נמדד') && reads.quick[2] === 'לא נמדד' && reads.legacy && reads.range && reads.other, `readings ${JSON.stringify(reads)}`);
  const more2 = await page.evaluate(() => {
    const now = Date.now(); const hour = now - 60 * 60000;
    const vit = (p) => { const d = document.createElement('div'); d.innerHTML = medicRowVitals(p); return d.textContent; };
    const noMeter = { at: now, src: 'sheet', unavailable: true };
    const only = { id: 'N', triage: 'red', patientStatus: 'in_treatment', lastVitalsAt: now, vitalsValuesAt: now, vitals: { spo2_unavailable: true }, vitalsObserved: { spo2: noMeter }, vitalsHistory: [{ t: now }] };
    const trend = (a, b) => deteriorationIndex({ vitalsValuesAt: now, vitalsHistory: [a, b] }).cls;
    return {
      gone: vit({ ...only, vitals: { spo2: 91, spo2_unavailable: true } }),
      only: [hasVitalsReading(only), vitalsTimerLabel(only).label, deteriorationIndex(only).label],
      range: vit({ id: 'R', triage: 'red', createdAt: new Date(hour).toISOString(), lastVitalsAt: now, vitals: { rr_range: '>30', pulse: 90 }, vitalsObserved: { pulse: { at: now, src: 'sheet' } } }),
      skipped: trend({ bp_estimate: 'radial_strong', rr: 16 }, { bp_estimate: null, rr: 16 }), real: trend({ bp_estimate: 'radial_strong' }, { bp_estimate: 'carotid' }),
      tile: vitalsTimerLabel(patients.find((p) => p.id === 'P001')).label };
  });
  assert(more2.gone.includes('אין מד') && !more2.gone.includes('91'), `"no meter" replaces an old SpO₂: ${more2.gone}`);
  assert(!more2.only[0] && more2.only[1].includes('לא נמדד') && more2.only[2] === 'לא נמדד', `"no meter" alone is not a reading: ${more2.only}`);
  assert(more2.range.includes('>30 (לפני 60 דק׳)'), `an old range says its age: ${more2.range}`);
  assert(more2.skipped !== 'badge-red' && more2.real === 'badge-red', `a perfusion not taken again is not a drop: ${JSON.stringify(more2)}`);
  assert(more2.tile.includes('באיחור 3'), `PC tile shows the same lateness: ${more2.tile}`);
  // Undo of a black, an acknowledged alert and life-saving treatment stay on the row.
  const kept = await page.evaluate(() => medicPatientRowHtml({ ...patients.find((p) => p.id === 'P004'), needsFullAssessment: true, blackUndoneAt: Date.now(), alert: true, alertAcknowledgedAt: 'x', lifeSavingTreatments: [{ treatmentType: 'airway' }] }));
  for (const x of ['נדרשת הערכה מחדש', 'חסר הערכה', 'התראה בטיפול', 'טופל: נתיב אוויר']) assert(kept.includes(x), `row lost ${x}`);
  // Tourniquet strip follows the alert level.
  const strip = async (min) => { await page.evaluate((n) => { const p = patients.find((x) => x.id === 'P001'); p.tourniquets[0].appliedAt = p.tourniquet.appliedAt = Date.now() - n * 60000; renderDashboard(); }, min); return row(page, 'P001').locator('[data-row-tq]').getAttribute('class'); };
  assert((await strip(70)).includes('warn') && (await strip(125)).includes('critical') && !/warn|critical/.test(await strip(25)), 'tourniquet strip levels');
  // The clock's spoken name carries its state, and a recommendation never counts from 1970.
  assert((await row(page, 'P001').locator('.mrow-timer').getAttribute('aria-label')).includes('באיחור 3'), 'clock name');
  const rec = await page.evaluate((id) => { const p = patients.find((x) => x.id === id); const was = p.triage; p.triage = 'red'; const out = JSON.stringify(DecisionSupportEngine.forMedic()) + JSON.stringify(DecisionSupportEngine.forPc ? DecisionSupportEngine.forPc() : ''); p.triage = was; return out; }, swept);
  assert(!/\d{6,} דק/.test(rec), 'recommendation counted from 1970');
  // Order and groups
  const order = await page.locator('.mrow').evaluateAll((els) => els.map((e) => e.dataset.patientRow));
  assert(JSON.stringify(order) === JSON.stringify(['P001', 'P002', swept, 'P004', 'P005']), `order ${order}`);
  const colours = await page.evaluate(() => sortedPatientsByColorThenUrgency(['black', 'green', undefined, 'yellow', 'pending', 'red'].map((triage, i) => ({ id: `S${i}`, triage, patientStatus: 'in_treatment', lastVitalsAt: Date.now() }))).map((p) => p.triage || 'none'));
  assert(colours[0] === 'red' && colours.slice(1, 3).sort().join() === 'none,pending' && colours.slice(3).join() === 'yellow,green,black', `unsorted casualties come right after red: ${colours}`);
  // Filters
  const chip = (k) => page.locator(`#medic-filter-chips [data-board-filter="${k}"]`);
  assert((await chip('red').innerText()).includes('2') && (await chip('all').innerText()).includes('5') && (await chip('pending').innerText()).includes('1'), 'filter counts');
  await chip('yellow').click();
  assert(await page.locator('.mrow').count() === 1 && await chip('yellow').getAttribute('aria-pressed') === 'true', 'yellow filter');
  await chip('black').click();
  assert((await page.innerText('#patient-list')).includes('אין פצועים בסינון הזה'), 'empty filter says so');
  await page.click('#medic-more-btn');
  await page.click('#medic-more-filters [data-board-filter="trapped"]');
  assert(await page.locator('#medic-more-modal.hidden').count() === 1, 'a choice closes the sheet');
  assert((await page.innerText('#medic-filter-note')).includes('לכודים') && await page.locator('.mrow').count() === 1, 'the list says it is filtered');
  await page.click('#medic-filter-note button');
  assert(await page.locator('.mrow').count() === 5 && (await page.innerText('#medic-filter-note')) === '', 'filter cleared');
  // Totals only when they differ from the list
  assert(!(await page.isVisible('#medic-totals')), 'no totals line while they match');
  await page.evaluate(() => { patients.find((p) => p.id === 'P005').patientStatus = 'evacuating'; renderDashboard(); });
  assert(await page.isVisible('#medic-totals') && await page.textContent('#count-yellow') === '1' && (await chip('yellow').innerText()).includes('0'), 'an evacuating casualty is counted in the totals');
  // Alerts: the most urgent is open without a tap, the rest behind the bar
  await page.evaluate(() => { const p = patients.find((x) => x.id === 'P002'); p.alert = true; p.deterioration = ['קצב נשימה עולה']; renderDashboard(); renderAlerts(); });
  const n = await page.evaluate(() => Number(document.getElementById('alert-critical-count').textContent));
  assert(n > 0 && await page.isVisible('#alerts-top .alert-banner') && (await page.getAttribute('#medic-alerts-bar', 'class')).includes('critical'), `critical alert shown (${n})`);
  assert((await text('P002')).includes('הידרדרות: קצב נשימה עולה'), 'deterioration on the row');
  // The open one is the most severe, not the first in the array: P001's 62-minute tourniquet is only a warning.
  const top = await page.evaluate(() => { const p = patients.find((x) => x.id === 'P001'); const was = p.tourniquets[0].appliedAt; p.tourniquets[0].appliedAt = p.tourniquet.appliedAt = Date.now() - 62 * 60000; renderAlerts(); const out = document.getElementById('alerts-top').innerText; p.tourniquets[0].appliedAt = p.tourniquet.appliedAt = was; renderAlerts(); return out; });
  assert(top.includes('P002'), `most severe alert first: ${top}`);
  // Equal severity: P001's 125-minute tourniquet, already "בטיפול", gives way to P002; every alert is in the panel.
  const equal = await page.evaluate(() => {
    const p = patients.find((x) => x.id === 'P001'); const was = p.tourniquets[0].appliedAt;
    p.tourniquets[0].appliedAt = p.tourniquet.appliedAt = Date.now() - 125 * 60000; p.alertAcknowledgedAt = new Date().toISOString();
    alertFilter = 'all'; renderAlerts();
    const out = { top: document.getElementById('alerts-top').innerText, first: buildAlertObjects(patients).filter((a) => a.audience.includes('medic') && a.severity === 'critical')[0].patientId, listed: document.querySelectorAll('#alerts-banner .alert-banner').length, all: Number(document.getElementById('alert-all-count').textContent) };
    medicAlertsOpen = true; alertFilter = 'routine'; renderAlerts(); out.whileRoutine = document.getElementById('alerts-top').innerText;
    medicAlertsOpen = false; alertFilter = 'critical'; p.tourniquets[0].appliedAt = p.tourniquet.appliedAt = was; delete p.alertAcknowledgedAt; renderAlerts();
    return out;
  });
  assert(equal.first === 'P001' && equal.top.includes('P002') && equal.whileRoutine.includes('P002'), `unanswered first: ${JSON.stringify(equal)}`);
  assert(equal.listed === equal.all, `the panel lists every alert the bar counts: ${JSON.stringify(equal)}`);
  if (shots) await page.screenshot({ path: path.join(shots, 'medic-list-critical.png') });
  await page.click('#medic-alerts-bar');
  assert(await page.isVisible('#alert-slicer') && await page.isVisible('#alerts-banner') && await page.getAttribute('#medic-alerts-bar', 'aria-expanded') === 'true', 'the alert panel opens');
  await page.click('#medic-alerts-bar');
  // "עוד" keeps everything that left the screen
  await page.click('#medic-more-btn');
  const more = await page.innerText('#medic-more-modal');
  for (const t of ['עדכון מוקד', 'חסר לי ציוד', 'הערת צופה', 'שנה אזור', 'פצוע נוסף באזור הזה', 'טופס מלא', 'נתיב אוויר', 'ציוד נמוך']) assert(more.includes(t), `"עוד" must offer ${t}`);
  if (shots) await page.screenshot({ path: path.join(shots, 'medic-more.png') });
  await page.click('#medic-more-modal button:has-text("הערת צופה")');
  assert(await page.isVisible('#observer-note-text'), 'observer note opens');
  await page.evaluate(() => hideObserverNote());
  // Taps
  await row(page, 'P002').locator('.mrow-timer').click();
  assert(await page.evaluate(() => activeScreenId() === 'dashboard' && [...document.querySelectorAll('.modal-overlay:not(.hidden)')].some((m) => /vital/.test(m.id))), 'the clock opens the vitals sheet');
  await page.evaluate(() => document.querySelectorAll('.modal-overlay').forEach((m) => m.classList.add('hidden')));
  await row(page, 'P002').locator('.mrow-main').click();
  assert(await page.evaluate(() => activeScreenId()) === 'patient', 'the row opens the patient');
  const missing = await page.innerText('#detail-missing');
  assert(missing.includes('מסירה חסרה') && missing.includes('מקור הסיווג'), `the patient screen lists all that is missing: ${missing}`);
  if (shots) await page.locator('#detail-missing').screenshot({ path: path.join(shots, 'detail-missing.png') });
  await page.click('#detail-bar-more-btn');
  await page.click('[data-patient-resupply="P002"]');
  assert(await page.evaluate(() => resupplyDraft.linkedPatientId) === 'P002', 'a supply request can still be tied to the casualty');
}
