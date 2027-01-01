// Real-browser test of the vital signs on the patient screen (owner 2026-12-28, V2.99.127):
// value + word, range bar for pulse and SpO₂, change since the current rise or fall began, an
// overdue value never green, nothing unmeasured shown as measured, child limits, and the trend
// graph (labels clear of the points, a check that skipped the pulse is not a pulse of 0).
// Run: npm install && node scripts/browser_patient_vitals_tiles_test.js
const assert = require('node:assert/strict');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';

// rows: [minutes ago, pulse, spo2, rr, avpu, bp]
async function show(page, rows, patch = {}) {
  return page.evaluate(([list, extra]) => {
    const n = Date.now(), m = 60000;
    const x = patients.find((q) => q.id === 'tour-r1');
    ['patientAge', 'patientAgeGroup', 'vitalsFrom', 'criticalVitals'].forEach((k) => delete x[k]);
    x.triage = 'red';
    x.vitalsHistory = list.map(([a, pulse, spo2, rr, avpu, bp_estimate]) => ({ t: n - a * m, pulse, spo2, rr, avpu, bp_estimate }));
    const l = x.vitalsHistory[x.vitalsHistory.length - 1];
    x.vitals = l ? { pulse: l.pulse, spo2: l.spo2, rr: l.rr, avpu: l.avpu, bp_estimate: l.bp_estimate } : { ...VITALS_NOT_ON_DEVICE };
    x.lastVitalsAt = l ? l.t : null;
    x.vitalsObserved = l ? observedFrom(x.vitals, l.t, 'manual') : {};
    x.deterioration = list.length > 1 ? C5Rules.detectDeterioration(x.vitalsHistory[list.length - 2], l, x) : [];
    Object.assign(x, extra);
    openPatient(x.id);
    closeAllOpenModals();
    const css = (v) => { const e = document.createElement('i'); e.style.color = v; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; };
    const names = Object.fromEntries(['red', 'yellow', 'green', 'muted', 'text'].map((c) => [css(`var(--${c})`), c]));
    const out = { flags: document.querySelector('.vital-flags')?.innerText || '' };
    document.querySelectorAll('.patient-hero .vital-tile').forEach((t) => {
      const q = (s) => t.querySelector(s);
      const bar = q('.vital-range');
      const at = (s) => { const e = bar && bar.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(), b = bar.getBoundingClientRect(); return Math.round((r.left + r.width / 2 - b.left) / b.width * 100); };
      out[t.dataset.vital] = {
        value: q('.vital-value').innerText, color: names[getComputedStyle(q('.vital-value')).color],
        word: q('.vital-word')?.innerText || '', trend: (q('.vital-trend')?.innerText || '').replace(/\s+/g, ' '),
        trendColor: q('.vital-trend span') ? names[getComputedStyle(q('.vital-trend span')).color] : '',
        kept: q('.vital-kept')?.innerText || '', size: parseFloat(getComputedStyle(q('.vital-value')).fontSize),
        now: at('[data-range-now]'), from: at('[data-range-from]'), framed: getComputedStyle(t).boxShadow !== 'none',
        fits: t.scrollWidth <= t.clientWidth + 1,
      };
    });
    return out;
  }, [rows, patch]);
}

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

    // A slow climb: no pulse alert (25 between two checks), but the change and its start are visible.
    let r = await show(page, [[26, 104, 97, 20, 'A', 'radial'], [16, 114, 95, 23, 'A', 'radial'], [6, 122, 93, 26, 'V', 'radial_weak']]);
    assert.deepEqual([r.pulse.value, r.pulse.word, r.pulse.color], ['122', 'גבוה', 'red']);
    assert.match(r.pulse.trend, /↑ \+18.*20 דק/);
    assert.equal(r.pulse.trendColor, 'text', 'a trend with no flag is not red');
    assert.deepEqual([r.pulse.now, r.pulse.from], [59, 46], 'marks at 122 and 104 on 40-180');
    assert.deepEqual([r.spo2.value, r.spo2.word, r.spo2.now, r.spo2.from], ['93%', 'נמוך', 65, 85]);
    assert.deepEqual([r.rr.value, r.rr.word, r.rr.color], ['26', '', 'text'], 'breathing inside the MSTART band: no colour, no word');
    assert.deepEqual([r.avpu.word, r.avpu.color, r.avpu.trend, r.avpu.trendColor, r.avpu.framed], ['מגיב לקול', 'red', 'היה A', 'red', true]);
    assert.match(r.flags, /הידרדרות.*AVPU/s);
    assert.equal(r.pulse.framed, false);
    for (const k of ['pulse', 'spo2', 'rr', 'avpu', 'bp_estimate']) assert(r[k].fits, `${k} fits a 360px phone`);
    assert.equal(await page.locator('#detail-body button:has-text("עדכן מדדים")').count(), 0);
    assert.equal(await page.locator('#detail-bottom-bar button:has-text("עדכן מדדים")').isVisible(), true);

    r = await show(page, [[20, 92, 98, 16, 'A', 'radial'], [1, 84, 99, 16, 'A', 'radial']]);
    assert.match(r.pulse.trend, /↓ −8/);
    assert.equal(r.pulse.from, null, 'marks that would overlap: only the current one');

    // The limits themselves: adult and child.
    for (const [pulse, word, color] of [[59, 'נמוך', 'yellow'], [60, 'תקין', 'green'], [100, 'תקין', 'green'], [101, 'גבוה', 'red']]) {
      r = await show(page, [[1, pulse, 98, 16, 'A', 'radial']]);
      assert.deepEqual([r.pulse.word, r.pulse.color, r.pulse.trend, r.pulse.from], [word, color, '', null], `adult pulse ${pulse}`);
    }
    for (const [pulse, word] of [[69, 'נמוך'], [70, 'תקין'], [140, 'תקין'], [141, 'גבוה']]) {
      r = await show(page, [[1, pulse, 98, 24, 'A', 'radial']], { patientAge: 5, patientAgeGroup: 'pediatric' });
      assert.equal(r.pulse.word, word, `child pulse ${pulse}`);
    }
    for (const [spo2, word] of [[93, 'נמוך'], [94, 'גבולי'], [96, 'גבולי'], [97, 'תקין']]) {
      assert.equal((await show(page, [[1, 80, spo2, 16, 'A', 'radial']])).spo2.word, word, `SpO2 ${spo2}`);
    }
    for (const [rr, word, age] of [[9, 'חריג'], [10, ''], [30, ''], [31, 'חריג'], [15, '', 5], [45, '', 5], [46, 'חריג', 5], [14, 'חריג', 5]]) {
      r = await show(page, [[1, 80, 98, rr, 'A', 'radial']], age ? { patientAge: age, patientAgeGroup: 'pediatric' } : {});
      assert.equal(r.rr.word, word, `breathing ${rr} age ${age || 'adult'}`);
    }
    r = await show(page, [[1, 80, 98, 0, 'U', 'carotid']]);
    assert.deepEqual([r.rr.color, r.avpu.color, r.bp_estimate.color], ['red', 'red', 'red']);
    assert.deepEqual([r.rr.value, r.rr.word, r.rr.size], ['0', 'לא נושם', 30], 'not breathing is as large as any rate and says so');

    r = await show(page, [], { vitals: { pulse: null, spo2: null, rr: null, rr_range: '>30' } });
    assert.deepEqual([r.rr.word, r.rr.color], ['חריג', 'red'], 'a range that triage reads as red is red');

    // Off the scale: the mark stays on the bar, the number is the real one.
    r = await show(page, [[1, 210, 72, 16, 'A', 'radial']]);
    assert.deepEqual([r.pulse.value, r.pulse.now, r.spo2.value, r.spo2.now], ['210', 100, '72%', 0]);

    // Overdue: a good value loses its green, a bad one keeps its red.
    r = await show(page, [[40, 90, 91, 16, 'A', 'radial'], [27, 88, 91, 16, 'A', 'radial']]);
    assert.deepEqual([r.pulse.word, r.pulse.color, r.avpu.word, r.bp_estimate.color], ['היה תקין', 'muted', 'היה ער', 'muted']);
    assert.match(r.bp_estimate.value, /^היה: /);
    assert.deepEqual([r.spo2.word, r.spo2.color, r.spo2.trend], ['נמוך', 'red', 'ללא שינוי']);
    // One vital kept from an old check while the timer is fresh.
    r = await show(page, [[27, 88, 98, 16, 'A', 'radial'], [1, null, 98, 16, 'A', 'radial']], { vitals: { pulse: 88, spo2: 98, rr: 16, avpu: 'A', bp_estimate: 'radial' }, vitalsObserved: { pulse: { at: Date.now() - 27 * 60000, src: 'manual' }, spo2: { at: Date.now(), src: 'manual' } } });
    assert.deepEqual([r.pulse.word, r.spo2.word], ['היה תקין', 'תקין']);
    assert.match(r.pulse.kept, /27 דק/);
    assert.equal(r.spo2.kept, '');
    r = await show(page, [[27, 122, 98, 16, 'A', 'radial'], [1, null, 98, 16, 'A', 'radial']], { vitals: { pulse: 122, spo2: 98, rr: 16, avpu: 'A', bp_estimate: 'radial' }, vitalsObserved: { pulse: { at: Date.now() - 27 * 60000, src: 'manual' } } });
    assert.deepEqual([r.pulse.word, r.pulse.color], ['גבוה', 'red'], 'a bad old value keeps its red');
    assert.match(r.pulse.kept, /27 דק/);

    // Saved through the real vitals sheet: a drop of 24% raises CRITICAL and is never "תקין".
    await show(page, [[10, 100, 98, 16, 'A', 'radial']]);
    await page.evaluate(async () => {
      openQuickVitals('tour-r1');
      counts.mpulse15 = 19; markCounted('mpulse15');
      modalTreatmentNeeded = false; await saveModalVitals(); closeAllOpenModals(); openPatient('tour-r1');
    });
    const c = await page.evaluate(() => { const t = document.querySelector('[data-vital=pulse]'); return { text: t.innerText, framed: getComputedStyle(t).boxShadow !== 'none', flags: document.querySelector('.vital-flags')?.innerText || '' }; });
    assert.match(c.text, /76/);
    assert.equal(/תקין/.test(c.text), false);
    assert.equal(c.framed, true);
    assert.match(c.flags, /CRITICAL.*100→76/);

    // An open screen: a good value turns old by itself, also while nobody touches the phone.
    await show(page, [[9, 88, 98, 16, 'A', 'radial']]);
    const aged = await page.evaluate(() => {
      const x = patients.find((q) => q.id === 'tour-r1'), back = 5 * 60000;
      x.lastVitalsAt -= back; Object.values(x.vitalsObserved).forEach((o) => { o.at -= back; });
      refreshActiveScreenData();
      return [document.querySelector('[data-vital=pulse] .vital-word').innerText, document.querySelector('.patient-hero-vitals-age').innerText];
    });
    assert.equal(aged[0], 'היה תקין');
    assert.match(aged[1], /באיחור/);

    // A deceased casualty's readings are never called good.
    r = await show(page, [[1, 80, 98, 16, 'A', 'radial']], { triage: 'black' });
    assert.deepEqual([r.pulse.word, r.pulse.color, r.avpu.word], ['', 'muted', '']);

    // Newer values from another phone are not marked by this phone's older flags; the line stays.
    r = await show(page, [[16, 90, 98, 16, 'A', 'radial'], [6, 120, 98, 16, 'A', 'radial']], { vitalsFrom: { at: Date.now(), role: 'paramedic' } });
    assert.equal(r.pulse.framed, false);
    assert.match(r.flags, /דופק/);

    // Nothing measured, a range, no oximeter.
    r = await show(page, []);
    for (const k of ['pulse', 'spo2', 'avpu', 'bp_estimate']) assert.deepEqual([r[k].value, r[k].word, r[k].color, r[k].trend, r[k].now], ['לא נמדד', '', 'muted', '', null], k);
    assert.equal(r.rr.color, 'muted');
    r = await show(page, [], { vitals: { pulse: null, pulse_range: '60-100', spo2: null, spo2_unavailable: true, rr: null } });
    assert.match(r.pulse.value, /60-100.*לא נספר/);
    assert.deepEqual([r.pulse.word, r.pulse.now, r.spo2.value], ['', null, 'אין מד סטורציה']);

    // Trend graph: labels clear of the points; a skipped pulse is neither 0 nor "null".
    await show(page, [[26, 104, 97, 20, 'A', 'radial'], [16, null, 95, 23, 'A', 'radial'], [6, 122, 93, 26, 'A', 'radial']]);
    const g = await page.evaluate(() => {
      const card = [...document.querySelectorAll('#detail-body .summary-card')].find((c) => c.innerText.startsWith('מגמת מדדים'));
      const svgs = [...card.querySelectorAll('svg')], hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      const overlaps = [];
      svgs.forEach((s, i) => { const labels = [...s.querySelectorAll('text')].map((e) => [e.textContent, e.getBoundingClientRect()]);
        const dots = [...s.querySelectorAll('circle')].map((e) => e.getBoundingClientRect());
        labels.forEach(([t, b], j) => { if (dots.some((d) => hit(d, b)) || labels.some(([, c], l) => l > j && hit(b, c))) overlaps.push(`${i}:${t}`); }); });
      return { overlaps, pulseDots: svgs[0].querySelectorAll('circle').length, pulseText: svgs[0].textContent, card: card.innerText };
    });
    assert.deepEqual(g.overlaps, []);
    assert.equal(g.pulseDots, 2);
    assert(!/null|NaN/.test(g.card), 'no raw null in the table');
    assert.deepEqual(errors, []);
    console.log('Patient vitals tiles test passed.');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.stack || e); process.exit(1); });
