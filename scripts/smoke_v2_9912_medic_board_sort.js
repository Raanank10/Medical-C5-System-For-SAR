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

function section(html, startNeedle, endNeedle) {
  const start = html.indexOf(startNeedle);
  assert(start >= 0, `missing section start: ${startNeedle}`);
  const end = html.indexOf(endNeedle, start + startNeedle.length);
  assert(end > start, `missing section end: ${endNeedle}`);
  return html.slice(start, end);
}

for (const rel of files) {
  const html = fs.readFileSync(path.join(root, rel), 'utf8');
  const dashboardFn = section(html, 'function renderDashboard(){', 'function needsVitals');

  assertVersionLabels(html, rel);

  // Medic board uses its own strict color-then-urgency sort, not the shared blended one
  assert(dashboardFn.includes('sortedPatientsByColorThenUrgency('), `${rel}: medic dashboard must use the strict color-then-urgency sort`);
  assert(!dashboardFn.includes('const active=sortedPatients('), `${rel}: medic dashboard should no longer use the blended sortedPatients() directly`);

  // Shared blended sort (used by PC/CC/command screens) must be untouched
  assert(html.includes('function patientPriorityScore(p){'), `${rel}: shared patientPriorityScore must still exist, unmodified`);
  assert(html.includes('function sortedPatients(list=patients){'), `${rel}: shared sortedPatients must still exist, unmodified`);
  assert(html.includes('return [...list].sort((a,b)=>patientPriorityScore(a)-patientPriorityScore(b) || String(a.id).localeCompare(String(b.id)));'), `${rel}: shared sortedPatients body must be unchanged`);

  // Color is strictly primary: color*10 always dominates urgency (0-8), so no urgency signal
  // can push a patient across a color boundary.
  assert(html.includes('function medicBoardUrgencyScore(p){'), `${rel}: medicBoardUrgencyScore missing`);
  assert(html.includes("const colorOrder = {red:0, pending:1, unknown:1, yellow:2, green:3, black:4};"), `${rel}: color order must be red<pending<yellow<green<black (owner 2026-12-29)`);
  assert(html.includes('return color*10 + medicBoardUrgencyScore(p);'), `${rel}: color must be weighted strictly above urgency (color*10 dominates an urgency range of 0-8)`);

  // Urgency tiers reuse the exact same signals as the existing shared patientPriorityScore
  // (active alert, deterioration, tourniquet, trapped, stale vitals, needs full assessment) -
  // no new clinical judgment introduced.
  ['p.alert===true && !p.alertAcknowledgedAt', 'p.deterioration && p.deterioration.length > 0', '!!p.tourniquet', "normalizeTrapStatus(p)==='trapped'", 'isVitalsOverdue(p)'].forEach(sig => {
    assert(html.includes(sig), `${rel}: medic board urgency scoring must reuse existing signal: ${sig}`);
  });

  console.log(`${rel}: Demo V2.9916 medic board color-then-urgency sort static smoke passed`);
}
