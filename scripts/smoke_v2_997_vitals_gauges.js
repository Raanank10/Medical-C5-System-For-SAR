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
  const vitalsFn = section(html, 'function renderPatientVitals(p){', 'function openPatient(id){');
  const opiFn = section(html, 'function renderOperationalPressureIndex(opi){', 'function renderPcNowTaskBoard');

  assertVersionLabels(html, rel);

  assert(html.includes('function renderGaugeArc('), `${rel}: reusable gauge component missing`);

  // Owner 2026-12-28: the two dials became range bars with the same scale and zones.
  assert(vitalsFn.includes('rangeBar(v.pulse,40,180,pulseZones'), `${rel}: patient detail pulse tile must show where the value sits on its scale`);
  assert(vitalsFn.includes('rangeBar(spo2,80,100,spo2Zones'), `${rel}: patient detail SpO2 tile must show where the value sits on its scale`);
  assert(vitalsFn.includes('{from:94,to:97,color:Y}') && vitalsFn.includes("spo2<94?['נמוך',R]:spo2<97?['גבולי',Y]"), `${rel}: SpO2 zones, colour and word must share the existing 94/97 thresholds`);
  assert(!vitalsFn.includes('bp_estimate') || vitalsFn.includes('BP_LABELS[v.bp_estimate]'), `${rel}: BP stays a categorical field-estimate label, not a fabricated numeric gauge`);
  assert(vitalsFn.includes("bpCol=bp=>"), `${rel}: BP label must be color-coded`);
  assert(vitalsFn.includes("['absent','carotid','carotid_strong','carotid_weak'].includes(bp)) return R"), `${rel}: BP color must reuse computeMstartTriage's lowBP category, not new thresholds`);
  assert(vitalsFn.includes("['weak','radial_weak'].includes(bp)) return Y"), `${rel}: BP color must reuse computeMstartTriage's weakBP category, not new thresholds`);
  assert(vitalsFn.includes("['radial','radial_strong'].includes(bp)) return G"), `${rel}: BP color must reuse computeMstartTriage's hasPerfusion category, not new thresholds`);

  assert(opiFn.includes('renderGaugeArc({value:opi.score'), `${rel}: PC dashboard Operational Pressure Index must use the gauge`);
  assert(opiFn.includes("from:75,to:100,color:'var(--red)'"), `${rel}: OPI gauge zones must match the existing score thresholds (35/55/75), not new ones`);

  assert(vitalsFn.includes('C5Rules.pulseLimits(p)'), `${rel}: pulse limits verified by the owner 2026-12-28 live in the domain rules`);
  assert(vitalsFn.includes("v.pulse<pLow?['נמוך',Y]:v.pulse>pHigh?['גבוה',R]:['תקין',G]"), `${rel}: pulse word and colour must share those limits`);

  console.log(`${rel}: Demo V2.9916 vitals/OPI gauge static smoke passed`);
}
