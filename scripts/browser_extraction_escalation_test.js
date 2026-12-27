// Real-browser test of the automatic escalation of a call for an extraction medic (owner
// 2026-12-25, "2b automatic"). Local demo mode. A trapped, sorted casualty with no incident time is
// registered 20 minutes ago; the RCC calls a medic (high, "זמן הלכידה לא ידוע"). Then the same
// casualty reaches 65 minutes. Checks:
// - before 60 minutes nothing is escalated: high, the unknown-time reason, no "הוסלם"
// - after 60 minutes every view shows the call as immediate with "הוסלם" in place of the outdated
//   unknown-time reason: RCC card, medic banner, PC/CC alert (high, CC after 3 min), PC rows, CC
//   queue, reinforcement panel
// - a medic banner dismissed before the escalation comes back after it
// - nothing new is written: one request, stored urgency still "high"
// - a call sent while unsorted is immediate once the casualty is sorted with no usable time (owner 2026-12-27)
// - a call already for long entrapment is not labelled; a freed casualty is not escalated
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_extraction_escalation_test.js
const path = require('path');
const { chromium } = require('playwright');

const file = path.resolve(__dirname, '..', 'index.html');
const PIN = '135790';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await (await browser.newContext({ viewport: { width: 412, height: 900 } })).newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('dialog', (d) => d.accept());
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#screen-pin-gate.active');
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForTimeout(300);

    const r = await page.evaluate(() => {
      const ago = (m) => new Date(Date.now() - m * 60000).toISOString();
      const sa = ensureSiteStatusFields('SITE_A'); sa.t0 = null;
      setSiteIncidentTypes(sa, ['missile_strike_structural_collapse'], {});
      patients.push({ events: [], location: 'בניין 3 · קומה 2', patientStatus: 'in_treatment', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A',
        vitals: {}, triage: 'red', trapStatus: 'trapped', id: 'esc-1', visualId: 'P050', createdAt: ago(20), lastModifiedAt: ago(20) });
      const p = patients.find((x) => x.id === 'esc-1');
      goTo('demo'); startRoleDashboard('rcc');
      const before = reinforcementRequests.length;
      rescueRequestExtractionMedic('esc-1');
      const req = openExtractionMedicRequest(p);
      const alertOf = () => requestAlertObjects([req]).find((a) => a.id === `reinforcement-${req.id}`);
      const card = () => { startRoleDashboard('rcc'); rccOpenIncident('SITE_A'); return [...document.querySelectorAll('.role-row')].find((x) => x.textContent.includes('P050')); };
      const banner = () => { goTo('dashboard'); renderMedicExtractionBanner(); const el = document.getElementById('medic-extraction-banner'); return el && el.style.display !== 'none' ? el : null; };

      // 20 minutes, lower limit: a medic's check, nothing escalated.
      const pre = { req: rescueExtractionRequirementOf(p), urgency: req && req.urgency, reasons: req && req.reasonCodes,
        esc: extractionCallEscalation(req), alert: alertOf(), card: !!card()?.querySelector('[data-rescue-medic-escalated]') };
      const b1 = banner();
      pre.banner = b1 ? b1.textContent : '';
      dismissMedicExtractionRequest(req.id);
      pre.bannerAfterDismiss = !!banner();

      // 59 minutes: still a check (a lower limit under 60).
      p.createdAt = ago(59.5); p.lastModifiedAt = ago(59.5);
      pre.at59 = extractionCallEscalation(req).escalated;
      // 65 minutes: medic present, the call escalates by itself. The RCC screen is open and nobody
      // touches it: the 30-second tick (checkExtractionEscalations) redraws it.
      card();
      p.createdAt = ago(65); p.lastModifiedAt = ago(65);
      const stale = !!document.querySelector('[data-rescue-medic-escalated]');
      checkExtractionEscalations();
      const post = { req: rescueExtractionRequirementOf(p), esc: extractionCallEscalation(req), alert: alertOf(), stale,
        tickRedrew: !!document.querySelector(`[data-rescue-medic-escalated="esc-1"]`) };
      const c = card(); post.cardLine = c?.querySelector('[data-rescue-medic-escalated]')?.textContent || '';
      // The CC hand-off counts from the escalation (60 min after the clock's start), not from each render.
      post.handoffMin = minutesUntilEscalation(post.alert);
      const b2 = banner();
      post.banner = b2 ? b2.textContent : '';
      post.bannerEscalated = !!b2?.querySelector('[data-extraction-escalated]');
      post.pc = pcDrilldownHtml('requests');
      // Six other open requests first: the escalated call still makes the CC's first six.
      const fillers = [1, 2, 3, 4, 5, 6].map((n) => ({ ...req, id: `REQ-F${n}`, resourceType: 'paramedic', urgency: 'high', reasonCodes: ['red_patient'], linkedPatientIds: [], targetLocation: `מוקד ${n}` }));
      const idx = reinforcementRequests.indexOf(req);
      reinforcementRequests.splice(idx, 0, ...fillers);
      startRoleDashboard('cc');
      post.cc = [...document.querySelectorAll('.role-row')].filter((x) => x.textContent.includes(EXTRACTION_ESCALATED_TEXT)).map((x) => x.textContent).join(' | ');
      reinforcementRequests.splice(reinforcementRequests.indexOf(fillers[0]), fillers.length);
      const savedRole = activeRoleDashboard;
      try { goTo('commander'); renderReinforcementPanel(); } catch (e) { post.panelErr = String(e); }
      const pc = [...document.querySelectorAll('.reinforcement-card')].find((x) => x.textContent.includes(req.id));
      post.panelClass = pc ? pc.className : ''; post.panelText = pc ? pc.textContent : '';
      post.count = reinforcementRequests.length - before; post.stored = req.urgency;
      post.focusCritical = isCriticalRequestForFocus(req);
      void savedRole;

      // An assigned call (a medic on the way) is still open and still escalates.
      req.status = 'assigned'; post.assigned = extractionCallEscalation(req).escalated; req.status = 'pending';
      // "אין גישה" counts as trapped.
      p.trapStatus = 'access_blocked'; post.blocked = extractionCallEscalation(req).escalated; p.trapStatus = 'trapped';
      // Confirmed dead: no medic is needed (owner 2026-12-27). No banner, no alert, the call itself unchanged.
      p.triage = 'black'; { const b = banner(); post.black = { ...extractionCallEscalation(req), banner: !!b, alert: !!alertOf(), stored: req.urgency }; } p.triage = 'red';
      // Linked to two casualties: escalates when either does; a casualty this phone lacks is skipped.
      const two = { ...req, id: 'REQ-TWO', linkedPatientIds: ['missing-x', 'esc-1'] };
      post.two = extractionCallEscalation(two).escalated;
      post.missing = extractionCallEscalation({ ...req, id: 'REQ-MISS', linkedPatientIds: ['missing-x'] });
      // A call already for long entrapment, immediate: urgent but not labelled "הוסלם".
      const lr = { ...req, id: 'REQ-LONG', urgency: 'immediate', reasonCodes: ['long_entrapment'] };
      const long = { esc: extractionCallEscalation(lr), text: requestReasonText(lr) };
      // Sent as immediate (no usable time, owner 2026-12-27), later 60+ min by the clock: the open screen redraws too.
      { const keep = { u: req.urgency, r: req.reasonCodes, c: p.createdAt, m: p.lastModifiedAt }, orig = refreshActiveScreenData; let drawn = 0;
        refreshActiveScreenData = () => { drawn++; };
        req.urgency = 'immediate'; req.reasonCodes = ['unknown_entrapment_time'];
        p.createdAt = ago(20); p.lastModifiedAt = ago(20); checkExtractionEscalations(); drawn = 0;
        p.createdAt = ago(65); p.lastModifiedAt = ago(65); checkExtractionEscalations(); post.immediateRedraw = drawn;
        refreshActiveScreenData = orig; req.urgency = keep.u; req.reasonCodes = keep.r; p.createdAt = keep.c; p.lastModifiedAt = keep.m; }
      // Freed: the call is not escalated (database/087 closes it on the server).
      p.trapStatus = 'not_trapped';
      const freed = extractionCallEscalation(req);
      p.trapStatus = 'trapped';
      return { pre, post, long, freed, escText: EXTRACTION_ESCALATED_TEXT, unknownLabel: REINFORCEMENT_REASON_LABELS.unknown_entrapment_time };
    });

    assert(r.pre.req === 'medic_check_unknown_time' && r.pre.urgency === 'high' && (r.pre.reasons || []).includes('unknown_entrapment_time'), `20 min lower limit: a high call for a medic's check: ${JSON.stringify(r.pre)}`);
    assert(!r.pre.esc.escalated && r.pre.esc.urgency === 'high' && !r.pre.card, `20 min: not escalated: ${JSON.stringify(r.pre.esc)}`);
    assert(r.pre.alert && r.pre.alert.severity === 'medium' && r.pre.alert.escalateAfterMin === 10 && !r.pre.alert.detail.includes('הוסלם'), `20 min: the PC/CC alert stays medium, CC after 10: ${JSON.stringify(r.pre.alert)}`);
    assert(r.pre.banner.includes('P050') && r.pre.banner.includes(r.unknownLabel) && !r.pre.banner.includes('הוסלם'), `20 min: the medic banner gives the unknown-time reason: ${r.pre.banner}`);
    assert(!r.pre.bannerAfterDismiss, `the medic can dismiss the call ("ראיתי")`);
    assert(!r.pre.at59, `59.5 min: not escalated yet`);
    assert(!r.post.stale && r.post.tickRedrew, `the 30-second tick redraws the open RCC screen when the call escalates: before ${r.post.stale}, after ${r.post.tickRedrew}`);
    assert(Number.isFinite(r.post.handoffMin) && r.post.handoffMin <= 0, `the CC hand-off counts from the escalation at 60 min (5 min ago), not from now: ${r.post.handoffMin}`);
    assert(r.post.immediateRedraw === 1, `a call sent as immediate redraws the open screen when it reaches 60 minutes: ${r.post.immediateRedraw}`);
    assert(r.post.assigned && r.post.blocked && r.post.two, `an assigned call, "אין גישה" and a two-casualty call escalate: ${JSON.stringify([r.post.assigned, r.post.blocked, r.post.two])}`);
    assert(!r.post.black.escalated && r.post.black.urgency === 'routine' && !r.post.black.banner && !r.post.black.alert && r.post.black.stored === 'high', `a call for a casualty confirmed dead asks for no medic: ${JSON.stringify(r.post.black)}`);
    assert(!r.post.missing.escalated && r.post.missing.urgency === 'high', `a casualty this phone lacks: the call shows as sent: ${JSON.stringify(r.post.missing)}`);

    assert(r.post.req === 'medic_present' && r.post.esc.escalated && r.post.esc.urgency === 'immediate', `65 min: escalated to immediate: ${JSON.stringify(r.post.esc)}`);
    assert(r.post.alert.severity === 'high' && r.post.alert.escalateAfterMin === 3 && r.post.alert.detail.includes('הוסלם') && !r.post.alert.detail.includes(r.unknownLabel), `65 min: PC/CC alert high, CC after 3, "הוסלם" instead of the unknown-time reason: ${JSON.stringify(r.post.alert)}`);
    assert(r.post.cardLine.includes('הוסלם') && r.post.cardLine.includes('מיידי'), `65 min: the RCC card shows the escalation: ${r.post.cardLine}`);
    assert(r.post.bannerEscalated && r.post.banner.includes('הוסלם') && !r.post.banner.includes(r.unknownLabel), `65 min: the dismissed banner comes back with the escalation, without the outdated reason: ${r.post.banner}`);
    assert(r.post.pc.includes(r.escText), `65 min: the PC's request row shows the escalation`);
    assert(r.post.cc.includes('מיידי'), `65 min: the escalated call is in the CC's first six, as immediate, ahead of six older requests: ${r.post.cc}`);
    assert(r.post.panelClass.includes('immediate') && r.post.panelText.includes('הוסלם'), `65 min: the reinforcement panel card is immediate: ${r.post.panelClass} ${r.post.panelErr || ''}`);
    assert(r.post.focusCritical, `65 min: the call counts as critical in the focus filter`);
    assert(r.post.count === 1 && r.post.stored === 'high', `nothing new is written: ${r.post.count} request(s), stored urgency ${r.post.stored}`);
    assert(r.long.esc.urgency === 'immediate' && !r.long.esc.escalated && !r.long.text.includes('הוסלם'), `a long-entrapment call is not labelled "הוסלם": ${JSON.stringify(r.long)}`);
    assert(!r.freed.escalated && r.freed.urgency === 'high', `a freed casualty's call is not escalated: ${JSON.stringify(r.freed)}`);
    // Sorted after the call went out, with no usable entrapment time (a phone clock 2 hours ahead).
    const n = await page.evaluate(() => {
      const at = (m) => new Date(Date.now() + m * 60000).toISOString();
      patients.push({ events: [], location: 'בניין 4', patientStatus: 'in_treatment', siteId: 'SITE_A', assignedPlatoonId: 'PLT-A',
        vitals: {}, triage: 'pending', trapStatus: 'trapped', id: 'esc-2', visualId: 'P051', createdAt: at(120), lastModifiedAt: at(120) });
      const p = patients.find((x) => x.id === 'esc-2');
      startRoleDashboard('rcc'); rescueRequestExtractionMedic('esc-2');
      const req = openExtractionMedicRequest(p);
      const snap = () => ({ need: rescueExtractionRequirementOf(p), min: rescueTrappedMinutes(p), esc: extractionCallEscalation(req), text: requestReasonText(req) });
      const banner = () => { goTo('dashboard'); renderMedicExtractionBanner(); return document.querySelector(`[data-medic-extraction-call="${req.id}"]`)?.textContent || ''; };
      const out = { sent: [req.urgency, req.reasonCodes[0]], count: reinforcementRequests.length, before: snap() };
      out.bannerBefore = !!banner(); dismissMedicExtractionRequest(req.id); out.bannerDismissed = !!banner();
      startRoleDashboard('rcc'); rccOpenIncident('SITE_A');
      checkExtractionEscalations();
      p.triage = 'red'; checkExtractionEscalations();
      out.card = document.querySelector('[data-rescue-medic-escalated="esc-2"]')?.textContent || '';
      out.after = snap(); out.alert = requestAlertObjects([req])[0]; out.banner = banner();
      out.pc = pcDrilldownHtml('requests').includes(EXTRACTION_SORTED_NO_TIME_TEXT);
      p.triage = 'black'; out.black = snap().esc; p.triage = 'red';
      dismissMedicExtractionRequest(req.id);
      p.createdAt = at(-65); p.lastModifiedAt = at(-65); out.later = snap(); out.bannerLater = banner();
      p.createdAt = at(-20); p.lastModifiedAt = at(-20); out.limit = snap().esc;
      out.stored = req.urgency; out.countAfter = reinforcementRequests.length;
      return out;
    });
    assert(n.sent.join() === 'high,unsorted_trapped' && n.before.need === 'medic_check' && n.before.min === null && !n.before.esc.escalated && n.bannerBefore && !n.bannerDismissed, `an unsorted casualty's call goes out as high: ${JSON.stringify(n)}`);
    assert(n.after.need === 'medic_check_unknown_time' && n.after.esc.urgency === 'immediate' && n.after.esc.escalated && n.after.text.includes('מוין') && !n.after.text.includes('60+') && !n.after.text.includes('טרם מוין'), `once sorted, with no usable time, the same call is immediate: ${JSON.stringify(n.after)}`);
    assert(n.card.includes('מוין') && n.card.includes('מיידי') && n.banner.includes('מוין') && n.pc, `the open RCC card redraws, the medic's dismissed banner comes back, the PC row says why: ${JSON.stringify([n.card, n.banner, n.pc])}`);
    assert(n.alert.severity === 'high' && n.alert.escalateAfterMin === 3, `PC/CC alert high, CC after 3: ${JSON.stringify(n.alert)}`);
    assert(!n.black.escalated && n.black.urgency === 'routine', `sorted black: no medic is needed: ${JSON.stringify(n.black)}`);
    assert(n.later.esc.escalated && !n.later.esc.cause && n.later.text.includes('60+') && n.bannerLater.includes('60+'), `at 60 minutes it moves on to "a medic present", and the banner comes back again: ${JSON.stringify([n.later, n.bannerLater])}`);
    assert(!n.limit.escalated && n.limit.urgency === 'high', `a known lower limit under 60 stays high: ${JSON.stringify(n.limit)}`);
    assert(n.stored === 'high' && n.count === n.countAfter, 'nothing new is written');
    assert(!errors.length, `no page errors: ${errors.join(' | ')}`);
    console.log('Extraction escalation browser test passed.');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
