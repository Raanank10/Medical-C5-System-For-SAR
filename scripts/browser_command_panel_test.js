// Real-browser test of the PC / CC command panel layout (V2.99.62): a sticky status strip above
// four tap-only tabs (תמונת מצב / פעולה / כוחות / ציוד, right to left), per-tab badges counted in
// patients from the existing alert pipeline (roleAlertRows), every routed alert listed in the strip
// so none is visible only inside a tab, entry always on תמונת מצב while re-renders keep the tab,
// the real server-contact indicator, the blocked-events chip, the חפ״ק button, and the three
// evacuation stages per site (extraction site / evacuation point / evacuated).
// Local demo mode with synthetic patients; signed-in state is stubbed where noted.
//
// Runs in CI through scripts/run_tests.js (WP-13); also runs on its own.
// Run: npm install && node scripts/browser_command_panel_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const files = [path.join(root, 'index.html')];
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function checkFile(browser, file) {
  const rel = path.relative(root, file);
  const context = await browser.newContext({ viewport: { width: 420, height: 860 } });
  const page = await context.newPage();
  await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (d) => d.accept());
  await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#screen-pin-gate.active', { timeout: 5000 });
  await page.fill('#pin-gate-setup-new', PIN); await page.fill('#pin-gate-setup-confirm', PIN); await page.click('#pin-gate-setup-btn');
  await page.waitForTimeout(300);

  // Synthetic platoon-A site: a deteriorating red with a 70-minute tourniquet, a trapped red, a
  // yellow with stale vitals, a green waiting at the evacuation point and a red handed over.
  await page.evaluate(() => {
    const now = Date.now();
    const base = { events: [], location: 'בניין 3, קומה 2', patientStatus: 'in_treatment', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', locDetail: 'קומה 2', trapStatus: 'not_trapped' };
    patients.push({ ...base, id: 'cp-r1', visualId: 'P001', triage: 'red', injury: 'קטיעה', vitals: { pulse: 128, spo2: 91, rr: 30, avpu: 'V' }, deterioration: ['דופק גבוה'], alert: true,
      tourniquet: { appliedAt: now - 70 * 60000, limb: 'רגל ימין' }, tourniquets: [{ id: 'TQ1', limb: 'rl', appliedAt: now - 70 * 60000, status: 'active' }], lastVitalsAt: now - 14 * 60000 });
    patients.push({ ...base, id: 'cp-r2', visualId: 'P002', triage: 'red', injury: 'חזה', vitals: { pulse: 118, spo2: 93, rr: 28, avpu: 'A' }, trapStatus: 'trapped', lastVitalsAt: now - 12 * 60000 });
    patients.push({ ...base, id: 'cp-y1', visualId: 'P003', triage: 'yellow', injury: 'אגן', vitals: { pulse: 100, spo2: 96, rr: 20, avpu: 'A' }, lastVitalsAt: now - 25 * 60000 });
    patients.push({ ...base, id: 'cp-g1', visualId: 'P004', triage: 'green', injury: 'חתכים', vitals: { pulse: 84, spo2: 99, rr: 16, avpu: 'A' }, lastVitalsAt: now - 5 * 60000, patientStatus: 'evacuating', evacPointArrivedAt: now - 7 * 60000, locDetail: 'חצר' });
    patients.push({ ...base, id: 'cp-r3', visualId: 'P006', triage: 'red', injury: 'ראש', vitals: { pulse: 110, spo2: 95, rr: 22, avpu: 'A' }, lastVitalsAt: now - 3 * 60000, patientStatus: 'handed_over', evacDestination: 'שיבא' });
    patients.push({ ...base, id: 'cp-b1', visualId: 'P005', triage: 'yellow', injury: 'כוויות', vitals: { pulse: 96, spo2: 97, rr: 18, avpu: 'A' }, siteId: 'SITE_B', assignedPlatoonId: 'PLT-B', lastVitalsAt: now - 8 * 60000 });
    createMedicalResourceRequest({ resourceType: 'paramedic', urgency: 'immediate', siteId: 'SITE_A', targetLocation: 'בניין 3', reasonCodes: ['red_patient'], linkedPatientIds: ['cp-r1'] });
  });

  const state = () => page.evaluate(() => ({
    tabs: [...document.querySelectorAll('[data-cmd-tab]')].map((b) => ({ key: b.dataset.cmdTab, text: b.textContent.trim(), active: b.classList.contains('active'), x: b.getBoundingClientRect().x, isButton: b.tagName === 'BUTTON' })),
    visible: [...document.querySelectorAll('[data-cmd-panel]')].filter((el) => !el.hidden).map((el) => el.dataset.cmdPanel),
  }));

  for (const role of ['pc', 'cc']) {
    // 1. Entering the panel opens תמונת מצב; four tap-only buttons, first tab rightmost (RTL).
    await page.evaluate((r) => { goTo('demo'); startRoleDashboard(r); }, role);
    let s = await state();
    assert(s.tabs.map((t) => t.key).join() === 'overview,action,forces,supply', `${rel} ${role}: tabs must be the four agreed tabs in order (got ${s.tabs.map((t) => t.key)})`);
    assert(s.tabs.every((t) => t.isButton), `${rel} ${role}: tabs must be plain tap buttons`);
    assert(s.tabs[0].x > s.tabs[1].x && s.tabs[1].x > s.tabs[2].x && s.tabs[2].x > s.tabs[3].x, `${rel} ${role}: first tab must be rightmost (RTL)`);
    assert(s.tabs[0].active && s.visible.join() === 'overview', `${rel} ${role}: the panel must open on תמונת מצב (visible ${s.visible})`);

    // 2. Tapping a tab switches it; an automatic re-render keeps it; re-entering resets it.
    await page.click('[data-cmd-tab="action"]');
    await page.evaluate((r) => renderRoleDashboard(r), role);
    s = await state();
    assert(s.visible.join() === 'action' && s.tabs[1].active, `${rel} ${role}: a re-render must keep the tab (visible ${s.visible})`);
    await page.evaluate((r) => { openPatient('cp-r1'); goTo('patient'); goTo('role-dashboard'); }, role);
    s = await state();
    assert(s.visible.join() === 'overview', `${rel} ${role}: coming back to the panel must open תמונת מצב (visible ${s.visible})`);

    // 3. Every routed alert is in the strip (grouped by patient); badges count patients per tab.
    const strip = await page.evaluate((r) => {
      const alerts = roleAlertRows(r);
      const keys = [...new Set(alerts.map((a) => (a.patientId ? `p:${a.patientId}` : `s:${a.id}`)))];
      const collapsed = [...document.querySelectorAll('#command-status-strip [data-alert-group]')].map((el) => el.dataset.alertGroup);
      const moreText = document.querySelector('#command-status-strip .cmd-strip-more')?.textContent || '';
      toggleCommandStrip();
      const expanded = [...document.querySelectorAll('#command-status-strip [data-alert-group]')].map((el) => el.dataset.alertGroup);
      toggleCommandStrip();
      const byTab = { overview: new Set(), action: new Set(), forces: new Set(), supply: new Set() };
      alerts.forEach((a) => {
        const tab = a.type === 'TRAPPED_NO_MEDIC_CONTACT' ? 'forces' : ['MEDIC_RESUPPLY_REQUEST', 'PC_TRUCK_SHORTAGE_ESCALATED'].includes(a.type) ? 'supply' : ['urgent', 'evac', 'forces'].includes(a.category) ? 'action' : 'overview';
        byTab[tab].add(a.patientId ? `p:${a.patientId}` : `s:${a.id}`);
      });
      const badges = Object.fromEntries([...document.querySelectorAll('[data-cmd-tab]')].map((b) => [b.dataset.cmdTab, Number(b.querySelector('.cmd-tab-badge')?.textContent || 0)]));
      return { keys, collapsed, expanded, moreText, expected: Object.fromEntries(Object.entries(byTab).map(([k, v]) => [k, v.size])), badges };
    }, role);
    assert(strip.keys.length >= 2, `${rel} ${role}: the scenario must route several alerts (got ${strip.keys.length})`);
    assert(strip.collapsed.length === 1 && strip.moreText.includes(`+${strip.keys.length - 1}`), `${rel} ${role}: collapsed strip shows the top line and "+N" (got ${strip.collapsed.length}, "${strip.moreText}")`);
    assert(strip.keys.every((k) => strip.expanded.includes(k)) && strip.expanded.length === strip.keys.length, `${rel} ${role}: every alert must be in the expanded strip, one line per patient (missing ${strip.keys.filter((k) => !strip.expanded.includes(k))})`);
    assert(JSON.stringify(strip.badges) === JSON.stringify(strip.expected), `${rel} ${role}: badges must count patients per tab (got ${JSON.stringify(strip.badges)}, expected ${JSON.stringify(strip.expected)})`);
    if (role === 'pc') assert(strip.collapsed[0] === 'p:cp-r1', `${rel}: the most severe patient (critical P001) must lead the strip (got ${strip.collapsed[0]})`);

    // 4. Strip contents: demo connection label, longest tourniquet, triage totals.
    const chips = await page.evaluate(() => ({ conn: document.getElementById('role-strip-conn').textContent, text: document.getElementById('command-status-strip').textContent }));
    assert(chips.conn.includes('מצב דמו'), `${rel} ${role}: demo mode must say it has no server (got "${chips.conn}")`);
    assert(/חסם 70 דק׳ · P001/.test(chips.text), `${rel} ${role}: the longest tourniquet must be in the strip`);

    // 5. The strip and tab bar stay under the header when the page scrolls.
    await page.evaluate(() => window.scrollTo(0, 1500));
    await page.waitForTimeout(100);
    const sticky = await page.evaluate(() => {
      const header = document.querySelector('#screen-role-dashboard .header').getBoundingClientRect();
      const bar = document.querySelector('.cmd-tabs').getBoundingClientRect();
      return { headerBottom: header.bottom, stickyTop: document.getElementById('command-sticky').getBoundingClientRect().top, barBottom: bar.bottom, scrolled: window.scrollY };
    });
    assert(sticky.scrolled > 200 && Math.abs(sticky.stickyTop - sticky.headerBottom) <= 2 && sticky.barBottom < 860, `${rel} ${role}: strip and tabs must stick under the header (${JSON.stringify(sticky)})`);
    await page.evaluate(() => window.scrollTo(0, 0));

    // 6. The full command screen is one tap away on כוחות.
    await page.click('[data-cmd-tab="forces"]');
    await page.click('[data-cmd-panel="forces"] button:has-text("מסך בקרה מלא (חפ״ק)")');
    assert(await page.evaluate(() => document.getElementById('screen-commander').classList.contains('active') && commandRole), `${rel} ${role}: the חפ״ק button must open the command screen`);
  }

  // 7. Three evacuation stages per site on the PC overview, and the PC funnel.
  await page.evaluate(() => { goTo('demo'); startRoleDashboard('pc'); });
  const board = await page.evaluate(() => {
    const panel = document.querySelector('[data-cmd-panel="overview"]');
    const text = panel.textContent;
    const cut = (from, to) => text.slice(text.indexOf(from), to ? text.indexOf(to, text.indexOf(from)) : undefined);
    return {
      summary: text.includes('בזירה 3 · בנאפ״ל 1 (עד 7 דק׳) · פונו 1'),
      evacPoint: cut('בנאפ״ל (נקודת איסוף פלוגתית) — ממתינים לפינוי מד״א', 'פונו — לפי יעד'),
      evacuated: cut('פונו — לפי יעד', 'משפך פינוי פלוגתי'),
      funnel: text.includes('משפך פינוי פלוגתי') && text.includes('תעדוף פינוי פלוגתי'),
      truck: cut('בנאפ״ל (נקודת איסוף פלוגתית) — ממתינים לפינוי מד״א', 'פונו — לפי יעד').includes('רכב חוג״ד בנאפ״ל'),
      priority: cut('תעדוף פינוי פלוגתי', 'פונו לפני הגעת כוח רפואי'),
    };
  });
  assert(board.summary, `${rel}: the site card must count on scene / at the evacuation point / evacuated separately`);
  assert(board.evacPoint.includes('P004') && !board.evacuated.includes('P004'), `${rel}: a patient at the evacuation point must not be counted as evacuated`);
  assert(board.evacuated.includes('P006') && board.evacuated.includes('שיבא'), `${rel}: a handed-over patient is listed as evacuated with its destination`);
  assert(board.funnel && board.truck, `${rel}: PC overview must show the company funnel, evacuation priority and the truck at the evacuation point`);
  // Owner 2026-10-23: patients at the evacuation point still wait for MDA, so they stay on the
  // evacuation-to-hospital list (green P004 too), marked as at the evacuation point; a handed-over
  // patient is not on it.
  assert(/ממתין לפינוי מד״א · P004/.test(board.priority) && board.priority.includes('בנאפ״ל') && board.priority.includes('P001') && !board.priority.includes('P006'),
    `${rel}: the evacuation priority list must include patients at the evacuation point (got "${board.priority.slice(0, 300)}")`);
  // WP-18: evacuating with no recorded arrival is "on the way"; arrived reads with the wait.
  assert(await page.evaluate(() => STATUS_LABELS.evacuating === 'בדרך לנאפ״ל' && patientStatusLabel(patients.find(p => p.id === 'cp-g1')) === 'בנאפ״ל · ממתין 7 דק׳'),
    `${rel}: the evacuating status reads "בדרך לנאפ״ל" until the arrival, then "בנאפ״ל" with the wait`);

  // 7b. "בטיפול" in the strip acknowledges the patient and the strip updates at once.
  await page.click('#command-status-strip [data-alert-group="p:cp-r1"] .ack-btn');
  const afterAck = await page.evaluate(() => ({
    critical: roleAlertRows('pc').some((a) => a.type === 'CRITICAL_CLINICAL_ACTION' && a.patientId === 'cp-r1'),
    line: document.querySelector('#command-status-strip [data-alert-group="p:cp-r1"]')?.textContent || '',
    ackedAt: patients.find((p) => p.id === 'cp-r1').alertAcknowledgedAt,
  }));
  assert(afterAck.ackedAt && !afterAck.critical && !afterAck.line.includes('הידרדרות'), `${rel}: acknowledging from the strip must clear the critical alert and refresh the strip (got ${JSON.stringify(afterAck)})`);

  // 8. Signed in (stubbed): real server contact drives the label; blocked events get a chip.
  const signedIn = await page.evaluate(() => {
    currentUser = { id: 'stub-pc', email: 'pc@test', role: 'pc' };
    const now = Date.now();
    const label = (age) => { lastServerContactAt = age === null ? null : now - age; return serverContactLabel(serverContactState(now)); };
    const out = { fresh: label(20000), stale: label(3 * 60000), offline: label(7 * 60000), never: label(null) };
    lastServerContactAt = now;
    _syncIngestionErrors[SITE_TO_INCIDENT_ID.SITE_A] = [{ id: 'err-1' }];
    renderRoleDashboard('pc');
    out.chip = document.querySelector('#command-status-strip .cmd-strip-chip.blocked')?.textContent || '';
    out.conn = document.getElementById('role-strip-conn').className;
    return out;
  });
  assert(signedIn.fresh.includes('מחובר לשרת') && signedIn.stale.includes('עדכון אחרון מהשרת') && signedIn.offline.includes('אין קשר לשרת') && signedIn.never.startsWith('אין קשר לשרת') && !signedIn.never.includes('נתונים'),
    `${rel}: server contact label must follow the last server answer (got ${JSON.stringify(signedIn)})`);
  assert(signedIn.conn.includes('fresh'), `${rel}: a fresh server contact colours the strip chip (got ${signedIn.conn})`);
  assert(signedIn.chip.includes('1 אירועים חסומים'), `${rel}: unresolved blocked events must show in the strip (got "${signedIn.chip}")`);
  await page.click('#command-status-strip .cmd-strip-chip.blocked');
  await page.waitForTimeout(100);
  assert(await page.evaluate(() => document.getElementById('screen-commander').classList.contains('active') && cmdPanelOpen.quarantine), `${rel}: the blocked-events chip must open the command screen's blocked-events panel`);
  await page.evaluate(() => { currentUser = null; });

  // 9. Option A (owner, 2026-10-23): open evacuations are split by where the patient waits. A yellow
  // at the evacuation point is still waiting for MDA, so it counts as not evacuated, in its own part.
  const evac = await page.evaluate(() => {
    patients.push({ events: [], id: 'cp-y2', visualId: 'P007', triage: 'yellow', injury: 'שבר', vitals: { pulse: 98, spo2: 97, rr: 18, avpu: 'A' },
      location: 'חצר', locDetail: 'חצר', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', patientStatus: 'evacuating', evacPointArrivedAt: Date.now() - 3 * 60000, trapStatus: 'not_trapped', lastVitalsAt: Date.now() - 4 * 60000 });
    const split = openEvacuationSplit(patients);
    goTo('demo'); startRoleDashboard('cc');
    const action = document.querySelector('[data-cmd-panel="action"]').textContent;
    const overview = document.querySelector('[data-cmd-panel="overview"]').textContent;
    return { onScene: split.onScene.map((p) => p.visualId).sort(), atPoint: split.atPoint.map((p) => p.visualId), action, overview, queue: DecisionSupportEngine.forCc().operationalPressure.components.evacQueue };
  });
  assert(evac.onScene.join() === 'P001,P002,P003,P005' && evac.atPoint.join() === 'P007', `${rel}: open evacuations split by stage (got ${JSON.stringify({ onScene: evac.onScene, atPoint: evac.atPoint })})`);
  assert(evac.action.includes('5 אדום/צהוב ללא פינוי סגור: 4 באתר החילוץ · 1 ממתינים למד״א'), `${rel}: the CC evacuation bottleneck card must show the split`);
  assert(evac.queue === 5, `${rel}: the pressure gauge's evacuation queue must include patients waiting for MDA (got ${evac.queue})`);
  assert(evac.overview.includes('פינוי לא סגור · באתר החילוץ') && evac.overview.includes('פינוי לא סגור · ממתינים למד״א'), `${rel}: the CC metrics must show both parts`);

  // 10. Owner, 2026-10-24: advice by where patients wait. One yellow at the evacuation point raises no
  // ambulance request yet; the 4 still at the extraction site raise the extraction-site advice.
  const advice = await page.evaluate(() => {
    const text = () => document.querySelector('[data-cmd-panel="action"]').textContent;
    const before = text();
    patients.push({ events: [], id: 'cp-r4', visualId: 'P008', triage: 'red', injury: 'בטן', vitals: { pulse: 120, spo2: 94, rr: 24, avpu: 'A' },
      location: 'חצר', locDetail: 'חצר', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', patientStatus: 'evacuating', evacPointArrivedAt: Date.now() - 2 * 60000, trapStatus: 'not_trapped', lastVitalsAt: Date.now() - 2 * 60000 });
    renderRoleDashboard('cc');
    const after = text();
    const pcRecIds = DecisionSupportEngine.forPc().recommendations.map((r) => r.id);
    const now = Date.now();
    const base = { events: [], location: 'בניין 3', siteId: 'SITE_A', patientStatus: 'in_treatment', triage: 'red', vitals: { pulse: 120, avpu: 'A', rr: 20 } };
    const hints = companyEvacuationPriorityRows([
      { ...base, id: 'h1', visualId: 'H1', trapStatus: 'trapped', tourniquet: { appliedAt: now - 30 * 60000 } },
      { ...base, id: 'h2', visualId: 'H2', trapStatus: 'not_trapped', tourniquet: { appliedAt: now - 20 * 60000 } },
    ]);
    return { before, after, pcRecIds, hints };
  });
  assert(!advice.before.includes('ממתינים לאמבולנס בנאפ״ל') && advice.before.includes('צוואר בקבוק פינוי באתר החילוץ') && advice.before.includes('אמבולנס הרופא'),
    `${rel}: one yellow waiting raises no ambulance request; the extraction-site advice names medics / the physician's ambulance`);
  assert(advice.after.includes('ממתינים לאמבולנס בנאפ״ל') && advice.after.includes('בקש אמבולנסים אזרחיים נוספים'), `${rel}: a red waiting at the evacuation point must raise the civilian-ambulance request`);
  assert(advice.pcRecIds.includes('REC_EVAC_WAITING_AMBULANCE'), `${rel}: the PC must get the civilian-ambulance recommendation too (got ${advice.pcRecIds})`);
  assert(advice.hints.includes('טיפול לפני החילוץ') && advice.hints.includes('החילוץ מעביר לנאפ״ל') && !advice.hints.includes('שייך אמבולנס'),
    `${rel}: extraction-site hints: treat trapped patients before extraction, rescuers carry free ones; never "assign an ambulance"`);

  // 11. CC overview (owner, 2026-10-25): every open incident by triage colour in two tables, still at
  // the site (extraction site + evacuation point) and evacuated; tapping another incident opens it.
  const table = await page.evaluate(async () => {
    const rowsOf = (part) => [...document.querySelectorAll(`[data-cmd-panel="overview"] [data-incident-triage-table="${part}"] tr`)]
      .map((tr) => [...tr.children].map((c) => c.textContent.trim()));
    goTo('demo'); startRoleDashboard('cc');
    const stageCount = (id, evac) => getSitePatients(id).filter((p) => (evacuationStage(p) === 'evacuated') === evac).length;
    const demo = { onSite: rowsOf('onSite'), evacuated: rowsOf('evacuated'),
      expected: { aOn: stageCount('SITE_A', false), aEv: stageCount('SITE_A', true), bOn: stageCount('SITE_B', false) } };
    // Signed in (stubbed): other incidents from one patients read; the active one from this phone.
    const fakeClient = { from: (t) => ({ select: () => ({ in: async (_c, ids) => ({ error: null, data: t !== 'patients' ? [] : [
      { incident_id: 'inc-b', current_triage: 'red', current_status: 'in_treatment' },
      { incident_id: 'inc-b', current_triage: 'red', current_status: 'evacuating' },
      { incident_id: 'inc-b', current_triage: 'yellow', current_status: 'handed_over' },
      { incident_id: 'inc-b', current_triage: 'unknown', current_status: 'identified' },
      { incident_id: 'inc-x', current_triage: 'red', current_status: 'identified' },
    ].filter((r) => ids.includes(r.incident_id)) }) }) }) };
    currentUser = { id: 'stub-cc', email: 'cc@test', role: 'cc' };
    _openIncidents = [{ id: 'inc-a', visual_id: 'INC-1', location_name: 'אתר א' }, { id: 'inc-b', visual_id: 'INC-2', location_name: 'אתר ב' }];
    activeIncident = { id: 'inc-a', visual_id: 'INC-1' };
    await pullAllIncidentTriage(fakeClient);
    renderRoleDashboard('cc');
    const live = { onSite: rowsOf('onSite'), evacuated: rowsOf('evacuated') };
    const ownOnSite = getSitePatients('SITE_A').filter((p) => evacuationStage(p) !== 'evacuated').length;
    const rowB = document.querySelector('[data-incident-triage-table="onSite"] tr.tappable');
    const tapTarget = rowB ? rowB.getAttribute('onclick') : '';
    const mineTappable = !!document.querySelector('[data-incident-triage-table="onSite"] tr.mine.tappable, [data-incident-triage-table="onSite"] tr.mine[onclick]');
    currentUser = null; activeIncident = null; _openIncidents = []; _allIncidentTriage = {};
    return { demo, live, ownOnSite, tapTarget, mineTappable };
  });
  const d = table.demo;
  assert(d.onSite[0].join('|') === 'אירוע|אדום|צהוב|ירוק|שחור|טרם מוין|סה״כ' && d.evacuated[0].join('|') === d.onSite[0].join('|'), `${rel}: both tables have the triage columns`);
  assert(Number(d.onSite[1][6]) === d.expected.aOn && Number(d.evacuated[1][6]) === d.expected.aEv && Number(d.onSite[2][6]) === d.expected.bOn,
    `${rel}: demo rows split by stage (got ${JSON.stringify({ on: d.onSite, ev: d.evacuated, exp: d.expected })})`);
  assert(d.expected.aEv >= 1, `${rel}: the scenario has an evacuated patient on SITE_A`);
  const onB = table.live.onSite.find((r) => r[0].startsWith('INC-2'));
  const evB = table.live.evacuated.find((r) => r[0].startsWith('INC-2'));
  assert(onB && onB.slice(1).join(',') === '2,0,0,0,1,3', `${rel}: still at the site counts the evacuation point too, unknown as pending (got ${onB})`);
  assert(evB && evB.slice(1).join(',') === '0,1,0,0,0,1', `${rel}: evacuated table (got ${evB})`);
  const onA = table.live.onSite.find((r) => r[0].startsWith('INC-1'));
  assert(onA && onA[0].includes('שלי') && Number(onA[6]) === table.ownOnSite, `${rel}: the active incident is counted from this phone (got ${onA})`);
  assert(!table.live.onSite.some((r) => r[0].startsWith('inc-x')), `${rel}: only open incidents are listed`);
  assert(table.tapTarget === "enterIncidentFromPicker('inc-b')" && !table.mineTappable, `${rel}: another incident's row opens it; the CC's own row does nothing (got ${table.tapTarget})`);

  // 12. Signed-in CC starts from all open incidents, no incident open (owner, 2026-10-26).
  const overview = await page.evaluate(() => {
    currentUser = { id: 'stub-cc', email: 'cc@test', role: 'cc' };
    _openIncidents = [{ id: 'inc-a', visual_id: 'INC-1', location_name: 'אתר א' }, { id: 'inc-b', visual_id: 'INC-2', location_name: 'אתר ב' }];
    _allIncidentTriage = { 'inc-a': { onSite: { red: 1, yellow: 0, green: 2, black: 0, pending: 0, total: 3 }, evacuated: { red: 0, yellow: 0, green: 0, black: 0, pending: 0, total: 0 } },
      'inc-b': { onSite: { red: 2, yellow: 1, green: 0, black: 0, pending: 1, total: 4 }, evacuated: { red: 0, yellow: 1, green: 0, black: 0, pending: 0, total: 1 } } };
    _allIncidentTriageAt = Date.now();
    activeIncident = { id: 'inc-a', visual_id: 'INC-1' };
    goTo('demo'); startRoleDashboard('cc');
    const backChip = !!document.querySelector('#command-status-strip [data-cc-all-incidents]');
    enterCcAllIncidentsView();
    const strip = document.getElementById('command-status-strip').textContent;
    const out = {
      backChip, mode: isCcOverviewMode(), active: activeIncident, patientsLeft: patients.length, strip,
      tappable: [...document.querySelectorAll('[data-incident-triage-table="onSite"] tr.tappable')].length,
      actionTab: document.querySelector('[data-cmd-panel="action"]').textContent,
      reds: document.querySelector('#command-status-strip .cmd-strip-count b').textContent,
    };
    currentUser = null; activeIncident = null; _openIncidents = []; _allIncidentTriage = {};
    return out;
  });
  assert(overview.backChip, `${rel}: inside an incident the CC strip offers "כל האירועים"`);
  assert(overview.mode && overview.active === null && overview.patientsLeft === 0, `${rel}: the all-incidents view leaves no incident open and no incident's patients on screen`);
  assert(overview.reds === '3' && overview.strip.includes('2 פתוחים'), `${rel}: the strip totals every incident (got reds ${overview.reds})`);
  assert(overview.tappable === 2 && overview.actionTab.includes('בחר אירוע'), `${rel}: every incident row opens it; incident tabs ask to choose an incident`);

  // 13. Plan B (owner, 2026-10-26) + WP-33 (owner, 2026-11-18): in the all-incidents view the alerts of
  // every open incident are computed from server rows the same way as inside an incident (CC audience),
  // shown as one line per incident (worst first, count, top alert, "(+N)"); tap opens it; no
  // "בטיפול"; the working set stays empty. A red patient counts until a vehicle takes them.
  const lines = await page.evaluate(async () => {
    const now = Date.now(), ago = (min) => new Date(now - min * 60000).toISOString();
    const tables = {
      patients: [
        { id: 'pa1', incident_id: 'inc-a', visual_id: 'P001-AA', current_triage: 'red', current_status: 'identified', access_status: 'free', last_vitals_at: ago(2), created_at: ago(20) },
        { id: 'pb1', incident_id: 'inc-b', visual_id: 'P001-BB', current_triage: 'yellow', current_status: 'stabilizing', access_status: 'trapped', last_vitals_at: ago(30), created_at: ago(40) },
        { id: 'pb2', incident_id: 'inc-b', visual_id: 'P002-BB', current_triage: 'green', current_status: 'stabilizing', access_status: 'free', last_vitals_at: ago(5), created_at: ago(130) },
        { id: 'pb3', incident_id: 'inc-b', visual_id: 'P003-BB', current_triage: 'yellow', current_status: 'stabilizing', access_status: 'free', last_vitals_at: ago(5), created_at: ago(70) },
        { id: 'pb4', incident_id: 'inc-b', visual_id: 'P004-BB', current_triage: 'green', current_status: 'handed_over', access_status: 'free', last_vitals_at: ago(90), created_at: ago(95) },
        // red, already taken by MDA: no alert (WP-33)
        { id: 'pa2', incident_id: 'inc-a', visual_id: 'P002-AA', current_triage: 'red', current_status: 'handed_over', access_status: 'free', last_vitals_at: ago(50), created_at: ago(60) },
        // red, sent to the evacuation point, waiting for a vehicle: still the platoon's, one alert (WP-33)
        { id: 'pc1', incident_id: 'inc-c', visual_id: 'P001-CC', current_triage: 'red', current_status: 'evacuating', access_status: 'free', last_vitals_at: ago(4), created_at: ago(30) },
        // WP-32: at the נאפ״ל 65 minutes (get_patient_transit below), still waiting: critical
        { id: 'pc2', incident_id: 'inc-c', visual_id: 'P002-CC', current_triage: 'green', current_status: 'evacuating', status_recorded_at: ago(65), access_status: 'free', last_vitals_at: ago(4), created_at: ago(60) },
      ],
      tourniquets: [{ id: 't1', incident_id: 'inc-b', patient_id: 'pb2', limb: 'right_leg', applied_at: ago(125), is_active: true, tourniquet_status: null }],
      watchdog_alerts: [
        { id: 'w1', incident_id: 'inc-b', patient_id: 'pb3', alert_type: 'TOURNIQUET_TIME_CRITICAL', severity: 'critical', triggered_at: ago(1), payload_json: { source: 'server_watchdog', minutes: 121, limb: 'left_leg' } },
        { id: 'w2', incident_id: 'inc-b', patient_id: 'pb3', alert_type: 'TOURNIQUET_TIME_CRITICAL', severity: 'critical', triggered_at: ago(1), payload_json: { source: 'someone_else' } },
      ],
      medical_resource_requests: [
        { id: '11111111-1111-4111-8111-111111111111', incident_id: 'inc-a', request_kind: 'reinforcement', resource_type: 'one_medic', urgency: 'immediate', status: 'pending', reason_codes: ['multiple_patients'], linked_patient_ids: [], target_location: 'קומה 2', requested_at: ago(3) },
        { id: '22222222-2222-4222-8222-222222222222', incident_id: 'inc-a', request_kind: 'reinforcement', resource_type: 'paramedic', urgency: 'routine', status: 'resolved', reason_codes: [], linked_patient_ids: [], target_location: 'x', requested_at: ago(30) },
      ],
    };
    const supply = { 'inc-b': [
      { id: 's1', request_level: 'pc_to_logo', status: 'requested', items_json: [{ item: 'tourniquets', quantity: 4 }], requested_at: ago(4) },
      { id: 's2', request_level: 'medic_to_pc', status: 'requested', items_json: [{ item: 'gauze', quantity: 2 }], requested_at: ago(4) },
    ], 'inc-a': [] };
    const selected = {}, failing = new Set();
    // Chainable stub: every filter returns the chain; awaiting it yields the rows of the open incidents.
    const chain = (table) => {
      let ids = null;
      const q = { select: (cols) => { selected[table] = cols; return q; }, in: (col, vals) => { if (col === 'incident_id') ids = vals; return q; },
        eq: () => q, is: () => q, order: () => q, limit: () => q,
        then: (res) => res(failing.has(table) ? { error: { message: 'offline' }, data: null } : { error: null, data: (tables[table] || []).filter((r) => !ids || ids.includes(r.incident_id)) }) };
      return q;
    };
    const fakeClient = { from: chain, rpc: async (fn, args) => {
      if (fn === 'get_patient_transit') return failing.has(fn) ? { error: { message: 'no function' }, data: null }
        : { error: null, data: args.p_incident_id === 'inc-c' ? [{ id: 'pc2', destination: 'evac_point', sent_at: ago(70), arrived_at: ago(65), arrived_role: 'medic', medic_at: ago(65) }] : [] };
      return { error: null, data: fn === 'get_supply_request_queue' ? supply[args.p_incident_id] || [] : [] };
    } };
    currentUser = { id: 'stub-cc', email: 'cc@test', role: 'cc' };
    _openIncidents = [{ id: 'inc-a', visual_id: 'INC-1', location_name: 'אתר א' }, { id: 'inc-b', visual_id: 'INC-2', location_name: 'אתר ב' }, { id: 'inc-c', visual_id: 'INC-3', location_name: 'אתר ג' }];
    goTo('demo'); startRoleDashboard('cc');
    enterCcAllIncidentsView();
    commandStripExpanded = false;
    await pullAllIncidentTriage(fakeClient);
    renderRoleDashboard('cc');
    const lineOf = (el) => ({ id: el.querySelector('.cmd-strip-alert-id').textContent, title: el.querySelector('.cmd-strip-alert-title').textContent,
      sub: el.querySelector('.cmd-strip-alert-sub').textContent, onclick: el.getAttribute('onclick'), ack: !!el.querySelector('.ack-btn') });
    const strip = [...document.querySelectorAll('#command-status-strip .cmd-strip-alert')].map(lineOf);
    const more = document.querySelector('#command-status-strip .cmd-strip-more')?.textContent || '';
    // What each line summarises: the per-patient groups (same rules as inside an incident).
    const groups = ccOverviewAlertGroups().map((g) => ({ inc: g.incident.visual_id, id: g.patient ? g.patient.visualId : 'מוקד',
      titles: g.alerts.map((a) => a.title).join(' | '), details: g.alerts.map((a) => a.detail || '').join(' | ') }));
    const source = document.querySelector('[data-cc-overview-alert-source]')?.textContent || '';
    // Next refresh: the tourniquet read fails; the last tourniquets stay, so the alert does not vanish.
    failing.add('tourniquets');
    await pullAllIncidentTriage(fakeClient);
    renderRoleDashboard('cc');
    const afterFailedTq = ccOverviewAlertGroups().map((g) => g.patient ? g.patient.visualId : 'מוקד');
    // Trips unreadable (before database/109) and nothing kept: no claim that "no arrival was marked".
    failing.add('get_patient_transit'); _allIncidentAlertData = {};
    await pullAllIncidentTriage(fakeClient);
    const noTrip = ccOverviewAlertGroups().flatMap((g) => g.alerts.map((a) => a.type)).filter((t) => t.startsWith('EVAC_'));
    const out = { strip, more, groups, source, selected, afterFailedTq, noTrip, patientsLeft: patients.length, mode: isCcOverviewMode() };
    commandStripExpanded = false;
    currentUser = null; activeIncident = null; _openIncidents = []; _allIncidentTriage = {}; _allIncidentAlertData = {}; _allIncidentAlertsAt = null;
    return out;
  });
  assert(lines.mode && lines.patientsLeft === 0, `${rel}: overview alert data never enters the working set (patients ${lines.patientsLeft})`);
  assert(!/optional_name|identifying_description/.test(lines.selected.patients || ''), `${rel}: the overview patient read carries no name or identifying description (got ${lines.selected.patients})`);
  // The strip: one line per incident with alerts, the critical one first, then by how many.
  assert(lines.strip.map((l) => l.id).join() === 'INC-2,INC-3,INC-1' && !lines.more, `${rel}: one line per incident, worst first, then by count, no "+N" (got ${JSON.stringify(lines.strip)})`);
  const [lb, lc, la] = lines.strip;
  assert(lb.title.includes('אתר ב') && lb.title.includes('4 התראות') && lb.sub.includes('חסם עורקים') && lb.sub.includes('(+3)') && lb.onclick === "enterIncidentFromPicker('inc-b')",
    `${rel}: INC-2 line: location, 4 alerts, the critical tourniquet first, (+3), opens the incident (got ${JSON.stringify(lb)})`);
  assert(la.title.includes('2 התראות') && la.onclick === "enterIncidentFromPicker('inc-a')", `${rel}: INC-1 line: the red patient and the reinforcement request (got ${JSON.stringify(la)})`);
  assert(lc.title.includes('2 התראות') && lc.sub.includes('ממתין לפינוי מהנאפ״ל 65') && lc.sub.includes('P002-CC') && lc.sub.includes('(+1)'),
    `${rel}: INC-3: the 65-minute wait since the arrival is its worst alert (WP-32); the red patient at the evacuation point is the +1 (got ${JSON.stringify(lc)})`);
  assert(lines.noTrip.length === 0, `${rel}: without trip data the overview raises no trip alert (got ${lines.noTrip})`);
  assert(lines.strip.every((l) => !l.ack), `${rel}: no line in the all-incidents view offers "בטיפול"`);
  // Behind the lines, the same per-patient alerts as inside an incident.
  const ids = lines.groups.map((g) => g.id);
  ['P001-AA', 'P001-BB', 'P002-BB', 'P003-BB', 'P001-CC', 'P002-CC'].forEach((v) => assert(ids.includes(v), `${rel}: ${v} has alerts (got ${ids})`));
  assert(!ids.includes('P004-BB'), `${rel}: a handed-over green patient raises no CC alert`);
  assert(!ids.includes('P002-AA'), `${rel}: a red patient already taken by a vehicle raises no alert (got ${ids})`);
  const byId = (v) => lines.groups.find((g) => g.id === v);
  assert(byId('P001-AA').titles.includes('פצוע אדום') && byId('P001-AA').titles.includes('ללא סטטוס פינוי'), `${rel}: red without evacuation status in incident A (got ${JSON.stringify(byId('P001-AA'))})`);
  assert(byId('P001-CC').titles.includes('פצוע אדום') && !byId('P001-CC').titles.includes('ללא סטטוס פינוי'), `${rel}: red at the evacuation point: red, but has an evacuation status (got ${JSON.stringify(byId('P001-CC'))})`);
  assert(byId('P002-BB').details.includes('רגל ימין') && byId('P002-BB').details.includes('125'), `${rel}: the tourniquet alert carries the limb label and minutes from the server row (got ${JSON.stringify(byId('P002-BB'))})`);
  assert(byId('P001-BB').titles.includes('לכוד ללא קשר חובש'), `${rel}: trapped without medic contact from access_status + last_vitals_at (got ${JSON.stringify(byId('P001-BB'))})`);
  assert(byId('P003-BB').titles.includes('(שרת)'), `${rel}: the server watchdog tourniquet alert, only from the server watchdog source (got ${JSON.stringify(byId('P003-BB'))})`);
  const site = lines.groups.filter((g) => g.id === 'מוקד');
  assert(site.length === 2 && site.some((g) => g.titles.includes('בקשת תגבור') && g.inc === 'INC-1') && site.some((g) => g.titles.includes('נדרש תגבור פלוגתי') && g.inc === 'INC-2'),
    `${rel}: the open reinforcement request and the company-level supply escalation count, the resolved request and the PC-level supply request do not (got ${JSON.stringify(site)})`);
  assert(lines.afterFailedTq.includes('P002-BB') && lines.afterFailedTq.length === 8, `${rel}: a failed tourniquet read keeps the last tourniquets, the alert stays (got ${lines.afterFailedTq})`);
  assert(lines.source.includes('לפי נתוני השרת') && lines.source.includes('טרם נשלח'), `${rel}: the strip says the lines come from the server and miss what the field has not sent (got ${lines.source})`);

  // 14. WP-32 (owner 2026-12-25; WP-40 before): on the way 10 / 20 minutes without an arrival, or waiting
  // at the נאפ״ל 30 / 60 minutes from the arrival, alerts medics, PC, CC and the rescue chain; not black.
  const wait = await page.evaluate(() => {
    const now = Date.now(), min = (m) => now - m * 60000;
    const base = { events: [], location: 'בניין 3', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A', trapStatus: 'not_trapped', vitals: {}, lastVitalsAt: now - 60000, patientStatus: 'evacuating' };
    const added = [
      { ...base, id: 'w-29', visualId: 'W029', triage: 'yellow', evacSentAt: min(40), evacPointArrivedAt: min(29) },
      { ...base, id: 'w-35', visualId: 'W035', triage: 'green', evacSentAt: min(44), evacPointArrivedAt: min(35) },
      { ...base, id: 'w-65', visualId: 'W065', triage: 'yellow', evacSentAt: min(70), evacPointArrivedAt: min(65) },
      { ...base, id: 'w-t9', visualId: 'W109', triage: 'red', evacSentAt: min(9) },
      { ...base, id: 'w-t12', visualId: 'W112', triage: 'red', evacSentAt: min(12), transitSentByRole: 'medic', transitSentByName: 'חובש בדיקה' },
      { ...base, id: 'w-t25', visualId: 'W125', triage: 'green', evacSentAt: min(25), transitDestination: 'ambulance' },
      { ...base, id: 'w-blk', visualId: 'W099', triage: 'black', evacSentAt: min(90), evacPointArrivedAt: min(80) },
      { ...base, id: 'w-done', visualId: 'W100', triage: 'green', evacSentAt: min(90), patientStatus: 'handed_over' },
    ];
    patients.push(...added);
    const pick = (role, type = 'EVAC_POINT_WAIT_LONG') => roleAlertRows(role).filter((a) => a.type === type).map((a) => ({ id: a.patientId, severity: a.severity, title: a.title, detail: a.detail }));
    const out = { pc: pick('pc'), cc: pick('cc'), medic: pick('medic'), rcc: pick('rcc'), transit: pick('pc', 'EVAC_TRANSIT_LONG') };
    // Sending a patient records the time; the server's status_recorded_at gives other phones the same.
    patients.push({ ...base, id: 'w-send', visualId: 'W200', triage: 'red', patientStatus: 'stabilizing' });
    markPatientAtCollectionPoint('w-send');
    out.localSent = Math.abs((patients.find((p) => p.id === 'w-send').evacSentAt || 0) - Date.now()) < 5000;
    const rowAt = new Date(min(40)).toISOString();
    out.remoteSent = remotePatientRecord({ id: 'w-r', incident_id: 'x', visual_id: 'W300', current_triage: 'red', current_status: 'evacuating', status_recorded_at: rowAt, access_status: 'free' }).evacSentAt === Date.parse(rowAt);
    out.remoteNotEvac = remotePatientRecord({ id: 'w-r2', incident_id: 'x', visual_id: 'W301', current_triage: 'red', current_status: 'stabilizing', status_recorded_at: rowAt, access_status: 'free' }).evacSentAt === null;
    patients.splice(0, patients.length, ...patients.filter((p) => !String(p.id).startsWith('w-')));
    return out;
  });
  const waitIds = (list) => list.map((a) => a.id).sort().join();
  assert(waitIds(wait.pc) === 'w-35,w-65' && waitIds(wait.cc) === 'w-35,w-65', `${rel}: PC and CC get the wait alert from 30 minutes, not at 29, not for black or a patient a vehicle took (pc ${JSON.stringify(wait.pc)}, cc ${waitIds(wait.cc)})`);
  assert(waitIds(wait.medic) === 'w-35,w-65' && waitIds(wait.rcc) === 'w-35,w-65', `${rel}: medics and the RCC get it too (medic ${waitIds(wait.medic)}, rcc ${waitIds(wait.rcc)})`);
  assert(waitIds(wait.transit) === 'w-t12,w-t25', `${rel}: on the way from 10 minutes, not at 9 (got ${JSON.stringify(wait.transit)})`);
  const t12 = wait.transit.find((a) => a.id === 'w-t12'), t25 = wait.transit.find((a) => a.id === 'w-t25');
  assert(t12.severity === 'high' && t25.severity === 'critical' && t12.title.includes('לנאפ״ל') && t25.title.includes('לאמבולנס'), `${rel}: 10 warns, 20 is critical, the destination is named (${JSON.stringify([t12, t25])})`);
  assert(t12.detail.includes('חובש בדיקה'), `${rel}: the alert names who sent the patient (got ${t12.detail})`);
  const w35 = wait.pc.find((a) => a.id === 'w-35'), w65 = wait.pc.find((a) => a.id === 'w-65');
  assert(w35.severity === 'high' && w65.severity === 'critical', `${rel}: 30 minutes warns, 60 is critical (got ${w35.severity} / ${w65.severity})`);
  assert(w35.title.includes('35') && w35.detail.includes('35 דק׳ מההגעה') && w35.detail.includes('44 דק׳ מהיציאה'), `${rel}: counted from the arrival (35), the time since leaving beside it (got ${JSON.stringify(w35)})`);
  assert(wait.localSent && wait.remoteSent && wait.remoteNotEvac, `${rel}: the send time comes from this phone and, for other phones, from the server's status_recorded_at (${JSON.stringify(wait)})`);

  assert(!errors.length, `${rel}: page errors: ${errors.join(' | ')}`);
  await context.close();
  console.log(`${rel}: command panel strip + tabs browser test passed`);
}

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    for (const file of files) await checkFile(browser, file);
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
