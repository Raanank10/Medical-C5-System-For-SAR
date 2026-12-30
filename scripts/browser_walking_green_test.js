// Real-browser test (owner 2026-12-30): green is only for a casualty who walks, so normal vitals without
// walking are yellow; and a red finding beats "הולך", whichever was recorded first, in the MSTART sweep,
// the vitals sheet, the rapid form and the immediate screen.
// Run: npm install && node scripts/browser_walking_green_test.js
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright');

const PIN = '135790';
const ID = 'tour-r1';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 800 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.goto('file://' + path.join(__dirname, '..', 'index.html'), { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(300);
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login');
    await page.evaluate(() => { goTo('demo'); startRoleDashboard('medic'); seedTourSandboxData(); });

    // 1. The sweep, by its real buttons. found = vitals from the sheet or another phone, before the sweep.
    const sweep = await page.evaluate(() => {
      goTo('sweep');
      const p = () => patients.find((x) => x.id === activeSweepPatientId);
      const wait = () => { const t = Date.now(); while (Date.now() < t + 3); };
      const tap = (key, value) => { wait();
        const b = [...document.querySelectorAll('#screen-sweep button')].find((x) => (x.getAttribute('onclick') || '').includes(`'${key}','${value}'`));
        if (!b) throw new Error(`no button ${key} ${value}`);
        b.click(); };
      const run = (steps, found) => {
        startSweepCasualtyMarker(); const x = p();
        if (found) { x.vitals = { ...x.vitals, ...found }; x.vitalsObserved = { ...(x.vitalsObserved || {}), ...observedFrom(found, Date.now(), 'remote') }; }
        steps.forEach(([k, v]) => tap(k, v));
        return [x.triage, x.mstart.walking || null, x.vitals.avpu || null, /ממצא/.test(document.querySelector('#screen-sweep .sweep-warning')?.innerText || '')].join();
      };
      const W = ['walking', 'yes'], T = ['trapped', 'not_trapped'];
      const out = {
        walks: run([W]), found: run([['avpu', 'P'], W]), later: run([W, ['avpu', 'P']]), pulse: run([['perfusion', 'absent'], W]),
        rechecked: run([['avpu', 'P'], W, ['avpu', 'A'], W]),
        remotePulse: run([W, T], { bp_estimate: 'radial_weak' }), remoteRate: run([W, T], { rr: 36 }), remoteSat: run([W], { spo2: 90 }), fine: run([W], { rr: 18, avpu: 'A' }),
        mistap: run([W, ['trapped', 'trapped']], { avpu: 'U' }),
        normal: run([['walking', 'no'], ['breathing', 'yes'], ['perfusion', 'radial_strong'], ['avpu', 'A']]),
      };
      // Apnoea waiting for the black confirmation, then "walks": red, and black is no longer offered.
      startSweepCasualtyMarker(); const x = p();
      Object.assign(x.mstart, { breathing: 'no', airwayOpened: true, breathingAfterAirway: 'no' }); syncPatientFromSweep(x);
      const offered = x.mstart.blackPending; renderMstartSweep(); tap('walking', 'yes');
      out.black = [offered, x.triage, x.mstart.blackPending, x.mstart.walking || null].join();
      // A colour the medic chose stays.
      startSweepCasualtyMarker(); const y = p();
      y.vitals = { spo2: 90 }; y.vitalsObserved = observedFrom(y.vitals, Date.now(), 'sheet');
      y.mstart.overrideReason = 'test'; y.mstart.color = 'yellow'; tap('avpu', 'A'); out.chosen = y.triage;
      // A cancelled suspicion of death: "walks" or any other tap never makes it black again without the 2/2.
      out.cancelled = [['walking', 'yes'], ['avpu', 'A'], ['trapped', 'trapped']].map(([k, v]) => {
        startSweepCasualtyMarker(); const z = p();
        tap('breathing', 'no'); z.mstart.airwayOpened = true; setBreathingAfterAirway('no'); confirmSuspectedNotSalvageable(true);
        const was = z.triage; cancelSuspectedNotSalvageable(); const after = z.triage; tap(k, v);
        return [was, after, z.triage, z.patientStatus].join();
      });
      // A record cancelled by an older build still carries the old confirmation.
      startSweepCasualtyMarker(); const o = p();
      Object.assign(o, { triage: 'red', patientStatus: 'stabilizing' }); Object.assign(o.mstart, { breathing: 'no', airwayOpened: true, breathingAfterAirway: 'no', blackConfirmed: true });
      tap('avpu', 'A'); out.oldCancel = [o.triage, o.mstart.blackPending].join();
      startSweepCasualtyMarker(); p().mstart.airwayOpened = true; tap('walking', 'yes'); out.airway = [p().triage, p().mstart.walking || null].join();
      const late = (rr) => { const x = p(); x.vitals = { ...x.vitals, rr }; x.vitalsObserved = { ...x.vitalsObserved, ...observedFrom({ rr }, Date.now(), 'remote') }; return x; };
      startSweepCasualtyMarker(); tap('walking', 'yes'); const c = late(12); setSweepAgeBand('child'); out.child = c.triage; setSweepAgeBand('adult'); out.adult = c.triage;
      startSweepCasualtyMarker(); tap('walking', 'yes'); const l = late(36); saveAndNextSweepCasualty(); out.lateRate = [l.triage, l.mstart.walking || null].join();
      startSweepCasualtyMarker(); tap('walking', 'yes'); const h = p(), sid = h.id; manualTriageOverride(sid, 'red'); goTo('sweep'); activeSweepPatientId = sid; renderMstartSweep(); tap('trapped', 'not_trapped'); out.byHand = h.triage;
      // A colour set elsewhere is never lowered by an unrelated sweep answer; a new red finding still raises it.
      const normal = () => { startSweepCasualtyMarker(); tap('walking', 'no'); tap('breathing', 'yes'); tap('perfusion', 'radial_strong'); tap('avpu', 'A'); return p(); };
      const card = (x, colour) => { manualTriageOverride(x.id, colour); goTo('sweep'); activeSweepPatientId = x.id; renderMstartSweep(); };
      const outside = (x, colour) => { x.triage = colour; settlePrioritySuggestion(x); };
      const taps = { trapped: () => tap('trapped', 'not_trapped'), age: () => setSweepAgeBand('child'), walk: () => tap('walking', 'yes'), avpu: () => tap('avpu', 'A') };
      out.elsewhere = Object.values(taps).map((t) => { const x = normal(); outside(x, 'red'); t(); const once = x.triage; tap('avpu', 'A'); return [once, x.triage].join(); });
      out.cardThenRed = Object.values(taps).map((t) => { const x = normal(); card(x, 'yellow'); outside(x, 'red'); t(); return x.triage; });
      out.cardThenFinding = [['breathing', 'no'], ['perfusion', 'absent'], ['avpu', 'P']].map(([k, v]) => { const x = normal(); card(x, 'green'); tap(k, v); return x.triage; });
      { const x = normal(); outside(x, 'red'); tap('avpu', 'A'); overrideSweepColor('yellow'); tap('trapped', 'not_trapped'); out.loweredOnPurpose = x.triage; }
      // The newest decision wins over an older override of the sweep; a corrected old record is not stuck.
      { const x = normal(); overrideSweepColor('red'); card(x, 'yellow'); tap('trapped', 'not_trapped'); out.overOverride = [x.triage]; }
      { const x = normal(); overrideSweepColor('yellow'); card(x, 'green'); tap('avpu', 'P'); out.overOverride.push(x.triage); }
      { const x = normal(); clearBlackMarks(x, 'red', Date.now()); x.triage = 'red'; card(x, 'yellow'); tap('breathing', 'yes'); tap('avpu', 'A'); out.overOverride.push(x.triage); }
      { const x = normal(); tap('avpu', 'V'); card(x, 'yellow'); tap('trapped', 'not_trapped'); out.oldRedAnswer = [x.triage, /אדום לפי תשובות/.test(x.sweepWarning)].join(); }
      { const x = normal(); tap('avpu', 'V'); delete x.mstart.sweepColor; delete x.mstart.heldColor; tap('avpu', 'A'); out.oldRecord = x.triage; }
      { const x = normal(); outside(x, 'red'); tap('avpu', 'A'); out.heldSays = /מחוץ לסריקה/.test(x.sweepWarning); }
      { startSweepCasualtyMarker(); const x = p(); tap('breathing', 'no'); x.mstart.airwayOpened = true; setBreathingAfterAirway('no'); confirmSuspectedNotSalvageable(true); tap('breathing', 'yes');
        cancelSuspectedNotSalvageable(); tap('breathing', 'yes'); tap('perfusion', 'radial_strong'); tap('avpu', 'A'); out.cancelledThenNormal = x.triage; }
      // Breathing only after the airway was opened: red, whatever is answered next.
      { startSweepCasualtyMarker(); const x = p(); tap('breathing', 'no'); recordSweepTreatment('airway'); setBreathingAfterAirway('yes'); const a = x.triage;
        tap('perfusion', 'radial_strong'); tap('avpu', 'A'); out.breathesAfterAirway = [a, x.triage].join(); }
      // A finding recorded after the medic chose a colour in the sweep wins; one already known then does not.
      const chosen = (first) => { const x = normal(); if (first) tap(...first); wait(); overrideSweepColor('yellow'); return x; };
      out.newFinding = [['breathing', 'no'], ['perfusion', 'absent'], ['avpu', 'P']].map(([k, v]) => { const x = chosen(); tap(k, v); return [x.triage, !!x.sweepWarning].join(); });
      { const x = chosen(); recordSweepTreatment('airway'); out.newFinding.push([x.triage, !!x.sweepWarning].join()); }
      { const x = chosen(); late(36); tap('trapped', 'not_trapped'); out.newFinding.push([x.triage, !!x.sweepWarning].join()); }
      { const x = chosen(); late(36); closeSweepMarker(); out.newFinding.push([x.triage, !!x.sweepWarning].join()); }
      { const x = chosen(['avpu', 'V']); tap('trapped', 'not_trapped'); setSweepAgeBand('adult'); out.knownFinding = [x.triage]; tap('avpu', 'A'); out.knownFinding.push(x.triage); closeSweepMarker(); out.knownFinding.push(x.triage); }
      // The same finding with another number, a repeated tap or the age is not a new one; a worse step or a return is.
      const seen = (x, v) => { wait(); x.vitals = { ...x.vitals, ...v }; x.vitalsObserved = { ...x.vitalsObserved, ...observedFrom(v, Date.now(), 'remote') }; };
      const pick = (v, colour = 'yellow') => { const x = normal(); if (v) seen(x, v); wait(); overrideSweepColor(colour); return x; };
      const other = () => tap('trapped', 'not_trapped');
      out.same = [[{ rr: 36 }, { rr: 34 }], [{ spo2: 90 }, { spo2: 92 }]].map(([a, b]) => { const x = pick(a); seen(x, b); other(); return x.triage; });
      { const x = pick({ rr: 50 }); setSweepAgeBand('child'); out.same.push(x.triage); }
      { const x = chosen(['avpu', 'V']); tap('avpu', 'V'); out.same.push(x.triage); }
      { const x = chosen(['perfusion', 'carotid_only']); tap('perfusion', 'radial_weak'); out.same.push(x.triage); }
      out.worse = [[{ avpu: 'V' }, { avpu: 'P' }], [{ bp_estimate: 'radial_weak' }, { bp_estimate: 'absent' }], [{ rr: 36 }, { rr: 0 }]].map(([a, b]) => { const x = pick(a); seen(x, b); other(); return x.triage; });
      { const x = chosen(['avpu', 'V']); tap('avpu', 'A'); seen(x, { avpu: 'V' }); other(); out.worse.push(x.triage); }
      { const x = pick(null, 'green'); seen(x, { avpu: 'V' }); tap('avpu', 'A'); out.rechecked = [x.triage, /אדום/.test(x.sweepWarning || '')].join(); }
      // A red chosen by hand is never lowered by a finding that came and went.
      { const x = pick(null, 'red'); tap('avpu', 'V'); tap('avpu', 'A'); out.red = [x.triage]; }
      { const x = pick(null, 'red'); seen(x, { rr: 36 }); other(); seen(x, { rr: 18 }); other(); out.red.push(x.triage); }
      // Still not breathing after the airway was opened, answered after a colour was chosen: red, and the 2/2 is offered.
      { startSweepCasualtyMarker(); const x = p(); tap('breathing', 'no'); recordSweepTreatment('airway'); wait(); overrideSweepColor('yellow'); const a = x.triage; setBreathingAfterAirway('no'); out.failedRecheck = [a, x.triage, x.mstart.blackPending].join(); }
      // An age tapped by mistake and corrected, or breathing again after "not breathing", is not a new finding.
      { const x = pick({ rr: 35 }); setSweepAgeBand('child'); setSweepAgeBand('adult'); out.same.push(x.triage); }
      { const x = pick({ rr: 0 }); seen(x, { rr: 36 }); other(); other(); out.same.push(x.triage); }
      // Vitals from another phone, by the real path: clearing and returning between two taps, and a choice saved by an older build.
      const remote = (x, v) => { wait(); applyRemoteVitals([{ patient_id: x.id, device_id: 'other-phone', local_timestamp: new Date(Date.now()).toISOString(), payload_json: v }]); };
      { const x = chosen(['avpu', 'V']); remote(x, { avpu: 'A', rr: 16 }); remote(x, { avpu: 'V', rr: 16 }); other(); out.remote = [x.triage]; }
      // A check that did not measure the known finding is not a recheck of it; a measured normal value is.
      [[['avpu', 'V'], { rr: 18, pulse: 80 }], [['perfusion', 'radial_weak'], { rr: 18 }]].forEach(([a, v]) => { const x = chosen(a); remote(x, v); other(); out.same.push(x.triage); });
      [[{ spo2: 90 }, { spo2: 96 }], [{ rr: 36 }, { rr: 18 }]].forEach(([bad, good]) => {
        const x = normal(); remote(x, bad); wait(); overrideSweepColor('yellow'); remote(x, { pulse: 80 }); other(); remote(x, bad); other(); out.same.push(x.triage); remote(x, good); remote(x, bad); other(); out.remote.push(x.triage); });
      { const x = chosen(['breathing', 'no']); tap('breathing', 'yes'); const a = x.triage; tap('breathing', 'no'); out.remote.push([a, x.triage].join()); }
      [undefined, ['AVPU V']].forEach((old) => { const x = chosen(['avpu', 'V']); x.mstart.overrideFindings = old; other(); out.remote.push(x.triage); remote(x, { avpu: 'V', rr: 36 }); other(); out.remote.push(x.triage); });
      { const x = chosen(); delete x.mstart.overrideFindings; remote(x, { avpu: 'A', rr: 36 }); closeSweepMarker(); out.remote.push(x.triage); }
      const undo = (x, colour) => { clearBlackMarks(x, colour, Date.now()); x.triage = colour; x.patientStatus = 'stabilizing'; };
      { const x = normal(); overrideSweepColor('black', true); seen(x, { spo2: 90 }); undo(x, 'yellow'); other(); out.undone = [x.triage]; seen(x, { rr: 36 }); other(); out.undone.push(x.triage); }
      { const x = chosen(); tap('breathing', 'no'); x.mstart.airwayOpened = true; setBreathingAfterAirway('no'); out.neverBlackAlone = [x.triage, x.mstart.blackPending].join(); }
      // A black from another phone, or a refused undo: no sweep answer changes it.
      out.realBlack = Object.values(taps).map((t) => { const x = normal(); outside(x, 'black'); x.patientStatus = 'deceased'; t(); return [x.triage, x.patientStatus, x.mstart.blackPending].join(); });
      { startSweepCasualtyMarker(); const x = p(); tap('breathing', 'no'); x.mstart.airwayOpened = true; setBreathingAfterAirway('no'); confirmSuspectedNotSalvageable(true); tap('breathing', 'yes'); out.realBlack.push([x.triage, x.patientStatus, x.mstart.blackPending].join()); }
      { startSweepCasualtyMarker(); const x = p(); tap('walking', 'yes'); recordSweepTreatment('airway'); out.airwayAfter = x.triage; }
      return out;
    });
    assert.deepEqual(sweep, {
      walks: 'green,yes,A,false', found: 'red,,P,true', later: 'red,,P,false', pulse: 'red,,,true', rechecked: 'green,yes,A,false',
      remotePulse: 'red,,,true', remoteRate: 'red,,,true', remoteSat: 'red,,,true', fine: 'green,yes,A,false', mistap: 'red,,U,true',
      normal: 'yellow,no,A,false', black: 'true,red,false,', chosen: 'yellow',
      cancelled: ['black,red,red,stabilizing', 'black,red,red,stabilizing', 'black,red,red,stabilizing'], oldCancel: 'red,true',
      airway: 'red,', child: 'red', adult: 'yellow', lateRate: 'red,', byHand: 'red',
      elsewhere: Array(4).fill('red,red'), cardThenRed: Array(4).fill('red'), cardThenFinding: Array(3).fill('red'), loweredOnPurpose: 'yellow',
      realBlack: Array(5).fill('black,deceased,false'), airwayAfter: 'red',
      overOverride: ['yellow', 'red', 'yellow'], oldRedAnswer: 'red,true', oldRecord: 'yellow', heldSays: true, cancelledThenNormal: 'red',
      breathesAfterAirway: 'red,red', newFinding: Array(6).fill('red,true'), knownFinding: ['yellow', 'yellow', 'yellow'], red: ['red', 'red'], failedRecheck: 'yellow,red,true', remote: ['red', 'red', 'red', 'yellow,red', 'yellow', 'red', 'yellow', 'red', 'red'], same: Array(11).fill('yellow'), worse: Array(4).fill('red'), rechecked: 'green,false', undone: ['yellow', 'red'], neverBlackAlone: 'red,true',
    });

    // 2. The vitals sheet: a full normal check.
    const check = (triage, mstart, first) => page.evaluate(async ([id, color, m, bp]) => {
      const x = patients.find((q) => q.id === id), n = Date.now(), v = { pulse: 88, spo2: 97, rr: 18, avpu: 'A', bp_estimate: 'radial_strong' };
      ['lastFelt', 'feltRow', 'vitalsFrom', 'checkedHereAt', 'priorityRecommendation', 'redDeteriorationPrompt', 'criticalVitals', 'pulseClimbCheckedAt'].forEach((k) => delete x[k]);
      Object.assign(x, { triage: color, patientStatus: 'in_treatment', alert: false, deterioration: [], events: [], mstart: m, vitals: v, lastVitalsAt: n - 600000,
        vitalsHistory: [{ t: n - 600000, ...v }], vitalsObserved: observedFrom(v, n - 600000, 'sheet') });
      const save = async (felt) => { await new Promise((r) => setTimeout(r, 15)); goTo('dashboard'); openQuickVitals(id); counts.mpulse15 = 22; markCounted('mpulse15');
        document.querySelector(`#modal-bp-grid .bp-btn[data-bp="${felt}"]`).click(); modalTreatmentNeeded = false; await saveModalVitals(); };
      if (bp) { await save(bp); openPatient(id); [...document.querySelectorAll('[data-priority-card] button')].find((b) => b.textContent.includes('עדכן קדימות')).click(); }
      await save('radial_strong'); openPatient(id);
      return [x.triage, x.priorityRecommendation?.suggested || null, x.alert, document.querySelector('[data-priority-card]')?.dataset.priorityCard || null].join();
    }, [ID, triage, mstart, first || null]);
    assert.equal(await check('red', {}), 'red,yellow,false,better', 'a red who improves: yellow, not green');
    assert.equal(await check('yellow', {}), 'yellow,,false,', 'a yellow with normal vitals stays yellow');
    assert.equal(await check('green', {}), 'green,,false,', 'normal vitals are no reason to raise a green');
    assert.equal(await check('yellow', { walking: 'yes' }), 'yellow,green,false,better', 'one who walks may be green');
    assert.equal(await check('red', { walking: 'yes' }), 'red,yellow,false,better', 'an old red record that still says "walks": yellow, not green');
    assert.equal(await check('green', { walking: 'yes' }, 'radial_weak'), 'red,yellow,false,better', 'walked before getting worse: green needs a new answer');

    // 3. The rapid form: walking and the finding in both orders, by its real buttons.
    const rapid = await page.evaluate(() => {
      const btn = (grid, text) => { const b = [...document.querySelectorAll(`#rapid-${grid}-grid .tap-btn`)].find((x) => x.innerText.includes(text)); if (!b) throw new Error(`${grid} ${text}`); b.click(); };
      const run = (steps, rr) => { startNewPatient('quick'); state.triage = null; goTo('step4'); steps.forEach(([g, t]) => btn(g, t)); if (rr) flowVitals.rr = rr; goTo('step5');
        return [state.triage, document.querySelector('#triage-grid .selected')?.className.match(/triage-(\w+)/)?.[1], state.rapidWalking, flowVitals.avpu].join(); };
      const W = ['walking', 'הולך'];
      return { walks: run([W]), then: run([W, ['bp', 'לא נמוש']]), before: run([['avpu', 'P/U'], W]), rate: run([W], 36), bleeding: run([['bleeding', 'כן'], W]), bleedingAfter: run([W, ['bleeding', 'כן']]),
        corrected: run([W, ['walking', 'לא הולך']]), correctedLate: (() => { run([W]); goTo('step4'); btn('walking', 'לא הולך'); goTo('step5'); return state.triage; })(),
        chosen: (() => { run([['walking', 'לא הולך']]); document.querySelector('#triage-grid .triage-red').click(); goTo('step4'); btn(...W); goTo('step5'); return state.triage; })(),
        overImmediate: (() => { startNewPatient('quick'); state.triage = null; state.immediate = { walking: true }; goTo('step4');
          [['walking', 'לא הולך'], ['breathing', 'נושם'], ['avpu', 'AVPU = A'], ['bp', 'רדיאלי חזק']].forEach(([g, t]) => btn(g, t)); flowVitals.rr = 18; goTo('step5'); return state.triage; })(),
        kept: (() => { run([]); flowVitals.rr = 18; goTo('step4'); btn('avpu', 'AVPU = A'); flowVitals.rr = 18; btn(...W); return [flowVitals.rr, state.autoVitals.join('+')].join(); })(),
        apnoea: run([['breathing', 'לא נושם'], W]), rechecked: run([['avpu', 'P/U'], W, ['avpu', 'A'], W]) };
    });
    assert.deepEqual(rapid, { walks: 'green,green,true,A', then: 'red,red,,', before: 'red,red,,P', rate: 'red,red,,', bleeding: 'red,red,,', bleedingAfter: 'red,red,,', corrected: 'yellow,yellow,false,', correctedLate: 'yellow', chosen: 'red', overImmediate: 'yellow', kept: '18,bp_estimate', apnoea: 'red,red,,', rechecked: 'green,green,true,A' });

    // The immediate screen's findings reach the rapid form of the same casualty, until answered again there.
    const both = await page.evaluate(() => {
      const btn = (grid, text) => [...document.querySelectorAll(`#rapid-${grid}-grid .tap-btn`)].find((x) => x.innerText.includes(text)).click();
      const run = (im, steps) => { startNewPatient('quick'); state.triage = null; state.immediate = im; goTo('step4'); steps.forEach(([g, t]) => btn(g, t)); goTo('step5');
        return [state.triage, state.rapidWalking, /אדום/.test(document.getElementById('triage-suggestion-text').innerText)].join(); };
      const W = ['walking', 'הולך'];
      return { found: [{ bleeding: true }, { breathing: false }, { conscious: false }, { actions: { airway: true } }].map((im) => run(im, [W])), trapped: run({ trapStatus: 'trapped' }, [W]),
        answered: run({ conscious: false }, [['avpu', 'AVPU = A'], W]), implied: run({ breathing: false }, [['avpu', 'AVPU = A'], W]), breathes: run({ breathing: false }, [['breathing', 'נושם'], W]), stopped: run({ bleeding: true }, [['bleeding', 'לא'], W]) };
    });
    assert.deepEqual(both, { found: Array(4).fill('red,,true'), trapped: 'yellow,,false', answered: 'green,true,false', implied: 'red,,true', breathes: 'green,true,false', stopped: 'green,true,false' });

    // 4. The immediate screen.
    const immediate = await page.evaluate(() => {
      const run = (fields) => { startNewPatient('quick'); state.immediate = {};
        fields.forEach(([k, v]) => setImmediateField(null, k, v)); return [immediateTriageFromState(), state.immediate.walking ?? null, state.immediate.conscious ?? null].join(); };
      const W = ['walking', true];
      return { walks: run([W]), before: run([['conscious', false], W]), after: run([W, ['conscious', false]]), apnoea: run([['breathing', false], W]), bleeding: run([['bleeding', true], W]), trapped: run([['trapStatus', 'trapped'], W]),
        rechecked: run([['conscious', false], W, ['conscious', true], W]) };
    });
    assert.deepEqual(immediate, { walks: 'green,true,true', before: 'red,,false', after: 'red,false,false', apnoea: 'red,,', bleeding: 'red,,', trapped: 'red,,', rechecked: 'green,true,true' });

    // A long message is readable on a phone: inside the screen, on several lines.
    const box = await page.evaluate(() => { toast('נרשם ממצא אדום (הכרה לא תקינה) — ״הולך״ לא מסווג ירוק. בדוק שוב את הממצא.'); const r = document.body.lastElementChild.getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth]; });
    assert.deepEqual(box, [true, true]);
    assert.deepEqual(errors, []);
    console.log('Walking / green test passed.');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
