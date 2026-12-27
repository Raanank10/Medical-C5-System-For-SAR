// Real-browser test for WP-46 (owner 2026-11-26): acting on a tourniquet another phone recorded.
//
// Owner decisions: every clinical role may act on another phone's tourniquet (a check any time,
// conversion to direct pressure within the role's limit, a typo-cancel, a limb correction); when
// another phone converts (or cancels) a tourniquet, the phone that recorded it alerts about it and
// then cancels every alarm that tourniquet caused.
//
// Recording phone (this page as phone A, the casualty is its own):
// - another phone's "bleeding continues" is followed (tourniquet ineffective, a notice, M reopens);
//   its "דימום נשלט" and a limb correction are followed too;
// - another phone's conversion: a notice that stays until "הבנתי", the tourniquet is converted, its
//   open alarm and snooze are cleared, it leaves the active list (no more time alerts), and stays an
//   M treatment; another phone's typo-cancel: a notice, the tourniquet is removed (removed_error);
// - this phone's own server events change nothing; a casualty with a change still in the outbox is
//   left alone.
// Other phone (this page as phone B, the casualty came from the server):
// - a server tourniquet carries serverLimb, so a check, a conversion and a typo-cancel are sent;
// - a conversion also sends march_tq (M keeps it everywhere), a typo-cancel march_tq_cancelled
//   (it leaves M everywhere).
//
// Naming and refusals (database/100-101 gates):
// - every release path (conversion and cancel, patient screen and sweep) names its tourniquet, also
//   with another one on the same limb, and only that one leaves; checks and limb fixes name it too;
// - a tourniquet with no kept id keeps the old by-limb rule;
// - a typo-cancel is refused by the phone past 10 minutes from the recording;
// - a release the server refused puts the sender's tourniquet back to active, with a notice, and is a
//   critical alert on the other phones.
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_remote_tourniquet_actions_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const file = path.join(root, 'index.html');
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  assert(fs.existsSync(file), 'missing file: index.html');
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('dialog', (d) => d.accept());
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login', { timeout: 5000 });

    // Phone A: its own red casualty with two tourniquets, both sent to the server.
    const setup = await page.evaluate(() => {
      activeRoleDashboard = 'medic';
      const p = { id: 'eeeeeeee-0000-4000-8000-0000000000a1', visualId: 'P-A1', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A',
        events: [], vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: [], marchReviews: [] };
      patients.push(p);
      const t1 = { id: 'TQ-001', limb: 'right_leg', limbLabel: 'רגל ימין', appliedAt: Date.now() - 50 * 60000, status: 'active', effectiveness: 'unknown', serverLimb: 'right_leg', timeAlertOpen: 'notice', timeAlertSnooze: { level: 'notice', until: Date.now() + 60000 } };
      const t2 = { id: 'TQ-002', limb: 'left_arm', limbLabel: 'יד שמאל', appliedAt: Date.now() - 20 * 60000, status: 'active', effectiveness: 'unknown', serverLimb: 'left_arm' };
      p.tourniquets.push(t1, t2);
      queueTourniquetAppliedEvent(p, t1, { source: 'sweep' });
      queueTourniquetAppliedEvent(p, t2, { source: 'sweep' });
      // Pushed: the outbox is empty for this casualty.
      getOutbox().forEach((e) => { e.synced = true; });
      const me = getDeviceId();
      TQ_EVENT_META.set('ev-a1', { device: me, leid: t1.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      TQ_EVENT_META.set('ev-a2', { device: me, leid: t2.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      MARCH_TQ_EVENT_KEYS.set('ev-a1', `${me}:${t1.appliedLocalEventId}`);
      MARCH_TQ_EVENT_KEYS.set('ev-a2', `${me}:${t2.appliedLocalEventId}`);
      return { id: p.id, me };
    });
    const row = (over) => ({ id: 'row-1', patient_id: setup.id, limb: 'right_leg', applied_at: new Date().toISOString(), is_active: true,
      tourniquet_status: 'applied', applied_event_id: 'ev-a1', released_event_id: null, released_at: null, last_reassessed_event_id: null, ...over });
    const state = () => page.evaluate((id) => {
      const p = patients.find((x) => x.id === id);
      const t = (tid) => p.tourniquets.find((x) => x.id === tid);
      return { t1: { ...t('TQ-001') }, t2: { ...t('TQ-002') }, active: activeTourniquets(p).map((x) => x.id), m: patientMarchReview(p).m,
        notices: [...document.querySelectorAll('#tq-remote-notice .tq-remote-notice-row')].map((r) => r.textContent) };
    }, setup.id);

    // 1. Phone B records "bleeding continues" on TQ-001.
    await page.evaluate((r) => {
      TQ_EVENT_META.set('ev-b-chk1', { device: 'phone-b', leid: 'local-b-1', role: 'paramedic', type: 'TOURNIQUET_REASSESSMENT' });
      applyOwnTourniquetUpdates([r], null);
    }, row({ tourniquet_status: 'bleeding_continues', last_reassessed_event_id: 'ev-b-chk1' }));
    let s = await state();
    assert(s.t1.effectiveness === 'bleeding_continues' && s.t1.status === 'ineffective' && s.t1.bleedEventKey === 'phone-b:local-b-1', `another phone's "bleeding continues" is followed, got ${JSON.stringify(s.t1)}`);
    assert(s.notices.length === 1 && s.notices[0].includes('דימום ממשיך') && s.notices[0].includes('טלפון אחר'), `a notice says so, got ${JSON.stringify(s.notices)}`);
    assert(s.m === 'treated', `M reopens, got ${s.m}`);

    // 2. Phone B: "דימום נשלט", and corrects the limb to the left leg.
    await page.evaluate((r) => {
      TQ_EVENT_META.set('ev-b-chk2', { device: 'phone-b', leid: 'local-b-2', role: 'paramedic', type: 'TOURNIQUET_REASSESSMENT' });
      applyOwnTourniquetUpdates([r], null);
    }, row({ tourniquet_status: 'effective', last_reassessed_event_id: 'ev-b-chk2', limb: 'left_leg' }));
    s = await state();
    assert(s.t1.effectiveness === 'effective' && s.t1.status === 'active' && !s.t1.bleedEventKey, `"דימום נשלט" from another phone is followed, got ${JSON.stringify(s.t1)}`);
    assert(s.t1.limb === 'left_leg' && s.t1.serverLimb === 'left_leg', `a limb correction from another phone is followed, got ${JSON.stringify(s.t1)}`);
    assert(s.notices.length === 1, `"דימום נשלט" is logged, not alerted, got ${s.notices.length}`);

    // 3. This phone's own check changes nothing.
    await page.evaluate((r) => {
      TQ_EVENT_META.set('ev-a-chk', { device: getDeviceId(), leid: 'local-a-9', role: 'medic', type: 'TOURNIQUET_REASSESSMENT' });
      applyOwnTourniquetUpdates([r], null);
    }, row({ tourniquet_status: 'bleeding_continues', last_reassessed_event_id: 'ev-a-chk', limb: 'left_leg' }));
    s = await state();
    assert(s.t1.effectiveness === 'effective', `this phone's own server event is not re-applied, got ${s.t1.effectiveness}`);

    // 4. A change still in the outbox: left alone.
    const pendingKept = await page.evaluate((r) => {
      const p = patients[patients.length - 1];
      getOutbox().push({ type: 'NOTE_ADDED', patient_id: p.id, synced: false, local_event_id: 'local-x', payload_json: {} });
      TQ_EVENT_META.set('ev-b-rel', { device: 'phone-b', leid: 'local-b-3', role: 'paramedic', type: 'TOURNIQUET_RELEASED', reason: 'converted_direct_pressure' });
      applyOwnTourniquetUpdates([r], null);
      const kept = p.tourniquets.find((x) => x.id === 'TQ-001').status;
      getOutbox().forEach((e) => { e.synced = true; });
      return kept;
    }, row({ is_active: false, released_event_id: 'ev-b-rel', released_at: new Date().toISOString(), limb: 'left_leg', last_reassessed_event_id: 'ev-a-chk' }));
    assert(pendingKept === 'active', `a casualty with an unsent change is left alone, got ${pendingKept}`);

    // 5. Phone B converts TQ-001 to direct pressure: alert, then every alarm of it cancelled.
    await page.evaluate((r) => applyOwnTourniquetUpdates([r], null),
      row({ is_active: false, released_event_id: 'ev-b-rel', released_at: new Date().toISOString(), limb: 'left_leg', last_reassessed_event_id: 'ev-a-chk' }));
    s = await state();
    assert(s.t1.status === 'converted' && s.t1.timeAlertOpen === null && s.t1.timeAlertSnooze === null && !s.active.includes('TQ-001'),
      `converted elsewhere: converted, alarms cleared, no longer active, got ${JSON.stringify({ t1: s.t1, active: s.active })}`);
    assert(s.notices[0].includes('הומר ללחץ ישיר בטלפון אחר') && s.notices[0].includes('כל ההתראות שלו בוטלו') && s.notices[0].includes('פראמדיק'),
      `the conversion is alerted with who did it, got ${JSON.stringify(s.notices)}`);
    assert(s.m === 'treated', `a converted tourniquet stays an M treatment, got ${s.m}`);
    const raised = await page.evaluate(() => { const p = patients[patients.length - 1]; const t = p.tourniquets.find((x) => x.id === 'TQ-001'); return C5Rules.tourniquetAlertToRaise ? activeTourniquets(p).includes(t) : false; });
    assert(!raised, 'the converted tourniquet raises no more time alerts');

    // 6. Phone B cancels TQ-002 as a typo.
    await page.evaluate((r) => {
      TQ_EVENT_META.set('ev-b-rel2', { device: 'phone-b', leid: 'local-b-4', role: 'medic', type: 'TOURNIQUET_RELEASED', reason: 'entry_cancelled' });
      applyOwnTourniquetUpdates([r], null);
    }, row({ id: 'row-2', limb: 'left_arm', applied_event_id: 'ev-a2', is_active: false, released_event_id: 'ev-b-rel2', released_at: new Date().toISOString() }));
    s = await state();
    assert(s.t2.status === 'removed_error' && s.active.length === 0, `a typo-cancel elsewhere removes it here, got ${JSON.stringify({ t2: s.t2, active: s.active })}`);
    assert(s.notices[0].includes('בוטל כטעות הקלדה') && s.notices[0].includes('כל ההתראות שלו בוטלו'), `the cancel is alerted, got ${JSON.stringify(s.notices)}`);
    // "הבנתי" dismisses each notice; the last one removes the box.
    await page.evaluate(() => { document.querySelectorAll('#tq-remote-notice button').forEach((b) => b.click()); });
    assert(!(await page.$('#tq-remote-notice')), '"הבנתי" dismisses the notices');

    // 7. Phone B (this page) acting on a server tourniquet: the actions are sent.
    const b = await page.evaluate(() => {
      currentUser = { id: 'user-paramedic', role: 'paramedic', email: 'paramedic@example.test' };
      const rows = [
        { id: 'srv-1', patient_id: 'eeeeeeee-0000-4000-8000-0000000000b1', limb: 'right_leg', applied_at: new Date(Date.now() - 30 * 60000).toISOString(), is_active: true, tourniquet_status: 'applied' },
        { id: 'srv-2', patient_id: 'eeeeeeee-0000-4000-8000-0000000000b1', limb: 'left_arm', applied_at: new Date(Date.now() - 5 * 60000).toISOString(), is_active: true, tourniquet_status: 'applied' },
      ];
      const meta = [{ id: 'srv-1', time_source: 'phone', applied_event_id: 'ev-x1' }, { id: 'srv-2', time_source: 'phone', applied_event_id: 'ev-x2' }];
      MARCH_TQ_EVENT_KEYS.set('ev-x1', 'phone-a:local-a-1');
      MARCH_TQ_EVENT_KEYS.set('ev-x2', 'phone-a:local-a-2');
      const p = { id: 'eeeeeeee-0000-4000-8000-0000000000b1', visualId: 'P-B1', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A', sourcedFromRemote: true,
        events: [], vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: serverTourniquetRecords(rows, 'eeeeeeee-0000-4000-8000-0000000000b1', meta) };
      patients.push(p);
      const [s1, s2] = p.tourniquets;
      const n = getOutbox().length;
      queueTourniquetReassessment(p, s1, 'effective');
      convertTourniquetToDirectPressure(p.id, s1.id);
      cancelLastTourniquetEntry(s2.id, p.id);
      const sent = getOutbox().slice(n);
      const rel = sent.filter((e) => e.type === 'TOURNIQUET_RELEASED').map((e) => `${e.payload_json.limb}:${e.payload_json.reason}`);
      const notes = sent.filter((e) => e.type === 'NOTE_ADDED').map((e) => e.payload_json);
      // On a third phone, M follows both notes.
      const c = { id: 'eeeeeeee-0000-4000-8000-0000000000c1', triage: 'red', patientStatus: 'observing', tourniquets: [],
        remoteMarchReviews: [{ at: 1, source: 'phone-a', review: {}, seen: {}, tq: ['tq:phone-a:local-a-1', 'tq:phone-a:local-a-2'], tqCancelled: [], id: 'c0' },
          ...notes.map((pl, i) => ({ at: 2 + i, source: 'phone-b', review: {}, seen: {}, tq: pl.march_tq || [], tqCancelled: pl.march_tq_cancelled || [], id: 'c' + (i + 1) }))] };
      const entries = patientMarchEntries(c).filter((e) => e.review.m === 'treated').map((e) => e.source);
      return { serverLimb: s1.serverLimb, check: sent.some((e) => e.type === 'TOURNIQUET_REASSESSMENT' && e.payload_json.limb === 'right_leg'), rel,
        tqNote: notes.some((pl) => (pl.march_tq || []).includes('tq:phone-a:local-a-1')), cancelNote: notes.some((pl) => (pl.march_tq_cancelled || []).includes('tq:phone-a:local-a-2')), entries };
    });
    assert(b.serverLimb === 'right_leg' && b.check, `a check on another phone's tourniquet is sent, got ${JSON.stringify(b)}`);
    assert(b.rel.includes('right_leg:converted_direct_pressure') && b.rel.includes('left_arm:entry_cancelled'), `conversion and typo-cancel are sent, got ${JSON.stringify(b.rel)}`);
    assert(b.tqNote && b.cancelNote, `march_tq / march_tq_cancelled are sent, got ${JSON.stringify(b)}`);
    assert(b.entries.includes('tq:phone-a:local-a-1') && !b.entries.includes('tq:phone-a:local-a-2'), `M keeps the converted one and drops the cancelled one, got ${JSON.stringify(b.entries)}`);

    // 8. Every release path names its tourniquet; two on one limb: only the named one goes.
    const n = await page.evaluate(() => {
      currentUser = null; activeRoleDashboard = 'medic';
      const mk = (id) => { const p = { id, visualId: 'P-N1', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A', phase: 'mstart_sweep', events: [],
        vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: [], marchReviews: [] }; patients.push(p); return p; };
      const p = mk('eeeeeeee-0000-4000-8000-0000000000d1');
      const add = (id, limb, minAgo) => { const m = tourniquetLimbMeta(limb); const t = { id, limb, limbLabel: m.label, appliedAt: Date.now() - minAgo * 60000, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
        p.tourniquets.push(t); queueTourniquetAppliedEvent(p, t, { source: 'sweep' }); return t; };
      const a = add('TQ-001', 'right_leg', 60), b = add('TQ-002', 'right_leg', 20), c = add('TQ-003', 'left_arm', 1), d = add('TQ-004', 'left_leg', 1);
      const start = getOutbox().length;
      const named = (e, t) => e && e.payload_json.tourniquet_applied_local_event_id === t.appliedLocalEventId && e.payload_json.tourniquet_applied_device_id === getDeviceId();
      const last = (type) => getOutbox().slice(start).filter((e) => e.type === type).pop();
      const out = {};
      convertTourniquetToDirectPressure(p.id, a.id);
      out.convert = named(last('TOURNIQUET_RELEASED'), a) && a.status === 'converted' && b.status === 'active';
      confirmCancelTourniquetEntry(p.id, c.id);
      out.cancelPatient = named(last('TOURNIQUET_RELEASED'), c) && c.status === 'removed_error';
      const activeSweep = activeSweepPatient; window.activeSweepPatient = () => p;
      cancelLastTourniquetEntry(d.id);
      window.activeSweepPatient = activeSweep;
      out.cancelSweep = named(last('TOURNIQUET_RELEASED'), d) && d.status === 'removed_error';
      queueTourniquetReassessment(p, b, 'effective');
      out.check = named(last('TOURNIQUET_REASSESSMENT'), b);
      setSweepTourniquetLimb('left_leg', b.id, p.id);
      out.limb = named(last('TOURNIQUET_LIMB_RECORDED'), b);
      out.releases = getOutbox().slice(start).filter((e) => e.type === 'TOURNIQUET_RELEASED').length;
      // Past 10 minutes from the recording: refused here, nothing sent, the button is off.
      b.recordedAt = Date.now() - 10 * 60000 - 1000;
      const before = getOutbox().length;
      cancelLastTourniquetEntry(b.id, p.id);
      out.late = b.status === 'active' && getOutbox().length === before && /data-tq-cancel="TQ-002" disabled/.test(patientTourniquetFixHtml(p));
      b.recordedAt = Date.now() - 9 * 60000;
      out.inTime = !/data-tq-cancel="TQ-002" disabled/.test(patientTourniquetFixHtml(p));
      // No kept id (recorded by an old version): by limb, and only when none is left on the limb.
      const q = mk('eeeeeeee-0000-4000-8000-0000000000d2');
      const old = (id) => ({ id, limb: 'right_arm', limbLabel: 'x', serverLimb: 'right_arm', appliedAt: Date.now() - 20 * 60000, timeSource: 'phone', status: 'active', effectiveness: 'unknown' });
      q.tourniquets.push(old('TQ-001'), old('TQ-002'));
      const s2 = getOutbox().length, rel = () => getOutbox().slice(s2).filter((e) => e.type === 'TOURNIQUET_RELEASED');
      queueTourniquetRelease(q, Object.assign(q.tourniquets[0], { status: 'converted' }), 'x', { reason: 'converted_direct_pressure' });
      const first = rel().length;
      queueTourniquetRelease(q, Object.assign(q.tourniquets[1], { status: 'converted' }), 'x', { reason: 'converted_direct_pressure' });
      out.legacy = first === 0 && rel().length === 1 && !('tourniquet_applied_local_event_id' in rel()[0].payload_json);
      return out;
    });
    for (const [k, v] of Object.entries(n)) assert(k === 'releases' ? v === 3 : v === true, `naming: ${k} failed, got ${JSON.stringify(n)}`);

    // 9. The server refused this phone's conversion: active again here, with a notice, once.
    const ref = await page.evaluate(() => {
      const p = patients.find((x) => x.id === 'eeeeeeee-0000-4000-8000-0000000000d1');
      const a = p.tourniquets.find((x) => x.id === 'TQ-001');
      getOutbox().forEach((e) => { e.synced = true; });
      TQ_EVENT_META.set('ev-n1', { device: getDeviceId(), leid: a.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      TQ_EVENT_META.set('ev-n-rel', { device: getDeviceId(), leid: 'local-n', role: 'medic', type: 'TOURNIQUET_RELEASED' });
      TQ_EVENT_META.set('ev-o-rel', { device: 'phone-b', leid: 'local-o', role: 'medic', type: 'TOURNIQUET_RELEASED' });
      const rows = [{ id: 'row-n', patient_id: p.id, limb: 'right_leg', is_active: true, tourniquet_status: 'applied', applied_event_id: 'ev-n1' }];
      const al = (ev) => ({ id: 'al-1', patient_id: p.id, alert_type: 'TOURNIQUET_RELEASE_REFUSED', severity: 'critical', payload_json: { source: 'server_projection', event_id: ev, tourniquet_id: 'row-n', limb: 'right_leg', refusal: 'TOURNIQUET_CONVERSION_PAST_LIMIT' } });
      applyRefusedTourniquetReleases([al('ev-o-rel')], rows, null);
      const other = a.status;
      a.effectiveness = 'effective'; answerConversionCheck(p.id, 'right_leg', 'bleeding_continues'); getOutbox().forEach((e) => { e.synced = true; });
      applyRefusedTourniquetReleases([al('ev-n-rel')], rows, null);
      applyRefusedTourniquetReleases([al('ev-n-rel')], rows, null);
      const notices = [...document.querySelectorAll('#tq-remote-notice .tq-remote-notice-row')].map((r) => r.textContent);
      const cmd = serverWatchdogAlertObjects([p], Date.now(), [al('ev-n-rel')]);
      const spoof = isServerAlertRow({ ...al('x'), payload_json: { source: 'server_watchdog' } });
      return { other, status: a.status, active: activeTourniquets(p).includes(a), notices, cmd, spoof };
    });
    assert(ref.other === 'converted' && ref.status === 'ineffective' && ref.active, `a refused release goes back to active, with the "no" answered meanwhile, got ${JSON.stringify(ref)}`);
    assert(ref.notices.length === 1 && ref.notices[0].includes('השרת לא אישר') && ref.notices[0].includes('עבר זמן ההמרה'), `one notice with the reason, got ${JSON.stringify(ref.notices)}`);
    assert(ref.cmd.length === 1 && ref.cmd[0].severity === 'critical' && ref.cmd[0].audience.includes('pc') && ref.cmd[0].audience.includes('cc') && ref.cmd[0].detail.includes('החסם עדיין פעיל') && !ref.spoof,
      `the refusal is a critical alert for command, got ${JSON.stringify(ref.cmd)}`);

    // 10. Review findings (2026-12-24): late checks, unknown event ids, bleeding state, notices, refusals
    // of a release made on another phone's tourniquet.
    const rv = await page.evaluate(() => {
      const me = getDeviceId(), M = 60000, now = Date.now(), out = {};
      const base = (id, extra) => ({ id, visualId: 'P-RV', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A', events: [], vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: [], marchReviews: [], ...extra });
      const nNotices = () => document.querySelectorAll('#tq-remote-notice .tq-remote-notice-row').length;
      const p = base('eeeeeeee-0000-4000-8000-0000000000e1'); patients.push(p);
      const t = { id: 'TQ-001', limb: 'right_leg', limbLabel: 'x', appliedAt: now - 40 * M, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
      p.tourniquets.push(t); queueTourniquetAppliedEvent(p, t); getOutbox().forEach((e) => { e.synced = true; });
      TQ_EVENT_META.set('rv-app', { device: me, leid: t.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      const pull = (status, ev, extra) => applyOwnTourniquetUpdates([{ id: 'rv-row', patient_id: p.id, limb: 'right_leg', is_active: true, tourniquet_status: status, applied_event_id: 'rv-app', last_reassessed_event_id: ev, ...extra }], null);
      const chk = (id, at) => TQ_EVENT_META.set(id, { device: 'phone-b', leid: id, role: 'medic', type: 'TOURNIQUET_REASSESSMENT', at });
      // The check's event is not read yet: not marked as seen, taken on the next pull.
      pull('bleeding_continues', 'rv-c1'); const early = t.effectiveness;
      chk('rv-c1', now - 10 * M); pull('bleeding_continues', 'rv-c1');
      out.lateEvent = early === 'unknown' && t.effectiveness === 'bleeding_continues' && p.activeBleeding === true;
      // A newer "controlled" from the other phone closes the bleeding state here too.
      chk('rv-c2', now - 8 * M); pull('effective', 'rv-c2');
      out.controlled = t.effectiveness === 'effective' && p.activeBleeding === false && p.hemorrhageControl.status === 'controlled';
      // This phone's own newer "bleeding continues" is not replaced by an older "controlled" pushed late.
      t.effectiveness = 'bleeding_continues'; t.status = 'ineffective'; t.effectivenessUpdatedAt = now;
      chk('rv-c3', now - 1 * M); pull('effective', 'rv-c3');
      out.oldControlled = t.effectiveness === 'bleeding_continues';
      // An older "bleeding continues" within 5 minutes of clock difference still counts; past it, not.
      t.effectiveness = 'effective'; t.status = 'active'; t.effectivenessUpdatedAt = now;
      chk('rv-c4', now - 6 * M); pull('bleeding_continues', 'rv-c4'); const tooOld = t.effectiveness;
      chk('rv-c5', now - 4 * M); pull('bleeding_continues', 'rv-c5');
      out.bleedingSafe = tooOld === 'effective' && t.effectiveness === 'bleeding_continues';
      // A limb fixed here a moment ago is not undone by a read that started before it.
      t.limb = 'left_leg'; t.serverLimb = 'left_leg'; t.limbSetAt = Date.now(); pull('bleeding_continues', 'rv-c5');
      const held = t.serverLimb; t.limbSetAt = Date.now() - 2 * M; pull('bleeding_continues', 'rv-c5');
      out.limb = held === 'left_leg' && t.serverLimb === 'right_leg';

      // This phone's tourniquet on a casualty another phone opened: converted elsewhere, one notice.
      const q = base('eeeeeeee-0000-4000-8000-0000000000e2', { sourcedFromRemote: true }); patients.push(q);
      TQ_EVENT_META.set('rv-app2', { device: me, leid: 'l2', role: 'medic', type: 'TOURNIQUET_APPLIED' });
      TQ_EVENT_META.set('rv-rel2', { device: 'phone-c', leid: 'l3', role: 'paramedic', type: 'TOURNIQUET_RELEASED', reason: 'converted_direct_pressure' });
      const row2 = { id: 'rv-row2', patient_id: q.id, limb: 'left_arm', applied_event_id: 'rv-app2', is_active: true };
      const n0 = nNotices(); applyOwnTourniquetUpdates([row2], null); const n1 = nNotices();
      const gone = { ...row2, is_active: false, released_event_id: 'rv-rel2' };
      applyOwnTourniquetUpdates([gone], null); applyOwnTourniquetUpdates([gone], null);
      out.noticeOnce = n1 === n0 && nNotices() === n0 + 1;

      // Released here, still active on the server (refused): active again on a casualty from another phone.
      const srv = [{ id: 'rv-row3', patient_id: q.id, limb: 'right_arm', applied_at: new Date(now - 30 * M).toISOString(), is_active: true, tourniquet_status: 'applied' }];
      const site = Object.keys(INCIDENT_ID_TO_SITE).find((k) => INCIDENT_ID_TO_SITE[k] === 'SITE_A') || 'x';
      applyServerTourniquets(srv, site); q.tourniquets[0].status = 'converted'; const off = activeTourniquets(q).length;
      applyServerTourniquets(srv, site);
      out.refusedRemote = off === 0 && activeTourniquets(q).length === 1;

      // A cancel the server refused, then a real conversion: an M treatment again.
      const m = (list) => [...marchCancelledTourniquets(list)].join();
      out.march = m([{ at: 1, tq: ['k'] }, { at: 2, tqCancelled: ['k'] }]) === 'k' && m([{ at: 2, tqCancelled: ['k'] }, { at: 3, tq: ['k'] }]) === '';

      // The question stayed open past the limit: not converted.
      const w = base('eeeeeeee-0000-4000-8000-0000000000e3'); patients.push(w); activeRoleDashboard = 'medic';
      const tw = { id: 'TQ-001', limb: 'right_leg', limbLabel: 'x', appliedAt: Date.now() - 119 * M, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
      w.tourniquets.push(tw); const ask = window.confirm; window.confirm = () => { tw.appliedAt -= 2 * M; return true; };
      convertTourniquetToDirectPressure(w.id, tw.id); window.confirm = ask;
      out.confirmOpen = tw.status === 'active';
      return out;
    });
    for (const [k, v] of Object.entries(rv)) assert(v === true, `review: ${k} failed, got ${JSON.stringify(rv)}`);

    // 11. Owner 2026-12-27: another phone's "דימום נשלט" that did not see this phone's "bleeding
    // continues" is a conflict and clears nothing (here: checks from an older version, which do not say
    // what they saw). Checks that did see it: browser_two_phone_bleeding_test.js.
    const cf = await page.evaluate(() => {
      const me = getDeviceId(), M = 60000, now = Date.now(), out = {};
      currentUser = null; activeRoleDashboard = 'medic';
      const site = Object.keys(INCIDENT_ID_TO_SITE).find((k) => INCIDENT_ID_TO_SITE[k] === 'SITE_A') || 'x';
      const base = (id, extra) => ({ id, visualId: 'P-CF', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A', events: [], vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: [], marchReviews: [], ...extra });
      const pushed = () => getOutbox().forEach((e) => { e.synced = true; });
      const notices = () => [...document.querySelectorAll('#tq-remote-notice .tq-remote-notice-row')].map((r) => r.textContent).filter((x) => x.includes('סתירה'));
      const chk = (id, at, device = 'phone-b') => TQ_EVENT_META.set(id, { device, leid: id, role: 'paramedic', type: 'TOURNIQUET_REASSESSMENT', at });
      const bleeds = (t) => t.effectiveness === 'bleeding_continues' && t.status === 'ineffective';
      const sweep = activeSweepPatient;
      const markHere = (p, t, eff) => { window.activeSweepPatient = () => p; markSweepTourniquetEffectiveness(t.id, eff); window.activeSweepPatient = sweep; pushed(); };

      // The casualty is this phone's own.
      const p = base('eeeeeeee-0000-4000-8000-0000000000f1'); patients.push(p);
      const t = { id: 'TQ-001', limb: 'right_leg', limbLabel: 'רגל ימין', appliedAt: now - 40 * M, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
      p.tourniquets.push(t); queueTourniquetAppliedEvent(p, t); pushed();
      TQ_EVENT_META.set('cf-app', { device: me, leid: t.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      const pull = (status, ev) => applyOwnTourniquetUpdates([{ id: 'cf-row', patient_id: p.id, limb: 'right_leg', is_active: true, tourniquet_status: status, applied_event_id: 'cf-app', last_reassessed_event_id: ev }], null);
      markHere(p, t, 'bleeding_continues');
      const n0 = notices().length;
      chk('cf-1', Date.now() + 2 * M); pull('effective', 'cf-1');
      out.newerControlledKept = bleeds(t) && p.activeBleeding === true && patientMarchReview(p).m === 'treated';
      out.conflictNotice = notices().length === n0 + 1 && notices()[0].includes('P-CF');
      pull('effective', 'cf-1');
      out.noticeOnce = notices().length === n0 + 1;
      out.cardShowsConflict = /data-tq-conflict="TQ-001"/.test(patientTourniquetFixHtml(p)) && /data-tq-conflict="TQ-001"/.test(renderSweepTourniquetCard(t));
      // An older check that arrives late (the owner's example) is a conflict too.
      chk('cf-2', now - 30 * M, 'phone-c'); pull('effective', 'cf-2');
      out.olderControlledKept = bleeds(t) && notices().length === n0 + 2;
      // The other phone says bleeding, then controlled: this phone's own record still stands.
      chk('cf-3', Date.now() + 3 * M); pull('bleeding_continues', 'cf-3');
      out.agreementClearsConflict = bleeds(t) && !t.checkConflict;
      chk('cf-4', Date.now() + 4 * M); pull('effective', 'cf-4');
      out.keptAfterOtherBleeding = bleeds(t) && !!t.checkConflict;
      // Survives a reload.
      const again = JSON.parse(JSON.stringify(t));
      out.persists = !!again.checkConflict && isBleedingTourniquet(again);
      // A check by a medic who sees it closes it, and it is sent.
      const s0 = getOutbox().length;
      recheckTourniquet(p.id, t.id, 'effective');
      const sent = getOutbox().slice(s0).filter((e) => e.type === 'TOURNIQUET_REASSESSMENT');
      out.recheckHere = t.effectiveness === 'effective' && t.status === 'active' && !t.checkConflict && p.activeBleeding === false && sent.length === 1 && sent[0].payload_json.tourniquet_status === 'effective';
      out.conflictGone = !/data-tq-conflict/.test(patientTourniquetFixHtml(p));
      pushed();
      // "Bleeding continues" recorded by the other phone only: its "controlled" is followed as before.
      chk('cf-5', Date.now() + 5 * M); pull('bleeding_continues', 'cf-5'); const theirs = bleeds(t);
      chk('cf-6', Date.now() + 6 * M); pull('effective', 'cf-6');
      out.theirsFollowed = theirs && t.effectiveness === 'effective' && !t.checkConflict;

      // The casualty came from another phone; the "bleeding continues" was recorded here.
      const q = base('eeeeeeee-0000-4000-8000-0000000000f2', { visualId: 'P-CR', sourcedFromRemote: true }); patients.push(q);
      const row = (status) => [{ id: 'cf-r2', patient_id: q.id, limb: 'left_arm', applied_at: new Date(now - 30 * M).toISOString(), is_active: true, tourniquet_status: status }];
      const meta = (ev) => [{ id: 'cf-r2', time_source: 'phone', applied_event_id: 'cf-app2', last_reassessed_event_id: ev }];
      applyServerTourniquets(row('applied'), site, meta(null));
      markHere(q, q.tourniquets[0], 'bleeding_continues');
      const n1 = notices().length;
      applyServerTourniquets(row('effective'), site, meta('cf-7'));
      const unknownYet = bleeds(q.tourniquets[0]) && notices().length === n1;
      chk('cf-7', Date.now() + 2 * M); applyServerTourniquets(row('effective'), site, meta('cf-7'));
      applyServerTourniquets(row('effective'), site, meta('cf-7'));
      out.remoteCasualtyKept = unknownYet && bleeds(q.tourniquets[0]) && !!q.tourniquets[0].checkConflict && notices().length === n1 + 1;
      recheckTourniquet(q.id, q.tourniquets[0].id, 'effective'); pushed();
      chk('cf-8', Date.now(), me); applyServerTourniquets(row('effective'), site, meta('cf-8'));
      out.remoteRecheck = q.tourniquets[0].effectiveness === 'effective' && !q.tourniquets[0].checkConflict;
      // Converted elsewhere: the row is gone, nothing is kept alive.
      markHere(q, q.tourniquets[0], 'bleeding_continues');
      applyServerTourniquets([], site, []);
      out.remoteReleased = activeTourniquets(q).length === 0;

      // This phone added the tourniquet to another phone's casualty: kept under its local id at first.
      const w = base('eeeeeeee-0000-4000-8000-0000000000f3', { visualId: 'P-CW', sourcedFromRemote: true }); patients.push(w);
      const tw = { id: 'TQ-001', limb: 'right_arm', limbLabel: 'x', appliedAt: now - 10 * M, timeSource: 'phone', status: 'active', effectiveness: 'unknown' };
      w.tourniquets.push(tw); queueTourniquetAppliedEvent(w, tw); markHere(w, tw, 'bleeding_continues'); const key = tw.bleedEventKey;
      TQ_EVENT_META.set('cf-app3', { device: me, leid: tw.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      const row3 = (status, x) => [{ id: 'cf-r3', patient_id: w.id, limb: 'right_arm', applied_at: new Date(now - 10 * M).toISOString(), is_active: true, tourniquet_status: status, ...x }];
      const meta3 = (ev, src = 'unknown') => [{ id: 'cf-r3', time_source: src, applied_event_id: 'cf-app3', last_reassessed_event_id: ev }];
      const cur = () => w.tourniquets[0];
      chk('cf-10', Date.now() + M); applyServerTourniquets(row3('effective'), site, meta3('cf-10'));
      out.addedHereKept = cur().source === 'server' && bleeds(cur()) && !!cur().checkConflict && marchBleedKey(cur()) === `bleed:${key}`;
      applyServerTourniquets(row3('effective'), site, null);
      out.sideQueryFailed = bleeds(cur()) && cur().timeUnknown === true && cur().appliedEventId === 'cf-app3' && !!cur().checkConflict;
      // No local record left (incident re-entry): the server's bleeding check is still this phone's.
      w.tourniquets = []; w.tourniquet = null; w.bleedChecks = [];
      TQ_EVENT_META.set('cf-11', { device: me, leid: 'mine-11', role: 'medic', type: 'TOURNIQUET_REASSESSMENT', at: now });
      applyServerTourniquets(row3('bleeding_continues'), site, meta3('cf-11'));
      chk('cf-12', Date.now() + M); applyServerTourniquets(row3('effective'), site, meta3('cf-12'));
      out.reentryKept = bleeds(cur()) && marchBleedKey(cur()) === 'bleed:mine-11'.replace('mine-11', `${me}:mine-11`);
      // Rows read before a check made here and already pushed change nothing.
      const readAt = Date.now() - 5; recheckTourniquet(w.id, cur().id, 'effective'); pushed();
      applyServerTourniquets(row3('bleeding_continues'), site, meta3('cf-11'), readAt);
      out.staleRead = cur().effectiveness === 'effective';

      // Two tourniquets: one holding does not clear the casualty while the other bleeds.
      const z = base('eeeeeeee-0000-4000-8000-0000000000f4'); patients.push(z);
      ['right_leg', 'unknown'].forEach((limb, i) => z.tourniquets.push({ id: `TQ-00${i + 1}`, limb, appliedAt: now - 5 * M, timeSource: 'phone', status: 'active', effectiveness: 'unknown' }));
      markHere(z, z.tourniquets[0], 'bleeding_continues'); markHere(z, z.tourniquets[1], 'effective');
      const still = z.activeBleeding === true && z.hemorrhageControl.status === 'bleeding_continues';
      markHere(z, z.tourniquets[0], 'effective');
      out.twoTourniquets = still && z.activeBleeding === false;
      // A limb documented on another phone closes the "limb missing" task here.
      const zt = z.tourniquets[1]; queueTourniquetAppliedEvent(z, zt); zt.serverLimb = 'unknown'; pushed(); z.assessmentDebt = ['tourniquet_limb_missing'];
      TQ_EVENT_META.set('cf-app4', { device: me, leid: zt.appliedLocalEventId, role: 'medic', type: 'TOURNIQUET_APPLIED' });
      applyOwnTourniquetUpdates([{ id: 'cf-r4', patient_id: z.id, limb: 'left_leg', is_active: true, tourniquet_status: 'effective', applied_event_id: 'cf-app4' }], null);
      out.limbDebt = zt.limb === 'left_leg' && !z.assessmentDebt.includes('tourniquet_limb_missing');
      return out;
    });
    for (const [k, v] of Object.entries(cf)) assert(v === true, `conflicting checks: ${k} failed, got ${JSON.stringify(cf)}`);
    // The buttons are on the patient screen and work by a tap.
    await page.evaluate(() => {
      const p = patients.find((x) => x.id === 'eeeeeeee-0000-4000-8000-0000000000f1');
      const t = p.tourniquets[0]; t.effectiveness = 'bleeding_continues'; t.status = 'ineffective';
      t.checkConflict = { role: 'paramedic', at: Date.now(), eventId: 'cf-9' };
      document.getElementById('tq-remote-notice')?.remove();
      openPatient(p.id);
    });
    await page.click('[data-tq-conflict="TQ-001"] [data-tq-recheck="effective"]');
    const tapped = await page.evaluate(() => { const t = patients.find((x) => x.id === 'eeeeeeee-0000-4000-8000-0000000000f1').tourniquets[0];
      return { eff: t.effectiveness, left: document.querySelectorAll('#screen-patient [data-tq-conflict]').length }; });
    assert(tapped.eff === 'effective' && tapped.left === 0, `a tap on the patient screen closes the conflict, got ${JSON.stringify(tapped)}`);

    assert(pageErrors.length === 0, `uncaught page error(s): ${pageErrors.join(' | ')}`);
    await page.close();
    console.log('index.html: acting on another phone\'s tourniquet browser test passed');
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
