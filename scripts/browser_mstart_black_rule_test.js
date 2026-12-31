// Real-browser test of the owner's 2026-11-28/29 MSTART black rule:
// 1. Sweep: breathing with no palpable pulse is red, never black; the warning says "אדום מיידי"
//    and the "אין דופק מורגש" button is styled red, not black.
// 2. Sweep: not breathing after the airway was opened is still black (unchanged).
// 3. Patient flow: a counted breathing rate of 0 with no recorded airway opening suggests red with
//    "פתח נתיב אוויר ובדוק שוב", and does not open the black confirmation by itself.
// 4. Immediate screen (first patient screen): "לא נושם" is red and asks to open the airway and
//    recheck; black only for "לא נושם אחרי פתיחה"; "נושם אחרי פתיחה" is red and breathing; tapping
//    AW alone does not make a not-breathing casualty black or breathing.
// 6. Every path to black asks 2/2 (owner 2026-11-29): one tap leaves the casualty as they were,
//    cancel too, two confirmations make them black/deceased. Sweep "אשר חשד", sweep override,
//    patient-screen override, immediate screen save.
// 7. Children (JumpSTART, owner 2026-11-29): the patient-flow suggestion uses 15-45.
// 8. Owner 2026-12-10: sweep age buttons (מבוגר / ילד / תינוק); the flow's quick breathing buttons,
//    the evacuation order and the breathing chart follow the child band; a counted 0 ranks as
//    breathing at risk; the "0" button is red.
// 5. Vitals sheet: a red casualty re-counted at 0 raises a deterioration ("לא נושם — פתח נתיב
//    אוויר"), and a black casualty gets no "black -> red" recommendation from vitals.
// 9. Owner 2026-12-31: no breathing count for a casualty who is black or not breathing after the airway;
//    black stays on offer after a counted rate, in the forms too. The sweep's AVPU V button is red.
// No JumpSTART rescue breaths for children (owner 2026-11-29): covered in tests/domain-rules.test.js.
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_mstart_black_rule_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function freshPage(browser) {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });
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
  await page.evaluate(() => { activeRoleDashboard = 'medic'; applyFieldMode(true); });
  return { context, page, errors };
}

async function sweepNoPulseWhileBreathing(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    goTo('sweep');
    startSweepCasualtyMarker();
    updateSweepField('walking', 'no');
    updateSweepField('breathing', 'yes');
    updateSweepField('perfusion', 'absent');
    renderMstartSweep();
    const p = activeSweepPatient() || patients[0];
    const warning = [...document.querySelectorAll('.sweep-warning')].map((e) => e.innerText).join(' | ');
    const noPulseBtn = [...document.querySelectorAll('button')].find((b) => b.innerText.trim() === 'אין דופק מורגש');
    const avpu = ['V', 'P', 'U'].map((v) => /triage-red/.test([...document.querySelectorAll('#sweep-active-card button')].find((b) => b.innerText.trim() === v).className));
    return { color: p.mstart.color, warning, avpu, btnClass: noPulseBtn ? noPulseBtn.className : null };
  });
  assert(r.avpu.every(Boolean), `AVPU V, P and U buttons must be red (got ${r.avpu})`);
  assert(r.color === 'red', `breathing + no palpable pulse must be red (got ${r.color})`);
  assert(r.warning.includes('אדום מיידי'), `the sweep warning must say red now (got "${r.warning}")`);
  assert(!r.warning.includes('חשד לנפטר'), `the sweep warning must not suggest deceased for a breathing casualty (got "${r.warning}")`);
  assert(r.btnClass && r.btnClass.includes('triage-red') && !r.btnClass.includes('triage-black'),
    `the "אין דופק מורגש" button must be red, not black (got "${r.btnClass}")`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function sweepApneaAfterAirwayStaysBlack(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    goTo('sweep');
    startSweepCasualtyMarker();
    const p = activeSweepPatient() || patients[0];
    updateSweepField('walking', 'no');
    updateSweepField('breathing', 'no');
    const beforeAirway = p.mstart.color;
    p.mstart.airwayOpened = true;
    updateSweepField('breathingAfterAirway', 'no');
    return { beforeAirway, after: suggestedSweepColor(p.mstart) };
  });
  assert(r.beforeAirway === 'red', `not breathing before the airway is opened must be red (got ${r.beforeAirway})`);
  assert(r.after === 'black', `not breathing after the airway was opened must stay black (got ${r.after})`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function flowRateZeroSuggestsRed(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    state.triage = null;
    flowVitals = { ...EMPTY_VITALS, rr: 0 };
    showMstartSuggestion();
    const panicBtn = document.getElementById('panic-confirm-btn');
    const panicVisible = !!panicBtn && panicBtn.offsetParent !== null;
    return {
      text: document.getElementById('triage-suggestion-text').innerText,
      triage: state.triage,
      panicVisible,
      blackSelected: !!document.querySelector('#triage-grid .tap-btn.triage-black.selected'),
    };
  });
  assert(r.text.includes('אדום') && r.text.includes('פתח נתיב אוויר'), `rate 0 without airway must suggest red, open the airway (got "${r.text}")`);
  assert(r.triage === 'red', `rate 0 without airway must preselect red (got ${r.triage})`);
  assert(!r.blackSelected, 'black must not be preselected for rate 0 without airway');
  assert(!r.panicVisible, 'the black confirmation must not open by itself');
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function blackNeedsTwoConfirmations(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    const modalOpen = () => !document.getElementById('panic-confirm-modal').classList.contains('hidden');
    const sweepCasualty = () => {
      goTo('sweep');
      startSweepCasualtyMarker();
      const p = activeSweepPatient();
      p.mstart.walking = 'no'; p.mstart.breathing = 'yes'; p.mstart.perfusion = 'radial_strong'; p.mstart.avpu = 'V';
      syncPatientFromSweep(p);
      return p;
    };
    const out = {};
    // Real sweep buttons: "לא נושם" -> AW -> "לא" on "נושם אחרי פתיחת נתיב אוויר?". MSTART suggests
    // black, but nothing black exists or is queued until "אשר חשד" passes 2/2.
    {
      const p = sweepCasualty();
      updateSweepField('breathing', 'no');
      recordSweepTreatment('airway');
      const outboxBefore = getOutbox().length;
      setBreathingAfterAirway('no');
      const blackQueued = () => getOutbox().slice(outboxBefore).some((e) => e.type === 'PATIENT_TRIAGED_EXPECTANT' || e.payload_json?.current_triage === 'black' || e.payload_json?.triage === 'black');
      out.realSweep = { afterNo: p.triage, pending: !!p.mstart.blackPending, queuedAfterNo: blackQueued(),
        confirmShown: [...document.querySelectorAll('button')].some((b) => b.innerText.includes('אשר חשד')) };
      confirmSuspectedNotSalvageable();
      out.realSweep.modal = modalOpen();
      cancelPanicAction();
      out.realSweep.afterCancel = { triage: p.triage, status: p.patientStatus, queued: blackQueued() };
      confirmSuspectedNotSalvageable(); confirmPanicAction(); confirmPanicAction();
      out.realSweep.afterTwo = { triage: p.triage, status: p.patientStatus };
      updateSweepField('avpu', 'U'); // any later sweep tap must not undo a confirmed black
      out.realSweep.afterLaterTap = p.triage;
    }
    const paths = {
      sweepOverride: (p) => overrideSweepColor('black'),
      sweepConfirm: (p) => { confirmSuspectedNotSalvageable(); },
      patientOverride: (p) => { activeSweepPatientId = null; manualTriageOverride(p.id, 'black'); },
    };
    const toSuspected = (p) => { updateSweepField('breathing', 'no'); recordSweepTreatment('airway'); setBreathingAfterAirway('no'); };
    for (const [name, act] of Object.entries(paths)) {
      const a = sweepCasualty();
      if (name === 'sweepConfirm') toSuspected(a);
      const before = { triage: a.triage, status: a.patientStatus };
      act(a);
      out[name] = { oneTapModal: modalOpen(), oneTapStatus: a.patientStatus, before };
      cancelPanicAction();
      out[name].afterCancel = { triage: a.triage, status: a.patientStatus };
      const b = sweepCasualty();
      if (name === 'sweepConfirm') toSuspected(b);
      act(b);
      confirmPanicAction(); confirmPanicAction();
      out[name].afterTwo = { triage: b.triage, status: b.patientStatus };
    }
    // immediate screen: "לא נושם" -> "לא נושם אחרי פתיחה" -> save
    siteData.name = siteData.name || 'אתר תרגול';
    const imm = () => {
      startNewPatient('quick'); state.immediate = {};
      [...document.querySelectorAll('#immediate-breathing-grid .tap-btn')].find((x) => x.innerText.trim() === 'לא נושם').click();
      [...document.querySelectorAll('#immediate-airway-prompt .tap-btn')].find((x) => x.innerText.trim() === 'לא נושם אחרי פתיחה').click();
    };
    imm();
    const countBefore = patients.length;
    saveImmediateCasualtyAndContinue();
    out.immediate = { oneTapModal: modalOpen(), savedAfterOneTap: patients.length !== countBefore };
    cancelPanicAction();
    out.immediate.savedAfterCancel = patients.length !== countBefore;
    imm();
    saveImmediateCasualtyAndContinue();
    confirmPanicAction(); confirmPanicAction();
    out.immediate.savedAfterTwo = patients.length > countBefore;
    return out;
  });
  const rs = r.realSweep;
  assert(rs.afterNo === 'red' && rs.pending && !rs.queuedAfterNo && rs.confirmShown, `sweep: "לא" after the airway must stay red, pending, queue nothing black, and offer "אשר חשד" (got ${JSON.stringify(rs)})`);
  assert(rs.modal && rs.afterCancel.triage === 'red' && rs.afterCancel.status !== 'deceased' && !rs.afterCancel.queued, `sweep: cancel must leave the casualty red (got ${JSON.stringify(rs)})`);
  assert(rs.afterTwo.triage === 'black' && rs.afterTwo.status === 'deceased' && rs.afterLaterTap === 'black', `sweep: 2/2 makes black, and it stays black (got ${JSON.stringify(rs)})`);
  for (const name of ['sweepOverride', 'sweepConfirm', 'patientOverride']) {
    const x = r[name];
    assert(x.oneTapModal, `${name}: one tap must open the 2/2 confirmation (got ${JSON.stringify(x)})`);
    assert(x.oneTapStatus !== 'deceased', `${name}: one tap must not make the casualty deceased (got ${JSON.stringify(x)})`);
    assert(x.afterCancel.status === x.before.status && x.afterCancel.triage === x.before.triage, `${name}: cancel must leave colour and status as they were (got ${JSON.stringify(x)})`);
    assert(x.afterTwo.triage === 'black' && x.afterTwo.status === 'deceased', `${name}: 2/2 must make the casualty black/deceased (got ${JSON.stringify(x)})`);
  }
  assert(r.immediate.oneTapModal && !r.immediate.savedAfterOneTap && !r.immediate.savedAfterCancel, `immediate: one tap / cancel must not save a black casualty (got ${JSON.stringify(r.immediate)})`);
  assert(r.immediate.savedAfterTwo, `immediate: 2/2 must save the casualty (got ${JSON.stringify(r.immediate)})`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

// Owner 2026-12-31: black stays on offer after "not breathing after the airway", whatever was counted since,
// and nobody is asked to count the breathing of a casualty who is black or waits for the 2/2.
async function noCountWhenNotBreathing(browser) {
  const { context, page, errors } = await freshPage(browser);
  const shown = (id) => page.locator(id).isVisible();
  const r = {};
  await page.evaluate(() => { goTo('sweep'); startSweepCasualtyMarker(); updateSweepField('breathing', 'yes'); window.casualty = activeSweepPatient(); openQuickVitals(casualty.id); });
  r.breathing = [await shown('#modal-rr-block'), await shown('#modal-rr-off')];
  await page.evaluate(() => { closeVitalsModal({ target: { id: 'vitals-modal' } }); updateSweepField('breathing', 'no'); openQuickVitals(casualty.id); });
  r.beforeAirway = [await shown('#modal-rr-block'), await shown('#modal-rr-off')];
  await page.evaluate(() => { closeVitalsModal({ target: { id: 'vitals-modal' } }); recordSweepTreatment('airway'); setBreathingAfterAirway('no'); activeSweepPatientId = null; openPatient(casualty.id); openQuickVitals(casualty.id); });
  r.suspected = [await shown('#modal-rr-block'), await shown('#modal-rr-off')];
  // a rate counted all the same (for example on a sheet that was already open)
  r.afterCount = await page.evaluate(async () => {
    modalVitals = { ...modalVitals, rr: 14 }; await saveModalVitals();
    activeSweepPatientId = casualty.id; updateSweepField('perfusion', 'absent');
    return [casualty.triage, casualty.mstart.blackPending, casualty.vitals.rr];
  });
  await page.evaluate(() => { activeSweepPatientId = null; openPatient(casualty.id); openQuickVitals(casualty.id); });
  await page.click('#modal-rr-to-sweep');
  r.sweepOffer = [await shown('#screen-sweep'), await shown('#vitals-modal'), await page.locator('button:has-text("אשר חשד")').isVisible()];
  await page.locator('#sweep-breathing-grid .tap-btn').first().click();
  await page.evaluate(() => openQuickVitals(casualty.id));
  r.answeredBreathing = [await page.evaluate(() => [casualty.triage, !!casualty.mstart.blackPending].join()), await shown('#modal-rr-block')];
  await page.evaluate(() => { closeVitalsModal({ target: { id: 'vitals-modal' } }); manualTriageOverride(casualty.id, 'black', true); openQuickVitals(casualty.id); });
  r.black = [await shown('#modal-rr-block'), await shown('#modal-rr-off')];
  await page.evaluate(() => closeVitalsModal({ target: { id: 'vitals-modal' } }));

  // the forms after the first screen's "לא נושם אחרי פתיחה"
  const form = async (mode) => {
    await page.evaluate((m) => {
      startNewPatient(m); goTo('step1');
      const tap = (g, t) => [...document.querySelectorAll(`${g} .tap-btn`)].find((x) => x.innerText.trim() === t).click();
      if (m === 'extended') setVitalRR(null, 16); // counted before
      tap('#immediate-breathing-grid', 'לא נושם'); tap('#immediate-airway-prompt', 'לא נושם אחרי פתיחה');
      goTo('step4');
    }, mode);
  };
  const step5 = () => page.evaluate(() => { goTo('step5'); return {
    text: document.getElementById('triage-suggestion-text').innerText, triage: state.triage,
    modal: !document.getElementById('panic-confirm-modal').classList.contains('hidden'), button: getComputedStyle(document.getElementById('black-skip-wrap')).display }; });
  await form('extended');
  r.full = [await shown('#flow-rr-block'), await shown('#flow-rr-off'), await page.evaluate(() => [flowVitals.rr, flowVitals.rr_range ?? null].join())];
  r.fullStep5 = await step5();
  await page.evaluate(() => { goTo('step1'); document.querySelector('#immediate-breathing-grid .tap-btn').click(); goTo('step4'); });
  r.fullBreathing = [await shown('#flow-rr-block'), await shown('#flow-rr-off'), await page.evaluate(() => flowVitals.rr)];
  r.fullBreathingStep5 = await step5();
  await form('quick');
  await page.evaluate(() => { document.querySelector('#rapid-avpu-grid .tap-btn:nth-child(2)').click(); }); // implies breathing, does not answer it
  r.quickStep5 = await step5();
  await page.evaluate(() => { goTo('step4'); document.querySelector('#rapid-breathing-grid .tap-btn').click(); });
  r.quickBreathing = await step5();
  await form('extended'); await step5();
  await page.evaluate(() => { document.querySelector('#black-skip-wrap button').click(); confirmPanicAction(); });
  r.oneTap = await page.evaluate(() => state.triage);
  await page.evaluate(() => confirmPanicAction());
  r.twoTaps = await page.evaluate(() => state.triage);

  // once black, always black (owner 2026-12-31): no colour, answer or treatment in the form changes it
  r.backWhileBlack = await step5();
  await page.evaluate(() => document.querySelector('#triage-grid .triage-red').click());
  r.otherColour = await page.evaluate(() => [state.triage, state.patientStatus, document.querySelector('#triage-grid .tap-btn.selected').classList.contains('triage-black'), document.body.innerText.includes('הסימון לא ישתנה כאן')]);
  await page.evaluate(() => document.querySelector('#triage-grid .triage-black').click());
  r.blackAgainAsks = await page.locator('#panic-confirm-modal').isVisible();
  await page.evaluate(() => { goTo('step1'); document.body.lastElementChild.remove(); setImmediateAirwayRecheck('breathing'); window.toldLocked = document.body.lastElementChild.textContent.includes('הסימון לא ישתנה כאן'); markImmediateLifeSavingAction(null, 'tourniquet'); goTo('step4'); });
  r.toldLocked = await page.evaluate(() => toldLocked);
  r.confirmedNote = await page.evaluate(() => document.getElementById('flow-rr-off').innerText);
  await page.evaluate(() => setVitalRR(null, 16));
  r.afterFirstScreen = await step5();
  await page.evaluate(() => savePatient());
  r.savedBlack = await page.evaluate(() => { const p = patients[patients.length - 1]; return [p.triage, p.patientStatus, p.vitals.rr, p.vitals.rr_range ?? null].join(); });
  // the same from the first screen's own save button
  await form('extended'); await step5();
  await page.evaluate(() => { document.querySelector('#black-skip-wrap button').click(); confirmPanicAction(); confirmPanicAction(); state.trapStatus = 'trapped'; goTo('step1'); setImmediateAirwayRecheck('breathing'); state.rapidBreathing = 'yes'; continueAfterIntake(); goTo('step1'); window.countBefore = patients.length; siteData.name = siteData.name || 'אתר בדיקה'; saveImmediateCasualtyAndContinue(); });
  r.savedFirstScreen = await page.evaluate(() => { const p = patients[patients.length - 1]; return [patients.length - countBefore, p.triage, p.patientStatus, p.vitals.rr, p.trapStatus, p.needsFullAssessment, p.breathingObserved].join(); });
  await page.evaluate(() => { startNewPatient('extended'); goTo('step4'); setVitalRR(null, 16); goTo('step5'); selectTriage(document.querySelector('#triage-grid .triage-black'), 'black'); confirmPanicAction(); confirmPanicAction(); confirmTrapStatus('not_trapped'); });
  r.countedThenBlack = await page.evaluate(() => [state.patientStatus, flowVitals.rr, flowVitals.rr_range ?? null].join());
  await page.evaluate(() => { goTo('step5'); document.querySelector('#triage-grid .triage-red').click(); savePatient(); });
  r.countedStaysBlack = await page.evaluate(() => { const p = patients[patients.length - 1]; return [p.triage, p.patientStatus === 'deceased', p.vitals.rr, p.vitals.rr_range].join(); });

  // saved from a form at red, without the 2/2: still waiting for it
  r.saved = {};
  for (const mode of ['extended', 'quick']) {
    await form(mode); await step5();
    await page.evaluate(() => { savePatient(); window.casualty = patients[patients.length - 1]; openPatient(casualty.id); openQuickVitals(casualty.id); selectModalAVPU('U'); });
    const before = await page.evaluate(() => [casualty.triage, casualty.vitals.rr].join());
    const counter = await shown('#modal-rr-block');
    await page.click('#modal-rr-to-sweep');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-sweep');
    const offer = await page.locator('button:has-text("אשר חשד")').isVisible();
    r.saved[mode] = [before, counter, offer, await page.evaluate(() => casualty.vitals.avpu)]; // what was entered was saved
  }
  // quick form: "נושם" first, then the newer "לא נושם אחרי פתיחה"
  await page.evaluate(() => { startNewPatient('quick'); goTo('step4'); document.querySelector('#rapid-breathing-grid .tap-btn').click(); goTo('step1');
    document.querySelectorAll('#immediate-breathing-grid .tap-btn')[1].click(); document.querySelectorAll('#immediate-airway-prompt .tap-btn')[1].click(); });
  r.newest = await step5();
  // a signed-in medic may not undo black: the sheet says who can
  r.whoCan = await page.evaluate(() => { const p = { ...casualty, id: 'x', triage: 'black', patientStatus: 'deceased' }; patients.push(p); currentUser = { id: 'u', role: 'medic' }; openQuickVitals('x'); const s = document.getElementById('modal-rr-off').innerText; currentUser = null; return s; });

  const eq = (got, want, what) => assert(JSON.stringify(got) === JSON.stringify(want), `${what} (got ${JSON.stringify(got)})`);
  eq(r.breathing, [true, false], 'a breathing casualty is counted');
  eq(r.beforeAirway, [true, false], 'before the airway was opened breathing is counted');
  eq(r.suspected, [false, true], 'not breathing after the airway: no breathing counter');
  eq(r.afterCount, ['red', true, 14], 'a counted rate keeps the black suggestion');
  eq(r.sweepOffer, [true, false, true], 'the sheet leads to the sweep card, which still offers black');
  eq(r.answeredBreathing, ['red,false', true], '"נושם" takes the suggestion away and brings the counter back');
  eq(r.black, [false, true], 'a black casualty has no breathing counter');
  eq(r.full, [false, true, '0,'], 'the full form does not ask to count, and records 0');
  assert(r.fullStep5.text.includes('שחור') && r.fullStep5.triage === 'red' && !r.fullStep5.modal && r.fullStep5.button === 'block', `the full form offers black, red until 2/2 (got ${JSON.stringify(r.fullStep5)})`);
  eq(r.fullBreathing, [true, false, null], 'breathing answered again: the counter is back and the 0 is gone');
  assert(!r.fullBreathingStep5.text.includes('שחור') && r.fullBreathingStep5.button === 'none', `no black after "נושם" (got ${JSON.stringify(r.fullBreathingStep5)})`);
  assert(r.quickStep5.text.includes('שחור') && r.quickStep5.triage === 'red' && !r.quickStep5.modal, `the quick form offers black (got ${JSON.stringify(r.quickStep5)})`);
  assert(r.quickBreathing.text.includes('אדום') && r.quickBreathing.triage === 'red', `quick form, "נושם" tapped: red (got ${JSON.stringify(r.quickBreathing)})`);
  assert(!r.backWhileBlack.modal && r.backWhileBlack.triage === 'black', `coming back while black asks nothing (got ${JSON.stringify(r.backWhileBlack)})`);
  eq(r.otherColour, ['black', 'deceased', true, true], 'another colour after the 2/2 is refused, and says why');
  assert(r.confirmedNote.includes('סומן שחור') && !r.confirmedNote.includes('נושם״'), `the note does not offer "נושם" once confirmed (got ${r.confirmedNote})`);
  assert(r.toldLocked, 'an answer on the first screen says black does not change here');
  assert(r.afterFirstScreen.text.includes('סומן ואושר') && !r.afterFirstScreen.text.includes('לא נושם'), `no finding is invented (got ${r.afterFirstScreen.text})`);
  assert(!r.blackAgainAsks, 'tapping black again does not ask again');
  assert(r.afterFirstScreen.triage === 'black' && !r.afterFirstScreen.modal, `breathing or a tourniquet on the first screen keeps black (got ${JSON.stringify(r.afterFirstScreen)})`);
  eq(r.savedBlack, 'black,deceased,0,', 'saved black, not breathing');
  eq(r.savedFirstScreen, '1,black,deceased,0,trapped,false,no', 'saved from the first screen: black, with what the form recorded');
  eq(r.countedThenBlack, 'deceased,0,', 'black records not breathing');
  eq(r.countedStaysBlack, 'black,true,0,', 'a rate counted before does not bring another colour back');
  for (const m of ['extended', 'quick']) eq(r.saved[m], ['red,0', false, true, 'U'], `${m} form saved at red still waits for the 2/2`);
  assert(r.newest.text.includes('שחור'), `the newer answer wins (got ${JSON.stringify(r.newest)})`);
  assert(r.whoCan.includes('פראמדיק'), `the sheet names who can undo black (got ${r.whoCan})`);
  eq([r.oneTap, r.twoTaps], ['red', 'black'], 'the form needs the 2/2');
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function childBreathingBand(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    const run = (age, rr) => {
      startNewPatient('extended');
      state.patientAge = age; state.patientAgeGroup = age < 8 ? 'pediatric' : 'adult';
      flowVitals = { ...EMPTY_VITALS, rr, pulse: 100, spo2: 98, avpu: 'A', bp_estimate: 'radial_strong' };
      showMstartSuggestion();
      return { triage: state.triage, text: document.getElementById('triage-suggestion-text').innerText };
    };
    const res = { child12: run(6, 12), adult12: run(30, 12), child36: run(3, 36), adult36: run(30, 36) };
    const warn = (age, rr) => { state.patientAge = age; state.patientAgeGroup = age < 8 ? 'pediatric' : 'adult';
      setVitalWarningAfterValue('v-rr30', 'vital-warn-rr30', 'rr', rr); return document.getElementById('vital-warn-rr30')?.innerText || ''; };
    res.warnChild36 = warn(3, 36); res.warnChild12 = warn(6, 12); res.warnAdult36 = warn(30, 36);
    // a flow draft with red selected: a black confirmation opened elsewhere and cancelled keeps red shown
    startNewPatient('extended');
    selectTriage(document.querySelector('#triage-grid .tap-btn.triage-red'), 'red');
    confirmBlackTwice(() => {});
    cancelPanicAction();
    res.redStillShown = !!document.querySelector('#triage-grid .tap-btn.triage-red.selected') && state.triage === 'red';
    return res;
  });
  assert(!r.warnChild36 && r.warnChild12.includes('15') && r.warnAdult36.includes('30'), `the breathing warning must follow the child band (got ${JSON.stringify([r.warnChild36, r.warnChild12, r.warnAdult36])})`);
  assert(r.redStillShown, 'a black confirmation cancelled from another screen must not clear the flow selection');
  assert(r.child12.triage === 'red' && r.child12.text.includes('15-45'), `a 6-year-old at 12 must be red with the child band (got ${JSON.stringify(r.child12)})`);
  assert(r.adult12.triage !== 'red', `an adult at 12 is not red by rate (got ${JSON.stringify(r.adult12)})`);
  assert(r.child36.triage !== 'red', `a 3-year-old at 36 is not red by rate (got ${JSON.stringify(r.child36)})`);
  assert(r.adult36.triage === 'red', `an adult at 36 is red (got ${JSON.stringify(r.adult36)})`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function childBandEverywhere(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    const out = {};
    goTo('sweep');
    startSweepCasualtyMarker();
    const p = activeSweepPatient();
    const ageBtn = (label) => [...document.querySelectorAll('#sweep-age-grid .tap-btn')].find((b) => b.innerText.trim() === label);
    out.ageButtons = [...document.querySelectorAll('#sweep-age-grid .tap-btn')].map((b) => b.innerText.trim());
    const ob = getOutbox().length;
    ageBtn('ילד').click();
    out.ageEvent = getOutbox().slice(ob).find((e) => e.type === 'PATIENT_AGE_RECORDED')?.payload_json || null;
    out.child = { group: p.patientAgeGroup, band: p.patientAgeBand, selected: !!document.querySelector('#sweep-age-grid .tap-btn.selected') };
    ageBtn('תינוק').click();
    out.infant = { group: p.patientAgeGroup, band: p.patientAgeBand };
    ageBtn('מבוגר').click();
    out.adult = { group: p.patientAgeGroup, band: p.patientAgeBand };

    // evacuation order
    const rank = (age, rr) => evacuationPriorityRank({ triage: 'red', patientAge: age, patientAgeGroup: age < 8 ? 'pediatric' : 'adult', vitals: { rr, avpu: 'A' } }).rank;
    out.evac = { child40: rank(5, 40), adult40: rank(30, 40), child12: rank(5, 12), adult12: rank(30, 12), adult0: rank(30, 0), adult9: rank(30, 9), adult10: rank(30, 10) };
    // adult breathing below 10 warns like MSTART's red (owner 2026-12-11; was below 8)
    out.warnAdult9 = vitalRangeWarning('rr', 9, { patientAge: 30 });
    out.warnAdult10 = vitalRangeWarning('rr', 10, { patientAge: 30 });
    // a child's rising breathing rate on the vitals sheet: 18 -> 29 flags (the old 12/32 rule missed it), 16 -> 24 does not
    const kidFlags = (a, b) => detectDeterioration({ rr: a }, { rr: b }, { patientAgeGroup: 'pediatric', patientAgeBand: 'child', patientAge: 7 });
    out.kidRise = { r18to29: kidFlags(18, 29), r16to24: kidFlags(16, 24) };
    out.babyRise = detectDeterioration({ rr: 30 }, { rr: 40 }, { patientAgeGroup: 'pediatric', patientAgeBand: 'infant', patientAge: 0 });
    // an age of 0 from another phone stays 0 (was lost to ||null), so the infant floor applies there too
    out.remoteAge0 = remotePatientRecord({ id: 'r-age0', is_pediatric: true, pediatric_age_years: 0, current_triage: 'red', current_status: 'stabilizing' }).patientAge;
    // the form's pediatric age slider picks the PALS age band
    startNewPatient('extended'); selectAgeBand(document.querySelector('#age-grid .tap-btn[onclick*="\'child\'"]'), 'child');
    setPediatricAge(2);
    out.sliderToddler = C5Rules.rrRiseFloor(state);
    setPediatricAge(4);
    out.sliderPreschool = C5Rules.rrRiseFloor(state);
    // owner 2026-12-12: the slider is an age estimated from appearance, not a known age
    out.sliderTitle = document.querySelector('#peds-estimate-panel .risk-panel-title').textContent.trim();

    // chart reference line
    const hist = [{ t: Date.now() - 600000, rr: 20 }, { t: Date.now(), rr: 30 }];
    out.chartChild = buildTrendChart(hist, { patientAge: 4 }).includes('>45<');
    out.chartAdult = buildTrendChart(hist, { patientAge: 30 }).includes('>30<');

    // the flow's quick breathing buttons
    const labels = () => [...document.querySelectorAll('#rr-bracket-grid .tap-btn')].map((b) => b.innerText.replace(/\s+/g, ' ').trim());
    startNewPatient('extended');
    state.patientAge = 5; state.patientAgeGroup = 'pediatric'; state.patientAgeBand = 'child';
    goTo('step4');
    out.childBrackets = labels();
    out.zeroIsRed = document.querySelector('#rr-bracket-grid .tap-btn').classList.contains('triage-red');
    [...document.querySelectorAll('#rr-bracket-grid .tap-btn')][3].click();
    out.childFastRange = flowVitals.rr_range;
    out.childFastTriage = triageVitalsFromFlow().rr;
    startNewPatient('extended');
    goTo('step4');
    out.adultBrackets = labels();

    // a range picked as an adult is dropped when the age changes to child (it was read as 35, normal for a child)
    [...document.querySelectorAll('#rr-bracket-grid .tap-btn')][3].click(); // ">30"
    out.capture = vitalsCapturePayload('flow').respiratory_rate;
    goTo('step1');
    document.querySelector('#age-grid .tap-btn[onclick*="\'elderly\'"]').click(); // adult -> elderly: same band, kept
    out.keptSameBand = flowVitals.rr_range;
    document.querySelector('#age-grid .tap-btn[onclick*="\'child\'"]').click();
    out.droppedOnChild = flowVitals.rr_range === undefined;
    goTo('step4');
    out.noBracketSelected = !document.querySelector('#rr-bracket-grid .tap-btn.selected');

    // evacuation order reads a range too
    out.evacRangeChild = evacuationPriorityRank({ triage: 'red', patientAge: 5, patientAgeGroup: 'pediatric', vitals: { rr: null, rr_range: '>45', avpu: 'A' } }).rank;
    out.evacRangeAdult = evacuationPriorityRank({ triage: 'red', patientAge: 30, patientAgeGroup: 'adult', vitals: { rr: null, rr_range: '10-30', avpu: 'A' } }).rank;

    // sweep "לא נושם" is red
    goTo('sweep'); startSweepCasualtyMarker();
    out.sweepNotBreathingRed = [...document.querySelectorAll('#sweep-breathing-grid .tap-btn')].find((b) => b.innerText.trim() === 'לא נושם')?.classList.contains('triage-red');
    return out;
  });
  assert(JSON.stringify(r.ageButtons) === JSON.stringify(['מבוגר', 'ילד', 'תינוק']), `sweep age buttons (got ${JSON.stringify(r.ageButtons)})`);
  assert(r.child.group === 'pediatric' && r.child.band === 'child' && r.child.selected, `sweep "ילד" (got ${JSON.stringify(r.child)})`);
  assert(r.ageEvent && r.ageEvent.patient_age_group === 'pediatric' && r.ageEvent.patient_age_band === 'child', `sweep age is queued as PATIENT_AGE_RECORDED for the server (got ${JSON.stringify(r.ageEvent)})`);
  assert(r.infant.group === 'pediatric' && r.infant.band === 'infant', `sweep "תינוק" (got ${JSON.stringify(r.infant)})`);
  assert(r.adult.group === 'adult' && r.adult.band === 'adult', `sweep "מבוגר" (got ${JSON.stringify(r.adult)})`);
  assert(r.evac.child40 !== 2 && r.evac.adult40 === 2 && r.evac.child12 === 2 && r.evac.adult12 !== 2 && r.evac.adult0 === 2, `evacuation order follows the band, 0 is at risk (got ${JSON.stringify(r.evac)})`);
  assert(r.evac.adult9 === 2 && r.evac.adult10 !== 2, `an adult below 10 is breathing at risk, 10 is not (got ${JSON.stringify(r.evac)})`);
  assert(r.warnAdult9.includes('10') && !r.warnAdult10, `the adult breathing warning starts below 10 (got "${r.warnAdult9}" / "${r.warnAdult10}")`);
  assert(r.remoteAge0 === 0, `a remote age of 0 is kept (got ${r.remoteAge0})`);
  assert(r.sliderTitle.includes('גיל משוער לפי מראה'), `the age slider says it is an estimate from appearance (got "${r.sliderTitle}")`);
  assert(r.sliderToddler === 38 && r.sliderPreschool === 29, `the age slider sets the floor (got ${r.sliderToddler}, ${r.sliderPreschool})`);
  assert(r.kidRise.r18to29.length === 1 && r.kidRise.r16to24.length === 0 && r.babyRise.length === 0, `child rising-rate flag by age band (got ${JSON.stringify([r.kidRise, r.babyRise])})`);
  assert(r.chartChild && r.chartAdult, `chart reference line 45 for a child, 30 for an adult (got ${r.chartChild}, ${r.chartAdult})`);
  assert(r.childBrackets[1].startsWith('<15') && r.childBrackets[2].startsWith('15-45') && r.childBrackets[3].startsWith('>45'), `child quick buttons (got ${JSON.stringify(r.childBrackets)})`);
  assert(r.childFastRange === '>45' && r.childFastTriage > 45, `child ">45" is kept as the range ">45" and triaged above 45 (got ${r.childFastRange}, ${r.childFastTriage})`);
  assert(r.zeroIsRed, 'the "0" quick button is red, not black');
  assert(r.capture.entry_method === 'range' && r.capture.range === '>30' && r.capture.raw_count === undefined, `a range is recorded as a range, no stand-in count (got ${JSON.stringify(r.capture)})`);
  assert(r.keptSameBand === '>30' && r.droppedOnChild && r.noBracketSelected, `a range picked under another band is dropped on an age change (got ${JSON.stringify([r.keptSameBand, r.droppedOnChild, r.noBracketSelected])})`);
  assert(r.evacRangeChild === 2 && r.evacRangeAdult !== 2, `evacuation order reads a range (got ${r.evacRangeChild}, ${r.evacRangeAdult})`);
  assert(r.sweepNotBreathingRed, 'the sweep\'s "לא נושם" button is red');
  assert(r.adultBrackets[1].startsWith('<10') && r.adultBrackets[2].startsWith('10-30') && r.adultBrackets[3].startsWith('>30'), `adult quick buttons back to adult (got ${JSON.stringify(r.adultBrackets)})`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function quickModeAirwayNote(browser) {
  const { context, page, errors } = await freshPage(browser);
  const text = await page.evaluate(() => {
    startNewPatient('quick');
    flowVitals = { ...EMPTY_VITALS, rr: 0 };
    showMstartSuggestion();
    return document.getElementById('triage-suggestion-text').innerText;
  });
  assert(text.includes('פתח נתיב אוויר'), `the quick flow must show the airway instruction for rate 0 (got "${text}")`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function immediateScreenAirwayRecheck(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(() => {
    const out = {};
    const notBreathingBtn = () => [...document.querySelectorAll('#immediate-breathing-grid .tap-btn')].find((b) => b.innerText.trim() === 'לא נושם');
    const promptBtn = (label) => [...document.querySelectorAll('#immediate-airway-prompt .tap-btn')].find((b) => b.innerText.trim() === label);
    const saveLabel = () => document.getElementById('immediate-save-next-btn').textContent;

    // A: not breathing, airway not yet opened
    startNewPatient('quick'); state.immediate = {};
    notBreathingBtn().click();
    out.aTriage = immediateTriageFromState();
    out.aPrompt = !!document.getElementById('immediate-airway-prompt');
    out.aRedButton = notBreathingBtn().classList.contains('triage-red') && !notBreathingBtn().classList.contains('triage-black');
    out.aSave = saveLabel();
    // AW tapped alone: still not breathing, still red, prompt stays
    document.querySelector('#immediate-actions-grid [onclick*="\'airway\'"]').click();
    out.awBreathing = state.immediate.breathing;
    out.awTriage = immediateTriageFromState();
    out.awPrompt = !!document.getElementById('immediate-airway-prompt');
    // still not breathing after opening -> black
    promptBtn('לא נושם אחרי פתיחה').click();
    out.bTriage = immediateTriageFromState();
    out.bSave = saveLabel();
    out.bPromptGone = !document.getElementById('immediate-airway-prompt');

    // C: breathing after opening -> red, breathing
    startNewPatient('quick'); state.immediate = {};
    notBreathingBtn().click();
    promptBtn('נושם אחרי פתיחה').click();
    out.cTriage = immediateTriageFromState();
    out.cBreathing = state.immediate.breathing;
    out.cSave = saveLabel();

    // D: black, then AW turned off -> no airway opening recorded -> red, no black button
    startNewPatient('quick'); state.immediate = {};
    notBreathingBtn().click();
    promptBtn('לא נושם אחרי פתיחה').click();
    document.querySelector('#immediate-actions-grid [onclick*="\'airway\'"]').click();
    out.dTriage = immediateTriageFromState();
    out.dSave = saveLabel();

    // E: black, then "הולך" -> breathing, recheck cleared
    startNewPatient('quick'); state.immediate = {};
    notBreathingBtn().click();
    promptBtn('לא נושם אחרי פתיחה').click();
    [...document.querySelectorAll('#immediate-walking-grid .tap-btn')].find((b) => b.innerText.trim() === 'הולך').click();
    out.eRecheck = state.immediate.airwayRecheck === undefined;
    out.eSave = saveLabel();

    // F: black, then a new casualty -> nothing left from the last one
    startNewPatient('quick'); state.immediate = {};
    notBreathingBtn().click();
    promptBtn('לא נושם אחרי פתיחה').click();
    startNewPatient('quick');
    out.fSave = saveLabel();
    out.fWarning = !!document.getElementById('immediate-collapse-warning');
    out.fPrompt = !!document.getElementById('immediate-airway-prompt');

    // G: a restored draft that was black rebuilds the black button (restore calls syncImmediateAirwayUi)
    state.immediate = { breathing: false, airwayRecheck: 'not_breathing', actions: { airway: true } };
    syncImmediateAirwayUi();
    out.gSave = saveLabel();
    state.immediate = { breathing: false };
    syncImmediateAirwayUi();
    out.gPrompt = !!document.getElementById('immediate-airway-prompt');
    return out;
  });
  assert(r.aTriage === 'red', `"לא נושם" before the airway is opened must be red (got ${r.aTriage})`);
  assert(r.aPrompt, '"לא נושם" must ask to open the airway and recheck');
  assert(r.aRedButton, 'the immediate screen\'s "לא נושם" button is red, not black (owner 2026-12-24)');
  assert(!r.aSave.includes('שחור'), `the save button must not offer black before the recheck (got "${r.aSave}")`);
  assert(r.awBreathing === false && r.awTriage === 'red' && r.awPrompt, `AW alone must not decide breathing (got breathing=${r.awBreathing}, ${r.awTriage}, prompt=${r.awPrompt})`);
  assert(r.bTriage === 'black', `not breathing after the airway was opened must be black (got ${r.bTriage})`);
  assert(r.bSave.includes('שחור') && r.bPromptGone, `after "לא נושם אחרי פתיחה" the save button marks black (got "${r.bSave}")`);
  assert(r.cTriage === 'red' && r.cBreathing === true && !r.cSave.includes('שחור'), `breathing after opening must be red and breathing (got ${r.cTriage}, ${r.cBreathing}, "${r.cSave}")`);
  assert(r.dTriage === 'red' && !r.dSave.includes('שחור'), `AW turned off after the recheck must leave red, no black button (got ${r.dTriage}, "${r.dSave}")`);
  assert(r.eRecheck && !r.eSave.includes('שחור'), `"הולך" after the recheck must clear it (got ${JSON.stringify(r)})`);
  assert(!r.fSave.includes('שחור') && !r.fWarning && !r.fPrompt, `a new casualty must not inherit the black button / warning / prompt (got "${r.fSave}", ${r.fWarning}, ${r.fPrompt})`);
  assert(r.gSave.includes('שחור') && r.gPrompt, `a restored draft must rebuild the black button and the airway question (got "${r.gSave}", ${r.gPrompt})`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

async function vitalsRecheck(browser) {
  const { context, page, errors } = await freshPage(browser);
  const r = await page.evaluate(async () => {
    const out = {};
    // a red casualty, breathing 16, then re-counted 0
    goTo('sweep');
    startSweepCasualtyMarker();
    const red = activeSweepPatient() || patients[0];
    red.mstart.walking = 'no'; red.mstart.breathing = 'yes'; red.mstart.perfusion = 'carotid_only'; red.mstart.avpu = 'V';
    syncPatientFromSweep(red);
    activeSweepPatientId = null;
    openQuickVitals(red.id);
    modalVitals = { pulse: 120, spo2: 93, rr: 16, avpu: 'V', bp_estimate: 'carotid_only' };
    await saveModalVitals();
    red.alertAcknowledgedAt = new Date().toISOString(); red.alertAcknowledgedBy = 'pc'; // "בטיפול"
    openQuickVitals(red.id);
    modalVitals = { pulse: 120, spo2: 93, rr: 0, avpu: 'V', bp_estimate: 'carotid_only' };
    await saveModalVitals();
    out.ackCleared = !red.alertAcknowledgedAt;
    out.reescalated = getOutbox().some((e) => e.type === 'WATCHDOG_ALERT' && e.payload_json?.cause === 'apnoea');
    openQuickVitals(red.id);
    modalVitals = { pulse: 120, spo2: 93, rr: 0, avpu: 'V', bp_estimate: 'carotid_only' };
    await saveModalVitals();
    out.redTriage = red.triage;
    out.redFlags = [...(red.deterioration || []), ...((red.redDeteriorationPrompt && red.redDeteriorationPrompt.flags) || [])];
    out.redAlert = !!red.alert;

    // a black casualty (not breathing after the airway was opened), vitals saved again
    goTo('sweep');
    startSweepCasualtyMarker();
    const black = activeSweepPatient();
    black.mstart.walking = 'no'; black.mstart.breathing = 'no'; black.mstart.airwayOpened = true; black.mstart.breathingAfterAirway = 'no';
    syncPatientFromSweep(black);
    black.triage = 'black'; black.patientStatus = 'deceased';
    activeSweepPatientId = null;
    openQuickVitals(black.id);
    modalVitals = { pulse: null, spo2: null, rr: 0, avpu: 'U', bp_estimate: 'absent' };
    await saveModalVitals();
    out.blackRec = black.priorityRecommendation || null;
    out.blackTriage = black.triage;
    out.blackStatus = black.patientStatus;
    return out;
  });
  assert(r.redFlags.some((f) => f.includes('לא נושם')), `a red casualty re-counted at 0 must raise "לא נושם" (got ${JSON.stringify(r)})`);
  assert(r.redTriage === 'red', `the red casualty stays red (got ${r.redTriage})`);
  assert(r.ackCleared && r.reescalated, `a counted 0 must bring an acknowledged alert back on every device (got ${JSON.stringify(r)})`);
  assert(r.redAlert, 'a second counted 0 must keep the alert on');
  assert(r.blackRec === null, `a black casualty must get no recommendation from vitals (got ${JSON.stringify(r.blackRec)})`);
  assert(r.blackTriage === 'black' && r.blackStatus === 'deceased', `a black casualty stays black/deceased (got ${r.blackTriage}/${r.blackStatus})`);
  assert(errors.length === 0, `page errors: ${errors.join('; ')}`);
  await context.close();
}

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    await sweepNoPulseWhileBreathing(browser);
    await sweepApneaAfterAirwayStaysBlack(browser);
    await flowRateZeroSuggestsRed(browser);
    await quickModeAirwayNote(browser);
    await immediateScreenAirwayRecheck(browser);
    await vitalsRecheck(browser);
    await blackNeedsTwoConfirmations(browser);
    await noCountWhenNotBreathing(browser);
    await childBreathingBand(browser);
    await childBandEverywhere(browser);
    console.log('browser_mstart_black_rule_test: passed - breathing + no pulse is red (sweep colour, warning, button), apnoea after airway stays black, rate 0 without airway suggests red and opens no black confirmation, immediate screen asks for the airway recheck before black, a red re-count of 0 alerts, a black casualty gets no recommendation from vitals, every path to black needs 2/2, children use 15-45 (suggestion, warnings, quick buttons, deterioration, evacuation order, chart), sweep age buttons');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
