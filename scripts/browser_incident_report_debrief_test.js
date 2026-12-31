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
// The same drill as stored since database/119: each casualty's own times. First vitals and the wait at the
// נאפ״ל in minutes, by row; P-07 has no vitals, P-11 is black.
const VITALS = [2, 4, 3, 9, 6.5, 3, null, 4, 5, 2.5, null, 14], WAIT = [12, 18, 20, 42, 38, 22, 15, 9, null, 20, null, 34];
const TIMED = JSON.parse(JSON.stringify(FULL));
TIMED.timeline = { basis: 'minutes_from_opening', rows: C.map((x, i) => ({ visual_id: x[0], registered_min: x[2] - 1, registered_source: 'phone', first_vitals_min: VITALS[i] === null ? null : x[2] - 1 + VITALS[i],
  evac_arrived_min: x[3] === null ? null : x[3] - WAIT[i], evac_place: x[3] === null ? null : 'evac_point', handed_over_min: x[3], tourniquets: i === 0 || i === 4 ? [{ applied_min: x[2], end_min: x[3], end: 'handover', minutes: x[3] - x[2] }] : [] })),
  tourniquet_times: { total: 2, with_time: 2, longest_minutes: 109, over_120_minutes: 0, still_on_at_close: 0, without_minutes: 0 } };
const change = (base, fn) => { const r = JSON.parse(JSON.stringify(base)); fn(r); return r; };
const copy = (fn) => change(FULL, fn), timed = (fn) => change(TIMED, fn);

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
        rows: [...el.querySelectorAll('.aar-tl-row:not(.aar-tl-axis)')].map((x) => x.innerText.replace(/\s+/g, ' ').trim()), html: el.innerHTML, legend: text('.aar-legend') };
    }, [report, role]);
    const has = (text, parts, what) => parts.forEach((p) => assert(text.includes(p), `${what} must show "${p}" (got ${text})`));

    // 1. A full report.
    let s = await show(FULL);
    has(s.counts, ['12 פצועים', 'אדום 4', 'צהוב 4', 'ירוק 3', 'שחור 1'], 'the counts line');
    has(s.tiles.handover, ['92', 'יעד 60', '▲ 9 מתוך 10 אחרי 60', 'P-05, 139', 'חריגה 79'], 'the handover tile');
    has(s.tiles['evac-point'], ['20.5', 'יעד 30', '▲ 3 מתוך 10 מעל 30', 'הארוכה 42', 'חריגה 12'], 'the evacuation point tile');
    has(s.tiles.tourniquet, ['108', 'גבול 120', 'הספירה נמשכת עד הסגירה גם אחרי מסירה'], 'the tourniquet tile of a report before 119');
    assert(!s.tiles.tourniquet.includes('✓'), `minutes that run past a handover earn no tick (got ${s.tiles.tourniquet})`);
    assert(!s.tiles.tourniquet.includes('יעד'), `120 minutes is a limit, not a target (got ${s.tiles.tourniquet})`);
    has(s.tiles.vitals, ['10 מתוך 12', 'כולל שחורים', 'לא נכלל בגרסה זו'], 'the vitals tile');
    assert(s.dots === 10, `one dot per handed-over casualty (got ${s.dots})`);
    assert(s.rows.length === 12 && s.rows[0].startsWith('P-05') && s.rows[11].startsWith('P-11'), `one row per casualty, reds first, black last (got ${s.rows.join(' | ')})`);
    has(s.rows[0], ['אדום', '124', '▲ 139 מתחילת האירוע'], 'the longest row');
    assert(!s.rows.find((r) => r.startsWith('P-01')).includes('▲'), 'a casualty handed over within 60 minutes has no mark');
    has(s.rows.join('|'), ['התפנה עצמאית', 'נפטר'], 'rows with no handover');
    has(s.points, ['9 מתוך 10', '3 המתינו בנאפ״ל', 'ל-2 פצועים לא תועדו מדדים'], 'the discussion points');
    has(s.hist, ['יעד 60', '46-60', '136-150'], 'the handover chart');
    has(s.all, ['מה עושים עכשיו', 'פירוט', 'צריכת ציוד', 'בעיות סנכרון', 'פצועים לפי יחידה'], 'the details');

    has(s.all, ['נקלט בשרת', 'קליטת הפצוע בשרת'], 'a report before 119 says its start is the time the server got the record');

    // 1b. The same drill with each casualty's own times (database/119).
    s = await show(TIMED);
    has(s.tiles['evac-point'], ['נקודה לכל פצוע', '▲ 3 מתוך 10 מעל 30', 'הארוכה 42'], 'the timed evacuation point tile');
    has(s.tiles.tourniquet, ['109', '✓ 2 מתוך 2 עד 120', 'P-05, עד המסירה'], 'the timed tourniquet tile');
    has(s.tiles.vitals, ['4 דק׳ חציון', 'יעד 5', '▲ 3 מתוך 10 אחרי 5', 'P-12, 14', 'ל-1 לא תועדו מדדים', 'שחורים ללא מדדים: 1'], 'the timed vitals tile');
    has(s.points, ['ל-1 פצועים לא תועדו מדדים (בלי שחורים)', 'ועוד 1', 'ל-3 המדידה הראשונה אחרי 5'], 'more than three points are counted, never dropped');
    const marks = await page.evaluate(() => ['reg', 'vit', 'arr', 'ho'].map((c) => document.querySelectorAll('.aar-tl-lane i.' + c).length).concat(document.querySelectorAll('.aar-tl-lane s').length));
    assert(JSON.stringify(marks) === '[12,10,10,10,2]', `every stored time has its mark (got ${marks})`);
    has(s.legend, ['רישום', 'מדדים ראשונים', 'הגעה לנאפ״ל', 'מסירה', 'חסם עורקים', '▲ מעל 60 דק׳ מתחילת האירוע'], 'the legend');
    assert(!s.all.includes('נקלט בשרת') && !s.all.includes('לפי השרת'), 'times from the phones carry no server note');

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
    s = await show(copy((r) => { r.golden_hour = { basis: 'earliest_start_to_handover', handed_over_within_60: 0, handed_over_after_60: 0, not_handed_over_past_60: 2, patient_rows: [] }; r.patients.handed_over = 0; r.evac_point = { arrived: 3, over_30_minutes: 0, median_minutes: 10, longest_minutes: 12, left_time_unknown: 1, waiting_at_close: 0 }; r.tourniquets = { total: 1, active_at_close: 1, max_minutes: null }; }));
    has(s.tiles.handover, ['לא תועדה מסירה', '▲ 2 לא נמסרו ועברו 60'], 'no handover yet');
    assert(s.tiles['evac-point'].includes('2 מתוך 3') && s.tiles['evac-point'].includes('1 ללא זמן המתנה שמיש') && !s.tiles['evac-point'].includes('✓'), `an unknown wait is not "in target" (got ${s.tiles['evac-point']})`);
    assert(s.tiles.tourniquet.includes('ללא שעת הנחה') && !s.tiles.tourniquet.includes('✓'), `a tourniquet with no time is not "under the limit" (got ${s.tiles.tourniquet})`);
    s = await show(copy((r) => { r.tourniquets = { total: 3, active_at_close: 1, max_minutes: 150, over_120_minutes: 1 }; r.golden_hour.not_handed_over_past_60 = 1; delete r.golden_hour.basis; }));
    assert(s.points.indexOf('נספרו מעל 120 דק׳ עד הסגירה') >= 0 && s.points.includes('האם הוסרו או נמסרו קודם') && s.points.indexOf('נספרו מעל 120') < s.points.indexOf('לא נמסרו ועברו 60') && s.points.includes('ועוד 2'), `the most urgent first, and an older report asks a neutral question (got ${s.points})`);
    assert(s.tiles.handover.startsWith('מפציעה עד מסירה') && s.rows[0].includes('מהפציעה'), `an older report keeps its "from injury" wording (got ${s.tiles.handover})`);

    // 4b. No tick and no "none" while something is open, unknown or of another kind (clinical review 2026-12-30).
    s = await show(timed((r) => { Object.assign(r.evac_point, { arrived: 4, left_with_time: 1, over_30_minutes: 1, median_minutes: 10, longest_minutes: 10, waiting_at_close: 3, longest_waiting_at_close_minutes: 95 }); }));
    has(s.tiles['evac-point'], ['95', 'עדיין ממתין בסגירה', '3 עוד המתינו בסגירה'], 'the longest wait includes someone still waiting');
    s = await show(timed((r) => { Object.assign(r.evac_point, { arrived: 2, over_30_minutes: 0, median_minutes: 10, longest_minutes: 10, waiting_at_close: 1, longest_waiting_at_close_minutes: 5 }); }));
    assert(!s.tiles['evac-point'].includes('✓'), `a wait that has not ended earns no tick (got ${s.tiles['evac-point']})`);
    s = await show(timed((r) => { r.evac_point = { arrived: 0, over_30_minutes: 0, waiting_at_close: 0, black_arrived: 1, ambulance_arrived: 2 }; }));
    assert(!s.tiles['evac-point'].includes('לא תועדה הגעה') && s.tiles['evac-point'].includes('שחורים 1 · לאמבולנס 2'), `other arrivals are named, not "none recorded" (got ${s.tiles['evac-point']})`);
    s = await show(timed((r) => { Object.assign(r.evac_point, { arrived: 1, over_30_minutes: 1, median_minutes: 30, longest_minutes: 30 }); r.timeline.rows = r.timeline.rows.slice(0, 1); }));
    assert(s.tiles['evac-point'].includes('מעט מעל 30'), `a rounded 30 next to "over 30" is explained (got ${s.tiles['evac-point']})`);
    s = await show(timed((r) => { Object.assign(r.golden_hour, { handed_over_within_60: 10, handed_over_after_60: 0, not_handed_over_past_60: 1 }); r.golden_hour.patient_rows.forEach((x) => { if (x.minutes_start_to_handover) x.minutes_start_to_handover = 40; }); }));
    assert(!s.tiles.handover.includes('✓') && s.tiles.handover.includes('10 מתוך 10 בתוך 60') && s.tiles.handover.includes('▲ 1 לא נמסרו'), `no tick beside an open casualty (got ${s.tiles.handover})`);
    s = await show(timed((r) => { r.golden_hour.patient_rows[0].start_source = 'registration'; r.golden_hour.patient_rows[4].start_source = 'registration'; r.golden_hour.patient_rows[1].minutes_start_to_handover = null; r.golden_hour.handed_over_after_60 = 8; }));
    has(s.tiles.handover, ['ל-2 הזמן הוא לפחות', '1 נמסרו ללא זמן שמיש'], 'lower limits and unusable times');
    has(s.rows.find((x) => x.startsWith('P-05')), ['▲ לפחות 139'], 'a lower limit on the row');
    s = await show(timed((r) => { r.golden_hour.patient_rows[0].minutes_start_to_handover = -5; }));
    has(s.tiles.handover, ['▲ 9 מתוך 9', '1 נמסרו ללא זמן שמיש'], 'a negative time is unusable, not "within 60"');
    s = await show(copy((r) => { delete r.golden_hour.basis; r.golden_hour.patient_rows[0].injury_time_source = 'estimated'; }));
    has(s.tiles.handover, ['ל-1 שעת הפציעה משוערת'], 'an estimated injury time');
    s = await show(timed((r) => { r.timeline.rows[4].tourniquets = [{ applied_min: 15, end_min: 135, end: 'close', minutes: 120.4 }]; Object.assign(r.timeline.tourniquet_times, { over_120_minutes: 1, still_on_at_close: 1, longest_minutes: 120.4 }); }));
    has(s.tiles.tourniquet, ['120.4', '▲ 1 מתוך 2 מעל 120', 'עדיין על הגפה בסגירה', '1 על הגפה בסגירת האירוע'], 'a tourniquet still on, just over the limit');
    has(s.points, ['1 חסמי עורקים מעל 120 דק׳ באחריותנו'], 'the tourniquet point');
    s = await show(timed((r) => { r.timeline.rows[4].tourniquets = [{ applied_min: null, end_min: null, end: 'unknown', minutes: null }]; Object.assign(r.timeline.tourniquet_times, { with_time: 1, without_minutes: 1 }); }));
    assert(!s.tiles.tourniquet.includes('✓') && s.tiles.tourniquet.includes('1 מתוך 2 עד 120') && s.tiles.tourniquet.includes('1 ללא זמן שמיש'), `an unknown tourniquet time earns no tick (got ${s.tiles.tourniquet})`);
    s = await show(timed((r) => { r.timeline.rows[0].registered_source = 'server'; r.timeline.rows[1].first_vitals_min = -4; r.timeline.rows[2].evac_place = 'ambulance'; r.patient_rows[8].status = 'stabilizing'; }));
    has(s.tiles.vitals, ['מתוך 8', '2 ללא זמן שמיש'], 'a server clock or a negative time is not a time to first vitals');
    has(s.rows.find((x) => x.startsWith('P-01')), ['רישום לפי השרת'], 'a registration time taken from the server');
    has(s.rows.find((x) => x.startsWith('P-03')), ['אמבולנס'], 'an arrival at an ambulance');
    has(s.rows.find((x) => x.startsWith('P-09')), ['ייצוב בטיפול'], 'a live status in Hebrew');
    s = await show(timed((r) => { r.timeline = null; }));
    has(s.all, ['חישוב הזמנים של כל פצוע נכשל', 'נקלט בשרת'], 'a failed timeline says so');
    s = await show(timed((r) => { r.incident.duration_minutes = 34000; }));
    assert(!/(^|\s)1440(\s|$)/.test(await page.evaluate(() => document.querySelector('.aar-tl-axis').innerText)), 'a drill closed days later keeps a readable time scale');
    // 4c. Second clinical review, same day.
    s = await show(timed((r) => { r.golden_hour = { basis: 'earliest_start_to_handover', handed_over_within_60: 1, handed_over_after_60: 0, not_handed_over_past_60: 0, median_minutes_injury_to_handover: 30, patient_rows: [{ visual_id: 'P-01', minutes_start_to_handover: 30, start_source: 'alert' }] };
      r.patients.handed_over = 1; r.patient_rows = r.patient_rows.slice(0, 3); r.timeline.rows = r.timeline.rows.slice(0, 3); r.patient_rows[1].status = 'treating'; r.patient_rows[2].status = 'treating'; }));
    assert(!s.tiles.handover.includes('✓') && s.tiles.handover.includes('2 לא נמסרו עד הסגירה') && s.points.includes('2 לא נמסרו עד הסגירה'), `people still open under 60 minutes are named, no tick (got ${s.tiles.handover} / ${s.points})`);
    s = await show(timed((r) => { r.timeline.rows.forEach((x) => { if (x.first_vitals_min !== null) x.first_vitals_min = x.registered_min; }); }));
    assert(!/[✓]|חציון/.test(s.tiles.vitals) && s.tiles.vitals.includes('10 נשמרו יחד עם הרישום: זמן המדידה לא ידוע'), `vitals saved with the registration are not "0 minutes" (got ${s.tiles.vitals})`);
    s = await show(timed((r) => { r.patients.with_vitals = 11; }));
    has(s.tiles.vitals, ['ל-1 לא תועדו מדדים, או שאין להם שעה שמישה'], 'vitals dropped for a wrong clock are not "not recorded"');
    s = await show(timed((r) => { r.golden_hour.patient_rows[0].minutes_start_to_handover = 60; r.golden_hour.handed_over_within_60 = 0; r.golden_hour.handed_over_after_60 = 10; }));
    has(s.rows.find((x) => x.startsWith('P-01')), ['▲ מעט מעל 60'], 'a rounded 60 that was over');
    s = await show(timed((r) => { r.timeline.tourniquet_times.longest_minutes = 120.4; r.timeline.tourniquet_times.over_120_minutes = 1; }));
    has(s.all, ['הארוך 120.4 דק׳'], 'the details box just over the limit');
    s = await show(copy((r) => { Object.assign(r.tourniquets, { max_minutes: 120, over_120_minutes: 1 }); }));
    has(s.tiles.tourniquet, ['מעט מעל 120'], 'an older report just over the limit');
    has(s.all, ['מקסימום מעט מעל 120'], 'the details box of an older report');
    s = await show(timed((r) => { r.golden_hour.patient_rows.forEach((x, i) => { x.minutes_start_to_handover = i < 2 ? 60 : null; }); Object.assign(r.golden_hour, { handed_over_within_60: 1, handed_over_after_60: 1 }); r.patients.handed_over = 2; }));
    assert(s.tiles.handover.includes('▲ 1 מתוך 2') && s.tiles.handover.includes('מעט מעל 60') && !s.rows.join().includes('▲ מעט'), `two rounded 60s, one over: the tile says so, no row is guessed (got ${s.tiles.handover})`);
    s = await show(timed((r) => { r.patient_rows[0].minutes_to_handover = null; r.patient_rows[1].status = 'treating'; r.golden_hour.not_handed_over_past_60 = 1; }));
    assert(s.tiles.handover.includes('עוד 1 לא נמסרו עד הסגירה') && !s.rows.join().includes('▲ לא נמסר'), `a handed-over record with no time does not hide an open casualty (got ${s.tiles.handover})`);
    s = await show(timed((r) => { [1, 2, 3].forEach((i, k) => { r.patient_rows[i].status = 'evacuating'; r.patient_rows[i].minutes_to_handover = null; Object.assign(r.timeline.rows[i], { handed_over_min: null, evac_arrived_min: [40, 75, 95][k] }); });
      Object.assign(r.evac_point, { waiting_at_close: 3, longest_waiting_at_close_minutes: 95, over_30_minutes: 5 }); r.golden_hour.not_handed_over_past_60 = 3; }));
    assert(await page.evaluate(() => document.querySelectorAll('[data-aar-tile="evac-point"] .aar-scale b').length) === 10, 'everyone still waiting has a dot too');
    has(s.tiles['evac-point'], ['חציון למי שנמסרו'], 'the median covers finished waits only');
    has(s.rows.find((x) => x.startsWith('P-02')), ['▲ לא נמסר, מעל 60'], 'an open casualty past 60 minutes is marked on its row');
    for (const width of [390, 1440]) { await page.setViewportSize({ width, height: 900 }); assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no sideways scroll at ${width}px with the times`); }

    // 5. The rescue chain sees no debrief page, and stored text is escaped.
    for (const role of ['rpc', 'rcc']) { s = await show(TIMED, role); assert(!s.story && !s.all.includes('P-05') && !s.all.includes('נקודות לדיון'), `${role} must not see the debrief page`); }
    s = await show(copy((r) => { r.patient_rows[0].visual_id = '<img src=x>'; r.golden_hour.patient_rows[4].visual_id = '<img src=x>'; }));
    assert(!s.html.includes('<img'), 'a stored number is shown as text, never as HTML');
    s = await show({ incident: {}, patients: { total: 0 }, patient_rows: [] });
    assert(s.all.includes('אין פצועים בדוח'), 'an empty report renders');

    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    console.log('index.html: stored report debrief page browser test passed');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
