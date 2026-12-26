// Real-browser test of the zones the medics swept, on the rescue chain's screen (owner 2026-12-24,
// database/106): RPC/RCC see every zone a medic finished, with how many casualties were found
// (an empty zone too), trapped, the medic and the time; never the colours or tourniquets.
// 1. Demo: a medic finishes a sweep in two zones (one with casualties, one empty); the RCC's
//    incident view lists both, newest first, "לא נמצאו פצועים" for the empty one.
// 2. Server rows (get_rescue_zone_sweeps): shown as given, the latest sweep per zone with
//    "נסרק N פעמים"; a remote zone name with markup is shown as text, not run.
// 3. No rows: "אין אזורים שנסרקו עדיין".
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_rescue_zone_sweeps_test.js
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
  return { context, page, errors };
}

async function zones(browser) {
  const { context, page, errors } = await freshPage(browser);

  // 1. demo: two finished sweeps, then the RCC's incident view
  const demo = await page.evaluate(() => {
    activeRoleDashboard = 'medic'; applyFieldMode(true);
    siteData.name = 'מוקד תרגול';
    siteData.currentZone = 'אזור א';
    goTo('sweep');
    startSweepCasualtyMarker(); updateSweepField('walking', 'no'); updateSweepField('breathing', 'yes');
    startSweepCasualtyMarker(); updateSweepField('walking', 'yes');
    completeMstartSweep();
    siteData.currentZone = 'אזור ב';
    goTo('sweep');
    completeMstartSweep();
    const html = renderRescueZoneSweepsPanel(rescueZoneSweepRows());
    const box = document.createElement('div'); box.innerHTML = html;
    const rows = [...box.querySelectorAll('[data-rescue-zone-sweep]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim());
    return { rows, title: box.querySelector('.role-section-title')?.innerText };
  });
  assert(demo.rows.length === 2, `two zones listed (got ${JSON.stringify(demo)})`);
  assert(demo.rows[0].includes('אזור ב · לא נמצאו פצועים'), `the empty zone, newest first (got ${JSON.stringify(demo.rows)})`);
  assert(demo.rows[1].includes('אזור א · 2 פצועים'), `the zone with casualties and its count (got ${JSON.stringify(demo.rows)})`);
  assert(!demo.rows.join(' ').match(/אדום|צהוב|ירוק|חסם/), `no colours or tourniquets for the rescue chain (got ${JSON.stringify(demo.rows)})`);

  // the panel is on the RCC's incident view
  const onScreen = await page.evaluate(() => {
    activeRoleDashboard = 'rcc';
    rccDemoIncidentOpen = true;
    goTo('role-dashboard'); renderRoleDashboard('rcc');
    const rows = [...document.querySelectorAll('#screen-role-dashboard [data-rescue-zone-sweep], .screen.active [data-rescue-zone-sweep]')];
    const evac = [...document.querySelectorAll('.screen.active *')].find((el) => !el.children.length && el.textContent.includes('סדר פינוי — הפצועים באירוע'));
    return { n: rows.length, visible: rows.some((r) => r.checkVisibility()), evac: !!evac, above: !!evac && rows.every((r) => r.getBoundingClientRect().bottom <= evac.getBoundingClientRect().top) };
  });
  assert(onScreen.n >= 2 && onScreen.visible, `the zones are on the RCC incident view (got ${JSON.stringify(onScreen)})`);

  assert(onScreen.evac && onScreen.above, `the zones are above the evacuation order (owner 2026-12-25; got ${JSON.stringify(onScreen)})`);

  // singular wording, and only the 3 newest zones open
  const many = await page.evaluate(() => {
    const now = Date.now();
    const mk = (i, c, t) => ({ zone: `אזור ${i}`, medic_name: 'חובש', completed_at: new Date(now - i * 60000).toISOString(), casualty_count: c, trapped_count: t, sweeps_in_zone: 1 });
    const box = document.createElement('div'); document.body.appendChild(box);
    const read = (rows) => {
      box.innerHTML = renderRescueZoneSweepsPanel(rows);
      const all = [...box.querySelectorAll('[data-rescue-zone-sweep]')];
      return { titles: all.map((r) => r.querySelector('.role-row-title').textContent), folded: all.filter((r) => r.closest('[data-rescue-zones-more]')).length, more: box.querySelector('[data-rescue-zones-more] summary')?.textContent || '' };
    };
    const out = { five: read([mk(1, 1, 1), mk(2, 1, 0), mk(3, 0, 0), mk(4, 2, 1), mk(5, 3, 3)]), four: read([1, 2, 3, 4].map((i) => mk(i, 0, 0))), three: read([1, 2, 3].map((i) => mk(i, 0, 0))) };
    box.remove();
    return out;
  });
  assert(many.five.titles[0] === 'אזור 1 · פצוע אחד · אחד לכוד / לא נייד' && many.five.titles[1] === 'אזור 2 · פצוע אחד' && many.five.titles[3] === 'אזור 4 · 2 פצועים · אחד לכוד / לא נייד', `singular wording (got ${JSON.stringify(many.five)})`);
  assert(many.five.titles.length === 5 && many.five.folded === 2 && many.five.more === 'עוד 2 אזורים', `the 3 newest open, 2 folded, none lost (got ${JSON.stringify(many.five)})`);
  assert(many.four.more === 'עוד אזור אחד' && many.three.folded === 0 && !many.three.more, `one folded / nothing to fold (got ${JSON.stringify([many.four, many.three])})`);

  // 2. server rows, as get_rescue_zone_sweeps returns them
  const server = await page.evaluate(() => {
    const now = Date.now();
    const rows = [
      { site_id: 'SITE_A', zone: 'קומה 2', medic_name: 'חובש א', completed_at: new Date(now - 600000).toISOString(), casualty_count: 4, trapped_count: 2, sweeps_in_zone: 2 },
      { site_id: 'SITE_A', zone: '<img src=x onerror="window.__pwned=1">חדר מדרגות', medic_name: 'חובש ב', completed_at: new Date(now - 60000).toISOString(), casualty_count: 0, trapped_count: 0, sweeps_in_zone: 1 },
    ];
    const box = document.createElement('div'); box.innerHTML = renderRescueZoneSweepsPanel(rows); document.body.appendChild(box);
    const out = { rows: [...box.querySelectorAll('[data-rescue-zone-sweep]')].map((r) => r.innerText.replace(/\s+/g, ' ').trim()), img: !!box.querySelector('img'), pwned: !!window.__pwned };
    box.remove();
    return out;
  });
  assert(server.rows[0].includes('לא נמצאו פצועים') && server.rows[1].includes('קומה 2 · 4 פצועים · 2 לכודים / לא ניידים') && server.rows[1].includes('נסרק 2 פעמים'), `server rows: count, trapped, times swept (got ${JSON.stringify(server.rows)})`);
  assert(!server.img && !server.pwned, `a remote zone name is shown as text (got ${JSON.stringify(server)})`);

  // 3. nothing yet
  const empty = await page.evaluate(() => { const b = document.createElement('div'); b.innerHTML = renderRescueZoneSweepsPanel([]); return b.innerText; });
  assert(empty.includes('אין אזורים שנסרקו עדיין'), `empty state (got "${empty}")`);

  assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
  await context.close();
}

(async () => {
  const browser = await chromium.launch();
  try {
    await zones(browser);
    console.log('browser_rescue_zone_sweeps_test: passed - RCC sees every swept zone with its casualty count (empty zone "לא נמצאו פצועים"), trapped, times swept, newest first, above the evacuation order, 3 newest open and the rest folded, singular wording, no colours; remote text escaped; empty state');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error('browser_rescue_zone_sweeps_test: FAILED -', err.message);
  process.exit(1);
});
