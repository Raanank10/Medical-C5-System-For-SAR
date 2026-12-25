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

      // 65 minutes: medic present, the call escalates by itself.
      p.createdAt = ago(65); p.lastModifiedAt = ago(65);
      const post = { req: rescueExtractionRequirementOf(p), esc: extractionCallEscalation(req), alert: alertOf() };
      const c = card(); post.cardLine = c?.querySelector('[data-rescue-medic-escalated]')?.textContent || '';
      const b2 = banner();
      post.banner = b2 ? b2.textContent : '';
      post.bannerEscalated = !!b2?.querySelector('[data-extraction-escalated]');
      post.pc = pcDrilldownHtml('requests');
      startRoleDashboard('cc'); post.cc = document.getElementById('screen-role-dashboard')?.textContent || '';
      const savedRole = activeRoleDashboard;
      try { goTo('commander'); renderReinforcementPanel(); } catch (e) { post.panelErr = String(e); }
      const pc = [...document.querySelectorAll('.reinforcement-card')].find((x) => x.textContent.includes(req.id));
      post.panelClass = pc ? pc.className : ''; post.panelText = pc ? pc.textContent : '';
      post.count = reinforcementRequests.length - before; post.stored = req.urgency;
      post.focusCritical = isCriticalRequestForFocus(req);
      void savedRole;

      // A call already for long entrapment, immediate: urgent but not labelled "הוסלם".
      const lr = { ...req, id: 'REQ-LONG', urgency: 'immediate', reasonCodes: ['long_entrapment'] };
      const long = { esc: extractionCallEscalation(lr), text: requestReasonText(lr) };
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

    assert(r.post.req === 'medic_present' && r.post.esc.escalated && r.post.esc.urgency === 'immediate', `65 min: escalated to immediate: ${JSON.stringify(r.post.esc)}`);
    assert(r.post.alert.severity === 'high' && r.post.alert.escalateAfterMin === 3 && r.post.alert.detail.includes('הוסלם') && !r.post.alert.detail.includes(r.unknownLabel), `65 min: PC/CC alert high, CC after 3, "הוסלם" instead of the unknown-time reason: ${JSON.stringify(r.post.alert)}`);
    assert(r.post.cardLine.includes('הוסלם') && r.post.cardLine.includes('מיידי'), `65 min: the RCC card shows the escalation: ${r.post.cardLine}`);
    assert(r.post.bannerEscalated && r.post.banner.includes('הוסלם') && !r.post.banner.includes(r.unknownLabel), `65 min: the dismissed banner comes back with the escalation, without the outdated reason: ${r.post.banner}`);
    assert(r.post.pc.includes(r.escText), `65 min: the PC's request row shows the escalation`);
    assert(r.post.cc.includes(r.escText), `65 min: the CC's request queue shows the escalation`);
    assert(r.post.panelClass.includes('immediate') && r.post.panelText.includes('הוסלם'), `65 min: the reinforcement panel card is immediate: ${r.post.panelClass} ${r.post.panelErr || ''}`);
    assert(r.post.focusCritical, `65 min: the call counts as critical in the focus filter`);
    assert(r.post.count === 1 && r.post.stored === 'high', `nothing new is written: ${r.post.count} request(s), stored urgency ${r.post.stored}`);
    assert(r.long.esc.urgency === 'immediate' && !r.long.esc.escalated && !r.long.text.includes('הוסלם'), `a long-entrapment call is not labelled "הוסלם": ${JSON.stringify(r.long)}`);
    assert(!r.freed.escalated && r.freed.urgency === 'high', `a freed casualty's call is not escalated: ${JSON.stringify(r.freed)}`);
    assert(!errors.length, `no page errors: ${errors.join(' | ')}`);
    console.log('Extraction escalation browser test passed.');
  } finally {
    await browser.close();
  }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
