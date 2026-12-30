// Real-browser test of the debrief page of the stored closing report (owner 2026-12-30): four tiles with
// targets, one timeline row per casualty, discussion points and the handover chart, from the stored report
// only. A part an older report lacks says so (never 0 or a tick), rpc / rcc see none of it (database/105),
// it fits a phone, a laptop and a big screen, and a 12-casualty drill prints on two A4 landscape pages.
// Run: npm install && node scripts/browser_incident_report_debrief_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
function assert(condition, message) { if (!condition) throw new Error(message); }

// [number, triage, registered, handed over (both from the opening), start to handover, status]. Synthetic.
const C = [['P-01', 'red', 3, 43, 55], ['P-02', 'red', 5, 56, 71], ['P-03', 'yellow', 7, 69, 84], ['P-04', 'green', 8, 87, 102],
  ['P-05', 'red', 15, 124, 139], ['P-06', 'yellow', 11, 73, 88], ['P-07', 'green', 12, 97, 112], ['P-08', 'yellow', 18, 81, 96],
  ['P-09', 'green', 20, null, null, 'self_evacuated'], ['P-10', 'red', 23, 64, 79], ['P-11', 'black', 21, null, null, 'deceased'], ['P-12', 'yellow', 29, 106, 121]];
const FULL = {
  incident: { visual_id: 'INC-DEBRIEF', location_name: 'אתר בדיקה', opened_at: '2026-12-30T07:30:00Z', closed_at: '2026-12-30T09:45:00Z', duration_minutes: 135 },
  patients: { total: 12, by_triage: { green: 3, red: 4, black: 1, yellow: 4 }, by_status: { handed_over: 10, self_evacuated: 1, deceased: 1 }, handed_over: 10, with_vitals: 10 },
  golden_hour: { basis: 'earliest_start_to_handover', handed_over_within_60: 1, handed_over_after_60: 9, median_minutes_injury_to_handover: 92, not_handed_over_past_60: 0,
    patient_rows: C.map((x) => ({ visual_id: x[0], minutes_start_to_handover: x[4], start_source: 'alert' })) },
  evac_point: { arrived: 10, left_with_time: 10, median_minutes: 20.5, longest_minutes: 42, over_30_minutes: 3, waiting_at_close: 0, left_time_unknown: 0 },
  tourniquets: { total: 2, active_at_close: 0, max_minutes: 108, over_120_minutes: 0 },
  rescue: { total: 12, ever_trapped: 2, extracted: 2 },
  patient_rows: C.map((x) => ({ visual_id: x[0], triage: x[1], status: x[5] || 'handed_over', minutes_from_open: x[2], minutes_to_handover: x[3], tourniquets: 0 })),
};
const copy = (change) => { const r = JSON.parse(JSON.stringify(FULL)); change(r); return r; };

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.route(/^https?:/, (r) => r.abort());
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    const show = (report, role = 'pc') => page.evaluate(([rep, r]) => {
      currentUser = { id: 'stub', email: 'stub@test', role: r };
      _incidentReports = { reports: [{ version: 1, generated_at: '2026-12-30T09:45:00Z', report: rep }] }; _incidentReportVersion = null;
      goTo('incident-report'); renderIncidentReport();
      const el = document.getElementById('incident-report-body');
      const text = (q) => (el.querySelector(q)?.innerText || '').replace(/\s+/g, ' ').trim();
      return { all: el.innerText, story: !!document.getElementById('aar-story'), counts: text('#aar-counts'), points: text('#aar-points'), hist: text('#aar-handover-hist'),
        tiles: Object.fromEntries([...el.querySelectorAll('[data-aar-tile]')].map((t) => [t.dataset.aarTile, t.innerText.replace(/\s+/g, ' ').trim()])),
        dots: el.querySelectorAll('[data-aar-tile="handover"] .aar-scale b').length,
        rows: [...el.querySelectorAll('.aar-tl-row:not(.aar-tl-axis)')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()), html: el.innerHTML };
    }, [report, role]);
    const has = (text, parts, what) => parts.forEach((p) => assert(text.includes(p), `${what} must show "${p}" (got ${text})`));

    // 1. A full report.
    let s = await show(FULL);
    has(s.counts, ['12 פצועים', 'אדום 4', 'צהוב 4', 'ירוק 3', 'שחור 1'], 'the counts line');
    has(s.tiles.handover, ['92', 'יעד 60', '▲ 9 מתוך 10 אחרי 60', 'P-05, 139', 'חריגה 79'], 'the handover tile');
    has(s.tiles['evac-point'], ['20.5', 'יעד 30', '▲ 3 מתוך 10 מעל 30', 'הארוכה 42', 'חריגה 12'], 'the evacuation point tile');
    has(s.tiles.tourniquet, ['108', 'גבול 120', '✓'], 'the tourniquet tile');
    assert(!s.tiles.tourniquet.includes('יעד'), `120 minutes is a limit, not a target (got ${s.tiles.tourniquet})`);
    has(s.tiles.vitals, ['10 מתוך 12', 'אינו נשמר בדוח'], 'the vitals tile');
    assert(s.dots === 10, `one dot per handed-over casualty (got ${s.dots})`);
    assert(s.rows.length === 12 && s.rows[0].startsWith('P-05') && s.rows[11].startsWith('P-11'), `one row per casualty, reds first, black last (got ${s.rows.join(' | ')})`);
    has(s.rows[0], ['אדום', '124', '▲ 139 מתחילת האירוע'], 'the longest row');
    assert(!s.rows.find((r) => r.startsWith('P-01')).includes('▲'), 'a casualty handed over within 60 minutes has no mark');
    has(s.rows.join('|'), ['התפנה עצמאית', 'נפטר'], 'rows with no handover');
    has(s.points, ['9 מתוך 10', '3 המתינו בנאפ״ל', 'ל-2 פצועים לא תועדו מדדים'], 'the discussion points');
    has(s.hist, ['יעד 60', '46-60', '136-150'], 'the handover chart');
    has(s.all, ['מה עושים עכשיו', 'פירוט', 'צריכת ציוד', 'בעיות סנכרון', 'פצועים לפי יחידה'], 'the details');

    // 2. Printing: two A4 landscape pages, and the app's own bars stay off the paper.
    const pages = async () => ((await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    assert(await pages() === 2, `a 12-casualty drill must print on two pages (got ${await pages()})`);
    await page.emulateMedia({ media: 'print' });
    const printed = await page.evaluate(() => ({ bars: [...document.body.children].filter((e) => e.id !== 'screen-incident-report' && e.getClientRects().length).map((e) => e.id || e.className || e.tagName), header: document.querySelector('#screen-incident-report>.header').getClientRects().length, bg: getComputedStyle(document.body).backgroundColor }));
    assert(!printed.bars.length && !printed.header && printed.bg === 'rgb(255, 255, 255)', `only the report is printed, on white (got ${JSON.stringify(printed)})`);
    await page.emulateMedia({ media: 'screen' });

    // 3. No sideways overflow on a phone, a laptop or a big screen.
    for (const width of [390, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}px`);
      const out = await page.evaluate(() => { const b = document.getElementById('aar-timeline-panel').getBoundingClientRect(); return [...document.querySelectorAll('.aar-tl-lane span')].filter((e) => { const r = e.getBoundingClientRect(); return r.right > b.right || r.left < b.left; }).length; });
      assert(out === 0, `timeline labels stay inside the panel at ${width}px (${out} outside)`);
    }

    // 4. Missing parts say so: never a tick, a 0 or an invented number.
    s = await show(copy((r) => { delete r.golden_hour; delete r.evac_point; delete r.tourniquets; delete r.patients.with_vitals; }));
    for (const k of ['handover', 'evac-point', 'tourniquet', 'vitals']) assert(s.tiles[k].includes('לא נכלל בגרסה זו') && !/[✓▲]/.test(s.tiles[k]), `the ${k} tile must say the part is missing (got ${s.tiles[k]})`);
    assert(s.points.includes('נתון חסר אינו נבדק') && s.hist.includes('לא נכלל'), `no points or chart are made up (got ${s.points} / ${s.hist})`);
    s = await show(copy((r) => { r.golden_hour = { basis: 'earliest_start_to_handover', handed_over_within_60: 0, handed_over_after_60: 0, not_handed_over_past_60: 2, patient_rows: [] }; r.evac_point = { arrived: 3, over_30_minutes: 0, median_minutes: 10, longest_minutes: 12, left_time_unknown: 1, waiting_at_close: 0 }; r.tourniquets = { total: 1, active_at_close: 1, max_minutes: null }; }));
    has(s.tiles.handover, ['לא תועדה מסירה', '▲ 2 לא נמסרו ועברו 60'], 'no handover yet');
    assert(s.tiles['evac-point'].includes('2 מתוך 3') && s.tiles['evac-point'].includes('1 ללא שעת מסירה') && !s.tiles['evac-point'].includes('✓'), `an unknown wait is not "in target" (got ${s.tiles['evac-point']})`);
    assert(s.tiles.tourniquet.includes('ללא שעת הנחה') && !s.tiles.tourniquet.includes('✓'), `a tourniquet with no time is not "under the limit" (got ${s.tiles.tourniquet})`);
    s = await show(copy((r) => { r.tourniquets = { total: 3, active_at_close: 1, max_minutes: 150, over_120_minutes: 1 }; r.golden_hour.not_handed_over_past_60 = 1; delete r.golden_hour.basis; }));
    assert(s.points.indexOf('חסמי עורקים מעל 120') >= 0 && s.points.indexOf('חסמי עורקים מעל 120') < s.points.indexOf('לא נמסרו ועברו 60') && !s.points.includes('מדדים'), `three points, the most urgent first (got ${s.points})`);
    assert(s.tiles.handover.startsWith('מפציעה עד מסירה') && s.rows[0].includes('מהפציעה'), `an older report keeps its "from injury" wording (got ${s.tiles.handover})`);

    // 5. The rescue chain sees no debrief page, and stored text is escaped.
    for (const role of ['rpc', 'rcc']) { s = await show(FULL, role); assert(!s.story && !s.all.includes('P-05') && !s.all.includes('נקודות לדיון'), `${role} must not see the debrief page`); }
    s = await show(copy((r) => { r.patient_rows[0].visual_id = '<img src=x>'; r.golden_hour.patient_rows[4].visual_id = '<img src=x>'; }));
    assert(!s.html.includes('<img'), 'a stored number is shown as text, never as HTML');
    s = await show({ incident: {}, patients: { total: 0 }, patient_rows: [] });
    assert(s.all.includes('אין פצועים בדוח'), 'an empty report renders');

    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    console.log('index.html: stored report debrief page browser test passed');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
