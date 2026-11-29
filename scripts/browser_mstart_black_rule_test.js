// Real-browser test of the owner's 2026-11-28/29 MSTART black rule:
// 1. Sweep: breathing with no palpable pulse is red, never black; the warning says "אדום מיידי"
//    and the "אין דופק מורגש" button is styled red, not black.
// 2. Sweep: not breathing after the airway was opened is still black (unchanged).
// 3. Patient flow: a counted breathing rate of 0 with no recorded airway opening suggests red with
//    "פתח נתיב אוויר ובדוק שוב", and does not open the black confirmation by itself.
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
    return { color: p.mstart.color, warning, btnClass: noPulseBtn ? noPulseBtn.className : null };
  });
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

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    await sweepNoPulseWhileBreathing(browser);
    await sweepApneaAfterAirwayStaysBlack(browser);
    await flowRateZeroSuggestsRed(browser);
    console.log('browser_mstart_black_rule_test: passed - breathing + no pulse is red (sweep colour, warning, button), apnoea after airway stays black, rate 0 without airway suggests red and opens no black confirmation');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
