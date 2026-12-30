// Real-browser test of the slow pulse climb prompt (owner, clinically approved 2026-12-28): saved
// through the real vitals sheet from the patient list, seen there and on the patient screen, once per
// climb and again after another 16, closed by "נבדק", and never an alert, a triage change or a new
// synced event.
// Run: npm install && node scripts/browser_pulse_climb_test.js
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';
const ID = 'tour-r1';

// Resets the casualty: rows are [minutes ago, pulse].
const setup = (page, rows, patch = {}) => page.evaluate(([id, list, extra]) => {
  const x = patients.find((q) => q.id === id), n = Date.now();
  ['patientAge', 'patientAgeGroup', 'vitalsFrom', 'lastFelt', 'feltRow', 'redWarningAnsweredFor', 'checkedHereAt', 'vitalsValuesAt', 'criticalVitals', 'pulseClimbCheckedAt', 'priorityRecommendation', 'redDeteriorationPrompt'].forEach((k) => delete x[k]);
  const rest = { spo2: 97, rr: 18, avpu: 'A', bp_estimate: 'radial' };
  Object.assign(x, { triage: 'green', patientStatus: 'in_treatment', alert: false, deterioration: [], events: [] });
  x.vitalsHistory = list.map(([a, pulse]) => ({ t: n - a * 60000, pulse, ...rest }));
  const l = x.vitalsHistory[x.vitalsHistory.length - 1];
  x.vitals = { pulse: l.pulse, ...rest };
  x.lastVitalsAt = l.t;
  x.vitalsObserved = observedFrom(x.vitals, l.t, 'manual');
  Object.assign(x, extra);
  closeAllOpenModals(); goTo('dashboard'); renderDashboard();
}, [ID, rows, patch]);

// One count through the vitals sheet, opened from the list. Pulse is counted for 15 s, times 4.
const count = (page, pulse) => page.evaluate(async ([id, beats]) => {
  const before = new Set(getOutbox().map((e) => e.local_event_id));
  goTo('dashboard'); openQuickVitals(id);
  counts.mpulse15 = beats; markCounted('mpulse15');
  modalTreatmentNeeded = false;
  await saveModalVitals();
  return getOutbox().filter((e) => !before.has(e.local_event_id)).map((e) => e.type);
}, [ID, pulse / 4]);

const look = (page) => page.evaluate((id) => {
  const x = patients.find((q) => q.id === id);
  goTo('dashboard'); renderDashboard();
  const row = document.querySelector(`#patient-list [data-patient-row="${id}"]`);
  const list = row ? row.innerText : '';
  openPatient(id);
  const card = document.querySelector('#detail-vitals [data-pulse-climb]');
  return {
    list, card: card ? card.innerText.replace(/\s+/g, ' ') : null, fits: !card || card.scrollWidth <= card.clientWidth + 1,
    alert: x.alert, triage: x.triage, flags: x.deterioration, rec: x.priorityRecommendation || null,
    raised: x.events.filter((e) => e.type === 'PULSE_SLOW_CLIMB').length,
    checked: x.events.filter((e) => e.type === 'PULSE_SLOW_CLIMB_CHECKED').length,
  };
}, ID);

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login');
    await page.evaluate(() => { goTo('demo'); startRoleDashboard('medic'); seedTourSandboxData(); });

    // 104, 112, then 120 counted now.
    await setup(page, [[20, 104], [10, 112]]);
    let s = await look(page);
    assert.equal(s.card, null);
    assert.doesNotMatch(s.list, /↑ דופק/);
    const types = await count(page, 120);
    assert(await page.getByText('דופק בעלייה הדרגתית: ספור שוב ובדוק דימום').last().isVisible(), 'said when saved from the list');
    assert.deepEqual(types, ['VITALS_RECORDED'], 'nothing new is sent to the server');
    s = await look(page);
    assert.match(s.card, /דופק בעלייה הדרגתית: ספור שוב ובדוק דימום.*104 → 120.*20 דק/);
    assert.equal(s.fits, true);
    assert.match(s.list, /↑ דופק/);
    assert.deepEqual([s.alert, s.triage, s.flags, s.rec, s.raised], [false, 'green', [], null, 1], 'no alert, no flag, no triage change');

    // Another check in the same climb: the prompt stays, but is not raised again.
    await count(page, 124);
    s = await look(page);
    assert.match(s.card, /104 → 124/);
    assert.equal(s.raised, 1);

    // "Checked" closes it; the climb goes on quietly until another 16 (120 -> 136).
    await page.click('[data-pulse-climb] button:has-text("נבדק")');
    s = await look(page);
    assert.deepEqual([s.card, s.checked], [null, 1]);
    assert.match(s.list, /↑ דופק/);
    assert.match(s.list, /104→124 · נבדק/);
    assert.match(s.list, /נבדק/, 'the list says it was checked');
    await count(page, 132);
    assert.equal((await look(page)).card, null);
    await count(page, 136);
    s = await look(page);
    assert.match(s.card, /104 → 136/);
    assert.equal(s.raised, 2);
    // A real fall ends it without a tap.
    await count(page, 116);
    assert.equal((await look(page)).card, null);

    // "Count again" opens the vitals sheet.
    await setup(page, [[20, 104], [10, 112]]);
    await count(page, 120); await look(page);
    await page.click('[data-pulse-climb] button:has-text("ספור שוב")');
    assert.equal(await page.locator('#vitals-modal').isVisible(), true);

    // A jump of 25 still raises the existing alert.
    await setup(page, [[10, 88]]);
    await count(page, 116);
    s = await look(page);
    assert.deepEqual([s.card, s.alert, s.flags.length], [null, true, 1]);

    // Red with otherwise normal vitals: MSTART, which ignores the pulse, suggests a lower priority. It
    // waits while the prompt is open (and says so), and comes after "checked" or when the climb ends.
    const offer = () => page.evaluate((id) => {
      const x = patients.find((q) => q.id === id);
      goTo('dashboard'); renderDashboard();
      const badge = /שקול קדימות/.test(document.querySelector(`#patient-list [data-patient-row="${id}"]`).innerText);
      openPatient(id);
      return { stored: x.priorityRecommendation?.direction || null, badge, card: document.querySelector('[data-priority-card]')?.dataset.priorityCard || null, held: !!document.querySelector('[data-held-improvement]'), triage: x.triage, log: x.events.find((e) => e.type === 'IMPROVEMENT_PRIORITY_RECOMMENDED')?.detail || '' };
    }, ID);
    await setup(page, [[20, 104], [10, 112]], { triage: 'red' });
    await count(page, 120);
    let o = await offer();
    assert.deepEqual([o.stored, o.badge, o.card, o.held, o.triage], ['better', false, null, true, 'red']);
    assert.match(o.log, /ממתין לבדיקת הדופק/);
    await page.evaluate((id) => confirmPriorityRecommendation(id, 'update'), ID);
    assert.equal((await offer()).triage, 'red', 'a tap on an old card cannot lower the priority');
    await page.click('[data-pulse-climb] button:has-text("נבדק")');
    o = await offer();
    assert.deepEqual([o.badge, o.card, o.held], [true, 'better', false], 'after "checked"');
    await setup(page, [[20, 104], [10, 112]], { triage: 'red' });
    await count(page, 120); await count(page, 108);
    assert.equal((await offer()).card, 'better', 'after the climb ended');
    await setup(page, [[20, 88], [10, 92]], { triage: 'red' });
    await count(page, 92);
    o = await offer();
    assert.deepEqual([o.card, /ממתין/.test(o.log)], ['better', false], 'no climb: offered as before');
    // Held, then a worse check: gone for good, and it never covers the red deterioration card.
    await setup(page, [[20, 104], [10, 112]], { triage: 'red' });
    await count(page, 120);
    await page.evaluate(async (id) => {
      openQuickVitals(id); counts.mpulse15 = 31; markCounted('mpulse15'); modalVitals.spo2 = 88;
      modalTreatmentNeeded = false; await saveModalVitals();
    }, ID);
    await offer();
    await page.click('[data-pulse-climb] button:has-text("נבדק")');
    o = await offer();
    assert.deepEqual([o.stored, o.badge, o.card, o.held], [null, false, 'red-worse', false], 'a stale "improvement" never comes back');
    // Held, then another phone counts 80: normal values that end the climb, but a drop of a third,
    // which that phone flags. This one does not know that, so the suggestion goes.
    await setup(page, [[20, 104], [10, 112]], { triage: 'red' });
    await count(page, 120);
    await page.evaluate((id) => applyRemoteVitals([{ patient_id: id, device_id: 'other-phone', actor_role: 'medic', local_timestamp: new Date(Date.now() + 1000).toISOString(), payload_json: { pulse: 80, spo2: 97, rr: 18, avpu: 'A', bp_estimate: 'radial' } }]), ID);
    o = await offer();
    assert.deepEqual([o.badge, o.card, o.held], [false, null, false]);
    await page.evaluate((id) => confirmPriorityRecommendation(id, 'update'), ID);
    assert.equal((await offer()).triage, 'red');
    // On an open patient screen the card goes at once, without reopening.
    await setup(page, [[20, 88], [10, 92]], { triage: 'red' });
    await count(page, 92);
    assert.equal((await offer()).card, 'better');
    assert.equal(await page.evaluate((id) => {
      goTo('patient');
      applyRemoteVitals([{ patient_id: id, device_id: 'other-phone', actor_role: 'medic', local_timestamp: new Date(Date.now() + 1000).toISOString(), payload_json: { pulse: 92, spo2: 88, rr: 18, avpu: 'A', bp_estimate: 'radial' } }]);
      return document.querySelectorAll('#detail-body [data-priority-card]').length;
    }, ID), 0);
    // A deterioration warning wins over an improvement from the same check (owner 2026-12-30): a jump
    // of 28 on a red casualty, two flagged checks in a row on a yellow one, and a CRITICAL drop.
    await setup(page, [[20, 104], [10, 112]], { triage: 'red' });
    await count(page, 140);
    o = await offer();
    assert.deepEqual([o.stored, o.badge, o.card, o.held], [null, false, 'red-worse', false]);
    await page.click('[data-pulse-climb] button:has-text("נבדק")');
    assert.equal((await offer()).card, 'red-worse', '"checked" does not turn the warning into an improvement');
    await count(page, 136);
    assert.equal((await offer()).card, 'better', 'a later check with no warning offers it');
    await setup(page, [[10, 104]], { triage: 'yellow', deteriorationStreak: 0, deteriorationStreakTriage: 'yellow' });
    await count(page, 132); await count(page, 160);
    o = await offer();
    assert.deepEqual([o.stored, o.card, o.held], [null, 'yellow-trend', false]);
    await setup(page, [[10, 100]], { triage: 'red' });
    await count(page, 76);
    o = await offer();
    assert.deepEqual([o.stored, o.badge, o.card], [null, false, 'red-worse'], 'CRITICAL drop: the red card, no improvement');
    const critical = await page.evaluate((id) => {
      const x = patients.find((q) => q.id === id), text = document.querySelector('[data-priority-card="red-worse"]').innerText;
      const buttons = document.querySelectorAll('[data-priority-card="red-worse"] button').length;
      requestPcReview(id, 'red_worsening', { render: false });
      return { flags: x.deterioration.length, text, buttons, sent: pcReviews[0].freeText };
    }, ID);
    assert.equal(critical.flags, 0, 'no pulse flag: the card is from CRITICAL alone');
    const lists = await page.evaluate((id) => {
      const x = patients.find((q) => q.id === id);
      goTo('dashboard'); renderDashboard();
      return [document.querySelector(`#patient-list [data-patient-row="${id}"]`).innerText, deteriorationIndex(x).detail, patientAlertObjects([x]).find((a) => a.type === 'CRITICAL_CLINICAL_ACTION').detail];
    }, ID);
    assert.match(lists[0], /הידרדרות: .*CRITICAL.*100→76/, 'the row says why');
    assert.match(lists[1], /חשד הידרדרות/, 'never "keep the current schedule"');
    assert.match(lists[2], /CRITICAL.*100→76/, 'and so does the alert');
    // The climb line stays on the row beside another warning.
    const both = await page.evaluate((id) => {
      const x = patients.find((q) => q.id === id), keep = [x.vitalsHistory, x.vitals], now = Date.now();
      x.vitalsHistory = [[20, 104], [10, 114], [0, 122]].map(([m, pulse]) => ({ t: now - m * 60000, pulse }));
      const html = medicPatientRowHtml(x); [x.vitalsHistory, x.vitals] = keep; return html;
    }, ID);
    assert.match(both, /הידרדרות:/); assert.match(both, /↑ דופק בעלייה/);
    assert.match(critical.text, /CRITICAL.*100→76/);
    assert(critical.buttons >= 2, 'with its call buttons');
    assert.match(critical.sent, /CRITICAL.*100→76/, 'the PC reads why');
    // Marked yellow and back to red, not answered: raised after a check that warned, so it shows (owner 2026-12-30).
    await page.evaluate((id) => { for (const c of ['yellow', 'red']) { manualTriageOverride(id, c); closeAllOpenModals(); } }, ID);
    o = await offer();
    assert.deepEqual([o.triage, o.card], ['red', 'red-worse']);
    await count(page, 80);
    assert.equal((await offer()).card, 'better', 'the next check with no warning clears it');
    // The pulse felt by hand, with the count unchanged (owner 2026-12-30). felt: what was felt before
    // and how many minutes ago; a pulse-only check ten minutes ago carried it on.
    const feel = async (felt, now, extra = {}) => {
      await setup(page, [[20, 100], [10, 100]], { triage: 'red' });
      return page.evaluate(async ([id, was, next, more]) => {
        const x = patients.find((q) => q.id === id), n = Date.now();
        const value = was ? was[0] : null;
        x.vitals = { ...x.vitals, bp_estimate: value };
        x.vitalsHistory = x.vitalsHistory.map((h) => ({ ...h, bp_estimate: value }));
        if (was && was[1] != null) x.vitalsObserved.bp_estimate = { at: n - was[1] * 60000, src: 'sheet' }; else delete x.vitalsObserved.bp_estimate;
        const pull = () => applyRemoteVitals(more.remote.map(([min, payload]) => ({
          patient_id: id, device_id: 'OTHER', actor_role: 'medic', local_timestamp: new Date(n - min * 60000).toISOString(), payload_json: { pulse: 100, ...payload } })));
        if (more.remote && !more.whileOpen) pull();
        if (more.emptyHistory) x.vitalsHistory = [];
        goTo('dashboard'); openQuickVitals(id);
        counts.mpulse15 = 25; markCounted('mpulse15');
        if (more.whileOpen) pull();
        if (more.refusedFirst) { const was = counts.mpulse15; countedVitals.delete('mpulse15'); await saveModalVitals(); counts.mpulse15 = was; markCounted('mpulse15'); }
        if (next) document.querySelector(`#modal-bp-grid .bp-btn[data-bp="${next}"]`).click();
        modalTreatmentNeeded = false;
        await saveModalVitals();
        const sent = state.localEvents.filter((e) => e.type === 'VITALS_RECORDED').map((e) => e.payload_json).pop() || {};
        return { bp: x.vitals.bp_estimate, age: sent.bp_estimate_age_min, text: x.criticalVitals ? x.criticalVitals.text : null, card: !!x.redDeteriorationPrompt, detail: deteriorationIndex(x).detail };
      }, [ID, felt, now, extra]);
    };
    const first = (words) => new RegExp(`מישוש ראשון.*${words}`);
    const drop = /CRITICAL: החמרה במישוש — דופק רדיאלי חזק → דופק רדיאלי חלש תוך 20 דקות$/;
    for (const [felt, now, words, extra] of [
      [null, 'radial_weak', null],
      [null, 'carotid_weak', first('קרוטיד חלש')],
      [null, 'absent', first('לא נמוש')],
      [null, 'carotid_weak', first('קרוטיד חלש'), { emptyHistory: true }],
      [['radial_strong', 20], 'radial_weak', drop],
      // From another phone: a newer count without a palpation, two readings in one pull, a carried value with its age.
      [['radial_strong', 20], 'radial_weak', drop, { remote: [[5, {}]] }],
      [null, 'radial_weak', drop, { remote: [[20, { bp_estimate: 'radial_strong' }], [5, {}]] }],
      [null, 'radial_weak', null, { remote: [[5, { bp_estimate: 'radial_strong', bp_estimate_age_min: 175 }]] }],
      [null, 'carotid_weak', first('קרוטיד חלש'), { remote: [[5, { bp_estimate: 'carotid_weak', bp_estimate_age_min: 175 }]] }],
      [null, 'radial_weak', drop, { remote: [[5, { bp_estimate: 'radial_strong', bp_estimate_age_min: 15 }]] }],
      [['radial_strong', 180], 'radial_weak', null], // too old to be "the last one"
      [['carotid_weak', 180], 'carotid_weak', first('קרוטיד חלש')], // the same answer, felt again
      [['carotid_weak', 180], null, null], // not felt again
      [['carotid_weak', 20], 'carotid_weak', null],
      [['radial_strong', null], 'radial_weak', null], // inferred from walking: nobody felt it
    ]) {
      const r = await feel(felt, now, extra), what = JSON.stringify([felt, now, extra, r]);
      if (!words) { assert.deepEqual([r.text, r.card], [null, false], what); continue; }
      assert.match(r.text, words, what); assert.doesNotMatch(r.text, /undefined|null|NaN/, what);
      assert.equal(r.card, true, what); assert.match(r.detail, /חשד הידרדרות/, what);
    }
    // Not felt now: sent with its age. Another phone's newer answer that came while the sheet was open is kept.
    let c = await feel(['radial_strong', 20], null);
    assert.deepEqual([c.bp, c.age], ['radial_strong', 20]);
    c = await feel(['radial_strong', 20], null, { remote: [[1, { bp_estimate: 'radial_weak' }]], whileOpen: true });
    assert.deepEqual([c.bp, c.age], ['radial_weak', 1]);
    // The same after a refused save: what was not touched is still not new.
    for (const [was, theirs] of [['absent', 'radial_strong'], ['radial_strong', 'radial_weak']]) {
      c = await feel([was, 20], null, { remote: [[1, { bp_estimate: theirs }]], whileOpen: true, refusedFirst: true });
      assert.deepEqual([c.bp, c.age, c.text], [theirs, 1, null]);
    }
    // Another phone carries on a pulse older than the one felt here.
    c = await feel(['carotid_weak', 5], null, { remote: [[1, { bp_estimate: 'radial_strong', bp_estimate_age_min: 20 }]] });
    assert.deepEqual([c.bp, c.age], ['carotid_weak', 5]);
    // A phone whose clock is 15 minutes fast: what is felt here afterwards is the newer one.
    await feel(null, null, { remote: [[-15, { bp_estimate: 'radial_strong' }]] });
    const feels = [];
    for (const bp of ['radial_weak', 'radial_weak', 'radial_strong', 'radial_weak']) feels.push(await page.evaluate(async ([id, next]) => {
      const x = patients.find((q) => q.id === id);
      await new Promise((r) => setTimeout(r, 20));
      openQuickVitals(id); document.querySelector(`#modal-bp-grid .bp-btn[data-bp="${next}"]`).click();
      modalTreatmentNeeded = false; await saveModalVitals();
      return !!x.criticalVitals;
    }, [ID, bp]));
    assert.deepEqual(feels, [true, false, false, true]);
    c = await feel(['radial_strong', 20], 'radial_strong');
    assert.deepEqual([c.bp, c.age], ['radial_strong', undefined]);
    c = await feel(['radial_strong', null], 'radial_strong'); // inferred from walking, now really felt
    assert.deepEqual([c.bp, c.age, c.text], ['radial_strong', undefined, null]);
    await setup(page, [[10, 100]], { triage: 'yellow' });
    await count(page, 76);
    assert.equal((await offer()).card, null, 'the red card is for red casualties only');
    // A weak radial pulse on a yellow one, everything else normal or nothing else known: suggest red (owner 2026-12-30).
    for (const rr of [16, null]) {
      await setup(page, [[10, 100]], { triage: 'yellow' });
      const raise = await page.evaluate(async ([id, rate]) => {
        const x = patients.find((q) => q.id === id);
        x.vitals.rr = rate; if (rate == null) delete x.vitalsObserved.rr;
        openQuickVitals(id); counts.mpulse15 = 24; markCounted('mpulse15');
        document.querySelector('#modal-bp-grid .bp-btn[data-bp="radial_weak"]').click();
        modalTreatmentNeeded = false; await saveModalVitals(); openPatient(id);
        return [x.triage, x.priorityRecommendation?.suggested, x.priorityRecommendation?.direction, document.querySelector('[data-priority-card]')?.dataset.priorityCard,
          document.querySelector('[data-vital="bp_estimate"] .vital-value').style.color];
      }, [ID, rr]);
      assert.deepEqual(raise, ['yellow', 'red', 'worse', 'worse', 'var(--red)'], `breathing ${rr}`);
    }
    // The pulse is strong again: the suggestion to raise goes; a red finding not measured again keeps it.
    for (const [triage, rr, spo2, left] of [['yellow', null, 98, null], ['green', 16, 98, null], ['green', 16, 90, 'red']]) {
      await setup(page, [[10, 100]], { triage });
      const after = await page.evaluate(async ([id, rate, sat]) => {
        const x = patients.find((q) => q.id === id), out = [];
        x.vitals.rr = rate; if (rate == null) delete x.vitalsObserved.rr;
        x.vitals.spo2 = sat; x.vitalsObserved.spo2 = { at: Date.now() - 60000, src: 'sheet' };
        for (const bp of ['radial_weak', 'radial_strong']) {
          await new Promise((r) => setTimeout(r, 20));
          openQuickVitals(id); counts.mpulse15 = 25; markCounted('mpulse15');
          document.querySelector(`#modal-bp-grid .bp-btn[data-bp="${bp}"]`).click();
          modalTreatmentNeeded = false; await saveModalVitals(); out.push(x.priorityRecommendation?.suggested || null);
        }
        return out;
      }, [ID, rr, spo2]);
      assert.deepEqual(after, ['red', left], `${triage}, breathing ${rr}, SpO2 ${spo2}`);
    }
    // A weak radial pulse on a red casualty: no lower priority on the first check, the second, or one that
    // skips the palpation; a strong one brings the suggestion back (owner 2026-12-30).
    await feel(null, 'radial_weak');
    assert.deepEqual([(await offer()).stored, (await offer()).card], [null, null], 'first weak');
    for (const next of ['radial_weak', null, 'radial_strong']) {
      await page.evaluate(async ([id, bp]) => {
        await new Promise((r) => setTimeout(r, 20));
        openQuickVitals(id); counts.mpulse15 = 25; markCounted('mpulse15');
        if (bp) document.querySelector(`#modal-bp-grid .bp-btn[data-bp="${bp}"]`).click();
        modalTreatmentNeeded = false; await saveModalVitals();
      }, [ID, next]);
      const r = await offer(), want = next === 'radial_strong' ? 'better' : null;
      assert.deepEqual([r.triage, r.stored, r.card], ['red', want, want], `then ${next}`);
    }
    // Felt weak on another phone, a while ago: the same.
    await feel(null, null, { remote: [[50, { bp_estimate: 'radial_weak' }], [5, {}]] });
    assert.deepEqual([(await offer()).stored, (await offer()).card], [null, null], 'weak on another phone');
    // Raised to red after a check that warned: the red card shows right away, by hand or from the
    // suggestion. Answered, it does not come back for the same check; with no warning there is none.
    const raise = (how) => page.evaluate(([id, by]) => {
      if (by === 'suggestion') confirmPriorityRecommendation(id, 'update'); else { manualTriageOverride(id, by); closeAllOpenModals(); }
      const x = patients.find((q) => q.id === id);
      const card = document.querySelector('[data-priority-card]');
      return { triage: x.triage, card: card?.dataset.priorityCard || null, text: card?.innerText || '' };
    }, [ID, how]);
    await setup(page, [[10, 100]], { triage: 'yellow' });
    await count(page, 76);
    o = await raise('red');
    assert.deepEqual([o.triage, o.card], ['red', 'red-worse']); assert.match(o.text, /CRITICAL.*100→76/);
    assert.match(o.text, /נמדד לפני 0 דק׳/);
    await raise('yellow');
    assert.equal((await raise('red')).card, 'red-worse', 'not answered yet: a mistaken colour does not lose it');
    await page.evaluate((id) => answerRedDeteriorationPrompt(id, 'watch'), ID);
    await page.evaluate((id) => { patients.find((q) => q.id === id).lastVitalsAt += 3; }, ID); // what a pull does
    assert.equal((await offer()).card, null);
    await raise('yellow');
    assert.equal((await raise('red')).card, null, 'answered for this check');
    await setup(page, [[10, 100]], { triage: 'yellow' });
    await page.evaluate(async (id) => {
      openQuickVitals(id); document.querySelector('#modal-bp-grid .bp-btn[data-bp="carotid_weak"]').click();
      modalTreatmentNeeded = false; await saveModalVitals(); openPatient(id);
    }, ID);
    o = await raise('suggestion');
    assert.deepEqual([o.triage, o.card], ['red', 'red-worse']); assert.match(o.text, /CRITICAL/);
    await setup(page, [[10, 100]], { triage: 'yellow' });
    await count(page, 100);
    assert.equal((await raise('red')).card, null, 'no warning, no card');
    await setup(page, [[10, 100]], { triage: 'yellow' });
    await count(page, 76);
    await page.evaluate((id) => applyRemoteVitals([{ patient_id: id, device_id: 'other-phone', actor_role: 'medic', local_timestamp: new Date(Date.now() + 1000).toISOString(), payload_json: { pulse: 98 } }]), ID);
    assert.equal((await raise('red')).card, null, 'a newer reading from another phone replaced the check');
    // The raise arrives first, the newer reading after it: the card goes.
    await setup(page, [[10, 100]], { triage: 'yellow' });
    await count(page, 76);
    assert.equal((await raise('red')).card, 'red-worse');
    await page.evaluate((id) => applyRemoteVitals([{ patient_id: id, device_id: 'other-phone', actor_role: 'medic', local_timestamp: new Date(Date.now() + 1000).toISOString(), payload_json: { pulse: 98 } }]), ID);
    assert.equal((await offer()).card, null);
    // Other sweep taps keep what the vitals sheet found since; a new sweep answer replaces it.
    await feel(null, 'radial_weak');
    const swept = await page.evaluate((id) => {
      const x = patients.find((q) => q.id === id), at = x.vitalsObserved.bp_estimate.at;
      x.mstart = { walking: 'no', breathing: 'yes', perfusion: 'radial_strong', avpu: 'A' }; x.mstartAuto = [];
      syncPatientFromSweep(x, 'trapped');
      const kept = [x.vitals.bp_estimate, x.vitalsObserved.bp_estimate.at === at, newestFeltPulse(x).value];
      syncPatientFromSweep(x, 'perfusion');
      return { kept, then: [x.vitals.bp_estimate, x.vitalsObserved.bp_estimate.src] };
    }, ID);
    assert.deepEqual(swept, { kept: ['radial_weak', true, 'radial_weak'], then: ['radial_strong', 'mstart'] });
    // The newest finding wins, whichever way it was recorded, and what walking implies was never found.
    const sweep = await page.evaluate((id) => {
      const x = patients.find((q) => q.id === id), n = Date.now(), wait = () => { const t = Date.now(); while (Date.now() < t + 3); };
      const start = (mstart, vitals, at) => { wait();
        Object.assign(x, { triage: 'red', mstart: { ...mstart }, mstartAuto: [], mstartInferred: [], mstartAt: {}, vitals: { ...vitals }, vitalsObserved: observedFrom(vitals, at, 'sheet') }); };
      const tap = (key, value) => { wait(); updateSweepField(key, value); }, out = {};
      goTo('sweep'); activeSweepPatientId = id;
      const got = (k) => [x.vitals[k], x.vitalsObserved[k]?.src || null];
      start({ breathing: 'yes' }, {}, n); tap('avpu', 'U');
      x.vitals = { pulse: 90, avpu: 'A' }; x.vitalsObserved.avpu = { at: n - 600000, src: 'remote' };
      tap('trapped', 'trapped'); out.olderRemote = got('avpu');
      start({ avpu: 'V', breathing: 'yes' }, { avpu: 'V' }, n); x.vitals.avpu = null; tap('trapped', 'trapped'); out.emptied = got('avpu');
      start({ breathing: 'no' }, { rr: 14 }, Date.now()); tap('trapped', 'trapped'); out.counted = got('rr'); tap('breathing', 'no'); out.stopped = got('rr');
      start({ breathing: 'yes' }, { rr: 36 }, n); tap('trapped', 'trapped'); out.rate = got('rr'); tap('breathing', 'yes'); out.rateYes = got('rr');
      start({}, {}, n); tap('walking', 'yes'); tap('breathing', 'no'); out.walked = [got('avpu')[1], got('bp_estimate')[1], newestFeltPulse(x)];
      start({}, {}, n); tap('perfusion', 'radial_weak'); tap('walking', 'yes'); tap('trapped', 'trapped'); out.weakThenWalked = got('bp_estimate');
      // A phone 10 minutes fast, then taps here: the tap wins, also after a later tap on something else.
      start({ breathing: 'yes' }, {}, n); x.vitalsValuesAt = n - 600000; delete x.lastFelt; delete x.feltRow;
      applyRemoteVitals([{ patient_id: id, device_id: 'FAST2', actor_role: 'medic', local_timestamp: new Date(Date.now() + 600000).toISOString(), payload_json: { pulse: 90, rr: 14, avpu: 'A' } }]);
      tap('avpu', 'U'); tap('breathing', 'no'); tap('trapped', 'trapped'); out.fast = [...got('avpu'), ...got('rr')];
      // No value left: the mark goes too, so "missing vitals" stays.
      start({ breathing: 'no' }, {}, n); tap('trapped', 'trapped'); x.vitals.rr = null; tap('breathing', 'yes'); out.noRate = [vitalObserved(x, 'rr'), ...got('rr')];
      start({}, { avpu: 'V', bp_estimate: 'radial_weak' }, n); x.lastFelt = { value: 'radial_weak', at: n }; x.vitals = { pulse: 90 };
      tap('walking', 'yes'); tap('trapped', 'trapped'); out.implied = [got('avpu')[1], got('bp_estimate')[1], newestFeltPulse(x).value]; delete x.lastFelt;
      // Saved by an older build: no times, and walking known only from mstartAuto.
      start({ perfusion: 'radial_weak' }, { bp_estimate: 'radial_weak' }, n - 3600000); x.vitalsObserved.bp_estimate.src = 'mstart'; delete x.mstartAt; delete x.mstartInferred;
      tap('trapped', 'trapped'); out.oldFelt = [got('bp_estimate')[1], lastFeltPulse(x, Date.now())];
      start({ walking: 'yes', breathing: 'yes', perfusion: 'radial_strong', avpu: 'A' }, {}, n); x.mstartAuto = ['breathing', 'perfusion', 'avpu']; delete x.mstartAt; delete x.mstartInferred;
      tap('trapped', 'trapped'); out.oldWalk = [got('avpu')[1], got('bp_estimate')[1]];
      start({}, { rr: 0 }, n); tap('breathing', 'unsure'); out.unsure = got('rr'); tap('breathing', 'yes'); out.breathes = got('rr');
      return out;
    }, ID);
    assert.deepEqual(sweep, { fast: ['U', 'mstart', 0, 'mstart'], noRate: [false, null, null], implied: [null, null, 'radial_weak'], oldFelt: ['mstart', null], oldWalk: [null, null], unsure: [0, 'sheet'], breathes: [null, null],
       olderRemote: ['U', 'mstart'], emptied: ['V', 'mstart'], counted: [14, 'sheet'], stopped: [0, 'mstart'], rate: [36, 'sheet'], rateYes: [36, 'sheet'], walked: [null, null, null], weakThenWalked: ['radial_weak', 'mstart'] });
    // A phone 10 minutes fast felt a strong pulse; a weak one felt here; its next check carries the old one on.
    await setup(page, [[10, 100]], { triage: 'red' });
    const carried = await page.evaluate(async (id) => {
      const x = patients.find((q) => q.id === id), n = Date.now(); delete x.vitalsObserved.bp_estimate;
      const row = (min, extra) => ({ patient_id: id, device_id: 'FAST', actor_role: 'medic', local_timestamp: new Date(n + min * 60000).toISOString(), payload_json: { pulse: 100, bp_estimate: 'radial_strong', ...extra } });
      applyRemoteVitals([row(10)]);
      await new Promise((r) => setTimeout(r, 20));
      openQuickVitals(id); document.querySelector('#modal-bp-grid .bp-btn[data-bp="radial_weak"]').click();
      modalTreatmentNeeded = false; await saveModalVitals();
      applyRemoteVitals([row(10), row(15.3, { bp_estimate_age_min: 5 })]);
      return [x.vitals.bp_estimate, newestFeltPulse(x).value];
    }, ID);
    assert.deepEqual(carried, ['radial_weak', 'radial_weak']);
    // Offered, then the colour changed by hand and back again: the old suggestion does not return.
    await setup(page, [[20, 88], [10, 92]], { triage: 'red' });
    await count(page, 92);
    assert.equal((await offer()).card, 'better');
    await page.evaluate((id) => { manualTriageOverride(id, 'yellow'); closeAllOpenModals(); }, ID);
    await page.evaluate((id) => { const x = patients.find((q) => q.id === id); if (x.triage !== 'yellow') throw new Error('override did not apply: ' + x.triage); manualTriageOverride(id, 'red'); closeAllOpenModals(); }, ID);
    o = await offer();
    assert.deepEqual([o.triage, o.stored, o.card], ['red', null, null]);
    // A worse suggestion never waits.
    await setup(page, [[20, 104], [10, 112]], { triage: 'green' });
    await page.evaluate((id) => { const x = patients.find((q) => q.id === id); Object.assign(x.vitals, { spo2: 91 }); x.vitalsHistory.forEach((h) => { h.spo2 = 91; }); }, ID);
    await count(page, 120);
    o = await offer();
    assert.deepEqual([o.stored, o.card, o.held], ['worse', 'worse', false]);
    assert.equal(await page.locator('[data-pulse-climb]').count(), 1);

    // That suggestion after the colour changed: green to red still raises a yellow casualty and stays;
    // on a casualty who is red already, or marked black, it goes.
    const recolor = (to) => page.evaluate(([id, t]) => { const x = patients.find((q) => q.id === id); x.triage = t; settlePrioritySuggestion(x); }, [ID, to]);
    await recolor('yellow'); o = await offer();
    assert.deepEqual([o.stored, o.card], ['worse', 'worse']);
    assert.match(await page.locator('[data-priority-card]').innerText(), /צהוב.*→.*אדום/);
    await page.evaluate((id) => { manualTriageOverride(id, 'red'); closeAllOpenModals(); }, ID);
    o = await offer();
    assert.deepEqual([o.triage, o.stored, o.card], ['red', null, null]);
    // Green to yellow, then red from the server: tapping it would lower red to yellow.
    for (const to of ['red', 'black']) {
      await setup(page, [[10, 92]], { triage: 'green' });
      await page.evaluate(([id, t]) => { const x = patients.find((q) => q.id === id); x.priorityRecommendation = { suggested: 'yellow', current: 'green', direction: 'worse' }; x.triage = t; settlePrioritySuggestion(x); confirmPriorityRecommendation(id, 'update'); }, [ID, to]);
      o = await offer();
      assert.deepEqual([o.triage, o.stored], [to, null]);
    }

    // With a red warning from the same check, the red one comes first.
    await setup(page, [[20, 104], [10, 112]]);
    await count(page, 120);
    await page.evaluate((id) => { patients.find((q) => q.id === id).deterioration = ['⬇ SpO₂ 97→91%']; openPatient(id); }, ID);
    assert.equal(await page.evaluate(() => { const red = document.querySelector('.vital-flags'), card = document.querySelector('[data-pulse-climb]'); return red.getBoundingClientRect().bottom <= card.getBoundingClientRect().top; }), true);

    // Child under 8: 140. Deceased: never.
    await setup(page, [[20, 120], [10, 128], [1, 140]], { patientAge: 5, patientAgeGroup: 'pediatric' });
    assert.equal((await look(page)).card, null);
    await setup(page, [[20, 120], [10, 128], [1, 144]], { patientAge: 5, patientAgeGroup: 'pediatric' });
    assert.match((await look(page)).card, /120 → 144/);
    await setup(page, [[20, 104], [10, 112], [1, 120]], { triage: 'black', patientStatus: 'deceased' });
    assert.equal((await look(page)).card, null);

    // A newer reading from another phone raises it on an open patient screen.
    await setup(page, [[20, 104], [10, 112]]);
    await page.evaluate((id) => {
      goTo('patient'); openPatient(id);
      applyRemoteVitals([{ patient_id: id, device_id: 'other-phone', actor_role: 'medic', local_timestamp: new Date(Date.now() - 1000).toISOString(), payload_json: { pulse: 120, spo2: 97, rr: 18, avpu: 'A', bp_estimate: 'radial' } }]);
    }, ID);
    assert.equal(await page.locator('#detail-vitals [data-pulse-climb]').count(), 1);

    assert.deepEqual(errors, []);
    console.log('Pulse climb prompt test passed.');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
