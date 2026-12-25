const fs = require('fs');
const path = require('path');
const { assertVersionLabels } = require('./lib/smoke_version');

const root = path.resolve(__dirname, '..');
const files = ['index.html'];

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

for (const rel of files) {
  const html = fs.readFileSync(path.join(root, rel), 'utf8');

  assertVersionLabels(html, rel);

  // Handover: optional destination + MDA classification, never the old 'pending' placeholder.
  assert(html.includes(`onclick="openEvacuationSheet('\${p.id}','handover')">הועבר למד״א — עכשיו</button>`), `${rel}: handover button must open the evacuation sheet`);
  assert(!/destination_facility:'pending'|receiving_unit_transport:'pending'/.test(html), `${rel}: no handover may send the 'pending' placeholder`);
  assert(/function evacuationPayload\(destination, mdaClassification\)\{[\s\S]{0,300}?C5Rules\.isValidMdaClassification\(mdaClassification\)/.test(html), `${rel}: only a valid MDA classification may be sent`);

  // Later update: command roles only, synced as PATIENT_EVACUATION_UPDATED.
  assert(html.includes("const EVAC_REPORTING_ROLES = new Set(['pc','cc','chamal','physician','admin']);"), `${rel}: evacuation/report roles must match sync-log`);
  const eligibleSet = html.match(/const SYNC_ELIGIBLE_EVENT_TYPES = new Set\(\[([\s\S]*?)\]\);/);
  assert(eligibleSet && eligibleSet[1].includes("'PATIENT_EVACUATION_UPDATED'"), `${rel}: PATIENT_EVACUATION_UPDATED must be sync-eligible`);
  assert(/function updatePatientEvacuation\([\s\S]{0,200}?if\(!canUpdateEvacuationTracking\(\)\)/.test(html), `${rel}: later update must be gated by role`);

  // External reports: United Hatzalah and Yedidim are separate sources, and reports sync.
  assert(html.includes("UH:{label:'איחוד הצלה', server:'united_hatzalah'}") && html.includes("YEDIDIM:{label:'ידידים', server:'yedidim'}"), `${rel}: UH and Yedidim must be separate sources`);
  assert(html.includes(`onclick="selectReportSource(this,'UH')"><span class="icon">🧡</span>איחוד הצלה</button>`), `${rel}: the UH button must read איחוד הצלה`);
  // The initial-evacuation chips became the pre-evacuation report (V2.99.35), which lists United Hatzalah as an evacuator.
  assert(html.includes("const PRE_EVAC_EVACUATOR_LABELS = {mda:'מד״א', united_hatzalah:'איחוד הצלה', yedidim:'ידידים',"), `${rel}: the pre-evacuation report must offer איחוד הצלה and ידידים as separate evacuators`);
  assert(/saveLocalEvent\(\{type:'EXTERNAL_REPORT_CREATED'[\s\S]{0,900}?linked_patient_id/.test(html), `${rel}: reports must sync, with the patient link kept out of events.patient_id`);

  // Board by location on the PC and CC dashboards and the command screen.
  // V2.99.62: the board is on the תמונת מצב tab of both command panels.
  assert(html.includes("roleSection('לוח נפגעים לפי מיקום — מוקד ואזור', renderCasualtyLocationBoard(casualtyBoardSiteIds('pc'), {truckSiteId:pcPlatoonSite()}))")
    && html.includes("roleSection('לוח נפגעים לפי מיקום — מוקד ואזור', renderCasualtyLocationBoard(casualtyBoardSiteIds('cc')))"), `${rel}: PC and CC role dashboards must show the location board`);
  assert(html.includes('id="cmd-location-board"') && html.includes('locations:true'), `${rel}: command screen must have the location board panel`);
  assert(html.includes("return role==='pc' ? pcCompanySites() : allSites.filter(s=>s.id!=='ALL').map(s=>s.id);"), `${rel}: board: CC every site, PC every site of its own company (V2.99.109)`);
  assert(html.includes("renderCasualtyLocationBoard(cmdActiveSite==='ALL'?commandVisibleSites().filter(id=>id!=='ALL'):[cmdActiveSite])"), `${rel}: command screen board follows the command scope`);

  // Command hierarchy: PC scoped to its own company's sites (V2.99.109, owner 2026-11-28), CC sees every site.
  assert(html.includes("function commandVisibleSites(){\n  if(commandRole==='pc') return pcCompanySites();\n  return allSites.map(s=>s.id);"), `${rel}: only the PC is narrowed on the command screen, to its company`);
  assert(!html.includes('ccCompanySite'), `${rel}: the CC must no longer be pinned to one site`);
  assert(html.includes("const visible=reinforcementRequests.filter(r=>commandRole!=='pc' || pcCompanySites().includes(r.siteId||'SITE_A'));"), `${rel}: PC sees its own company's reinforcement requests, CC all`);
  assert(html.includes("const ctx={...defaultContext(),patients:roleScopedPatients('pc')};"), `${rel}: PC recommendations cover its own company only`);
  assert(html.includes("const border=color?`2px solid ${color}`:'2px dashed var(--muted)';"), `${rel}: pending triage must never get a triage colour on the board`);

  // Location now syncs, and new pulls never break the main patient pull.
  assert(/function reconcileLocationSync\(\)\{[\s\S]{0,700}?type:'PATIENT_LOCATION_UPDATED'/.test(html), `${rel}: patient zone must sync`);
  assert(html.includes('pullProjectedPatientState(id); pullPatientLocations(id); pullEvacuationTracking(id); pullEvacPointArrivals(id); pullExternalReports(id);'), `${rel}: separate pulls for location, evacuation and reports`);
  assert(html.includes("const PROJECTED_PATIENT_COLUMNS = 'id,incident_id,created_at,visual_id,current_triage,current_status,status_recorded_at,access_status,needs_full_assessment,is_pediatric,pediatric_age_years,last_vitals_at,version,optional_name,identifying_description,physician_death_confirmed_at,physician_death_confirmed_by';"), `${rel}: the main patient pull must not depend on database/044 columns`);

  // database/045 client side: refused self-join explained, CC assigns PCs and owns the roster.
  assert(html.includes("toast(r.error.code==='42501' ? 'נדרש שיבוץ לאירוע · פנה/י למ״פ רפואה או לחוג״ד שלך'"), `${rel}: a refused self-join must say an assignment is needed`);
  assert(html.includes("const roles=COMPANY_COMMAND_ROLES.has(currentUser.role) ? ['medic','paramedic','pc'] : ['medic','paramedic'];"), `${rel}: only company-level command may assign a PC`);
  assert(html.includes("function canManagePlatoonRoster(){ return !!currentUser && COMPANY_COMMAND_ROLES.has(currentUser.role); }"), `${rel}: roster panel for company-level command only`);
  // Companies and platoons (database/053, V2.99.42) replaced 045's set_platoon_commander() roster link.
  assert(html.includes("await platoonRpc('set_profile_unit', args,"), `${rel}: roster changes go through set_profile_unit()`);

  console.log(`${rel}: Demo V2.9933 evacuation tracking + location board smoke passed`);
}
