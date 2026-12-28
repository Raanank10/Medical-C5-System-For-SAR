// Real-browser test: undo of a confirmed black (owner 2026-12-27). Checks:
// - physician, paramedic and PC get the undo; a medic, and a PC after a physician confirmed the death, get the reason why not
// - nothing changes before a reason and a colour are chosen; the colour buttons of the card open the same sheet
// - the undo makes the casualty living again (status, sweep, evacuation order, 60-minute medic rule), cancels the
//   death certification, and queues PATIENT_TRIAGE_UPDATED with the reason
// - a pull brings the restored status; a server that keeps the black (two pulls) wins and the phone says so
// - a physician's reversal clears the "confirmed" badge on other phones
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_black_undo_test.js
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
    const page = await (await browser.newContext({ viewport: { width: 375, height: 812 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#screen-pin-gate.active');
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.setup = (role, extra = {}) => {
        patients.length = 0; reinforcementRequests.length = 0; closeBlackReversalSheet();
        currentUser = { id: 'u1', role, display_name: 'בדיקה' }; activeIncident = { id: '11111111-aaaa-4aaa-8aaa-111111111111' };
        const old = new Date(Date.now() - 90 * 60000).toISOString();
        patients.push({ id: 'p1', visualId: 'P001-TT', triage: 'red', patientStatus: 'identified', siteId: 'SITE_A', location: 'קומה 1', vitals: {}, vitalsHistory: [], events: [], txHistory: [],
          trapStatus: 'trapped', accessibility: 'trapped', createdAt: old, lastModifiedAt: old, mstart: {}, _serverVersion: 3, _triageSyncRef: 'red' });
        manualTriageOverride('p1', 'black', true); reconcileTriageSync(); Object.assign(patients[0], extra);
        goTo('patient'); openPatient('p1');
      };
      window.row = (o) => ({ id: 'p1', visual_id: 'P001-TT', current_triage: 'black', current_status: 'deceased', access_status: 'trapped', version: 4, ...o });
      window.markSynced = () => { const all = getOutbox(); all.forEach((e) => { e.synced = true; }); setOutbox(all); };
      window.p1 = () => patients.find((p) => p.id === 'p1');
    });
    const hasSetter = await page.evaluate(() => typeof setOutbox);
    if (hasSetter !== 'function') await page.evaluate(() => { window.markSynced = () => { patientsWithPendingLocalEdits = () => new Set(); }; });

    for (const role of ['medic', 'cc']) {
      await page.evaluate((r) => setup(r), role);
      assert(await page.locator('#triage-override-card [data-black-undo-blocked="role"]').count() === 1 && await page.locator('[data-black-undo]').count() === 0, `${role}: told who can undo`);
      await page.click('#triage-override-card .triage-red');
      assert(await page.evaluate(() => p1().triage === 'black' && p1().patientStatus === 'deceased' && !document.getElementById('black-undo-sheet')), `${role}: cannot undo`);
      await page.evaluate(() => reverseBlack('p1', 'red', 'signs_of_life'));
      assert(await page.evaluate(() => p1().triage === 'black'), `${role}: refused in the function too`);
    }
    await page.evaluate(() => setup('pc', { physicianDeathConfirmedAt: Date.now() }));
    assert(await page.locator('#triage-override-card [data-black-undo-blocked="physician_confirmed"]').count() === 1, 'a confirmed death: only a physician');

    for (const role of ['pc', 'paramedic', 'physician']) {
      await page.evaluate((r) => setup(r, r === 'physician' ? { physicianDeathConfirmedAt: Date.now(), physicianDeathConfirmedBy: 'x' } : {}), role);
      const before = await page.evaluate(() => ({ cert: reinforcementRequests.filter((r) => r.resourceType === 'doctor_death_cert' && isRequestOpen(r)).length, dead: isDeceasedForEvac(p1()) }));
      assert(before.cert === 1 && before.dead, `${role}: starts dead with a certification (got ${JSON.stringify(before)})`);
      if (role === 'pc') await page.click('#triage-override-card .triage-yellow'); // the card's colour leads to the same sheet
      else await page.click('[data-black-undo="p1"]');
      assert(await page.locator('[data-black-undo-color]:disabled').count() === 3 && await page.evaluate(() => p1().triage === 'black'), `${role}: a reason first`);
      assert(await page.locator('[data-black-undo-reason]').evaluateAll((b) => b.map((x) => x.dataset.blackUndoReason).join()) === 'signs_of_life,wrong_patient', `${role}: two reasons, both for a wrong mark`);
      await page.click('[data-black-undo-reason="signs_of_life"]');
      if (role === 'pc' && process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-undo.png` });
      assert(await page.evaluate(() => p1().triage === 'black'), `${role}: a reason alone changes nothing`);
      await page.click('[data-black-undo-color="yellow"]');
      const r = await page.evaluate(() => { reconcileTriageSync(); const p = p1(), t = getOutbox().filter((e) => e.type === 'PATIENT_TRIAGE_UPDATED').pop();
        return { triage: p.triage, status: p.patientStatus, dead: isDeceasedForEvac(p), confirmed: p.physicianDeathConfirmedAt, need: C5Rules.rescueExtractionRequirement('not_urgent', 90, false, isDeceasedForEvac(p)),
          certs: reinforcementRequests.filter((x) => x.resourceType === 'doctor_death_cert').map((x) => x.status), ev: t?.payload_json, pid: t?.patient_id, log: p.events[0].detail, sheet: !!document.getElementById('black-undo-sheet') }; });
      assert(r.triage === 'yellow' && r.status === 'identified' && !r.dead && !r.confirmed && r.need === 'medic_present' && !r.sheet, `${role}: living again (got ${JSON.stringify(r)})`);
      assert(r.certs.join() === 'pending', `${role}: the certification waits for the server's answer (got ${r.certs})`);
      assert(r.pid === 'p1' && r.ev.triage === 'yellow' && r.ev.previous_triage === 'black' && r.ev.black_reversed === true && r.ev.reason === 'signs_of_life', `${role}: sent with the reason (got ${JSON.stringify(r.ev)})`);
      assert(r.log.includes('נמצאו סימני חיים'), `${role}: in the timeline (got ${r.log})`);
    }

    // Accepted by the server: the status it restored arrives.
    await page.evaluate(() => { markSynced(); applyProjectedPatientState([row({ current_triage: 'yellow', current_status: 'stabilizing', version: 6 })]); });
    assert(await page.evaluate(() => p1().triage === 'yellow' && p1().patientStatus === 'stabilizing' && !p1()._blackUndo), 'the pull brings the restored status');
    assert(await page.evaluate(() => p1().needsFullAssessment && reinforcementRequests.find((r) => r.resourceType === 'doctor_death_cert').status === 'cancelled' && getOutbox().some((e) => e.type === 'MEDICAL_REINFORCEMENT_STATUS_UPDATED' && e.payload_json.reason === 'black_reversed')), 'accepted: the certification is closed, an assessment is still asked');
    await page.evaluate(() => { markSynced(); applyProjectedPatientState([row({ current_triage: 'yellow', current_status: 'observing', last_vitals_at: new Date(Date.now() + 1000).toISOString(), version: 7 })]); });
    assert(await page.evaluate(() => !p1().needsFullAssessment), 'vitals after the undo end the assessment debt');

    // Refused: the server keeps the black without a new version. One pull may be old; the second decides.
    await page.evaluate(() => { setup('pc'); reverseBlack('p1', 'red', 'wrong_patient'); reconcileTriageSync(); markSynced(); p1()._serverVersion = 4; applyProjectedPatientState([row()]); });
    assert(await page.evaluate(() => p1().triage === 'red'), 'one pull still black: not decided yet');
    await page.evaluate(() => applyProjectedPatientState([row()]));
    assert(await page.evaluate(() => p1().triage === 'black' && p1().patientStatus === 'deceased' && p1().events.some((e) => e.detail.includes('לא התקבל בשרת'))
      && document.getElementById('black-undo-refused')?.textContent.includes('נסה שוב') && reinforcementRequests.filter((r) => r.resourceType === 'doctor_death_cert' && isRequestOpen(r)).length === 1), 'refused: the phone shows the server state, says so, and the certification stays open');

    // The same while the version rose (vitals recorded after the undo, or a physician confirmed meanwhile).
    await page.evaluate(() => { document.getElementById('black-undo-refused').remove(); setup('paramedic'); reverseBlack('p1', 'red', 'signs_of_life'); reconcileTriageSync(); markSynced();
      const rows = [row({ version: 7, physician_death_confirmed_at: new Date().toISOString() })]; applyProjectedPatientState(rows); window.mid = p1().triage; applyProjectedPatientState(rows); });
    assert(await page.evaluate(() => mid === 'red' && p1().triage === 'black' && !!p1().physicianDeathConfirmedAt && document.getElementById('black-undo-refused')?.textContent.includes('רופא אישר מוות')), 'refused with a newer version: still said, with the right reason');
    await page.click('#black-undo-refused button');

    // The phone that marked the black: after an undo elsewhere, a sweep tap never brings the black back.
    for (const how of ['confirm', 'override']) {
      const s = await page.evaluate((h) => { setup('medic'); const p = p1(); Object.assign(p.mstart, { walking: 'no', breathing: 'no', airwayOpened: true, breathingAfterAirway: 'no', color: 'black' }, h === 'confirm' ? { blackConfirmed: true } : { overrideReason: 'x' });
        p.suspectedNotSalvageable = true; p.vitals.rr = 0; markSynced(); applyProjectedPatientState([row({ current_triage: 'yellow', current_status: 'identified', version: 9, status_recorded_at: new Date().toISOString() })]);
        const n = getOutbox().length, out = {}; p.mstart.trapped = 'trapped'; syncPatientFromSweep(p); out.tap = p.triage; p.mstart.breathing = 'yes'; syncPatientFromSweep(p); out.breathing = p.triage;
        p.mstart.breathing = 'no'; syncPatientFromSweep(p); out.apnea = p.triage; p.mstart.airwayOpened = true; p.mstart.breathingAfterAirway = 'no'; syncPatientFromSweep(p); out.after = p.triage; out.pending = p.mstart.blackPending;
        reconcileTriageSync(); out.black = getOutbox().slice(n).some((e) => e.type === 'PATIENT_TRIAGED_EXPECTANT'); out.needs = p.needsFullAssessment; out.flag = p.suspectedNotSalvageable; return out; }, how);
      assert(s.tap === 'yellow' && s.breathing === 'yellow' && s.apnea === 'red' && s.after === 'red' && s.pending && !s.black && s.needs && !s.flag, `${how}: no black without a new 2/2 (got ${JSON.stringify(s)})`);
    }

    // A paramedic's undo of a medic's black: the PC's phone closes the certification the server would not let the paramedic close.
    await page.evaluate(() => { setup('pc'); markSynced(); applyProjectedPatientState([row({ current_triage: 'red', current_status: 'identified', version: 9, status_recorded_at: new Date(Date.now() + 1000).toISOString() })]); });
    assert(await page.evaluate(() => !reinforcementRequests.some((r) => r.resourceType === 'doctor_death_cert' && isRequestOpen(r))), "the PC's phone closes it");

    // Marked on the way to the נאפ״ל: the undo keeps the trip and its clock.
    await page.evaluate(() => { setup('pc', { evacSentAt: 12345 }); reverseBlack('p1', 'red', 'wrong_patient'); reconcileTriageSync(); markSynced(); window.st = p1().patientStatus; applyProjectedPatientState([row({ current_triage: 'red', current_status: 'evacuating', version: 9, status_recorded_at: new Date().toISOString() })]); });
    assert(await page.evaluate(() => st === 'evacuating' && p1().evacSentAt === 12345), 'the trip goes on');

    // "בטל סימון" in the sweep: not after a physician's confirmation.
    const sweep = await page.evaluate(() => { const real = activeSweepPatient; activeSweepPatient = () => p1(); const run = (x) => { setup('medic', { suspectedNotSalvageable: true, ...x }); cancelSuspectedNotSalvageable(); return p1().triage; };
      const out = [run({ physicianDeathConfirmedAt: 5 }), run({})]; activeSweepPatient = real; return out; });
    assert(sweep.join() === 'black,red', `sweep cancel (got ${sweep})`);

    // Another phone: the physician reversed a confirmed death.
    await page.evaluate(() => { setup('medic', { physicianDeathConfirmedAt: 5, physicianDeathConfirmedBy: 'x' }); markSynced(); applyProjectedPatientState([row({ current_triage: 'red', current_status: 'identified', version: 9 })]); });
    assert(await page.evaluate(() => p1().triage === 'red' && !p1().physicianDeathConfirmedAt && !p1().physicianDeathConfirmedBy), 'the confirmation is cleared on other phones');

    // The physician's own screen offers it next to the confirmation.
    await page.evaluate(() => { setup('physician'); startRoleDashboard('physician'); });
    assert(await page.locator('#role-dashboard-body [data-black-undo="p1"]').count() === 1, "on the physician's screen");
    assert(!errors.length, `page errors: ${errors.join(' | ')}`);
    console.log('Black undo browser test passed.');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
