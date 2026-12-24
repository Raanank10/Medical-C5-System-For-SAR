// Real-browser test of the MSTART sweep's actions (owner 2026-12-24):
// 1. With a card open there is one red "שמור ועבור לפצוע הבא באזור": one tap closes the card and
//    opens the next casualty in the same zone. No floating "+ פצוע | אותו אזור" button.
// 2. With no card open (start of the sweep, or back to it) the one add control is the in-page
//    "סמן פצוע באזור".
// 3. One finish button only, "סיימתי סריקת MSTART באזור הזה" in the bottom bar: none on the card,
//    in the zone bar, after black, or on the medic's home screen.
// 4. Finish asks first: cancel keeps the sweep open and sends nothing; confirm sends the summary
//    (MSTART_SWEEP_COMPLETED) and leaves. The question shows the counts, "לא נמצאו פצועים באזור"
//    for an empty zone, and names an open card with nothing marked.
// 5. Nothing overlaps at 390x844: the red button sits above the bottom bar.
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_sweep_actions_test.js
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function freshPage(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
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

// Visible buttons that finish the sweep, and visible buttons that add a casualty.
const COUNT = () => {
  const visible = (el) => el.checkVisibility() && el.getBoundingClientRect().height > 0;
  const btns = [...document.querySelectorAll('button')].filter(visible);
  const on = (re) => btns.filter((b) => re.test(b.getAttribute('onclick') || '')).length;
  return {
    finish: on(/completeMstartSweep|confirmFinishSweep|continueSweepAfterBlack\('finish'\)/),
    add: on(/startSweepCasualtyMarker|saveAndNextSweepCasualty|continueSweepAfterBlack\('next'\)/),
    floating: !!document.getElementById('same-zone-fab'),
  };
};

async function actions(browser) {
  const { context, page, errors } = await freshPage(browser);
  const sentSweeps = () => page.evaluate(() => getOutbox().filter((e) => e.type === 'MSTART_SWEEP_COMPLETED').length);

  // start of the sweep: no card
  const start = await page.evaluate((COUNT) => { siteData.name = 'מוקד תרגול'; siteData.currentZone = 'אזור א'; startMstartSweep(); return { screen: activeScreenId(), open: !!activeSweepPatient(), ...eval(`(${COUNT})`)() }; }, COUNT.toString());
  assert(start.screen === 'sweep' && !start.open, `test premise: the sweep starts with no card (got ${JSON.stringify(start)})`);
  assert(start.add === 1 && start.finish === 1 && !start.floating, `no card: one add, one finish, no floating button (got ${JSON.stringify(start)})`);

  // empty zone: finish says no casualties; cancel keeps the sweep and sends nothing
  await page.click('#sweep-finish-btn');
  const empty = await page.evaluate(() => ({ modal: !document.getElementById('finish-sweep-modal').classList.contains('hidden'), msg: document.getElementById('finish-sweep-message').innerText }));
  assert(empty.modal && empty.msg.includes('לא נמצאו פצועים באזור'), `an empty zone's finish says no casualties were found (got ${JSON.stringify(empty)})`);
  await page.click('#finish-sweep-modal .panic-cancel-btn');
  const afterCancel = await page.evaluate(() => ({ screen: activeScreenId(), modal: !document.getElementById('finish-sweep-modal').classList.contains('hidden') }));
  assert(afterCancel.screen === 'sweep' && !afterCancel.modal && (await sentSweeps()) === 0, `cancel keeps the sweep open and sends nothing (got ${JSON.stringify(afterCancel)})`);

  // add, mark, next: one tap moves on
  await page.click('#sweep-add-casualty-btn');
  const card = await page.evaluate((COUNT) => {
    updateSweepField('walking', 'no'); updateSweepField('breathing', 'yes'); updateSweepField('perfusion', 'radial_strong'); updateSweepField('avpu', 'A');
    const next = document.getElementById('sweep-next-btn');
    return { n: patients.length, text: next?.textContent.trim(), bg: next ? getComputedStyle(next).backgroundColor : '', red: getComputedStyle(document.documentElement).getPropertyValue('--red').trim(), ...eval(`(${COUNT})`)() };
  }, COUNT.toString());
  assert(card.n === 1 && card.text === 'שמור ועבור לפצוע הבא באזור', `the card's next button (got ${JSON.stringify(card)})`);
  assert(card.add === 1 && card.finish === 1 && !card.floating, `card open: one red next, one finish (got ${JSON.stringify(card)})`);
  const rgb = await page.evaluate((hex) => { const d = document.createElement('div'); d.style.color = hex; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return c; }, card.red);
  assert(card.bg === rgb, `the next button is red (got ${card.bg}, --red ${rgb})`);

  // nothing overlaps: scrolled to the end, the red button is above the bottom bar
  const boxes = await page.evaluate(() => {
    window.scrollTo(0, document.body.scrollHeight);
    const a = document.getElementById('sweep-next-btn').getBoundingClientRect();
    const b = document.querySelector('#screen-sweep .bottom-bar').getBoundingClientRect();
    return { nextBottom: a.bottom, barTop: b.top };
  });
  assert(boxes.nextBottom <= boxes.barTop + 1, `the red button must not sit under the bottom bar (got ${JSON.stringify(boxes)})`);

  const firstId = await page.evaluate(() => activeSweepPatient().id);
  await page.click('#sweep-next-btn');
  const second = await page.evaluate(() => ({ n: patients.length, open: activeSweepPatient()?.id, zone: activeSweepPatient()?.zone, firstZone: patients.find((p) => p.id !== activeSweepPatient()?.id)?.zone }));
  assert(second.n === 2 && second.open && second.open !== firstId && second.zone === second.firstZone, `one tap closes the card and opens the next casualty in the same zone (got ${JSON.stringify(second)})`);

  // finish with an open card that has nothing marked: named in the question
  await page.click('#sweep-finish-btn');
  const untouched = await page.evaluate(() => document.getElementById('finish-sweep-message').innerText);
  assert(untouched.includes('נפתח ולא סומן בו דבר') && untouched.includes('סומנו 2 פצועים'), `an open card with nothing marked is named, with the counts (got "${untouched}")`);
  await page.click('#finish-sweep-modal .panic-cancel-btn');

  // after black: the continuation carries the red next, no finish
  const black = await page.evaluate((COUNT) => {
    updateSweepField('walking', 'no'); updateSweepField('breathing', 'no'); recordSweepTreatment('airway'); setBreathingAfterAirway('no');
    confirmSuspectedNotSalvageable(); confirmPanicAction(); confirmPanicAction(); renderMstartSweep();
    return { cont: !!activeSweepPatient()?.mstart?.blackContinuationOpen, nextInCont: [...document.querySelectorAll('button')].some((b) => b.innerText.trim() === 'שמור ועבור לפצוע הבא באזור' && /continueSweepAfterBlack\('next'\)/.test(b.getAttribute('onclick') || '')), ...eval(`(${COUNT})`)() };
  }, COUNT.toString());
  assert(black.cont && black.nextInCont && black.finish === 1, `after black: red next in the continuation, still one finish (got ${JSON.stringify(black)})`);

  // confirm: sends the summary and leaves the sweep
  await page.click('#sweep-finish-btn');
  await page.click('#finish-sweep-confirm-btn');
  const done = await page.evaluate(() => ({ screen: activeScreenId(), status: siteData.sweepStatus }));
  assert(done.screen === 'role-dashboard' && done.status === 'completed' && (await sentSweeps()) === 1, `confirm finishes and sends one summary (got ${JSON.stringify(done)})`);

  // medic home: no finish button
  const home = await page.evaluate((COUNT) => { goTo('role-dashboard'); renderRoleDashboard('medic'); if (typeof updateZoneContextBar === 'function') updateZoneContextBar(); return eval(`(${COUNT})`)(); }, COUNT.toString());
  assert(home.finish === 0, `no finish button off the sweep screen (got ${JSON.stringify(home)})`);

  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await actions(browser);
    console.log('browser_sweep_actions_test: passed - one red save-and-next on the card, in-page add with no card, no floating button, one finish button (bottom bar) that asks first (counts, empty zone, untouched card), cancel sends nothing, confirm sends one summary, no finish after black or on the medic home, no overlap at 390x844');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('browser_sweep_actions_test: FAILED -', err.message);
  process.exit(1);
});
