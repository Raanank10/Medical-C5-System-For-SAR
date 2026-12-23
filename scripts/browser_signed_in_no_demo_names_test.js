// Real-browser test for WP-36: signed in, no screen shows or sends an invented person or platoon.
// The demo users (DEMO_USERS) and platoons (DEMO_PLATOONS) belong to the local demo only. Before
// V2.99.109 a signed-in PC saw two invented medics as its own, the CC was offered an invented doctor and
// paramedic as "available", and a medic's request went out under an invented medic's name.
// 'SITE_A' is not such a leak: signed in it is the local key of the active incident (setActiveIncident).
//
// Runs in CI through scripts/run_tests.js; also runs on its own.
// Run: npm install && node scripts/browser_signed_in_no_demo_names_test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const file = path.join(path.resolve(__dirname, '..'), 'index.html');
const PIN = '135790';
function assert(ok, message) { if (!ok) throw new Error(message); }

(async () => {
  const preinstalled = '/opt/pw-browsers/chromium';
  const browser = await chromium.launch(fs.existsSync(preinstalled) ? { executablePath: preinstalled } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 412, height: 915 } });
    await page.route('**/supabase-js@*/**', (r) => r.fulfill({ contentType: 'application/javascript', body: '' }));
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto('file://' + file, { waitUntil: 'domcontentloaded' });
    await page.fill('#pin-gate-setup-new', PIN);
    await page.fill('#pin-gate-setup-confirm', PIN);
    await page.click('#pin-gate-setup-btn');
    await page.waitForFunction(() => document.querySelector('.screen.active')?.id === 'screen-login', { timeout: 5000 });

    const r = await page.evaluate(() => {
      const demo = [...DEMO_USERS.map((u) => u.fullName), ...DEMO_PLATOONS.map((p) => p.name), 'רס״ם אמיר דגן'];
      const hits = [];
      let shown = 0;
      const scan = (where) => { const t = document.querySelector('.screen.active')?.innerText || ''; shown += t.length; demo.forEach((n) => { if (n && t.includes(n)) hits.push(`${where}: ${n}`); }); };
      const screens = () => {
        for (const [server, client] of [['medic', 'medic'], ['paramedic', 'medic'], ['physician', 'physician'], ['pc', 'pc'], ['cc', 'cc'], ['chamal', 'chamal'], ['logistics_officer', 'logistics'], ['rpc', 'rpc'], ['rcc', 'rcc']]) {
          if (signed) { currentUser = { id: 'u1', role: server, email: 'a@test' }; _myDisplayName = 'שם אמיתי'; }
          activeRoleDashboard = client;
          if (['pc', 'cc', 'chamal'].includes(client)) commandRole = client;
          for (const s of ['role-dashboard', ...(['pc', 'cc', 'chamal', 'physician'].includes(client) ? ['commander'] : []), 'dashboard']) {
            goTo(s); if (s === 'role-dashboard') renderRoleDashboard(client);
            document.querySelectorAll('.screen.active details').forEach((d) => { d.open = true; });
            scan(`${server} ${s}`);
            if (s === 'role-dashboard') document.querySelectorAll('.screen.active [role=tab]').forEach((t, i) => { const el = document.querySelectorAll('.screen.active [role=tab]')[i]; if (el) { el.click(); scan(`${server} ${s} tab ${i}`); } });
          }
        }
      };
      const add = (id, extra) => patients.push({ id, visualId: 'P1-RT', triage: 'red', patientStatus: 'observing', siteId: 'SITE_A', events: [], vitals: { ...VITALS_NOT_ON_DEVICE }, vitalsHistory: [], tourniquets: [], ...extra });
      // The scan itself works: in the local demo the names are there.
      let signed = false;
      add('d1', { assignedMedicId: 'USR-COHEN', assignedPlatoonId: 'PLT-A' });
      screens();
      const demoHits = hits.length; hits.length = 0; shown = 0;

      signed = true; patients.length = 0;
      _realCompanies = [{ id: 'c1', name: 'פלוגת אמת', kind: 'rescue', is_active: true }];
      _realPlatoons = [{ id: 'p1', company_id: 'c1', name: 'מחלקת אמת', is_active: true }];
      _realPlatoonMembers = [{ id: 'm1', role: 'medic', display_name: 'חובשת אמת', company_id: 'c1' }, { id: 'm2', role: 'physician', display_name: 'רופאת אמת', company_id: 'c1' }, { id: 'm3', role: 'medic', display_name: 'חובש מפלוגה אחרת', company_id: 'c2' }];
      _myCompanyId = 'c1'; _activeIncidentCompanyId = 'c1'; _realMembersLoaded = true;
      activeIncident = { id: 'i1', status: 'active', visual_id: 'INC-1', location_name: 'אתר בדיקה' };
      SITE_TO_INCIDENT_ID.SITE_A = 'i1'; INCIDENT_ID_TO_SITE.i1 = 'SITE_A';
      add('x1', { sourcedFromRemote: true, medic: '(remote)' });
      add('x2', { assignedMedicId: 'USR-COHEN', assignedPlatoonId: 'PLT-A' });
      screens();

      currentUser = { id: 'u1', role: 'pc', email: 'a@test' };
      const roster = document.createElement('div'); roster.innerHTML = renderPcMedicLoadBoard(patients);
      const resources = document.createElement('div'); resources.innerHTML = renderCompanyResourceCenter([], [], [], 0, 0);
      // Coverage: ten registered medics do not hide a shortage; only medics whose phone is here count.
      const members = _realPlatoonMembers;
      _realPlatoonMembers = Array.from({ length: 10 }, (_, i) => ({ id: `r${i}`, role: 'medic', display_name: `ח${i}`, company_id: 'c1' }));
      _remoteDevicePresence = []; const none = coverageMedicCount();
      _remoteDevicePresence = [{ incident_id: 'i1', actor_id: 'r1', device_id: 'a' }, { incident_id: 'i1', actor_id: 'r1', device_id: 'b' }, { incident_id: 'i1', actor_id: 'r2', device_id: 'c' }, { incident_id: 'other', actor_id: 'r3', device_id: 'd' }, { incident_id: 'i1', actor_id: 'pc', device_id: 'e' }];
      const coverage = [none, coverageMedicCount()];
      _realPlatoonMembers = []; _realMembersLoaded = false;
      const notLoaded = realMedicRosterHtml().html + renderCompanyResourceCenter([], [], [], 0, 0);
      _realPlatoonMembers = members; _realMembersLoaded = true;
      const before = patients.map((p) => p.assignedMedicId).join();
      demoReassignWithinPlatoon();
      const reassigned = before !== patients.map((p) => p.assignedMedicId).join() || getOutbox().some((e) => /REASSIGNED/.test(e.type));
      currentUser = { id: 'u1', role: 'rcc', email: 'a@test' };
      openFirstResponderReport('rcc');
      const grid = document.getElementById('fr-platoon-wrap').style.display;
      document.getElementById('fr-location').value = 'ליד הכניסה'; frDraft.trapped = false;
      const n = patients.length; submitFrReport();
      currentUser = { id: 'u1', role: 'medic', email: 'a@test' };
      const own = currentMedicName();
      _myDisplayName = 'נועה <b>לוי</b>'; const escaped = !/<b>לוי/.test(medicOperationalTopLine());
      _myDisplayName = 'נועה לוי';
      const levi = userIdFromMedic(currentMedicName());
      _myDisplayName = '';
      return { coverage, notLoaded, escaped, demoHits, hits: [...new Set(hits)], shown, roster: roster.textContent, resources: resources.textContent, reassigned, grid, frSaved: patients.length === n + 1, own, levi, noName: currentMedicName() };
    });
    assert(r.demoHits > 3, `the scan must find the demo names in the local demo (got ${r.demoHits})`);
    assert(r.shown > 3000, `the signed-in screens must render (got ${r.shown} characters)`);
    assert(r.hits.length === 0, `signed in, no invented person or platoon may show: ${r.hits.join(' | ')}`);
    assert(r.roster.includes('חובשת אמת') && !r.roster.includes('חובש מפלוגה אחרת') && r.roster.includes('לא נשמר בשרת'), `the PC sees its own real medics (got ${r.roster})`);
    assert(r.resources.includes('רופאת אמת') && r.resources.includes('זמינות לא ידועה') && !r.resources.includes('זמין לשיוך'), `the CC sees real doctors, never "available" (got ${r.resources})`);
    assert(JSON.stringify(r.coverage) === '[1,2]', `coverage counts medics in this incident, at least one (got ${JSON.stringify(r.coverage)})`);
    assert(r.notLoaded.includes('לא נטענה') && !r.notLoaded.includes('אין חובשים') && !r.notLoaded.includes('אין רופא'), 'a list that was not read is not "none"');
    assert(r.escaped, 'a display name is escaped');
    assert(!r.reassigned, 'signed in, "assign a medic" must not move a casualty to a demo medic');
    assert(r.grid === 'none' && r.frSaved, `the RCC's first report needs no demo platoon (got ${JSON.stringify([r.grid, r.frSaved])})`);
    assert(r.own === 'שם אמיתי' && r.noName === 'חובש' && r.levi === 'USR-COHEN', `the medic's own name is used (got ${JSON.stringify([r.own, r.noName, r.levi])})`);
    assert(errors.length === 0, `page errors: ${errors.join(' | ')}`);
    console.log('index.html: signed in, no demo names browser test passed');
  } finally { await browser.close(); }
})().catch((e) => { console.error(e.message || e); process.exit(1); });
