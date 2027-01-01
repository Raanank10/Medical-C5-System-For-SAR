// Real-browser test of the owner's 2026-10-23 review (follow-up to the phone-layout fix):
// 1. "No vitals" is one key, missing_vitals: MSTART answers alone do not clear it (they set a
//    placeholder breathing rate), a real vitals save does, and a patient saved before this change
//    with the old full_vitals key no longer shows a stuck chip.
// 2. Unknown tourniquet time is red on a red casualty, orange otherwise; missing_treatment is gone;
//    the new labels are shown.
// 3. The sweep screen has exactly one "add casualty" control at a time, also for a pc running the
//    sweep: the in-page "סמן פצוע באזור" with no card open, the red "שמור ועבור לפצוע הבא באזור"
//    on an open card (owner 2026-12-24; the floating button was removed).
// 4. A wrong tourniquet limb can be corrected from the patient screen: TOURNIQUET_LIMB_RECORDED
//    with previous_limb (so the server moves its row), and cancelling an entry asks first. A role
//    that may not write clinical events (cc) gets no correction controls.
// 5. The platoon roster panel is offered on the cc, chamal and admin dashboards, not the pc's; the
//    admin dashboard offers user management.
// 6. The first check after a sweep brings what the sweep found, for the PC / חמ״ל alert.
// 7. An older AVPU carried on by another phone never replaces a newer one on screen.
// No backend: currentUser is set in the page, as in scripts/browser_mobile_layout_test.js.
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_sweep_vitals_debt_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function freshPage(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (err) => errors.push(String(err)));
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(300);
  await page.fill('#pin-gate-setup-new', PIN);
  await page.fill('#pin-gate-setup-confirm', PIN);
  await page.click('#pin-gate-setup-btn');
  await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login', { timeout: 5000 });
  return { context, page, errors };
}

// The sweep sends no vitals, so the first check brings what the sweep found (owner 2026-12-31): the PC and
// the חמ״ל רפואי see a red casualty get worse, and a later check that skipped it does not hide that.
async function firstCheckAfterSweep(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(async () => {
    activeRoleDashboard = 'medic';
    const out = {};
    const run = async (sweep, tap, again, remote) => {
      goTo('sweep'); startSweepCasualtyMarker();
      const p = patients[0], sent = [];
      Object.entries(sweep).forEach(([k, v]) => updateSweepField(k, v));
      const age = (min) => { Object.values(p.vitalsObserved).forEach((o) => { o.at -= min * 60000; }); ['lastVitalsAt', 'vitalsValuesAt'].forEach((k) => { if (p[k]) p[k] -= min * 60000; }); sent.forEach((x) => { x.local_timestamp = new Date(Date.parse(x.local_timestamp) - min * 60000).toISOString(); }); };
      const save = async (buttons) => {
        openQuickVitals(p.id);
        counts.mpulse15 = 25; markCounted('mpulse15');
        buttons.forEach((sel) => document.querySelector(sel).click());
        modalTreatmentNeeded = false; await saveModalVitals();
        const e = state.localEvents.filter((x) => x.type === 'VITALS_RECORDED' && x.patient_id === p.id).pop();
        sent.push({ patient_id: p.id, device_id: 'MEDIC', local_timestamp: e.local_timestamp, payload_json: JSON.parse(JSON.stringify(e.payload_json)) });
      };
      const seen = (role) => {
        const was = [currentUser, patients];
        currentUser = { id: 'x', role };
        patients = [remotePatientRecord({ id: p.id, incident_id: 'i', visual_id: 'P1', current_triage: 'red', current_status: 'stabilizing' })];
        setVitalsReadings(sent);
        const text = syncedClinicalAlert(patients[0])?.text || null;
        [currentUser, patients] = was;
        return text;
      };
      age(10); await save(tap);
      const first = { payload: sent[0].payload_json, pc: seen('pc'), chamal: seen('chamal') };
      if (again) { age(3); goTo('sweep'); activeSweepPatientId = p.id; Object.entries(again).forEach(([k, v]) => updateSweepField(k, v)); }
      // Another phone, which never got the sweep's answer, carries the older AVPU on.
      if (remote) { age(2); const row = { patient_id: p.id, device_id: 'M2', actor_role: 'medic', local_timestamp: new Date(Date.now() - 60000).toISOString(), payload_json: { pulse: 100, ...remote } }; applyRemoteVitals([row]); sent.push(row); }
      age(5); await save([]); // only the pulse was counted
      return { triage: p.triage, first, later: { payload: sent[sent.length - 1].payload_json, pc: seen('pc'), chamal: seen('chamal') } };
    };
    // Two phones, really relayed: M1 finds AVPU P, M2 receives it and counts only a pulse. And a sweep answered
    // again between two checks. Events 1..n go to the PC; M2 is this page as another device on its own copy.
    out.relay = await (async () => {
      const id = 'relay-1', n = Date.now(), at = (m) => new Date(n - m * 60000).toISOString();
      const rows = [[20, { avpu: 'A' }], [15, { avpu: 'P' }], [5, { avpu: 'P', avpu_age_min: 10 }]].map(([m, v]) => ({ patient_id: id, device_id: 'M1', actor_role: 'medic', local_timestamp: at(m), payload_json: { pulse: 100, ...v } }));
      const row = { id, incident_id: 'i', visual_id: 'P9', current_triage: 'red', current_status: 'stabilizing' };
      patients = [remotePatientRecord(row)]; applyRemoteVitals(rows);
      openQuickVitals(id); counts.mpulse15 = 25; markCounted('mpulse15'); modalTreatmentNeeded = false; await saveModalVitals();
      const e = state.localEvents.filter((x) => x.type === 'VITALS_RECORDED' && x.patient_id === id).pop();
      rows.push({ patient_id: id, device_id: 'M2', local_timestamp: e.local_timestamp, payload_json: e.payload_json });
      currentUser = { id: 'x', role: 'pc' }; patients = [remotePatientRecord(row)]; setVitalsReadings(rows);
      const res = { age: e.payload_json.avpu_age_min, text: syncedClinicalAlert(patients[0])?.text || null };
      // Findings of different age each say their own time.
      setVitalsReadings([[120, { spo2: 98, avpu: 'A' }], [110, { spo2: 90 }], [1, { avpu: 'V' }]].map(([m, v]) => ({ patient_id: id, device_id: 'M1', local_timestamp: at(m), payload_json: v })));
      res.times = syncedClinicalAlert(patients[0]).text; currentUser = null; patients = [];
      return res;
    })();
    out.pulse = await run({ walking: 'no', breathing: 'yes', avpu: 'P', perfusion: 'radial_strong' }, ['#modal-bp-grid .bp-btn[data-bp="carotid_weak"]']);
    out.avpu = await run({ walking: 'no', breathing: 'yes', avpu: 'V', perfusion: 'radial_strong' }, ['#mavpu-U']);
    out.reswept = await run({ walking: 'no', breathing: 'yes', avpu: 'A', perfusion: 'radial_strong' }, ['#mavpu-A'], { avpu: 'P' });
    out.erased = await run({ walking: 'no', breathing: 'yes', avpu: 'A', perfusion: 'radial_strong' }, ['#mavpu-A'], { avpu: 'P' }, { avpu: 'A', avpu_age_min: 14 });
    out.same = await run({ walking: 'no', breathing: 'yes', avpu: 'P', perfusion: 'radial_strong' }, []);
    return out;
  });
  const show = JSON.stringify(r);
  assert(r.pulse.triage === 'red' && r.pulse.first.payload.unsent_before?.bp_estimate?.value === 'radial_strong', `the sweep's pulse goes with the first check: ${show}`);
  for (const role of ['pc', 'chamal']) {
    assert(r.pulse.first[role]?.includes('החמרה במישוש'), `${role}: worse pulse than in the sweep: ${show}`);
    assert(r.pulse.later[role]?.includes('החמרה במישוש'), `${role}: still listed after a check that did not feel it: ${show}`);
    assert(r.avpu.first[role]?.includes('AVPU V→U') && r.avpu.later[role]?.includes('AVPU V→U'), `${role}: worse consciousness than in the sweep: ${show}`);
    assert(r.same.first[role] === null && r.same.later[role] === null, `${role}: nothing worse, no alert: ${show}`);
  }
  assert(r.reswept.first.pc === null && r.reswept.later.pc?.includes('AVPU A→P'), `worse in a sweep answered again, then carried on: ${show}`);
  assert(r.erased.later.payload.unsent_before?.avpu?.value === 'P' && r.erased.later.pc?.includes('AVPU A→P'), `another phone's older AVPU does not erase what the sweep found: ${show}`);
  assert(r.relay.age === 15 && r.relay.text?.includes('AVPU A→P') && r.relay.text.includes('לפני 15'), `a second phone passes the AVPU on with its real age: ${show}`);
  assert(/AVPU A→V · נמדד לפני 1 דק׳ · .*98→90% · נמדד לפני 110 דק׳/.test(r.relay.times), `each finding says its own time: ${show}`);
  assert(!r.pulse.later.payload.unsent_before && r.pulse.later.payload.bp_estimate_age_min >= 5 && r.avpu.later.payload.avpu_age_min >= 5, `sent once; a carried value has its age: ${show}`);
  assert(errors.length === 0, errors.join(' | '));
  await context.close();
}

// An AVPU another phone only carried on never replaces a newer one on screen (owner 2027-01-01), as with
// the pulse felt by hand; one it really took later does.
async function newerAvpuKept(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(async () => {
    activeRoleDashboard = 'medic';
    const n = Date.now(), out = {};
    const row = (dev, min, v) => ({ patient_id: 'AV-1', device_id: dev, actor_role: 'medic', local_timestamp: new Date(n - min * 60000).toISOString(), payload_json: { pulse: 90, ...v } });
    const fresh = () => { patients = [remotePatientRecord({ id: 'AV-1', incident_id: 'i', visual_id: 'P7', current_triage: 'red', current_status: 'stabilizing' })]; return patients[0]; };
    const shot = (p) => { openPatient(p.id); return { avpu: p.vitals.avpu, pulse: p.vitals.pulse, src: p.vitalsObserved.avpu?.src, age: Math.round((n - p.vitalsObserved.avpu?.at) / 60000), screen: document.querySelector('.screen.active').innerText }; };
    // avpu: found here `min` minutes ago; then what the others sent.
    const own = (avpu, min, src, rows) => {
      const p = fresh();
      p.vitals = { pulse: 80, avpu }; p.vitalsObserved = observedFrom(p.vitals, n - min * 60000, src);
      p.vitalsValuesAt = n - (src === 'mstart' ? 60 : min) * 60000;
      applyRemoteVitals(rows); return shot(p);
    };
    out.carried = own('P', 5, 'sheet', [row('B', 1, { avpu: 'A', avpu_age_min: 20 })]);
    out.better = own('A', 5, 'sheet', [row('B', 1, { avpu: 'P', avpu_age_min: 20 })]);
    out.sweep = own('P', 2, 'mstart', [row('B', 4, { avpu: 'A' })]);
    out.measured = own('P', 5, 'sheet', [row('B', 1, { avpu: 'A' })]);
    out.carriedNewer = own('P', 15, 'sheet', [row('B', 1, { avpu: 'A', avpu_age_min: 5 })]);
    // A check with no AVPU between them.
    out.between = own('P', 5, 'sheet', [row('B', 3, {})]); applyRemoteVitals([row('B', 3, {}), row('C', 1, { avpu: 'A', avpu_age_min: 20 })]); out.between = shot(patients[0]);
    applyRemoteVitals([row('C', 0.5, { avpu: 'V' })]); out.afterBetween = shot(patients[0]);
    // Found by a third phone, then an older one carried on in the newest check.
    { const p = fresh(); applyRemoteVitals([row('C', 6, { avpu: 'P' }), row('B', 1, { avpu: 'A', avpu_age_min: 20 })]); out.third = shot(p); }
    // B's clock is 10 minutes fast: its A, received first, is older than the P found here after it.
    { const p = fresh(); applyRemoteVitals([row('B', -10, { avpu: 'A' })]);
      await new Promise((done) => setTimeout(done, 20));
      openQuickVitals(p.id); document.querySelector('#mavpu-P').click(); modalTreatmentNeeded = false; await saveModalVitals();
      applyRemoteVitals([row('B', -10, { avpu: 'A' }), row('B', -15.3, { avpu: 'A', avpu_age_min: 5 })]); out.fast = shot(p);
      // The next check here that skips it sends the kept one, with its real age.
      p.vitalsObserved.avpu.at -= 7 * 60000;
      openQuickVitals(p.id); counts.mpulse15 = 25; markCounted('mpulse15'); modalTreatmentNeeded = false; await saveModalVitals();
      const e = state.localEvents.filter((x) => x.type === 'VITALS_RECORDED' && x.patient_id === p.id).pop().payload_json;
      out.sent = [e.avpu, e.avpu_age_min]; }
    return out;
  });
  const got = (k) => [r[k].avpu, r[k].src, r[k].age], show = JSON.stringify(r, (k, v) => (k === 'screen' ? undefined : v));
  const expect = { carried: ['P', 'sheet', 5], better: ['A', 'sheet', 5], sweep: ['P', 'mstart', 2], measured: ['A', 'remote', 1], carriedNewer: ['A', 'remote', 6], third: ['P', 'remote', 6], between: ['P', 'sheet', 5] };
  const wrong = Object.entries(expect).filter(([k, v]) => JSON.stringify(got(k)) !== JSON.stringify(v)).map(([k, v]) => `${k}: want ${v}, got ${got(k)}`);
  if (r.afterBetween.avpu !== 'V') wrong.push(`measured after it: ${r.afterBetween.avpu}`);
  if (r.fast.avpu !== 'P' || JSON.stringify(r.sent) !== '["P",7]') wrong.push(`fast clock: ${r.fast.avpu}, sent ${r.sent}`);
  assert(!wrong.length, `the newest AVPU stays: ${wrong.join(' | ')} ${show}`);
  assert(r.carried.pulse === 90, `the rest of the newer check is taken: ${show}`);
  assert(/AVPU[^A-Z]*P\b/.test(r.carried.screen), `the patient screen shows it: ${r.carried.screen.slice(0, 1500)}`);
  assert(errors.length === 0, errors.join(' | '));
  await context.close();
}

async function vitalsKey(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(async () => {
    activeRoleDashboard = 'medic';
    goTo('sweep');
    startSweepCasualtyMarker();
    const p = patients[0];
    const keys = () => assessmentDebtList(p);
    const out = { created: keys() };
    p.mstart.breathing = 'yes'; p.mstart.avpu = 'A'; p.mstart.perfusion = 'radial_strong'; p.mstart.walking = 'no';
    syncPatientFromSweep(p);
    out.mstartOnly = keys();
    out.mstartRr = p.vitals.rr;
    openQuickVitals(p.id);
    modalVitals = { pulse: 92, spo2: 97, rr: 18, avpu: 'A', bp_estimate: 'radial_strong' };
    await saveModalVitals();
    out.measured = keys();
    out.sweepCount = sweepCounts([p]).missingVitals;
    // A patient saved by an older build: the old key never cleared and must not stick now.
    const old = { ...p, id: 'OLD-1', assessmentDebt: ['full_vitals', 'missing_treatment', 'identity'] };
    out.oldSaved = assessmentDebtList(old);
    return out;
  });
  assert(r.created.includes('missing_vitals'), `a new marker must show missing_vitals (got ${r.created})`);
  assert(!r.created.includes('full_vitals'), `full_vitals must no longer be emitted (got ${r.created})`);
  assert(r.mstartRr === null, `MSTART "breathing yes" must not invent a breathing rate (got ${r.mstartRr})`);
  assert(r.mstartOnly.includes('missing_vitals'), `MSTART answers alone must not clear missing_vitals (got ${r.mstartOnly})`);
  assert(!r.measured.includes('missing_vitals'), `a saved vitals set must clear missing_vitals (got ${r.measured})`);
  assert(r.sweepCount === 0, `the sweep's "no full vitals" counter must drop after vitals (got ${r.sweepCount})`);
  assert(!r.oldSaved.includes('full_vitals') && !r.oldSaved.includes('missing_treatment'), `retired keys saved by an older build must be dropped (got ${r.oldSaved})`);
  assert(r.oldSaved.includes('identity'), `other saved keys must stay (got ${r.oldSaved})`);
  assert(!errors.length, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

async function chipsAndLabels(browser) {
  const { context, page } = await freshPage(browser);
  const r = await page.evaluate(() => {
    const base = { id: 'X', triage: 'red', location: 'מוקד', txHistory: [], vitals: {}, trapStatus: null, tourniquet: { limb: 'right_leg' }, patientStatus: 'identified' };
    const red = { ...base };
    const yellow = { ...base, triage: 'yellow' };
    return {
      redTqTime: debtChipClass(red, 'tourniquet_time_unknown'),
      yellowTqTime: debtChipClass(yellow, 'tourniquet_time_unknown'),
      redLimb: debtChipClass(red, 'tourniquet_limb_missing'),
      redVitals: debtChipClass(red, 'missing_vitals'),
      yellowIdentity: debtChipClass(yellow, 'identity'),
      keys: assessmentDebtForPatient({ ...base, triage: 'pending' }),
      labels: { triage: debtLabel('missing_triage'), trap: debtLabel('missing_trap_status'), vitals: debtLabel('missing_vitals') },
    };
  });
  assert(r.redTqTime === 'critical', `unknown tourniquet time on a red casualty must be red (got ${r.redTqTime})`);
  assert(r.yellowTqTime === 'overdue', `unknown tourniquet time on a non-red casualty stays orange (got ${r.yellowTqTime})`);
  assert(r.redLimb === 'overdue', `unknown tourniquet limb stays orange (got ${r.redLimb})`);
  assert(r.redVitals === 'critical', `missing vitals on a red casualty is red (got ${r.redVitals})`);
  assert(r.yellowIdentity === '', `other keys are neutral (got ${r.yellowIdentity})`);
  assert(!r.keys.includes('missing_treatment'), `missing_treatment must no longer be emitted (got ${r.keys})`);
  assert(r.keys.includes('tourniquet_time_unknown'), `test premise: a tourniquet with no time is flagged (got ${r.keys})`);
  assert(r.labels.triage === 'ממתין סיווג' && r.labels.trap === 'לכידות לא תועדה' && r.labels.vitals === 'אין מדדים מלאים',
    `labels (got ${JSON.stringify(r.labels)})`);
  await context.close();
}

async function oneAddButton(browser) {
  const { context, page } = await freshPage(browser);
  for (const role of ['medic', 'pc']) {
    const r = await page.evaluate((role) => {
      activeRoleDashboard = role;
      goTo('sweep');
      const visible = (el) => el.checkVisibility() && el.getBoundingClientRect().height > 0;
      const adders = [...document.querySelectorAll('button')].filter((b) => visible(b)
        && /startSweepCasualtyMarker|saveAndNextSweepCasualty/.test(b.getAttribute('onclick') || ''));
      return { count: adders.length, add: !!document.getElementById('sweep-add-casualty-btn')?.checkVisibility(), floating: !!document.getElementById('same-zone-fab') };
    }, role);
    assert(r.add && !r.floating, `${role}: the in-page "סמן פצוע באזור" is up with no casualty yet, no floating button (got ${JSON.stringify(r)})`);
    assert(r.count === 1, `${role}: exactly one add-casualty control on the sweep screen (got ${r.count})`);
  }
  // owner 2026-12-24: with a card open the one control is "שמור ועבור לפצוע הבא באזור" (red),
  // which closes the card and opens the next casualty in one tap.
  await page.click('#sweep-add-casualty-btn');
  const afterAdd = await page.evaluate(() => {
    const visible = (el) => !!el && el.checkVisibility() && el.getBoundingClientRect().height > 0;
    const adders = [...document.querySelectorAll('button')].filter((b) => visible(b) && /startSweepCasualtyMarker|saveAndNextSweepCasualty/.test(b.getAttribute('onclick') || ''));
    const next = document.getElementById('sweep-next-btn');
    return { n: patients.length, open: !!activeSweepPatient(), count: adders.length, next: visible(next), nextText: next?.textContent.trim(), red: next ? getComputedStyle(next).backgroundColor : '' };
  });
  assert(afterAdd.n === 1 && afterAdd.open && afterAdd.count === 1 && afterAdd.next && afterAdd.nextText === 'שמור ועבור לפצוע הבא באזור', `the add button opens a card with one red next button (got ${JSON.stringify(afterAdd)})`);
  const firstId = await page.evaluate(() => activeSweepPatient().id);
  await page.click('#sweep-next-btn');
  const afterNext = await page.evaluate(() => ({ n: patients.length, open: activeSweepPatient()?.id }));
  assert(afterNext.n === 2 && afterNext.open && afterNext.open !== firstId, `one tap closes the card and opens the next casualty (got ${JSON.stringify(afterNext)})`);
  await context.close();
}

async function limbCorrection(browser) {
  const { context, page, errors } = await freshPage(browser);
  const setup = await page.evaluate(() => {
    activeRoleDashboard = 'medic';
    goTo('sweep');
    startSweepCasualtyMarker();
    const p = patients[0];
    recordSweepTourniquetWithLimb('right_arm');
    const tq = activeTourniquets(p)[0];
    activeSweepPatientId = null;
    openPatient(p.id);
    return { pid: p.id, tqId: tq.id, limb: tq.limb, screen: activeScreenId() };
  });
  assert(setup.screen === 'patient' && setup.limb === 'right_arm', `test premise (got ${JSON.stringify(setup)})`);
  await page.click('#detail-body summary:has-text("תקן גפה")');
  await page.click('#detail-body button:has-text("רגל שמאל")');
  const fixed = await page.evaluate(({ pid, tqId }) => {
    const p = patients.find((x) => x.id === pid);
    const ev = getOutbox().filter((e) => e.type === 'TOURNIQUET_LIMB_RECORDED').pop();
    return { limb: p.tourniquets.find((t) => t.id === tqId).limb, ev: ev && ev.payload_json, screen: activeScreenId(),
      shown: document.getElementById('detail-body').innerText.includes('רגל שמאל') };
  }, setup);
  assert(fixed.limb === 'left_leg', `the limb must change (got ${fixed.limb})`);
  assert(fixed.ev && fixed.ev.limb === 'left_leg' && fixed.ev.previous_limb === 'right_arm', `TOURNIQUET_LIMB_RECORDED must carry the new and previous limb (got ${JSON.stringify(fixed.ev)})`);
  assert(fixed.screen === 'patient' && fixed.shown, 'the patient screen must stay open and show the corrected limb');

  // Cancel: dismissing the confirmation changes nothing; accepting cancels the entry.
  await page.click('#detail-body summary:has-text("תקן גפה")');
  page.once('dialog', (d) => d.dismiss());
  await page.click('#detail-body button:has-text("בטל רישום")');
  const kept = await page.evaluate(({ pid }) => activeTourniquets(patients.find((x) => x.id === pid)).length, setup);
  assert(kept === 1, `a dismissed confirmation must keep the tourniquet (got ${kept} active)`);
  page.once('dialog', (d) => d.accept());
  await page.click('#detail-body button:has-text("בטל רישום")');
  const gone = await page.evaluate(({ pid }) => ({ n: activeTourniquets(patients.find((x) => x.id === pid)).length,
    ev: getOutbox().some((e) => e.type === 'TOURNIQUET_ENTRY_CANCELLED') }), setup);
  assert(gone.n === 0 && gone.ev, `an accepted cancel must cancel the entry (got ${JSON.stringify(gone)})`);

  // A cc may not write clinical events: the patient screen shows the tourniquet, no fix controls.
  const cc = await page.evaluate(() => {
    const p = patients[0];
    activeSweepPatientId = p.id; // recordSweepTourniquetWithLimb() works on the open sweep casualty
    recordSweepTourniquetWithLimb('right_arm');
    activeSweepPatientId = null;
    currentUser ={ id: 'c1', email: 'cc@example.test', role: 'cc' };
    openPatient(p.id);
    const body = document.getElementById('detail-body').innerText;
    return { listed: body.includes('חסמים פעילים'), fix: body.includes('תקן גפה') };
  });
  assert(cc.listed && !cc.fix, `cc sees active tourniquets but no correction (got ${JSON.stringify(cc)})`);
  assert(!errors.length, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

async function rosterPanels(browser) {
  const { context, page } = await freshPage(browser);
  const r = await page.evaluate(() => {
    const out = {};
    for (const role of ['cc', 'chamal', 'admin', 'pc']) {
      currentUser = { id: 'u-' + role, email: role + '@example.test', role };
      activeRoleDashboard = role;
      goTo('role-dashboard');
      renderRoleDashboard(role);
      out[role] = {
        roster: !!document.getElementById('platoon-roster-panel'),
        users: [...document.querySelectorAll('#role-dashboard-body button, #screen-role-dashboard button')].some((b) => /openAdminUsers/.test(b.getAttribute('onclick') || '')),
      };
    }
    return out;
  });
  for (const role of ['cc', 'chamal', 'admin']) assert(r[role].roster, `${role} dashboard must offer the roster panel (got ${JSON.stringify(r[role])})`);
  assert(!r.pc.roster, 'the pc dashboard must not offer the roster panel');
  assert(r.admin.users, 'the admin dashboard must offer user management');
  assert(!r.cc.users && !r.chamal.users && !r.pc.users, `only the admin dashboard offers user management (got ${JSON.stringify(r)})`);
  await context.close();
}

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    await firstCheckAfterSweep(browser);
    await newerAvpuKept(browser);
    await vitalsKey(browser);
    await chipsAndLabels(browser);
    await oneAddButton(browser);
    await limbCorrection(browser);
    await rosterPanels(browser);
  } finally {
    await browser.close();
  }
  console.log('browser_sweep_vitals_debt_test: passed - one vitals key, chip tiers and labels, one add button, limb correction from the patient screen, roster/user-management panels');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
