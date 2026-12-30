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
      return out;
    });
    assert.deepEqual(sweep, {
      walks: 'green,yes,A,false', found: 'red,,P,true', later: 'red,,P,false', pulse: 'red,,,true', rechecked: 'green,yes,A,false',
      remotePulse: 'red,,,true', remoteRate: 'red,,,true', remoteSat: 'red,,,true', fine: 'green,yes,A,false', mistap: 'red,,U,true',
      normal: 'yellow,no,A,false', black: 'true,red,false,', chosen: 'yellow',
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
    assert.equal(await check('green', { walking: 'yes' }, 'radial_weak'), 'red,yellow,false,better', 'walked before getting worse: green needs a new answer');

    // 3. The rapid form: walking and the finding in both orders, by its real buttons.
    const rapid = await page.evaluate(() => {
      const btn = (grid, text) => { const b = [...document.querySelectorAll(`#rapid-${grid}-grid .tap-btn`)].find((x) => x.innerText.includes(text)); if (!b) throw new Error(`${grid} ${text}`); b.click(); };
      const run = (steps, rr) => { startNewPatient('quick'); state.triage = null; goTo('step4'); steps.forEach(([g, t]) => btn(g, t)); if (rr) flowVitals.rr = rr; goTo('step5');
        return [state.triage, document.querySelector('#triage-grid .selected')?.className.match(/triage-(\w+)/)?.[1], state.rapidWalking, flowVitals.avpu].join(); };
      const W = ['walking', 'הולך'];
      return { walks: run([W]), then: run([W, ['bp', 'לא נמוש']]), before: run([['avpu', 'P/U'], W]), rate: run([W], 36), bleeding: run([['bleeding', 'כן'], W]).split(',')[2],
        apnoea: run([['breathing', 'לא נושם'], W]), rechecked: run([['avpu', 'P/U'], W, ['avpu', 'A'], W]) };
    });
    assert.deepEqual(rapid, { walks: 'green,green,true,A', then: 'red,red,,', before: 'red,red,,P', rate: 'red,red,,', bleeding: '', apnoea: 'red,red,,', rechecked: 'green,green,true,A' });

    // 4. The immediate screen.
    const immediate = await page.evaluate(() => {
      const run = (fields) => { startNewPatient('quick'); state.immediate = {};
        fields.forEach(([k, v]) => setImmediateField(null, k, v)); return [immediateTriageFromState(), state.immediate.walking ?? null, state.immediate.conscious ?? null].join(); };
      const W = ['walking', true];
      return { walks: run([W]), before: run([['conscious', false], W]), after: run([W, ['conscious', false]]), apnoea: run([['breathing', false], W]), bleeding: run([['bleeding', true], W]),
        rechecked: run([['conscious', false], W, ['conscious', true], W]) };
    });
    assert.deepEqual(immediate, { walks: 'green,true,true', before: 'red,,false', after: 'red,false,false', apnoea: 'red,,', bleeding: 'red,,', rechecked: 'green,true,true' });

    assert.deepEqual(errors, []);
    console.log('Walking / green test passed.');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e); process.exit(1); });
