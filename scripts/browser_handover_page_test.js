// Real-browser test of the secure handover link (V2.99.125): the link index.html makes opens handover.html,
// nothing is sent until the receiving crew taps the button, the casualty is shown once with Hebrew
// labels and as plain text, and every refusal says what to do. The function itself is faked here
// (scripts/test_handover_consume.js runs the real one).
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_handover_page_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const PIN = '135790';
function assert(condition, message) { if (!condition) throw new Error(message); }

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
    // 1. The sending phone makes the link.
    const app = await context.newPage();
    await app.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await app.goto('file://' + path.join(root, 'index.html'), { waitUntil: 'domcontentloaded' });
    await app.waitForSelector('#screen-pin-gate.active');
    await app.fill('#pin-gate-setup-new', PIN); await app.fill('#pin-gate-setup-confirm', PIN); await app.click('#pin-gate-setup-btn');
    await app.waitForTimeout(300);
    const made = await app.evaluate(async () => {
      patients.push({ id: 'h1', visualId: 'P001', triage: 'red', patientStatus: 'identified', siteId: 'SITE_A', vitals: {}, vitalsHistory: [], events: [], txHistory: [], mstart: {} });
      await generateQrHandover('h1');
      const ev = getOutbox().concat(state.localEvents || []).find((e) => e.type === 'PATIENT_HANDED_OVER');
      return { link: document.getElementById('handover-qr-link').dataset.link, ev: JSON.stringify(ev), hash: ev.payload_json.token_hash };
    });
    const link = new URL(made.link), token = new URLSearchParams(link.hash.slice(1));
    assert(link.pathname.endsWith('/handover.html') && !link.search, `the link opens the page, nothing in the query (got ${made.link})`);
    assert(token.get('h') === made.hash && token.get('s') && !made.ev.includes(token.get('s')), 'the hash matches the event and the secret is never in it');

    // 2. The receiving crew.
    const page = await context.newPage();
    const errors = []; page.on('pageerror', (e) => errors.push(String(e))); page.on('console', (m) => { if (m.type() === 'error' && /Content Security/.test(m.text())) errors.push(m.text()); });
    const calls = []; let answer = null;
    await page.route('**/functions/v1/handover-consume', (r) => {
      const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type' };
      if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors });
      calls.push(r.request().postDataJSON());
      return answer ? r.fulfill({ status: answer[0], headers: cors, contentType: 'application/json', body: JSON.stringify(answer[1]) }) : r.abort();
    });
    const open = async (hash) => { await page.goto('about:blank'); await page.goto('file://' + path.join(root, 'handover.html') + hash); };
    const text = () => page.evaluate(() => document.getElementById('card').innerText);
    const tap = async () => { await page.click('#go'); await page.waitForFunction(() => document.getElementById('go').hidden || !document.getElementById('go').disabled); };

    await open(link.hash);
    await page.waitForTimeout(300);
    assert(!calls.length, 'opening the link sends nothing');
    assert((await text()).includes('קיבלתי את הפצוע'), `asks first (got ${await text()})`);
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-ask.png` });
    await tap(); // no network
    assert((await text()).includes('לא התקבלה תשובה') && await page.locator('#go').isVisible(), `no answer: can try again (got ${await text()})`);
    answer = [404, { status: 'not_found' }]; await tap();
    assert((await text()).includes('טרם פעיל') && await page.locator('#go').isVisible(), `not synced yet: can try again (got ${await text()})`);
    const evil = '<img src=x onerror="window.__xss=1">';
    answer = [200, { status: 'consumed', consumed_at: '2026-12-28T10:05:00Z', visual_id: 'P001', triage: 'red', destination_facility: evil, receiving_unit_transport: null,
      mist: { mechanism: 'נפילה', injuries: evil, signs: 'דופק 90', treatment: 'none recorded', injury_time: '2026-12-28T09:30:00Z', injury_time_source: 'site_open' } }];
    await tap();
    const t = await text();
    assert(calls.length === 3 && calls.every((c) => c.h === token.get('h') && c.s === token.get('s')), `the token is sent as is (got ${JSON.stringify(calls)})`);
    assert(t.includes('P001 · אדום') && t.includes('12:05') && t.includes('המוקד נפתח 11:30') && t.includes('נפילה') && t.includes('לא תועד') && t.includes('פעם אחת'), `the casualty (got ${t})`);
    assert(t.includes(evil) && await page.evaluate(() => !window.__xss && !document.querySelector('#card img')), 'text from the phone stays text');
    assert(!(await page.locator('#go').isVisible()), 'nothing left to tap');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'fits a phone');
    if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}-patient.png` });
    for (const [code, body, want] of [[410, { status: 'already_consumed', consumed_at: '2026-12-28T10:05:00Z' }, 'כבר נמסר · 12:05'], [410, { status: 'expired' }, 'פג תוקף'], [403, { status: 'invalid' }, 'לא תקין']]) {
      await open(link.hash); answer = [code, body]; await tap();
      assert((await text()).includes(want) && !(await page.locator('#go').isVisible()), `${body.status} (got ${await text()})`);
    }
    // A second casualty's link in the same tab: the first one leaves the screen and the button takes the second.
    answer = [200, { status: 'consumed', consumed_at: '2026-12-28T10:05:00Z', visual_id: 'P001', triage: 'red', mist: null }];
    await open(link.hash); await tap();
    assert((await text()).includes('P001') && (await text()).includes('בעל פה'), 'no MIST: says to get it spoken');
    await Promise.all([page.waitForEvent('load'), page.evaluate(() => { location.hash = '#h=second&s=other'; })]);
    assert(!(await text()).includes('P001') && await page.locator('#go').isVisible(), `the first casualty is gone (got ${await text()})`);
    await tap();
    assert(calls.at(-1).h === 'second' && calls.at(-1).s === 'other', 'the button takes the second casualty');
    await open('#h=abc');
    assert((await text()).includes('לא תקין') && !(await page.locator('#go').isVisible()), 'a cut link says so');
    assert(!errors.length, `page errors: ${errors.join(' | ')}`);
    console.log('handover page browser test passed');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
