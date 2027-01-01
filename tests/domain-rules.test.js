const assert = require("node:assert/strict");
const rules = require("../src/domain/rules");

const baseTime = Date.UTC(2026, 4, 19, 10, 0, 0);

function patient(overrides = {}) {
  return {
    accessibility: "full",
    patientStatus: "monitoring",
    triage: "red",
    lastVitalsAt: baseTime,
    ...overrides,
  };
}

assert.equal(rules.needsVitals(patient()), true);
// No breathing count for a black casualty, or one not breathing after the airway was opened (owner 2026-12-31).
assert.equal(rules.noBreathingCount({ triage: "black" }), "black");
assert.equal(rules.noBreathingCount({ triage: "red", patientStatus: "deceased" }), "black");
assert.equal(rules.noBreathingCount({ triage: "red", mstart: { blackPending: true } }), "suspected");
assert.equal(rules.noBreathingCount({ triage: "yellow", mstart: { blackPending: true } }), null); // a colour chosen since
assert.equal(rules.noBreathingCount({ triage: "red", mstart: { breathing: "no", airwayOpened: false } }), null); // before the airway
assert.equal(rules.noBreathingCount({ triage: "red" }), null);
assert.equal(rules.noBreathingCount(null), null);
assert.equal(rules.needsVitals(patient({ trapStatus: "trapped" })), true);
assert.equal(rules.needsVitals(patient({ patientStatus: "evacuated" })), false);
assert.equal(rules.needsVitals(patient({ patientStatus: "evacuating" })), false);
assert.equal(rules.needsVitals(patient({ patientStatus: "deceased" })), false);
assert.equal(rules.needsVitals(patient({ patientStatus: "handed_over" })), false);
assert.equal(rules.needsVitals(patient({ triage: "black" })), false);
assert.equal(rules.isPediatricPatient({ patientAge: 7 }), true);
assert.equal(rules.isPediatricPatient({ patientAgeGroup: "pediatric" }), true);
assert.equal(rules.isPediatricPatient({ patientAge: 8 }), false);
assert.equal(rules.isPediatricPatient({ patientAge: null, patientAgeGroup: "adult" }), false);
assert.equal(rules.isHighRiskDose("morphine", 5, { patientAge: 6 }), true);
assert.equal(rules.isHighRiskDose("morphine", 4, { patientAge: 6 }), true);
assert.equal(rules.isHighRiskDose("morphine", 2, { patientAge: 6 }), false);
assert.equal(rules.isHighRiskDose("fentanyl", 10, { patientAgeGroup: "pediatric" }), true);
assert.equal(rules.isHighRiskDose("fentanyl", 4, { patientAgeGroup: "pediatric" }), false);
assert.equal(rules.isHighRiskDose("morphine", 10, { patientAge: 12 }), false);

// Vitals reassessment interval varies by triage color - red tightest (10m), yellow (20m),
// green loosest (30m). Unset/unrecognized triage (e.g. freshly created, not yet MSTART-triaged)
// defaults to the red interval - most conservative until an actual color is known.
assert.deepEqual(rules.vitalsTimer(patient(), baseTime + 2 * 60 * 1000), {
  cls: "ok",
  minutes: 2,
  remainingMinutes: 8,
});
assert.deepEqual(rules.vitalsTimer(patient(), baseTime + 9 * 60 * 1000), {
  cls: "warn",
  minutes: 9,
  remainingMinutes: 1,
});
assert.deepEqual(rules.vitalsTimer(patient(), baseTime + 11 * 60 * 1000), {
  cls: "overdue",
  minutes: 11,
  remainingMinutes: 0,
});
assert.deepEqual(rules.vitalsTimer(patient({ triage: "yellow" }), baseTime + 15 * 60 * 1000), {
  cls: "ok",
  minutes: 15,
  remainingMinutes: 5,
});
assert.deepEqual(rules.vitalsTimer(patient({ triage: "yellow" }), baseTime + 21 * 60 * 1000), {
  cls: "overdue",
  minutes: 21,
  remainingMinutes: 0,
});
assert.deepEqual(rules.vitalsTimer(patient({ triage: "green" }), baseTime + 25 * 60 * 1000), {
  cls: "ok",
  minutes: 25,
  remainingMinutes: 5,
});
assert.deepEqual(rules.vitalsTimer(patient({ triage: "green" }), baseTime + 31 * 60 * 1000), {
  cls: "overdue",
  minutes: 31,
  remainingMinutes: 0,
});

assert.equal(rules.vitalsIntervalMsFor("red"), 10 * 60 * 1000);
assert.equal(rules.vitalsIntervalMsFor("yellow"), 20 * 60 * 1000);
assert.equal(rules.vitalsIntervalMsFor("green"), 30 * 60 * 1000);
assert.equal(rules.vitalsIntervalMsFor("pending"), 10 * 60 * 1000);
assert.equal(rules.vitalsIntervalMsFor(undefined), 10 * 60 * 1000);

assert.equal(rules.isVitalsOverdue(patient({ triage: "yellow" }), baseTime + 15 * 60 * 1000), false);
assert.equal(rules.isVitalsOverdue(patient({ triage: "yellow" }), baseTime + 21 * 60 * 1000), true);
assert.equal(rules.isVitalsOverdue(patient({ triage: "green" }), baseTime + 25 * 60 * 1000), false);
assert.equal(rules.isVitalsOverdue(patient({ triage: "green" }), baseTime + 31 * 60 * 1000), true);
assert.equal(rules.isVitalsOverdue(patient({ triage: "black" }), baseTime + 60 * 60 * 1000), false);

// Tourniquet review: notice (heads-up) at 45m, yellow/warn at 60m, red/critical at 120m.
assert.deepEqual(
  rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + 30 * 60 * 1000),
  { cls: "", stage: "", minutes: 30, limb: "right leg" },
);
assert.deepEqual(
  rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + 45 * 60 * 1000),
  { cls: "notice", stage: "notice", minutes: 45, limb: "right leg" },
);
assert.deepEqual(
  rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + 61 * 60 * 1000),
  { cls: "warn", stage: "warn", minutes: 61, limb: "right leg" },
);
// 100 minutes (owner, 2026-10-26): a decision point before the medic's 120-minute release window
// closes. Same orange colour (cls), its own alert stage.
assert.deepEqual(
  rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + 99 * 60 * 1000),
  { cls: "warn", stage: "warn", minutes: 99, limb: "right leg" },
);
assert.deepEqual(
  rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + 100 * 60 * 1000),
  { cls: "warn", stage: "decision", minutes: 100, limb: "right leg" },
);
assert.equal(rules.TOURNIQUET_DECISION_MS, 100 * 60 * 1000);
assert.deepEqual(
  rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + 121 * 60 * 1000),
  { cls: "critical", stage: "critical", minutes: 121, limb: "right leg" },
);

// Device silence: one canonical 10-minute threshold shared across the medic load board,
// the command-view device panel, and the Dead Man's Switch watchdog row (previously three
// different values: 4m/5m/>5m).
assert.equal(rules.isDeviceSilent(baseTime, baseTime + 9 * 60 * 1000), false);
assert.equal(rules.isDeviceSilent(baseTime, baseTime + 11 * 60 * 1000), true);
assert.equal(rules.isDeviceSilent(0, baseTime), true);
assert.equal(rules.isDeviceSilent(null, baseTime), true);

// Inventory burn-rate / stock-out risk (docs/C5_SENTINEL_SAR_MVP_SPEC_v1.2.md §10.3):
// burn rate = items consumed per 10m, stock-out risk = current stock / recent burn rate.
assert.equal(rules.supplyCriticalThreshold(5), 2);
assert.equal(rules.supplyCriticalThreshold(8), 3);
assert.equal(rules.supplyRiskTier(1, 5, 2), "critical");
assert.equal(rules.supplyRiskTier(3, 5, 2), "warning");
assert.equal(rules.supplyRiskTier(6, 5, 2), "ok");

const supplyEvents = [
  { type: "SUPPLY_CONSUMED", local_timestamp: new Date(baseTime - 2 * 60 * 1000).toISOString(), payload_json: { item_type: "tourniquets", quantity_delta: -2 } },
  { type: "SUPPLY_CONSUMED", local_timestamp: new Date(baseTime - 9 * 60 * 1000).toISOString(), payload_json: { item_type: "tourniquets", quantity_delta: -1 } },
  { type: "SUPPLY_CONSUMED", local_timestamp: new Date(baseTime - 11 * 60 * 1000).toISOString(), payload_json: { item_type: "tourniquets", quantity_delta: -5 } },
  { type: "SUPPLY_CONSUMED", local_timestamp: new Date(baseTime - 1 * 60 * 1000).toISOString(), payload_json: { item_type: "tourniquets", quantity_delta: 3 } },
  { type: "SUPPLY_CONSUMED", local_timestamp: new Date(baseTime - 1 * 60 * 1000).toISOString(), payload_json: { item_type: "pressureDressings", quantity_delta: -4 } },
];
// -11m falls outside the 10-minute window and a positive delta is a restock, not burn - both excluded.
assert.equal(rules.supplyBurnRatePer10Min(supplyEvents, "tourniquets", baseTime), 3);
assert.equal(rules.supplyBurnRatePer10Min(supplyEvents, "pressureDressings", baseTime), 4);
assert.equal(rules.supplyBurnRatePer10Min(supplyEvents, "blankets", baseTime), 0);

assert.equal(rules.minutesToStockout(6, 3), 20);
assert.equal(rules.minutesToStockout(6, 0), null);
assert.equal(rules.minutesToStockout(0, 3), 0);

assert.equal(rules.supplyBurnAlertLevel({ remaining: 1, warningThreshold: 5, criticalThreshold: 2, minutesToStockout: null }), "CRITICAL");
assert.equal(rules.supplyBurnAlertLevel({ remaining: 4, warningThreshold: 5, criticalThreshold: 2, minutesToStockout: null }), "HIGH");
assert.equal(rules.supplyBurnAlertLevel({ remaining: 10, warningThreshold: 5, criticalThreshold: 2, minutesToStockout: 10 }), "CRITICAL");
assert.equal(rules.supplyBurnAlertLevel({ remaining: 10, warningThreshold: 5, criticalThreshold: 2, minutesToStockout: 25 }), "HIGH");
assert.equal(rules.supplyBurnAlertLevel({ remaining: 10, warningThreshold: 5, criticalThreshold: 2, minutesToStockout: 40 }), null);

// MSTART black only after the airway was opened (owner 2026-11-28/29). A rate of 0 without a
// recorded airway opening is red ("open the airway and recheck"), never an automatic black.
assert.equal(rules.computeMstartTriage({ rr: 0 }), "red");
assert.equal(rules.computeMstartTriage({ rr: 0, airwayOpened: false }), "red");
assert.equal(rules.computeMstartTriage({ rr: 0, airwayOpened: "yes" }), "red"); // only a real true counts
assert.equal(rules.computeMstartTriage({ rr: 0, airwayOpened: true }), "black");
assert.equal(rules.computeMstartTriage({ rr: 0, airwayOpened: true, bp_estimate: "radial", avpu: "A" }), "black");
assert.equal(rules.computeMstartTriage({ rr: null, airwayOpened: true }), "yellow"); // not counted is not apnoea
{
  const s0 = rules.suggestMstartTriage({ vitals: { rr: 0 } });
  assert.equal(s0.triage, "red");
  assert.match(s0.reason, /פתח נתיב אוויר/);
  assert.equal(rules.suggestMstartTriage({ vitals: { rr: 0, airwayOpened: true } }).triage, "black");
  // Children: no JumpSTART rescue breaths (owner 2026-11-29), same rule as adults.
  assert.equal(rules.suggestMstartTriage({ vitals: { rr: 0, age: 5 } }).triage, "red");
  assert.equal(rules.suggestMstartTriage({ vitals: { rr: 0, age: 5, airwayOpened: true } }).triage, "black");
}
assert.equal(rules.computeMstartTriage({ rr: 34, bp_estimate: "radial", avpu: "A", spo2: 98 }), "red");
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "absent", avpu: "A", spo2: 98 }), "red");
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial", avpu: "V", spo2: 98 }), "red");
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial", avpu: "A", spo2: 91 }), "red");
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial", avpu: "A", spo2: 98 }), "yellow"); // green only for those who walk (owner 2026-12-30)
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "weak", avpu: "A", spo2: 98 }), "red"); // as in the sweep (owner 2026-12-30)
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial_strong", avpu: "A", spo2: 98 }), "yellow");
for (const walks of [{ mstart: { walking: "yes" } }, { rapidWalking: true }, { immediate: { walking: true } }]) {
  assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial_strong", avpu: "A", spo2: 98 }, walks), "green");
  for (const bad of [{ rr: 36 }, { rr: 0 }, { bp_estimate: "radial_weak" }, { avpu: "P" }, { spo2: 90 }]) {
    assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial_strong", avpu: "A", spo2: 98, ...bad }, walks), "red", JSON.stringify(bad));
  }
}
for (const no of [{ mstart: { walking: "no" } }, { rapidWalking: false }, { rapidWalking: false, immediate: { walking: true } }, {}]) assert.equal(rules.casualtyWalks(no), false);
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "radial_weak", avpu: "A", spo2: 98 }), "red");
assert.equal(rules.computeMstartTriage({ bp_estimate: "radial_weak" }), "red"); // enough by itself
assert.deepEqual(rules.suggestMstartTriage({ vitals: { rr: 16, bp_estimate: "radial_weak", avpu: "A", spo2: 98 } }), { triage: "red", reason: "דופק רדיאלי חלש", reasons: ["דופק רדיאלי חלש"] });
assert.equal(rules.suggestMstartTriage({ vitals: { rr: 34, bp_estimate: "weak" } }).reason, "נשימות 34/דקה · דופק רדיאלי חלש");
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: "carotid_weak", avpu: "A", spo2: 98 }), "red");
assert.equal(rules.computeMstartTriage({ rr: 16, bp_estimate: null, avpu: null, spo2: null }), "yellow");

assert.deepEqual(
  rules.suggestMstartTriage({ vitals: { rr: 16, bp_estimate: "radial", avpu: "A", spo2: 98 } }),
  { triage: "yellow", reason: "מדדים תקינים — ירוק רק למי שהולך", reasons: [] },
);
assert.equal(
  rules.suggestMstartTriage({ vitals: { rr: 8, bp_estimate: "carotid", avpu: "P", spo2: 90 } }).triage,
  "red",
);

// suggestedSweepColor: the live MSTART sweep classifier (walking/breathing/perfusion/AVPU/trapped
// qualitative fields, not full vitals). This is the function actually called during the fast
// first-pass sweep in index.html — distinct from suggestMstartTriage, which runs later during
// full-vitals re-triage. Previously had zero test coverage despite making the sweep's black/red call.
assert.equal(rules.suggestedSweepColor({ walking: "yes" }), "green");
// Whoever needed the airway opened is red, also when breathing after it (owner 2026-12-30); black only when not.
for (const after of ["yes", "unsure", null]) {
  assert.equal(rules.suggestedSweepColor({ walking: "no", breathing: "yes", perfusion: "radial_strong", avpu: "A", airwayOpened: true, breathingAfterAirway: after }), "red", String(after));
}
// A red finding beats "walking" (owner 2026-12-30).
for (const bad of [{ avpu: "V" }, { avpu: "P" }, { avpu: "U" }, { perfusion: "absent" }, { perfusion: "carotid_only" }, { perfusion: "radial_weak" }, { breathing: "no" }]) {
  assert.equal(rules.suggestedSweepColor({ walking: "yes", ...bad }), "red", JSON.stringify(bad));
}
assert.equal(
  rules.suggestedSweepColor({ breathing: "no", airwayOpened: true, breathingAfterAirway: "no" }),
  "black",
);
assert.equal(rules.suggestedSweepColor({ breathing: "no", airwayOpened: false }), "red");
assert.equal(
  rules.suggestedSweepColor({ breathing: "no", airwayOpened: true, breathingAfterAirway: "yes" }),
  "red",
);
// JumpSTART breathing bands for children under 8 (owner 2026-11-29): red below 15 or above 45.
{
  const okVitals = { bp_estimate: "radial", avpu: "A", spo2: 98 };
  const walks = { mstart: { walking: "yes" } }; // green is only for those who walk
  const child = { patientAge: 6, ...walks };
  const adult = { patientAge: 30, ...walks };
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, child), "red");    // slow for a child
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, adult), "green"); // fine for an adult
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 14 }, child), "red");
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 15 }, child), "green"); // edge: 15 is in band
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 36 }, child), "green"); // normal toddler rate
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 36 }, adult), "red");
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 45 }, child), "green"); // edge: 45 is in band
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 46 }, child), "red");
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAgeGroup: "pediatric" }), "red");
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: 8, ...walks }), "green"); // 8 = adult (cutoff)
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }), "yellow");        // no patient = adult bands, and nobody said they walk
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: 7 }), "red");    // 7: child
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: 9, ...walks }), "green");  // 9: adult
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: 0, patientAgeGroup: "pediatric" }), "red"); // infant
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: "abc", ...walks }), "green"); // unreadable age: adult
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: "abc", patientAgeGroup: "pediatric" }), "red");
  // the existing isPediatricPatient rule: a stated pediatric group or an age under 8 makes a child
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 12 }, { patientAge: 5, patientAgeGroup: "adult" }), "red");
  for (const [rr, want] of [[14, "red"], [15, "green"], [45, "green"], [46, "red"]]) {
    assert.equal(rules.suggestMstartTriage({ vitals: { ...okVitals, rr }, patient: child }).triage, want, `suggest child rr ${rr}`);
  }
  assert.equal(rules.computeMstartTriage({ ...okVitals, rr: 0 }, child), "red");      // apnoea: same airway rule
  const s = rules.suggestMstartTriage({ vitals: { ...okVitals, rr: 12 }, patient: child });
  assert.equal(s.triage, "red");
  assert.ok(s.reasons.some((r) => r.includes("ילד: 15-45")), `child reason names the band (got ${JSON.stringify(s.reasons)})`);
  assert.equal(rules.suggestMstartTriage({ vitals: { ...okVitals, rr: 12 }, patient: adult }).triage, "green");
  assert.equal(rules.suggestMstartTriage({ vitals: { ...okVitals, rr: 36 }, patient: child }).triage, "green"); // normal toddler rate
  assert.equal(rules.suggestMstartTriage({ vitals: { ...okVitals, rr: 36 }, patient: adult }).triage, "red");
}

// Breathing with no palpable pulse is profound shock or a missed pulse: red, never black (owner 2026-11-28).
assert.equal(rules.suggestedSweepColor({ breathing: "yes", perfusion: "absent" }), "red");
assert.equal(rules.suggestedSweepColor({ perfusion: "absent" }), "red"); // breathing not yet checked
assert.equal(rules.suggestedSweepColor({ breathing: "unsure", perfusion: "absent" }), "red");
assert.equal(rules.suggestedSweepColor({ breathing: "yes", perfusion: "carotid_only" }), "red");
assert.equal(rules.suggestedSweepColor({ breathing: "yes", perfusion: "radial_weak" }), "red");
assert.equal(rules.suggestedSweepColor({ breathing: "yes", perfusion: "radial_strong", avpu: "V" }), "red");
assert.equal(
  rules.suggestedSweepColor({ breathing: "yes", perfusion: "radial_strong", avpu: "A", trapped: "trapped" }),
  "yellow",
);
assert.equal(
  rules.suggestedSweepColor({ breathing: "yes", perfusion: "radial_strong", avpu: "A", trapped: "immobile" }),
  "yellow",
);
assert.equal(
  rules.suggestedSweepColor({ breathing: "yes", perfusion: "radial_strong", avpu: "A" }),
  "yellow",
);
assert.equal(
  rules.suggestedSweepColor({ walking: "no", overrideReason: "medic override", color: "red" }),
  "red",
);
assert.equal(
  rules.suggestedSweepColor({ walking: "yes", lifeThreateningHemorrhage: true }),
  "red",
);

assert.deepEqual(
  rules.detectDeterioration({ pulse: 100, spo2: 98, avpu: "A" }, { pulse: 70, spo2: 92, avpu: "P" }),
  ["⬇ SpO₂ 98→92%", "⬇ AVPU A→P", "⚡ דופק 100→70"],
);
// Breathing rate climbing: rise of 8/min or more, ending at 21 or above.
assert.deepEqual(rules.detectDeterioration({ rr: 16 }, { rr: 24 }), ["⬆ נשימות 16→24"]);
assert.deepEqual(rules.detectDeterioration({ rr: 14 }, { rr: 20 }), []);   // rise 6, still normal
assert.deepEqual(rules.detectDeterioration({ rr: 18 }, { rr: 24 }), []);   // rise 6: counting noise
assert.deepEqual(rules.detectDeterioration({ rr: 10 }, { rr: 18 }), []);   // back towards normal
assert.deepEqual(rules.detectDeterioration({ rr: 13 }, { rr: 21 }), ["⬆ נשימות 13→21"]);
assert.deepEqual(rules.detectDeterioration({ rr: 28 }, { rr: 18 }), []);   // falling is not this flag
assert.deepEqual(rules.detectDeterioration({ rr: 16 }, { rr: null }), []); // not counted this time
assert.deepEqual(rules.detectDeterioration({ rr: 0 }, { rr: 12 }), []);    // apnoea -> breathing: MSTART's call
// Rising rate for children under 8 (owner 2026-12-11): the same rise of 8, ending above the top of
// normal for the age (PALS 2015): infant 46 (54 capped at the red line), 1-2 y 38, 3-5 y 29, 6-7 y 26,
// no age 26. Adults unchanged (21).
{
  const ped = (age, band) => ({ patientAgeGroup: "pediatric", patientAgeBand: band, patientAge: age });
  assert.equal(rules.rrRiseFloor(ped(1, "infant")), 38);          // infant band default age 1: the age decides, as on other phones
  assert.equal(rules.rrRiseFloor(ped(3, "infant")), 29);          // infant band, slider moved to 3
  assert.equal(rules.rrRiseFloor(ped(null, "infant")), 46);       // infant band, no age at all
  assert.equal(rules.rrRiseFloor({ patientAgeGroup: "pediatric", patientAge: 0 }), 46); // age 0 from another phone
  assert.equal(rules.rrRiseFloor(ped(0, "child")), 46);           // slider at 0
  assert.equal(rules.rrRiseFloor(ped(1, "child")), 38);
  assert.equal(rules.rrRiseFloor(ped(2, "child")), 38);
  assert.equal(rules.rrRiseFloor(ped(3, "child")), 29);
  assert.equal(rules.rrRiseFloor(ped(5, "child")), 29);
  assert.equal(rules.rrRiseFloor(ped(6, "child")), 26);
  assert.equal(rules.rrRiseFloor(ped(7, "child")), 26);           // also the child band's default
  assert.equal(rules.rrRiseFloor({ patientAgeGroup: "pediatric", patientAge: 1 }), 38); // another phone: more sensitive
  assert.equal(rules.rrRiseFloor({ patientAgeGroup: "pediatric" }), 26);               // no age
  assert.equal(rules.rrRiseFloor({ patientAgeGroup: "pediatric", patientAge: "abc" }), 26);
  assert.equal(rules.rrRiseFloor({ patientAgeGroup: "pediatric", patientAge: -1 }), 26);
  assert.equal(rules.rrRiseFloor({ patientAge: 30 }), 21);
  assert.equal(rules.rrRiseFloor({ patientAge: 8 }), 21);          // 8 = adult
  assert.equal(rules.rrRiseFloor(undefined), 21);
  const kid = ped(7, "child"), toddler = ped(2, "child"), preschool = ped(4, "child"), baby = ped(0, "infant");
  assert.deepEqual(rules.detectDeterioration({ rr: 18 }, { rr: 26 }, kid), ["⬆ נשימות 18→26"]);
  assert.deepEqual(rules.detectDeterioration({ rr: 18 }, { rr: 29 }, kid), ["⬆ נשימות 18→29"]); // the case 12/32 missed
  assert.deepEqual(rules.detectDeterioration({ rr: 18 }, { rr: 25 }, kid), []);   // +7
  assert.deepEqual(rules.detectDeterioration({ rr: 17 }, { rr: 25 }, kid), []);   // ends at 25, still normal
  assert.deepEqual(rules.detectDeterioration({ rr: 22 }, { rr: 30 }, preschool), ["⬆ נשימות 22→30"]);
  assert.deepEqual(rules.detectDeterioration({ rr: 20 }, { rr: 28 }, preschool), []); // top of normal at 3-5
  assert.deepEqual(rules.detectDeterioration({ rr: 26 }, { rr: 36 }, toddler), []);   // normal toddler
  assert.deepEqual(rules.detectDeterioration({ rr: 30 }, { rr: 38 }, toddler), ["⬆ נשימות 30→38"]);
  assert.deepEqual(rules.detectDeterioration({ rr: 30 }, { rr: 40 }, baby), []);      // crying infant
  assert.deepEqual(rules.detectDeterioration({ rr: 38 }, { rr: 46 }, baby), ["⬆ נשימות 38→46"]);
  assert.deepEqual(rules.detectDeterioration({ rr: 16 }, { rr: 24 }), ["⬆ נשימות 16→24"]);          // adult unchanged
  assert.deepEqual(rules.detectDeterioration({ rr: 12 }, { rr: 20 }, { patientAge: 30 }), []);      // adult ends at 20
  assert.deepEqual(rules.detectDeterioration({ rr: 20 }, { rr: 0 }, kid), ["⛔ לא נושם — פתח נתיב אוויר ובדוק שוב"]);
}

// WP-48: a newly counted rate of 0 is a deterioration (it no longer suggests black by itself).
assert.deepEqual(rules.detectDeterioration({ rr: 16 }, { rr: 0 }), ["⛔ לא נושם — פתח נתיב אוויר ובדוק שוב"]);
assert.deepEqual(rules.detectDeterioration({ rr: null }, { rr: 0 }), ["⛔ לא נושם — פתח נתיב אוויר ובדוק שוב"]);
assert.deepEqual(rules.detectDeterioration({ rr: 0 }, { rr: 0 }), ["⛔ לא נושם — פתח נתיב אוויר ובדוק שוב"]); // still apnoeic: flag again
assert.deepEqual(rules.detectDeterioration({ rr: 16 }, { rr: 1 }), []);    // 1 is not apnoea (MSTART: red by rate)

// Deterioration from readings pulled from other phones (medical chamal, owner 2026-12-29).
{
  const T = 1_800_000_000_000, at = (m) => T + m * 60000;
  const ok = { rr: 16, pulse: 90, spo2: 98, avpu: "A", bp_estimate: "radial" };
  const yellow = { triage: "yellow", patientStatus: "stabilizing" }, red = { triage: "red" };
  const run = (list, p = yellow) => { const r = rules.deteriorationFromReadings(list, p); if (r) delete r.items; return r; };
  assert.equal(run([]), null);
  assert.equal(run([{ at: at(0), vitals: ok }]), null);
  assert.equal(run([{ at: at(0), vitals: ok }, { at: at(10), vitals: ok }]), null);
  // Any order in; a vital not re-measured keeps its last known value.
  assert.deepEqual(run([{ at: at(20), vitals: { ...ok, spo2: 95, rr: null } }, { at: at(10), vitals: { ...ok, spo2: null } }, { at: at(0), vitals: { ...ok, spo2: 100 } }]),
    { at: at(20), flags: ["⬇ SpO₂ 100→95%"], suggestsRed: false });
  // Only the newest reading counts: worse, then steady, is not flagged again.
  assert.equal(run([{ at: at(0), vitals: { ...ok, pulse: 130 } }, { at: at(5), vitals: ok }, { at: at(15), vitals: ok }]), null);
  assert.deepEqual(run([{ at: at(0), vitals: ok }, { at: at(5), vitals: { ...ok, pulse: 72 } }]).flags, ["⚡ דופק 90→72"]); // 20%, under 25 beats
  assert.deepEqual(run([{ at: at(0), vitals: ok }, { at: at(5), vitals: { ...ok, bp_estimate: "radial_weak" } }]).flags, ["⬇ החמרה במישוש הדופק"]);
  // Sharp drop: 20% of the pulse, checks at most 30 minutes apart; not counted is not zero.
  const pulse = (a, b, m, p) => run([{ at: at(0), vitals: { ...ok, pulse: a } }, { at: at(m), vitals: { ...ok, pulse: b } }], p);
  assert.deepEqual(pulse(100, 80, 30).flags, ["⚡ דופק 100→80"]);
  assert.equal(pulse(100, 81, 5), null);
  assert.equal(pulse(100, 80, 31), null);
  assert.equal(pulse(100, null, 5), null);
  // The pulse felt by hand, as on the phone that felt it (owner 2026-12-30). On a red casualty, so the
  // colour the values suggest does not matter.
  const felt = (m, bp, age) => ({ at: at(m), vitals: { ...ok, bp_estimate: bp }, ...(age ? { bpAgeMin: age } : {}) });
  const worse = ["⬇ החמרה במישוש הדופק"], noRadial = ["⬇ מישוש ראשון: אין דופק רדיאלי"];
  assert.equal(run([felt(0, null), felt(5, "radial_weak")], red), null);                 // a first weak one is no drop
  assert.deepEqual(run([felt(0, null), felt(5, "carotid_weak")], red).flags, noRadial);   // no radial pulse at all is
  assert.deepEqual(run([felt(0, "radial_weak"), felt(5, "absent")], red).flags, worse);
  assert.equal(run([felt(0, "carotid"), felt(5, "carotid_weak")], red), null);            // old name, same answer
  assert.equal(run([felt(0, "radial_strong"), felt(5, null), felt(10, "radial_strong", 10)], red), null);
  // Carried on, not felt: never a new drop, and what it hides is compared by when it was felt.
  assert.equal(run([felt(0, "radial_strong"), felt(5, "radial_weak", 20)], red), null);
  assert.deepEqual(run([felt(0, "radial_strong"), felt(20, "radial_strong", 20), felt(28, "radial_weak")], red).flags, worse);
  assert.equal(run([felt(0, "radial_strong"), felt(20, "radial_strong", 20), felt(35, "radial_weak")], red), null); // felt 35 minutes ago
  assert.deepEqual(run([felt(0, "radial_strong"), felt(30, "radial_weak")], red).flags, worse);
  assert.equal(run([felt(0, "radial_strong"), felt(31, "radial_weak")], red), null);
  // A check that did not take a vital never clears its alert; measuring it again does (owner 2026-12-31).
  assert.deepEqual(run([felt(0, "radial_strong"), felt(5, "absent"), felt(10, "radial_strong", 10)], red), { at: at(5), flags: worse, suggestsRed: false });
  assert.deepEqual(run([felt(0, "radial_strong"), felt(5, "absent"), felt(10, null)], red).flags, worse);
  assert.deepEqual(run([felt(0, "radial_strong"), felt(5, "absent"), felt(10, "absent", 5)], red).flags, worse);
  assert.equal(run([felt(0, "radial_strong"), felt(5, "absent"), felt(10, "absent")], red), null);          // felt again, not worse
  assert.equal(run([felt(0, "radial_strong"), felt(5, "absent"), felt(10, "radial_strong")], red), null);
  assert.equal(run([felt(0, "radial_strong"), felt(5, "absent"), felt(15, "radial_strong", 5)], red), null); // felt at 10 by a check that never arrived
  assert.equal(run([felt(0, "radial_strong"), felt(5, "absent"), felt(10, "radial_strong", 10)]).suggestsRed, true);
  const only = (m, v, more) => ({ at: at(m), vitals: v, ...more });
  assert.deepEqual(run([only(0, { spo2: 98 }), only(5, { spo2: 90 }), only(10, { pulse: 90 })], red).flags, ["⬇ SpO₂ 98→90%"]);
  assert.deepEqual(run([only(0, { avpu: "A" }), only(5, { avpu: "P" }), only(10, { avpu: "P" }, { avpuAgeMin: 5 })], red).flags, ["⬇ AVPU A→P"]);
  assert.equal(run([only(0, { avpu: "A" }), only(5, { avpu: "P" }), only(10, { avpu: "P" })], red), null);
  assert.equal(run([only(0, { avpu: "A" }), only(5, { avpu: "P" }, { avpuAgeMin: 20 })], red), null);       // carried on is no change
  assert.deepEqual(run([only(0, { rr: 16 }), only(5, { rr: 0 }), only(10, { pulse: 90 })], red).at, at(5));
  // Each alert is covered by itself: "בטיפול" on the drop does not hide what a later check found.
  const drop = [only(0, { spo2: 98, avpu: "A" }), only(5, { spo2: 90 }), only(10, { avpu: "V" })];
  assert.deepEqual(rules.deteriorationFromReadings(drop, red, (r) => r.at <= at(5)).flags, ["⬇ AVPU A→V"]);
  assert.equal(rules.deteriorationFromReadings(drop, red, () => true), null);
  assert.deepEqual(rules.deteriorationFromReadings([only(0, { spo2: 98 }), only(5, { spo2: 90 }), only(9, { avpu: "A" }), only(10, { avpu: "V" })], red).items.map((x) => [x.at, x.flag]),
    [[at(5), "⬇ SpO₂ 98→90%"], [at(10), "⬇ AVPU A→V"]]);                                           // each with its own time
  // Not red (outside the owner's decision): only what the newest check told.
  assert.equal(run([only(0, { ...ok, spo2: 100 }), only(5, { ...ok, spo2: 95 }), only(10, { ...ok, spo2: null })]), null);
  assert.deepEqual(run([only(0, { ...ok, spo2: 100 }), only(5, { ...ok, spo2: 95 }), only(10, { ...ok, spo2: null })], red).flags, ["⬇ SpO₂ 100→95%"]);
  // What a sweep found is told with a later check: as the finding before it (before), or carried on with its age.
  const told = (m, v, k, value, ageMin) => only(m, v, { before: { [k]: { value, ageMin } } }), reg = { ...red, createdAt: new Date(at(0)).toISOString() };
  assert.deepEqual(run([told(10, { bp_estimate: "radial_weak" }, "bp_estimate", "radial_strong", 10)], red).flags, worse);
  assert.deepEqual(run([told(50, { avpu: "P" }, "avpu", "A", 50)], red).flags, ["⬇ AVPU A→P"]);
  assert.equal(run([told(31, { bp_estimate: "radial_weak" }, "bp_estimate", "radial_strong", 31)], reg), null);
  // Worse in a sweep answered again, then confirmed or carried on: never hidden by the untold finding.
  assert.deepEqual(run([only(0, { avpu: "A" }), told(10, { avpu: "P" }, "avpu", "P", 5)], red).flags, ["⬇ AVPU A→P"]);
  assert.deepEqual(run([felt(0, "radial_strong"), told(10, { bp_estimate: "absent" }, "bp_estimate", "absent", 5)], red).flags, worse);
  assert.deepEqual(run([only(0, { avpu: "A" }), only(10, { avpu: "P" }, { avpuAgeMin: 5 })], red), { at: at(5), flags: ["⬇ AVPU A→P"], suggestsRed: false });
  assert.deepEqual(run([felt(0, "radial_strong"), felt(10, "absent", 5)], red).flags, worse);
  assert.equal(run([only(0, { avpu: "A" }), only(10, { avpu: "P" }, { avpuAgeMin: 5 }), only(15, { avpu: "P" })], red), null); // measured again, not worse
  assert.deepEqual(run([only(0, { avpu: "A" }), only(2, { avpu: "V" }, { avpuAgeMin: 1 })], red).flags, ["⬇ AVPU A→V"]); // a minute after the check
  assert.deepEqual(run([only(0, { pulse: 90 }), told(5, { bp_estimate: "absent" }, "bp_estimate", "absent", 1)], red).flags, noRadial);
  assert.equal(run([told(5, { bp_estimate: "absent" }, "bp_estimate", "absent", 5)], reg), null);  // the first check confirms the sweep
  assert.deepEqual(run([felt(0, "radial_strong"), felt(36, "radial_strong", 1), felt(40, "radial_weak")], red).flags, worse); // strong again at 35
  // The same finding told on by several phones: still one, and "בטיפול" on its first telling covers it.
  const relay = [only(0, { avpu: "A" }), only(5, { avpu: "P" }), only(15, { avpu: "P" }, { avpuAgeMin: 10 }), only(20, { avpu: "P" }, { avpuAgeMin: 14 })];
  assert.deepEqual(run(relay, red).flags, ["⬇ AVPU A→P"]);
  assert.equal(rules.deteriorationFromReadings(relay, red, (r) => r.at <= at(5)), null);
  assert.equal(rules.deteriorationFromReadings([relay[0], ...relay.slice(2)], red, (r) => r.at <= at(15)), null);
  // An older one carried on by a phone that never got the newer one changes nothing.
  assert.deepEqual(run([only(0, { avpu: "V" }), only(5, { avpu: "U" }), only(10, { avpu: "V" }, { avpuAgeMin: 10 })], red).flags, ["⬇ AVPU V→U"]);
  // A first check with no radial pulse: up to 30 minutes after the registration.
  assert.deepEqual(run([felt(30, "carotid_weak")], reg).flags, noRadial);
  assert.equal(run([felt(31, "carotid_weak")], reg), null);
  assert.equal(run([felt(10, "radial_weak")], reg), null);
  assert.equal(run([felt(0, "carotid_weak")], red), null);                                        // registration time not known
  assert.equal(run([{ ...felt(0, "carotid_weak"), registration: true }], reg), null);             // found while registering: no change
  assert.equal(run([felt(10, "carotid_weak", 10)], reg), null);                                   // carried on from the sweep
  // The same when the findings were only ever carried on; and one handled at its first telling stays handled.
  const carriedOn = [only(0, { avpu: "A" }), ...Array.from({ length: 60 }, (_, i) => only(10 + i * 10, { avpu: "P" }, { avpuAgeMin: 5 + i * 10 }))].reverse();
  const untold = [...Array.from({ length: 30 }, (_, i) => only(10 + i * 10, { avpu: "A" }, { avpuAgeMin: 10 + i * 10 })), ...Array.from({ length: 30 }, (_, i) => only(310 + i * 10, { avpu: "U" }, { avpuAgeMin: 5 + i * 10 }))].reverse();
  for (const l of [carriedOn, untold]) {
    assert.equal(run(l, red).flags.length, 1);
    assert.deepEqual(run(rules.keepReadings(l), red), run(l, red));
  }
  assert.equal(rules.deteriorationFromReadings(rules.keepReadings(carriedOn), red, (r) => r.at <= at(15)), null);
  // A long list never loses an open alert: a drop, then 60 checks without that vital.
  const long = [only(0, { spo2: 98 }), only(4, { pulse: 100 }), only(5, { spo2: 90, pulse: 79 }), ...Array.from({ length: 60 }, (_, i) => only(6 + i, { rr: 16 }))].reverse();
  const short = rules.keepReadings(long);
  assert.ok(short.length < 40);
  assert.deepEqual(run(short, red), run(long, red));
  assert.deepEqual(run(short, red).flags, ["⬇ SpO₂ 98→90%", "⚡ דופק 100→79"]);
  // Weak radial reads red (owner 2026-12-30), until a strong one is felt; one carried on from before it does not count.
  assert.equal(run([felt(0, null), felt(5, "radial_weak")]).suggestsRed, true);
  assert.equal(run([felt(0, "radial_weak"), felt(5, "radial_strong", 10)]).suggestsRed, true);
  assert.equal(run([felt(0, "radial_weak"), felt(5, "radial_strong")]), null);
  // Reads red while sorted yellow or not sorted; a casualty already red has its own alert.
  assert.deepEqual(run([{ at: at(0), vitals: { ...ok, rr: 34 } }]), { at: at(0), flags: [], suggestsRed: true });
  assert.equal(run([{ at: at(0), vitals: { ...ok, rr: 34 } }], { triage: null }).suggestsRed, true);
  assert.equal(run([{ at: at(0), vitals: { ...ok, rr: 34 } }], red), null);
  assert.equal(run([{ at: at(0), vitals: { ...ok, rr: 34 } }], { triage: "yellow", patientAgeGroup: "pediatric", patientAge: 4 }), null); // child band
  // Not breathing: always, also a red one; never for a black or dead casualty.
  assert.ok(run([{ at: at(0), vitals: { rr: 0 } }], red).flags[0].includes("לא נושם"));
  assert.equal(run([{ at: at(0), vitals: { rr: 0 } }], { triage: "black" }), null);
  assert.equal(run([{ at: at(0), vitals: { rr: 0 } }], { triage: null, patientStatus: "deceased" }), null);
}
assert.equal(rules.computeMstartTriage({ rr: 1, bp_estimate: "radial", avpu: "A", spo2: 98 }), "red");

// FINAL_PATIENT_STATUSES / canChangePatientStatus: once a patient reaches deceased,
// handed_over, evacuated, closed, or self_evacuated, mutation sites (handover, manual
// triage override, sweep color override) must refuse to overwrite them. "evacuating" is
// deliberately not final - a patient waiting at the site's evacuation point (נאפ״ל, נקודת איסוף פלוגתית) under
// the platoon commander's supervision must still be able to reach handed_over.
assert.equal(rules.isFinalPatientStatus("deceased"), true);
assert.equal(rules.isFinalPatientStatus("handed_over"), true);
assert.equal(rules.isFinalPatientStatus("evacuated"), true);
assert.equal(rules.isFinalPatientStatus("closed"), true);
assert.equal(rules.isFinalPatientStatus("self_evacuated"), true);
assert.equal(rules.isFinalPatientStatus("evacuating"), false);
assert.equal(rules.isFinalPatientStatus("stabilizing"), false);
assert.equal(rules.isFinalPatientStatus(undefined), false);

assert.equal(rules.canChangePatientStatus(patient({ patientStatus: "observing" })), true);
assert.equal(rules.canChangePatientStatus(patient({ patientStatus: "evacuating" })), true);
assert.equal(rules.canChangePatientStatus(patient({ patientStatus: "deceased" })), false);
assert.equal(rules.canChangePatientStatus(patient({ patientStatus: "handed_over" })), false);
assert.equal(rules.canChangePatientStatus(patient({ patientStatus: "evacuated" })), false);
assert.equal(rules.canChangePatientStatus(null), true);

// MDA classification is recorded beside field triage, never instead of it. The mismatch flag is
// informational only and never fires when either side is unknown.
assert.deepEqual([...rules.MDA_CLASSIFICATIONS], ["minor", "anxiety", "moderate", "serious", "critical", "deceased"]);
assert.equal(rules.isValidMdaClassification("serious"), true);
assert.equal(rules.isValidMdaClassification("red"), false);
assert.equal(rules.isValidMdaClassification(undefined), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("red", "critical"), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("red", "serious"), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("red", "minor"), true);
assert.equal(rules.mdaClassificationDiffersFromTriage("yellow", "moderate"), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("yellow", "serious"), true);
assert.equal(rules.mdaClassificationDiffersFromTriage("green", "anxiety"), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("green", "moderate"), true);
assert.equal(rules.mdaClassificationDiffersFromTriage("black", "deceased"), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("black", "critical"), true);
assert.equal(rules.mdaClassificationDiffersFromTriage("pending", "minor"), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("red", null), false);
assert.equal(rules.mdaClassificationDiffersFromTriage("red", "bogus"), false);

// Pre-evacuation report (database/050): the first medical staff on site enters it, after that only
// pc / cc (and admin) may change it. Same rule the server trigger applies.
for (const role of ["medic", "paramedic", "physician", "pc", "cc", "admin"]) {
  assert.equal(rules.canWritePreEvacuationReport(role, false), true, `${role} may enter the first report`);
}
for (const role of ["rpc", "rcc", "chamal", "logistics", "logistics_officer", undefined]) {
  assert.equal(rules.canWritePreEvacuationReport(role, false), false, `${role} may not enter it`);
}
for (const role of ["pc", "cc", "admin"]) {
  assert.equal(rules.canWritePreEvacuationReport(role, true), true, `${role} may change it`);
}
for (const role of ["medic", "paramedic", "physician", "rpc", "chamal"]) {
  assert.equal(rules.canWritePreEvacuationReport(role, true), false, `${role} may not change it once entered`);
}
assert.deepEqual(rules.PRE_EVAC_CONDITION_TO_TRIAGE, { light: "green", moderate: "yellow", severe: "red" });
assert.deepEqual(
  rules.normalizePreEvacuationGroups([
    { count: 3, condition: "light", evacuatedBy: "mda", destination: "  Hospital A  " },
    { count: "2", condition: "severe", evacuatedBy: "civilian" },
    { count: 1, condition: "moderate", evacuatedBy: "unknown-org", destination: "B" },
    { count: 0, condition: "light", evacuatedBy: "mda" },
    { count: 1.5, condition: "light", evacuatedBy: "mda" },
    { count: 4, condition: "critical", evacuatedBy: "mda" },
    { count: 10000, condition: "light", evacuatedBy: "mda" },
    null,
  ]),
  [
    { count: 3, condition: "light", evacuatedBy: "mda", destination: "Hospital A" },
    { count: 2, condition: "severe", evacuatedBy: "civilian", destination: "" },
    { count: 1, condition: "moderate", evacuatedBy: "other", destination: "B" },
  ],
);
assert.deepEqual(rules.normalizePreEvacuationGroups(undefined), []);
assert.equal(rules.normalizePreEvacuationGroups(Array.from({ length: 60 }, () => ({ count: 1, condition: "light" }))).length, 50);
assert.deepEqual(
  rules.preEvacuationTotals([
    { count: 3, condition: "light", evacuatedBy: "mda" },
    { count: 2, condition: "light", evacuatedBy: "self" },
    { count: 1, condition: "moderate", evacuatedBy: "fire" },
    { count: 4, condition: "severe", evacuatedBy: "united_hatzalah" },
    { count: 9, condition: "bogus" },
  ]),
  { light: 5, moderate: 1, severe: 4, total: 10 },
);

// D1: the phone alerts each tourniquet time level once, on its own clock.
assert.equal(rules.tourniquetAlertToRaise("", null), null);
assert.equal(rules.tourniquetAlertToRaise("notice", null), "notice");
assert.equal(rules.tourniquetAlertToRaise("notice", "notice"), null);
assert.equal(rules.tourniquetAlertToRaise("warn", "notice"), "warn");
assert.equal(rules.tourniquetAlertToRaise("critical", "warn"), "critical");
assert.equal(rules.tourniquetAlertToRaise("critical", "critical"), null);
// Opened after a long time closed: only the current level alerts, not every level missed.
assert.equal(rules.tourniquetAlertToRaise("critical", null), "critical");
// Never alerts downwards (e.g. a clock correction).
assert.equal(rules.tourniquetAlertToRaise("warn", "critical"), null);
// The 100-minute decision level sits between warn and critical.
assert.equal(rules.tourniquetAlertToRaise("decision", "warn"), "decision");
assert.equal(rules.tourniquetAlertToRaise("decision", "decision"), null);
assert.equal(rules.tourniquetAlertToRaise("critical", "decision"), "critical");
assert.equal(rules.tourniquetAlertToRaise("warn", "decision"), null);

// Past 120 minutes, one level per full hour (owner, 2026-10-26): 3h, 4h, 5h, 6h, ... Red colour kept.
const tqAt = (min) => rules.tourniquetTimer(patient({ tourniquet: { limb: "right leg", appliedAt: baseTime } }), baseTime + min * 60 * 1000);
assert.equal(tqAt(179).stage, "critical");
assert.deepEqual(tqAt(180), { cls: "critical", stage: "hours_3", minutes: 180, limb: "right leg" });
assert.equal(tqAt(239).stage, "hours_3");
assert.equal(tqAt(240).stage, "hours_4");
assert.equal(tqAt(360).stage, "hours_6");
assert.equal(tqAt(421).stage, "hours_7");
assert.equal(rules.TOURNIQUET_PHYSICIAN_RELEASE_MAX_MS, 6 * 60 * 60 * 1000);
assert.equal(rules.tourniquetAlertRank("critical"), 4);
assert.equal(rules.tourniquetAlertRank("hours_3"), 5);
assert.equal(rules.tourniquetAlertRank("hours_6"), 8);
assert.equal(rules.tourniquetAlertRank("hours_2"), 0);
assert.equal(rules.tourniquetAlertRank("bogus"), 0);
assert.equal(rules.tourniquetAlertRank("toString"), 0);
assert.equal(rules.tourniquetAlertToRaise("hours_3", "critical"), "hours_3");
assert.equal(rules.tourniquetAlertToRaise("hours_3", "hours_3"), null);
assert.equal(rules.tourniquetAlertToRaise("hours_4", "hours_3"), "hours_4");
// Opened after hours closed: only the current hour alerts, once.
assert.equal(rules.tourniquetAlertToRaise("hours_5", "warn"), "hours_5");
assert.equal(rules.tourniquetAlertToRaise("critical", "hours_4"), null);

// Converting a tourniquet to direct pressure (owner, 2026-10-26 / 27 / 11-08 / 11-26): medic and PC up
// to 120 min, paramedic and physician up to 6 h, other roles never.
{
  const M = 60 * 1000;
  const ok = (role, min) => rules.tourniquetConversionAllowed(role, min * M);
  assert.deepEqual(ok("medic", 120), { allowed: true, limitMs: 120 * M, reason: null });
  assert.deepEqual(ok("medic", 121), { allowed: false, limitMs: 120 * M, reason: "time" });
  assert.equal(ok("pc", 119).allowed, true);
  assert.equal(ok("pc", 121).reason, "time");
  assert.equal(ok("paramedic", 121).allowed, true);
  assert.equal(ok("paramedic", 241).allowed, true); // was the 4 h limit until 2026-11-26
  assert.deepEqual(ok("paramedic", 360), { allowed: true, limitMs: 360 * M, reason: null });
  assert.deepEqual(ok("paramedic", 361), { allowed: false, limitMs: 360 * M, reason: "time" });
  assert.deepEqual(ok("physician", 300), { allowed: true, limitMs: 360 * M, reason: null });
  assert.deepEqual(ok("physician", 360), { allowed: true, limitMs: 360 * M, reason: null });
  assert.deepEqual(ok("physician", 361), { allowed: false, limitMs: 360 * M, reason: "time" });
  // admin (owner 2026-11-08): every option open, with the physician's limits.
  assert.deepEqual(ok("admin", 300), { allowed: true, limitMs: 360 * M, reason: null });
  assert.deepEqual(ok("admin", 361), { allowed: false, limitMs: 360 * M, reason: "time" });
  assert.equal(rules.tourniquetConversionAllowed("admin", NaN).reason, "time_unknown");
  for (const role of ["cc", "chamal", "rpc", "rcc", "logistics_officer", "", undefined, "toString"]) {
    assert.deepEqual(rules.tourniquetConversionAllowed(role, 10 * M), { allowed: false, limitMs: null, reason: "role" }, String(role));
  }
  assert.equal(rules.tourniquetConversionAllowed("medic", NaN).reason, "time_unknown");
  assert.equal(rules.tourniquetConversionAllowed("paramedic", null).reason, "time_unknown");
  assert.deepEqual(rules.tourniquetConversionAllowed("physician", NaN), { allowed: false, limitMs: 360 * 60 * 1000, reason: "time_unknown" });
}

// Tourniquet time from the 4 digits written on the body (owner, 2026-11-08). Local time, no date.
{
  const at = (h, m) => new Date(2026, 10, 8, h, m, 0, 0).getTime();
  const now = at(14, 20);
  const parse = (code, n = now) => rules.parseTourniquetTimeCode(code, n);
  assert.deepEqual(parse("1355"), { ok: true, appliedAtMs: at(13, 55), minutesAgo: 25, needsConfirm: false });
  assert.deepEqual(parse("1420"), { ok: true, appliedAtMs: now, minutesAgo: 0, needsConfirm: false });
  // a watch up to 5 minutes fast counts as just now
  assert.deepEqual(parse("1422"), { ok: true, appliedAtMs: now, minutesAgo: 0, needsConfirm: false });
  assert.deepEqual(parse("1425"), { ok: true, appliedAtMs: now, minutesAgo: 0, needsConfirm: false });
  // 5-60 min later: not read; the medic chooses (type again / yesterday, offered here / no time)
  assert.deepEqual(parse("1426"), { ok: false, reason: "future", aheadMinutes: 6, yesterdayAtMs: new Date(2026, 10, 7, 14, 26).getTime(), yesterdayMinutesAgo: 1434 });
  assert.deepEqual(parse("1445"), { ok: false, reason: "future", aheadMinutes: 25, yesterdayAtMs: new Date(2026, 10, 7, 14, 45).getTime(), yesterdayMinutesAgo: 1415 });
  assert.deepEqual(parse("1520"), { ok: false, reason: "future", aheadMinutes: 60, yesterdayAtMs: new Date(2026, 10, 7, 15, 20).getTime(), yesterdayMinutesAgo: 1380 });
  // more than an hour later: yesterday, and asked about because it is more than 12 h ago
  assert.deepEqual(parse("1600"), { ok: true, appliedAtMs: new Date(2026, 10, 7, 16, 0).getTime(), minutesAgo: 1340, needsConfirm: true });
  // 13 h ago across midnight: asked about, not refused
  assert.deepEqual(parse("2351", at(12, 51)), { ok: true, appliedAtMs: new Date(2026, 10, 7, 23, 51).getTime(), minutesAgo: 780, needsConfirm: true });
  // more than 12 hours ago: accepted after confirmation
  assert.deepEqual(parse("0130"), { ok: true, appliedAtMs: at(1, 30), minutesAgo: 770, needsConfirm: true });
  assert.equal(parse("0220").needsConfirm, false); // exactly 12 h
  // across midnight: 2350 entered at 00:20 is yesterday, 30 minutes ago
  assert.deepEqual(parse("2350", at(0, 20)), { ok: true, appliedAtMs: new Date(2026, 10, 7, 23, 50).getTime(), minutesAgo: 30, needsConfirm: false });
  assert.deepEqual(parse("0030", at(0, 20)), { ok: false, reason: "future", aheadMinutes: 10, yesterdayAtMs: new Date(2026, 10, 7, 0, 30).getTime(), yesterdayMinutesAgo: 1430 });
  // yesterday afternoon seen early in the morning, within 12 h: fine
  assert.deepEqual(parse("1500", at(1, 0)), { ok: true, appliedAtMs: new Date(2026, 10, 7, 15, 0).getTime(), minutesAgo: 600, needsConfirm: false });
  for (const bad of ["", null, undefined, "930", "09:30", "2400", "1260", "abcd", "12345"]) {
    assert.deepEqual(parse(bad), { ok: false, reason: "format" }, String(bad));
  }
}

// "Remind me later" on tourniquet alerts (owner, 2026-10-26): delay length and count per level;
// the last allowed delay escalates to command; then no more delays.
assert.deepEqual(rules.tourniquetSnoozeOption("notice", 0), { minutes: 5, used: 1, max: 2, escalates: false });
assert.deepEqual(rules.tourniquetSnoozeOption("warn", 1), { minutes: 5, used: 2, max: 2, escalates: true });
assert.equal(rules.tourniquetSnoozeOption("warn", 2), null);
assert.deepEqual(rules.tourniquetSnoozeOption("decision", 0), { minutes: 2, used: 1, max: 1, escalates: true });
assert.equal(rules.tourniquetSnoozeOption("decision", 1), null);
assert.deepEqual(rules.tourniquetSnoozeOption("critical", undefined), { minutes: 1, used: 1, max: 1, escalates: true });
assert.equal(rules.tourniquetSnoozeOption("critical", 1), null);
assert.equal(rules.tourniquetSnoozeOption("", 0), null);

// PC review of a deteriorating casualty (WP-26).
assert.equal(rules.priorityRecommendationDirection("yellow", "red"), "worse");
assert.equal(rules.priorityRecommendationDirection("red", "black"), "worse");
assert.equal(rules.priorityRecommendationDirection("red", "yellow"), "better");
assert.equal(rules.priorityRecommendationDirection("yellow", "green"), "better");
assert.equal(rules.priorityRecommendationDirection("red", "red"), null);
assert.equal(rules.priorityRecommendationDirection("pending", "green"), "worse");
assert.equal(rules.priorityRecommendationDirection("red", null), null);
assert.equal(rules.priorityRecommendationDirection("black", "red"), "worse");
for (const [triage, bp, keeps] of [["red", "radial_weak", true], ["red", "weak", true], ["red", "radial_strong", false], ["red", null, false], ["yellow", "radial_weak", false]]) {
  assert.equal(rules.weakPulseKeepsRed(triage, bp), keeps, `${triage} ${bp}`);
}
assert.equal(rules.priorityRecommendationDirection("green", "yellow"), "worse");
// Yellow trend (WP-26 follow-up, option B).
assert.equal(rules.nextDeteriorationStreak(0, true), 1);
assert.equal(rules.nextDeteriorationStreak(1, true), 2);
assert.equal(rules.nextDeteriorationStreak(2, false), 0);
assert.equal(rules.nextDeteriorationStreak(3, true, true), 1);
assert.equal(rules.nextDeteriorationStreak(3, false, true), 0);
assert.equal(rules.nextDeteriorationStreak(undefined, true), 1);
assert.equal(rules.shouldPromptYellowTrend("yellow", 1, false), false);
assert.equal(rules.shouldPromptYellowTrend("yellow", 2, false), true);
assert.equal(rules.shouldPromptYellowTrend("yellow", 2, true), false);
assert.equal(rules.shouldPromptYellowTrend("red", 3, false), false);
assert.equal(rules.shouldPromptYellowTrend("green", 3, false), false);
assert.deepEqual(rules.pcReviewSnoozeOption("immediate", 0), { minutes: 3, used: 1, max: 1, escalates: true });
assert.equal(rules.pcReviewSnoozeOption("immediate", 1), null);
assert.deepEqual(rules.pcReviewSnoozeOption("high", 0), { minutes: 5, used: 1, max: 2, escalates: false });
assert.deepEqual(rules.pcReviewSnoozeOption("high", 1), { minutes: 5, used: 2, max: 2, escalates: true });
assert.equal(rules.pcReviewSnoozeOption("high", 2), null);
assert.deepEqual(rules.pcReviewSnoozeOption("bogus", undefined), { minutes: 5, used: 1, max: 2, escalates: false });
{
  const t0 = Date.parse("2026-11-21T10:00:00Z");
  const at = new Date(t0).toISOString();
  assert.equal(rules.pcReviewState({ status: "pending", createdAt: at }, t0 + 4 * 60000), "waiting");
  assert.equal(rules.pcReviewState({ status: "pending", createdAt: at }, t0 + 5 * 60000), "unanswered");
  assert.equal(rules.pcReviewState({ status: "acknowledged", createdAt: at, snoozedUntil: new Date(t0 + 10 * 60000).toISOString() }, t0 + 9 * 60000), "snoozed");
  assert.equal(rules.pcReviewState({ status: "acknowledged", createdAt: at, snoozedUntil: new Date(t0 + 10 * 60000).toISOString() }, t0 + 10 * 60000), "unanswered");
  assert.equal(rules.pcReviewState({ status: "resolved", createdAt: at }, t0), "closed");
  assert.equal(rules.pcReviewState({ status: "cancelled", createdAt: at }, t0), "closed");
  assert.equal(rules.pcReviewState(null, t0), "closed");
}
assert.deepEqual(rules.tourniquetSnoozeOption("hours_3", 0), { minutes: 5, used: 1, max: 2, escalates: false });
assert.deepEqual(rules.tourniquetSnoozeOption("hours_6", 1), { minutes: 5, used: 2, max: 2, escalates: true });
assert.equal(rules.tourniquetSnoozeOption("hours_6", 2), null);
assert.equal(rules.tourniquetSnoozeOption("toString", 0), null);

// Command status strip: server contact freshness (V2.99.62).
{
  const now = 10_000_000;
  assert.deepEqual(rules.serverContactFreshness(now - 20_000, now), { level: "fresh", ageMs: 20_000 });
  assert.equal(rules.serverContactFreshness(now - 2 * 60_000, now).level, "fresh");
  assert.equal(rules.serverContactFreshness(now - 2 * 60_000 - 1, now).level, "stale");
  assert.equal(rules.serverContactFreshness(now - 5 * 60_000, now).level, "stale");
  assert.equal(rules.serverContactFreshness(now - 5 * 60_000 - 1, now).level, "offline");
  // No server response yet, or the device says it has no network: offline, never "connected".
  assert.deepEqual(rules.serverContactFreshness(null, now), { level: "offline", ageMs: null });
  assert.equal(rules.serverContactFreshness(0, now).level, "offline");
  assert.equal(rules.serverContactFreshness(now - 1000, now, false).level, "offline");
  // A clock that went backwards reads as just contacted, not as a negative age.
  assert.deepEqual(rules.serverContactFreshness(now + 5000, now), { level: "fresh", ageMs: 0 });
}

// Cancelling a resupply request (WP-24, owner 2026-11-18; the same rule as database/084).
{
  const can = rules.supplyRequestCancelAllowed;
  for (const role of ["cc", "chamal", "admin"]) {
    for (const level of ["medic_to_pc", "pc_to_logo"]) {
      assert.equal(can(role, "requested", level), true, `${role} requested ${level}`);
      assert.equal(can(role, "dispatched", level), true, `${role} dispatched ${level}`);
      assert.equal(can(role, "in_transit", level), true, `${role} in_transit ${level}`);
      // The PC truck already issued it; delivered and cancelled are final.
      for (const status of ["approved", "delivered", "cancelled"]) assert.equal(can(role, status, level), false, `${role} ${status}`);
    }
  }
  assert.equal(can("pc", "requested", "medic_to_pc"), true);
  assert.equal(can("pc", "requested", "pc_to_logo"), false); // once escalated, command above decides
  for (const status of ["approved", "dispatched", "in_transit", "delivered", "cancelled"]) assert.equal(can("pc", status, "medic_to_pc"), false, `pc ${status}`);
  for (const role of ["medic", "paramedic", "physician", "logistics_officer", "rpc", "rcc", "", undefined]) {
    assert.equal(can(role, "requested", "medic_to_pc"), false, String(role));
  }
  const valid = rules.supplyCancelReasonValid;
  assert.deepEqual(rules.SUPPLY_CANCEL_REASONS, ["not_needed", "duplicate", "supplied_otherwise", "other"]);
  assert.equal(valid("not_needed"), true);
  assert.equal(valid("duplicate", ""), true);
  assert.equal(valid("supplied_otherwise", null), true);
  assert.equal(valid("other", "הכוח עבר אתר"), true);
  assert.equal(valid("other", "   "), false);
  assert.equal(valid("other"), false);
  assert.equal(valid("bogus", "x"), false);
  assert.equal(valid(undefined), false);
}

// database/074: the rescue chain sees evacuation priority, never the colour.
assert.equal(rules.rescueEvacPriority("red", false), "urgent");
assert.equal(rules.rescueEvacPriority("green", true), "urgent"); // active tourniquet
assert.equal(rules.rescueEvacPriority("yellow", false), "not_urgent");
// Extraction by the rescue chain (owner, 2026-11-19): unsorted needs a medic's check; 60 minutes
// trapped or more needs a medic present (crush syndrome), whatever the priority.
assert.equal(rules.LONG_ENTRAPMENT_MINUTES, 60);
assert.equal(rules.rescueExtractionRequirement("urgent", 10), null);
assert.equal(rules.rescueExtractionRequirement("not_urgent", 59), null);
assert.equal(rules.rescueExtractionRequirement("pending", 10), "medic_check");
assert.equal(rules.rescueExtractionRequirement(undefined, null), "medic_check");
assert.equal(rules.rescueExtractionRequirement("not_urgent", 60), "medic_present");
assert.equal(rules.rescueExtractionRequirement("pending", 90), "medic_present");
// Owner 2026-11-29: sorted but the entrapment time cannot be known: a medic's check first.
assert.equal(rules.rescueExtractionRequirement("urgent", NaN), "medic_check_unknown_time");
assert.equal(rules.rescueExtractionRequirement("not_urgent", null), "medic_check_unknown_time");
assert.equal(rules.rescueExtractionRequirement("urgent", 0), null);
// Owner 2026-12-12: a lower limit under 60 min is not a short entrapment: a medic checks first.
assert.equal(rules.rescueExtractionRequirement("not_urgent", 20, true), "medic_check_unknown_time");
assert.equal(rules.rescueExtractionRequirement("urgent", 59, true), "medic_check_unknown_time");
assert.equal(rules.rescueExtractionRequirement("urgent", 60, true), "medic_present");
assert.equal(rules.rescueExtractionRequirement("urgent", 61, true), "medic_present");
assert.equal(rules.rescueExtractionRequirement("pending", 20, true), "medic_check");
assert.equal(rules.rescueExtractionRequirement("urgent", 20, false), null);
// Owner 2026-12-27: the dead need no medic at the extraction, whatever the time; the living still do.
for (const args of [["not_urgent", 60], ["not_urgent", null], ["not_urgent", 20, true], ["pending", 90]]) {
  assert.equal(rules.rescueExtractionRequirement(args[0], args[1], args[2], true), null);
  assert.notEqual(rules.rescueExtractionRequirement(args[0], args[1], args[2], false), null);
}
// Owner 2026-12-25: a call becomes immediate by itself once the casualty needs a medic present.
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unknown_entrapment_time"], "medic_present"), { urgency: "immediate", escalated: true });
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_present"), { urgency: "immediate", escalated: true });
assert.deepEqual(rules.extractionMedicCallEscalation("immediate", ["unknown_entrapment_time"], "medic_present"), { urgency: "immediate", escalated: true });
assert.deepEqual(rules.extractionMedicCallEscalation("immediate", ["long_entrapment"], "medic_present"), { urgency: "immediate", escalated: false });
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unknown_entrapment_time"], "medic_check_unknown_time"), { urgency: "high", escalated: false });
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_check"), { urgency: "high", escalated: false });
assert.deepEqual(rules.extractionMedicCallEscalation("high", undefined, null), { urgency: "high", escalated: false });
assert.deepEqual(rules.extractionMedicCallEscalation("high", undefined, "medic_present"), { urgency: "immediate", escalated: true });
// Only an open call, a casualty still trapped, not one confirmed dead (owner 2026-12-25: the dead are treated last, after all the living).
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_present", { open: true, trapped: true, deceased: false }), { urgency: "immediate", escalated: true });
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_present", { open: false, trapped: true }), { urgency: "high", escalated: false });
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_present", { open: true, trapped: false }), { urgency: "high", escalated: false });
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_present", { open: true, trapped: true, deceased: true }), { urgency: "high", escalated: false });
// Owner 2026-12-27: sorted after the call went out, no usable entrapment time: immediate, with its own cause.
const sortedNoTime = { urgency: "immediate", escalated: true, cause: "sorted_no_time" };
assert.deepEqual(rules.extractionMedicCallEscalation("high", ["unsorted_trapped"], "medic_check_unknown_time", { open: true, trapped: true, noUsableTime: true }), sortedNoTime);
// The same answer as a call sent now.
assert.equal(rules.extractionMedicCallUrgency("medic_check_unknown_time", { trappedMinutes: null }), sortedNoTime.urgency);
for (const [urgency, requirement, state] of [
  ["high", "medic_check", { noUsableTime: true }], // still unsorted
  ["high", "medic_check_unknown_time", { noUsableTime: false }], // a lower limit under 60
  ["high", "medic_check_unknown_time", { noUsableTime: true, deceased: true }],
  ["high", "medic_check_unknown_time", { noUsableTime: true, open: false }],
  ["high", "medic_check_unknown_time", { noUsableTime: true, trapped: false }],
  ["immediate", "medic_check_unknown_time", { noUsableTime: true }], // sent as immediate: not labelled
]) assert.deepEqual(rules.extractionMedicCallEscalation(urgency, ["unsorted_trapped"], requirement, state), { urgency, escalated: false }, JSON.stringify([urgency, requirement, state]));
assert.equal(rules.rescueEvacPriority("green", false), "not_urgent");
assert.equal(rules.rescueEvacPriority("black", false), "not_urgent");
// Not sorted yet is never "not urgent".
assert.equal(rules.rescueEvacPriority("pending", false), "pending");
assert.equal(rules.rescueEvacPriority(undefined, false), "pending");
assert.equal(rules.rescueEvacPriority("pending", true), "urgent");
assert.deepEqual(rules.RESCUE_PRIORITIES, ["urgent", "pending", "not_urgent"]);

// WP-27 (owner 2026-11-23): a relief still unconfirmed 30 minutes after it started alerts the site's PC and the CC.
{
  const now = Date.parse("2026-11-23T12:00:00Z");
  assert.equal(rules.reliefOverdueMinutes(now - 29 * 60000, now), null);
  assert.equal(rules.reliefOverdueMinutes(now - 30 * 60000 + 1, now), null); // 1 ms short of 30 minutes
  assert.equal(rules.reliefOverdueMinutes(now - 30 * 60000, now), 30);
  assert.equal(rules.reliefOverdueMinutes(now - 95 * 60000 - 30000, now), 95);
  assert.equal(rules.reliefOverdueMinutes(null, now), null);
  assert.equal(rules.reliefOverdueMinutes(NaN, now), null);
  assert.equal(rules.reliefOverdueMinutes(now + 60000, now), null); // a clock ahead is not overdue
  assert.equal(rules.RELIEF_OVERDUE_MS, 30 * 60000);
}

// Incident clock (owner 2026-11-27): earlier of T0 and the opening time; never a guess.
{
  const t0 = Date.parse("2026-11-27T10:00:00Z"), opened = Date.parse("2026-11-27T10:07:00Z");
  assert.equal(rules.incidentClockStartMs(t0, opened), t0);          // alert first
  assert.equal(rules.incidentClockStartMs(opened, t0), t0);          // order does not matter
  assert.equal(rules.incidentClockStartMs(NaN, opened), opened);     // no T0: when it was opened
  assert.equal(rules.incidentClockStartMs(t0, undefined), t0);
  assert.ok(Number.isNaN(rules.incidentClockStartMs(NaN, NaN)));     // neither: unknown, not "now"
  assert.ok(Number.isNaN(rules.incidentClockStartMs(0, null)));
}

// Golden-hour start (owner 2026-11-27): the earliest known time wins, never a future one.
{
  const now = Date.parse("2026-11-27T09:45:00Z");
  const at = (hhmm) => Date.parse(`2026-11-27T${hhmm}:00Z`);
  assert.equal(rules.goldenHourStartMs([at("09:05"), at("09:07"), at("08:40")], now), at("08:40")); // entered earlier than the alert: entered
  assert.equal(rules.goldenHourStartMs([at("09:05"), at("09:07"), at("09:30")], now), at("09:05")); // entered later: the alert, never shorter
  assert.equal(rules.goldenHourStartMs([NaN, at("09:07"), undefined], now), at("09:07"));
  assert.equal(rules.goldenHourStartMs([at("10:30"), at("09:20")], now), at("09:20"));             // a T0 in the future is not used
  assert.ok(Number.isNaN(rules.goldenHourStartMs([at("10:30")], now)));                             // only a future time: unknown
  assert.ok(Number.isNaN(rules.goldenHourStartMs([], now)));
  assert.equal(rules.goldenHourStartMs([now + 60000], now), now + 60000);   // the 1-minute tolerance edge: kept
  assert.ok(Number.isNaN(rules.goldenHourStartMs([now + 60001], now)));     // past it: a wrong clock
  assert.ok(Number.isNaN(rules.goldenHourStartMs([0, -5, "x", null], now)));
}

// Long-running incident warning (owner 2026-11-28): over 12 hours since the incident began.
{
  const now = Date.parse("2026-11-29T20:00:00Z");
  assert.equal(rules.LONG_RUNNING_INCIDENT_HOURS, 12);
  assert.equal(rules.isLongRunningIncident(now - 12 * 3600000, now), false);     // exactly 12 h: not yet
  assert.equal(rules.isLongRunningIncident(now - 12 * 3600000 - 1, now), true);
  assert.equal(rules.isLongRunningIncident(now - 3 * 86400000, now), true);
  assert.equal(rules.isLongRunningIncident(NaN, now), false);
  assert.equal(rules.isLongRunningIncident(0, now), false);
}

// WP-40 (owner 2026-11-19): waiting for a vehicle after leaving for the נאפ״ל, from when the patient was sent.
{
  const now = Date.parse("2026-11-19T12:00:00Z");
  // WP-32 (owner 2026-12-25): the wait runs from the arrival, no longer from the send.
  const there = (min, extra = {}) => ({ patientStatus: "evacuating", triage: "yellow", evacSentAt: now - (min + 50) * 60000, evacPointArrivedAt: now - min * 60000, ...extra });
  assert.equal(rules.evacPointWaitAlert(there(29), now), null);
  assert.deepEqual(rules.evacPointWaitAlert(there(30), now), { level: "warning", minutes: 30 });
  assert.deepEqual(rules.evacPointWaitAlert(there(59), now), { level: "warning", minutes: 59 });
  assert.deepEqual(rules.evacPointWaitAlert(there(60), now), { level: "critical", minutes: 60 });
  assert.deepEqual(rules.evacPointWaitAlert(there(45, { triage: "green" }), now), { level: "warning", minutes: 45 }); // every colour
  assert.deepEqual(rules.evacPointWaitAlert(there(45, { triage: "pending" }), now), { level: "warning", minutes: 45 });
  assert.equal(rules.evacPointWaitAlert(there(90, { triage: "black" }), now), null); // except black
  assert.equal(rules.evacPointWaitAlert(there(90, { patientStatus: "handed_over" }), now), null); // a vehicle took them
  assert.equal(rules.evacPointWaitAlert(there(90, { patientStatus: "stabilizing" }), now), null);
  assert.equal(rules.evacPointWaitAlert(there(0, { evacPointArrivedAt: null }), now), null); // null is "no arrival", not 1970
  // On the way: 10 minutes warns, 20 is critical, until the arrival is marked.
  const sent = (min, extra = {}) => ({ patientStatus: "evacuating", triage: "yellow", evacSentAt: now - min * 60000, ...extra });
  assert.equal(rules.transitAlert(sent(9), now), null);
  assert.deepEqual(rules.transitAlert(sent(10), now), { level: "warning", minutes: 10 });
  assert.deepEqual(rules.transitAlert(sent(19), now), { level: "warning", minutes: 19 });
  assert.deepEqual(rules.transitAlert(sent(20), now), { level: "critical", minutes: 20 });
  assert.deepEqual(rules.transitAlert(sent(12, { evacPointArrivedAt: null, transitDestination: "ambulance" }), now), { level: "warning", minutes: 12 });
  assert.equal(rules.transitAlert(sent(40, { evacPointArrivedAt: now - 60000 }), now), null); // arrived: the wait clock takes over
  assert.equal(rules.transitAlert(sent(40, { triage: "black" }), now), null);
  assert.equal(rules.transitAlert(sent(40, { patientStatus: "handed_over" }), now), null);
  assert.equal(rules.transitAlert({ patientStatus: "evacuating", triage: "red" }, now), null); // send time unknown
  assert.equal(rules.transitAlert({ patientStatus: "evacuating", triage: "red", evacSentAt: null }, now), null);
  assert.equal(rules.TRANSIT_WARN_MS, 10 * 60000);
  assert.equal(rules.TRANSIT_CRITICAL_MS, 20 * 60000);
  // At the נאפ״ל without a medic: only when the rescue chain marked the arrival and no medic took over.
  const rescueThere = { patientStatus: "evacuating", triage: "red", evacPointArrivedAt: now - 60000, evacPointArrivedRole: "rpc" };
  assert.equal(rules.evacPointWithoutMedic(rescueThere), true);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, evacPointArrivedRole: "rcc", evacPointMedicAt: null }), true);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, evacPointMedicAt: now }), false);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, evacPointArrivedRole: "medic" }), false);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, evacPointArrivedRole: null }), false); // recorded before database/109
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, transitDestination: "ambulance" }), false);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, evacPointArrivedAt: null }), false);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, triage: "black" }), false);
  assert.equal(rules.evacPointWithoutMedic({ ...rescueThere, patientStatus: "handed_over" }), false);
  assert.equal(rules.EVAC_POINT_WAIT_WARN_MS, 30 * 60000);
  assert.equal(rules.EVAC_POINT_WAIT_CRITICAL_MS, 60 * 60000);
}

// WP-31 (owner 2026-11-23): MARCH completion. Treated needs a reassessment; clear is complete with
// no vitals (R and C too); H also needs an AVPU; PAWS is not judged.
{
  const all = (v) => ({ m: v, a: v, r: v, c: v, h: v });
  assert.deepEqual(rules.MARCH_LETTERS, ["m", "a", "r", "c", "h"]);
  // Nothing documented
  let s = rules.marchStatus({}, null);
  assert.equal(s.complete, false);
  assert.deepEqual(s.missing, ["m", "a", "r", "c", "h"]);
  assert.equal(s.letters.m, "not_documented");
  assert.equal(rules.marchStatus(null, "A").letters.a, "not_documented");
  // Treated is not complete until reassessed
  s = rules.marchStatus(all("treated"), "A");
  assert.deepEqual(Object.values(s.letters), Array(5).fill("needs_reassessment"));
  assert.equal(s.complete, false);
  // Effective and clear are complete with an AVPU
  assert.equal(rules.marchStatus(all("effective"), "A").complete, true);
  assert.equal(rules.marchStatus(all("clear"), "U").complete, true);
  // R and C clear need no vitals; only H looks at AVPU
  s = rules.marchStatus(all("clear"), null);
  assert.equal(s.letters.r, "complete");
  assert.equal(s.letters.c, "complete");
  assert.equal(s.letters.h, "needs_avpu");
  assert.deepEqual(s.missing, ["h"]);
  assert.equal(rules.marchStatus({ ...all("clear"), h: "effective" }, "").letters.h, "needs_avpu");
  assert.equal(rules.marchStatus({ ...all("clear"), h: "clear" }, "x").letters.h, "needs_avpu"); // not an AVPU value
  // H treated without AVPU: reassessment is what is asked first
  assert.equal(rules.marchStatus({ h: "treated" }, null).letters.h, "needs_reassessment");
  // Unknown values and PAWS keys are ignored
  assert.equal(rules.marchStatus({ m: "done" }, "A").letters.m, "not_documented");
  assert.equal(rules.marchStatus({ ...all("clear"), p: null, ab: "treated" }, "A").complete, true);
  assert.equal(Object.keys(rules.marchStatus(all("clear"), "A").letters).length, 5);

  // Merge: newest documented value per letter wins; nulls never erase
  const t0 = Date.parse("2026-11-23T10:00:00Z");
  const merged = rules.mergeMarchReviews([
    { at: t0, review: { m: "treated", a: "clear", r: null, c: "clear", h: "clear", p: "treated" } },
    { at: t0 + 60000, review: { m: "effective", a: null } }, // reassessment closes M; A untouched
    { at: t0 + 120000, review: { c: "treated" } }, // a later treatment reopens C
  ]);
  assert.deepEqual(merged, { m: "effective", a: "clear", c: "treated", h: "clear", p: "treated" });
  // Order of entries does not matter, only their time
  assert.deepEqual(
    rules.mergeMarchReviews([{ at: t0 + 5, review: { m: "treated" } }, { at: t0, review: { m: "effective" } }]),
    { m: "treated" }
  );
  // Bad entries are skipped
  assert.deepEqual(rules.mergeMarchReviews([null, { at: "x", review: { m: "clear" } }, { at: t0, review: "m" }, { at: t0, review: { m: "bogus" } }]), {});
  assert.deepEqual(rules.mergeMarchReviews(undefined), {});

  // Owner 2026-11-25: treated wins across phones. A closing save from another source closes a
  // treatment only if its `seen` covers it; clocks are compared only within one source.
  const T = t0;
  // Clock skew: phone A (fast clock) marks C effective without having seen B's later treatment.
  assert.equal(rules.mergeMarchReviews([
    { at: T + 300000, source: "A", review: { c: "effective" }, seen: { c: {} } },
    { at: T + 180000, source: "B", review: { c: "treated" } },
  ]).c, "treated");
  // "Nothing needed" never closes a treatment, even from the same phone, and once a treatment is
  // reassessed a later "nothing needed" keeps the letter "effective" (the treatment stays visible).
  assert.equal(rules.mergeMarchReviews([{ at: T, source: "A", review: { m: "treated" } }, { at: T + 1, source: "A", review: { m: "clear" } }]).m, "treated");
  assert.equal(rules.mergeMarchReviews([
    { at: T, source: "A", review: { m: "treated" } },
    { at: T + 1, source: "A", review: { m: "effective" } },
    { at: T + 2, source: "B", review: { m: "clear" } },
  ]).m, "effective");
  // Stale offline phone: B's "nothing needed" never saw A's M treatment.
  assert.equal(rules.mergeMarchReviews([
    { at: T, source: "A", review: { m: "treated" } },
    { at: T + 60000, source: "B", review: { m: "clear" } },
  ]).m, "treated");
  // B saw A's treatment (seen stamp is A's own clock) and reassessed it: closed.
  assert.equal(rules.mergeMarchReviews([
    { at: T, source: "A", review: { m: "treated" } },
    { at: T - 999999, source: "B", review: { m: "effective" }, seen: { m: { A: T } } }, // B's clock far behind
  ]).m, "effective");
  // ...but a newer A treatment B had not seen reopens it.
  assert.equal(rules.mergeMarchReviews([
    { at: T, source: "A", review: { m: "treated" } },
    { at: T + 1, source: "B", review: { m: "effective" }, seen: { m: { A: T } } },
    { at: T + 5, source: "A", review: { m: "treated" } },
    { at: T + 9, source: "B", review: { m: "effective" }, seen: { m: { A: T } } },
  ]).m, "treated");
  // Same source: its own later save closes its treatment without `seen`.
  assert.equal(rules.mergeMarchReviews([
    { at: T, source: "A", review: { r: "treated" } },
    { at: T + 1, source: "A", review: { r: "effective" } },
  ]).r, "effective");
  // A tourniquet known from elsewhere (its own stable key) needs a closer that saw it.
  const tq = { at: T, source: "tq:left_leg:123", review: { m: "treated" } };
  assert.equal(rules.mergeMarchReviews([tq, { at: T + 1, source: "A", review: { m: "clear" } }]).m, "treated");
  assert.equal(rules.mergeMarchReviews([tq, { at: T + 1, source: "A", review: { m: "effective" }, seen: { m: { "tq:left_leg:123": T } } }]).m, "effective");
  // Aliases: a reassessment that saw the tourniquet under its limb + minute name still covers it once
  // its event key is known; seen records both names.
  const tqEv = { at: 0, source: "tq:dev1:local-1", aliases: ["tq:right_leg:999"], review: { m: "treated" } };
  assert.equal(rules.mergeMarchReviews([tqEv, { at: T, source: "B", review: { m: "effective" }, seen: { m: { "tq:right_leg:999": 0 } } }]).m, "effective");
  assert.deepEqual(rules.marchSeenFrom([tqEv]), { m: { "tq:dev1:local-1": 0 } });
  // Two tourniquets on one limb in one minute share the alias: seeing one never covers the other.
  const tqA = { at: 0, source: "tq:devY:local-A", aliases: ["tq:left_leg:29000000"], review: { m: "treated" } };
  const tqB = { at: 0, source: "tq:devZ:local-B", aliases: ["tq:left_leg:29000000"], review: { m: "treated" } };
  assert.equal(rules.mergeMarchReviews([tqA, tqB, { at: T, source: "X", review: { m: "effective" }, seen: rules.marchSeenFrom([tqA]) }]).m, "treated");
  assert.equal(rules.mergeMarchReviews([tqA, tqB, { at: T, source: "X", review: { m: "effective" }, seen: rules.marchSeenFrom([tqA, tqB]) }]).m, "effective");
  // A seen map's inherited keys never count.
  assert.equal(rules.mergeMarchReviews([{ at: 0, source: "constructor", review: { m: "treated" } }, { at: T, source: "B", review: { m: "effective" }, seen: { m: {} } }]).m, "treated");
  // PAWS letters keep plain newest-wins.
  assert.equal(rules.mergeMarchReviews([{ at: T, source: "A", review: { s: "treated" } }, { at: T + 1, source: "B", review: { s: "clear" } }]).s, "clear");
  // marchSeenFrom: latest treated stamp per source per MARCH letter.
  assert.deepEqual(rules.marchSeenFrom([
    { at: T, source: "A", review: { m: "treated", c: "clear", s: "treated" } },
    { at: T + 7, source: "A", review: { m: "treated" } },
    tq,
    { at: T, source: "B", review: { c: "treated" } },
  ]), { m: { A: T + 7, "tq:left_leg:123": T }, c: { B: T } });
  assert.deepEqual(rules.marchSeenFrom(null), {});
}

// Typo-cancel window (owner 2026-11-29; the server's rule in database/100-101).
{
  const M = 60 * 1000, now = 1_800_000_000_000;
  const c = (min) => rules.tourniquetCancelAllowed(now - min * M, now);
  assert.deepEqual(c(0), { allowed: true, reason: null });
  assert.equal(c(10).allowed, true, "exactly 10 minutes");
  assert.deepEqual(rules.tourniquetCancelAllowed(now - 10 * M - 1, now), { allowed: false, reason: "time" });
  assert.equal(c(-5).allowed, true, "a clock exactly 5 minutes behind");
  assert.deepEqual(c(-6), { allowed: false, reason: "clock" });
  for (const bad of [NaN, null, undefined, 0]) assert.equal(rules.tourniquetCancelAllowed(bad, now).reason, "time_unknown");
}

// A medic for the נאפ״ל (owner 2026-12-25): the PC is asked when the first patient leaves for it.
{
  const T = 1_800_000_000_000, m = (x) => T - x * 60000;
  const way = (sent, x = {}) => ({ id: 'a', patientStatus: 'evacuating', triage: 'red', transitDestination: 'evac_point', evacSentAt: m(sent), ...x });
  const need = (pts, d) => rules.evacPointMedicNeed(pts, d, T);
  assert.equal(need([], null), null);
  assert.equal(need([way(1, { transitDestination: 'ambulance' })], null), null, 'an ambulance needs no medic at the point');
  assert.equal(need([way(1, { triage: 'black' })], null), null);
  assert.deepEqual(need([way(4)], null), { kind: 'send', minutes: 4, escalated: false, arrived: false, again: false, patientIds: ['a'] });
  assert.equal(need([way(5)], null).escalated, true, '5 minutes unanswered goes to the CC');
  assert.deepEqual(need([way(9)], { status: 'assigned', sentAt: m(9), updatedAt: m(9) }), { kind: 'sent', minutes: 9, overdue: false, escalated: false });
  assert.equal(need([way(12)], { status: 'assigned', sentAt: m(10), updatedAt: m(10) }).overdue, true);
  assert.equal(need([], { status: 'assigned', sentAt: m(10), updatedAt: m(10) }).overdue, false);
  assert.equal(need([way(12)], { status: 'arrived', sentAt: m(10), updatedAt: m(3) }), null);
  assert.equal(need([way(12)], { status: 'acknowledged', sentAt: m(10), updatedAt: m(10) }), null, 'the PC says one is there');
  const refused = need([way(12)], { status: 'denied', sentAt: m(10), updatedAt: m(2) });
  assert.deepEqual([refused.kind, refused.minutes, refused.escalated], ['send', 2, false], 'a refusal gives the PC the full time again');
  const alone = way(12, { evacPointArrivedAt: m(1), evacPointArrivedRole: 'rpc' });
  assert.deepEqual([need([alone], { status: 'acknowledged', sentAt: m(10) }).kind, need([alone], { status: 'acknowledged', sentAt: m(10) }).minutes], ['send', 1], 'said to be there, but the patient found nobody');
  assert.equal(need([alone], { status: 'arrived', sentAt: m(10), updatedAt: m(0) }), null, 'came after the patient');
  assert.equal(need([alone], { status: 'assigned', sentAt: m(3), updatedAt: m(3) }).kind, 'sent');
  const taken = way(20, { evacPointArrivedAt: m(15), evacPointArrivedRole: 'medic', evacPointMedicAt: m(15) });
  assert.equal(need([taken, way(2)], null), null, 'a medic received the first patient: no reminder for the next');
  assert.equal(need([taken], { status: 'assigned', sentAt: m(18), updatedAt: m(18) }), null, 'taking a patient confirms the medic');
  // Unconfirmed: the PC at 10 minutes, the CC too at 15 (owner 2026-12-25).
  const sentFor = (x) => need([way(20)], { status: 'assigned', sentAt: m(x), updatedAt: m(x) });
  assert.deepEqual([sentFor(14).overdue, sentFor(14).escalated, sentFor(15).escalated], [true, false, true]);
  assert.equal(need([], { status: 'assigned', sentAt: m(30), updatedAt: m(30) }).escalated, false, 'nobody on the way');
  // The point emptied: its medic may be sent elsewhere, so the next patient asks again.
  const gone = (left, x = {}) => ({ ...taken, id: 'g', patientStatus: 'handed_over', leftAt: m(left), ...x });
  const next = need([gone(3), way(12)], { status: 'arrived', sentAt: m(30), updatedAt: m(25) });
  assert.deepEqual([next.kind, next.again, next.minutes, next.escalated], ['send', true, 3, false], 'counted from when it emptied, not from the send');
  assert.equal(need([gone(3), taken, way(2)], { status: 'arrived', sentAt: m(30), updatedAt: m(25) }), null, 'someone is still there');
  assert.equal(need([gone(3), way(2)], { status: 'acknowledged', sentAt: m(1), updatedAt: m(1) }), null, 'said to be there after it emptied');
  assert.equal(need([gone(3)], null), null, 'empty and nobody on the way');
  assert.equal(need([gone(3), way(2)], { status: 'assigned', sentAt: m(1), updatedAt: m(1) }).kind, 'sent');
  assert.equal(need([gone(3, { transitDestination: 'ambulance' }), way(2)], { status: 'arrived', sentAt: m(30), updatedAt: m(25) }), null, 'an ambulance patient does not empty the point');
  const found = way(12, { id: 'b', evacPointArrivedAt: m(0), evacPointArrivedRole: 'rpc' });
  const still = need([gone(8), found], { status: 'arrived', sentAt: m(30), updatedAt: m(25) });
  assert.deepEqual([still.arrived, still.minutes, still.escalated], [true, 8, true], 'arriving to nobody does not restart the clock');
  assert.equal(need([gone(8), { ...found, evacPointMedicAt: m(0) }], { status: 'arrived', sentAt: m(30), updatedAt: m(25) }), null, 'a medic took them');
  const again = need([gone(8), way(12)], { status: 'denied', sentAt: m(5), updatedAt: m(1) });
  assert.deepEqual([again.minutes, again.escalated], [1, false], 'the next medic refused: the full time again');
  assert.equal(need([gone(16), way(2)], { status: 'arrived', sentAt: m(30), updatedAt: m(25) }).minutes, 2, 'sent after it emptied: counted from the send');
  assert.equal(need([gone(3, { evacPointArrivedAt: null, evacPointMedicAt: null }), way(2)], { status: 'arrived', sentAt: m(30), updatedAt: m(25) }).again, true, 'handed over without the arrival tap');
  assert.equal(need([gone(3, { evacPointArrivedAt: null, evacPointMedicAt: null, evacSentAt: null }), way(2)], { status: 'arrived', sentAt: m(30), updatedAt: m(25) }), null, 'handed over at the site');
  assert.equal(need([way(12, { id: 'c', transitDestination: 'ambulance', evacPointMedicAt: m(1) }), way(2)], null).kind, 'send', 'a medic at an ambulance is not at the point');
  const server = need([way(12)], { status: 'left', sentAt: m(30), updatedAt: m(6) });
  assert.deepEqual([server.kind, server.again, server.minutes, server.escalated], ['send', true, 6, true], 'the server says it emptied');
  assert.equal(rules.evacPointWithoutMedic(way(5, { evacPointArrivedAt: m(1), evacPointArrivedRole: 'pc' })), true, 'a PC who says no medic');
}

{
  // Owner 2026-12-27: only a sorted casualty with no usable time is raised to immediate.
  const u = rules.extractionMedicCallUrgency;
  assert.equal(u('medic_present', { trappedMinutes: 60 }), 'immediate');
  assert.equal(u('medic_check_unknown_time', { trappedMinutes: null }), 'immediate');
  assert.equal(u('medic_check_unknown_time', { trappedMinutes: 20 }), 'high', 'a lower limit under 60');
  assert.equal(u('medic_check_unknown_time', { trappedMinutes: 0 }), 'high', 'a lower limit of zero');
  assert.equal(u('medic_check_unknown_time', { trappedMinutes: NaN }), 'immediate');
  assert.equal(u('medic_check', { trappedMinutes: null }), 'high', 'unsorted, no time');
  assert.equal(u('medic_check_unknown_time', { trappedMinutes: null, deceased: true }), 'high', 'the dead are treated last');
}

// Bleeding checks from several phones (WP-46, owner 2026-12-27): by what each phone saw, never by clocks.
{
  const b = (key, seen = [], on = ['t'], ev) => ({ key, ev, effective: false, seen, on });
  const ok = (key, seen = [], on = ['t']) => ({ key, effective: true, seen, on });
  const open = (list, names = ['t']) => rules.openBleedingChecks(list, names).map((c) => c.key).join();
  assert.equal(open([b('b1')]), 'b1');
  assert.equal(open([b('b1'), ok('c1', ['b1'])]), '', 'a check that saw it closes it');
  assert.equal(open([ok('c1', ['b1']), b('b1')]), '', 'order does not matter');
  assert.equal(open([b('b1'), ok('c1')]), 'b1', 'one that did not see it does not');
  assert.equal(open([b('b1'), ok('c1', ['b1']), b('b2')]), 'b2', 'new bleeding opens again');
  assert.equal(open([b('b1'), b('b2', ['b1'])]), 'b1,b2', 'only "controlled" closes');
  assert.equal(open([b('b1', [], ['other'])]), '');
  assert.equal(open([b('b1', [], ['row:1'])], ['t', 'row:1']), 'b1', 'known only by its server row');
  assert.equal(open([b('b1', [], ['t'], 'e9'), ok('c1', ['ev:e9'])]), '', 'seen from the server row, before the event was read');
  assert.equal(rules.bleedingChecksConflict([b('b1')], 'c1'), true);
  assert.equal(rules.bleedingChecksConflict([b('b1', ['c1'])], 'c1'), false, 'the bleeding phone knew that check: newer word, no conflict');
  assert.equal(rules.bleedingChecksConflict([], 'c1'), false);
  const st = (checks, conversionIds = ['v1'], limbHasNewTourniquet = false) => rules.afterConversionStatus({ checks, names: ['t', ...conversionIds], conversionIds, limbHasNewTourniquet });
  assert.equal(st([]), 'unchecked');
  assert.equal(st([ok('c0')]), 'unchecked', 'a check from before the conversion does not count');
  assert.equal(st([ok('c1', [], ['v1'])]), 'controlled');
  assert.equal(st([ok('c1', [], ['v1'])], ['v1', 'v2']), 'unchecked', 'a later conversion asks again, also of the same tourniquet');
  assert.equal(st([b('b1', [], ['v1'])]), 'bleeding');
  assert.equal(st([ok('c1', [], ['v1']), b('b1', ['c1'], ['v1'])]), 'bleeding', 'it can come back after "controlled"');
  assert.equal(st([b('b1', [], ['v1'])], ['v1'], true), 'bleeding', 'a new tourniquet alone does not close it');
  assert.equal(st([b('b1', [], ['v1']), ok('c2', ['b1'], ['new'])], ['v1'], true), 'replaced');
  assert.equal(st([], ['v1'], true), 'replaced');
  const closedByNew = { checks: [b('b1', [], ['v1']), ok('c2', ['b1'], ['new'])], names: ['t', 'v1'], conversionIds: ['v1'], limbHasNewTourniquet: false };
  assert.equal(rules.afterConversionStatus(closedByNew), 'replaced', 'closed by a new tourniquet, also one this phone does not list: never "controlled by pressure"');
  assert.equal(rules.afterConversionStatus({ ...closedByNew, releasedNames: ['new'] }), 'unchecked', 'that tourniquet was taken off: ask again');
  const cameBack = { ...closedByNew, checks: [ok('y1', [], ['v1']), b('b1', ['y1'], ['v1']), ok('c2', ['b1'], ['new'])], releasedNames: ['new'] };
  assert.equal(rules.afterConversionStatus(cameBack), 'unchecked', 'an old "yes" does not count again after "bleeding came back"');
  assert.equal(rules.afterConversionStatus({ ...cameBack, checks: [...cameBack.checks, ok('y2', ['b1'], ['v1'])] }), 'controlled', 'a new "yes" closes it');
  assert.equal(st([b('b1', [], ['v1']), ok('y1', ['b1'], ['v1']), b('b2', ['y1'], ['v1']), ok('y2', ['b2'], ['v1'])]), 'controlled', 'no, yes, came back, yes');
  const onNew = { checks: [ok('y1', [], ['v1']), b('b1', [], ['new']), ok('c2', ['b1'], ['new'])], names: ['t', 'v1', 'new', 'x1'], conversionIds: ['v1'], limbHasNewTourniquet: false, releasedNames: ['new'] };
  assert.equal(rules.afterConversionStatus(onNew), 'unchecked', 'bleeding under the new tourniquet itself also ends the old "yes"');
  assert.equal(rules.afterConversionStatus({ ...onNew, checks: [...onNew.checks, ok('y2', ['b1'], ['v1'])] }), 'controlled');
  const beside = { checks: [ok('y1', [], ['v1']), b('b1', [], ['other'])], names: ['t', 'v1'], conversionIds: ['v1'], limbHasNewTourniquet: false, tourniquetNames: ['other'] };
  assert.equal(rules.afterConversionStatus(beside), 'replaced', 'not "controlled" beside another tourniquet on the limb that bleeds');
  assert.equal(rules.afterConversionStatus({ ...beside, checks: beside.checks.slice(0, 1) }), 'controlled');
}

// Undo of a confirmed black (owner 2026-12-27): physician, paramedic, PC, admin; a clinically
// confirmed death only by a physician; never for a casualty who is not "deceased".
{
  const dead = { triage: "black", patientStatus: "deceased" };
  assert.deepEqual(Object.keys(rules.BLACK_REVERSAL_REASONS), ["signs_of_life", "wrong_patient"], "a wrong mark only, no \"reassessed\" (owner 2026-12-28)");
  for (const r of ["physician", "paramedic", "pc", "admin", null]) assert.equal(rules.blackReversalAllowed(dead, r).allowed, true, `undo black: ${r}`);
  for (const r of ["medic", "cc", "chamal", "logistics_officer", "rpc", "rcc"]) assert.deepEqual(rules.blackReversalAllowed(dead, r), { allowed: false, reason: "role" }, `undo black: ${r}`);
  const confirmed = { ...dead, physicianDeathConfirmedAt: 1 };
  assert.equal(rules.blackReversalAllowed(confirmed, "physician").allowed, true);
  for (const r of ["paramedic", "pc", "admin", null]) assert.equal(rules.blackReversalAllowed(confirmed, r).reason, "physician_confirmed");
  for (const st of ["identified", "handed_over", "evacuated", undefined]) assert.equal(rules.blackReversalAllowed({ triage: "black", patientStatus: st }, "physician").reason, "not_black");
}

// The pulse felt by hand (owner 2026-12-30): a first weak radial pulse is not a drop.
for (const [from, to, worse] of [
  [null, "radial_weak", false], [undefined, "weak", false], [null, "radial_strong", false],
  [null, "carotid_strong", true], [null, "carotid", true], [null, "carotid_weak", true], [null, "absent", true],
  ["radial_strong", "radial_weak", true], ["radial", "weak", true], ["radial_weak", "carotid_strong", true], ["carotid_weak", "absent", true],
  ["radial_weak", "radial_weak", false], ["absent", "radial_weak", false], ["radial_strong", null, false], ["absent", null, false],
]) assert.equal(rules.perfusionWorsened(from, to), worse, `${from} -> ${to}`);

// How a vital moved (patient screen, owner 2026-12-28).
{
  const m = 60000;
  const h = (...rows) => rows.map(([t, pulse]) => ({ t: t * m, pulse }));
  const tr = (rows, shown = rows[rows.length - 1][1]) => {
    const r = rules.vitalTrend(h(...rows), "pulse", shown);
    return r && [r.from, r.delta, r.minutes];
  };
  assert.deepEqual(tr([[0, 104], [10, 114], [20, 122]]), [104, 18, 20], "a slow climb adds up");
  assert.deepEqual(tr([[0, 140], [10, 90], [20, 115]]), [90, 25, 10], "an old fall never hides the rise after it");
  assert.deepEqual(tr([[0, 80], [10, 80], [20, 80], [30, 95]]), [80, 15, 10], "a rise is timed from the last flat reading");
  assert.deepEqual(tr([[0, 80], [10, 95], [20, 95]]), [80, 15, 20], "a flat last reading keeps the change before it");
  assert.deepEqual(tr([[0, 80], [10, 80]]), [80, 0, 10], "no change");
  assert.deepEqual(tr([[0, 100], [10, null], [20, 110]]), [100, 10, 20], "a check that skipped the pulse is not a reading");
  assert.deepEqual(tr([[20, 110], [0, 100]], 110), [100, 10, 20], "readings are ordered by time");
  assert.deepEqual(tr([[0, 104], [10, 114], [15, 113], [21, 122]]), [104, 18, 21], "a wobble of one beat does not reset the climb");
  assert.deepEqual(tr([[0, 100], [10, 124], [20, 122]]), [100, 22, 20], "nor does it hide a rise that just ended");
  assert.deepEqual(tr([[0, 140], [10, 119], [20, 122]]), [140, -18, 20], "nor a fall");
  assert.deepEqual(tr([[0, 100], [10, 124], [20, 119]]), [124, -5, 10], "a step back of more than one beat is a new direction");
  const rr = rules.vitalTrend([[0, 16], [1, 22], [2, 20], [3, 26]].map(([t, v]) => ({ t: t * m, rr: v })), "rr", 26);
  assert.deepEqual([rr.from, rr.delta], [16, 10], "one missed breath is 2/min");
  assert.deepEqual([rules.pulseLimits({}), rules.pulseLimits({ patientAge: 7 }), rules.pulseLimits({ patientAge: 8 })], [{ low: 60, high: 100 }, { low: 70, high: 140 }, { low: 60, high: 100 }]);
  assert.equal(tr([[0, 100]]), null, "one reading is not a trend");
  assert.equal(tr([[0, 100], [10, 110]], 90), null, "never a trend beside a value that is not its last reading");
  assert.equal(rules.vitalTrend(undefined, "pulse", null), null);
}

// Slow pulse climb (owner, clinically approved 2026-12-28): two rising checks in a row, 16 or more
// within 90 minutes, to above 100 (children under 8: 140). Rows: [minute, pulse].
{
  const climb = (rows, extra = {}) => {
    const r = rules.slowPulseClimb(patient({ vitalsHistory: rows.map(([t, pulse]) => ({ t: t * 60000, pulse })), ...extra }));
    return r && [r.at / 60000, r.from, r.to, r.minutes];
  };
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 122]]), [20, 104, 122, 20], "the case that raised nothing");
  assert.deepEqual(climb([[0, 84], [10, 92], [20, 100]]), null, "100 is not above 100");
  assert.deepEqual(climb([[0, 85], [10, 93], [20, 101]]), [20, 85, 101, 20], "a rise of exactly 16, to 101");
  assert.equal(climb([[0, 105], [10, 112], [20, 120]]), null, "a rise of 15");
  assert.equal(climb([[0, 104], [20, 122]]), null, "one rising check is not two in a row");
  assert.equal(climb([[0, 104], [10, 122], [20, 122]]), null, "nor a rise and a flat check");
  assert.equal(climb([[0, 104], [10, 114], [20, 112], [30, 122]]), null, "nor a rise after a fall");
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 112], [30, 118], [40, 124]]), [40, 104, 124, 40], "a one-beat step back does not restart the climb");
  assert.deepEqual(climb([[0, 104], [10, 114], [15, null], [20, 122]]), [20, 104, 122, 20], "a check that skipped the pulse is not a check of the pulse");
  assert.deepEqual(climb([[20, 122], [0, 104], [10, 114]]), [20, 104, 122, 20], "readings from another phone may arrive out of order");
  // 90 minutes.
  assert.deepEqual(climb([[0, 104], [45, 112], [90, 120]]), [90, 104, 120, 90]);
  assert.equal(climb([[0, 104], [45, 112], [91, 120]]), null, "16 over 91 minutes");
  assert.deepEqual(climb([[0, 88], [40, 100], [80, 110], [120, 118]]), [80, 88, 118, 120], "a long climb is judged on its last 90 minutes");
  // Once per climb, again after another 16.
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 122], [30, 128], [40, 137]]), [20, 104, 137, 40], "15 more is the same prompt");
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 122], [30, 128], [40, 138]]), [40, 104, 138, 40], "16 more is a new one");
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 122], [30, 118]]), [20, 104, 118, 30], "a one-beat step back keeps it open");
  assert.equal(climb([[0, 104], [10, 114], [20, 122], [30, 116]]), null, "a real fall ends the climb");
  assert.equal(climb([[0, 88], [10, 96], [20, 104], [30, 100]]), null, "back to the limit ends it");
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 122], [30, 106], [40, 114], [50, 122]]), [50, 106, 122, 20], "a second climb prompts again");
  assert.deepEqual(climb([[0, 102], [10, 114], [20, 118], [60, 114], [90, 126], [100, 130]]), [20, 102, 130, 100], "a climb longer than 90 minutes is still one climb: +12 is not a new prompt");
  assert.deepEqual(climb([[0, 102], [10, 114], [20, 118], [60, 114], [90, 126], [100, 134]]), [100, 102, 134, 100], "+16 is");
  assert.equal(climb([[0, 0], [10, 90], [20, 110]]), null, "a pulse of 0 is not where a climb begins");
  // Children under 8.
  assert.equal(climb([[0, 120], [10, 130], [20, 140]], { patientAge: 5 }), null);
  assert.deepEqual(climb([[0, 120], [10, 130], [20, 141]], { patientAge: 5 }), [20, 120, 141, 20]);
  assert.deepEqual(climb([[0, 104], [10, 114], [20, 122]], { patientAge: 8 }), [20, 104, 122, 20]);
  for (const gone of [{ triage: "black" }, { patientStatus: "deceased" }, { patientStatus: "handed_over" }]) assert.equal(climb([[0, 104], [10, 114], [20, 122]], gone), null, JSON.stringify(gone));
  assert.equal(rules.slowPulseClimb({}), null);
  // Triage and the existing alert are untouched.
  assert.deepEqual(rules.detectDeterioration({ pulse: 114 }, { pulse: 122 }), []);
}

// The medic list's vitals clock (V2.99.124): lateness beyond the interval, never counted from 1970.
{
  const min = 60 * 1000;
  const st = (p, measured, m) => rules.vitalsBoardStatus(p, measured, baseTime + m * min);
  assert.deepEqual(st(patient(), true, 4), { state: "ok", late: false, minutes: 6 });
  assert.deepEqual(st(patient(), true, 9), { state: "warn", late: false, minutes: 1 });
  assert.deepEqual(st(patient(), true, 10), { state: "overdue", late: true, minutes: 0 });
  assert.deepEqual(st(patient(), true, 13), { state: "overdue", late: true, minutes: 3 });
  assert.deepEqual(st(patient({ triage: "yellow" }), true, 13), { state: "ok", late: false, minutes: 7 });
  // lastVitalsAt may be only the clock's start: without a reading it is "not measured".
  assert.deepEqual(st(patient(), false, 4), { state: "not_measured", late: false, minutes: 4 });
  // A swept casualty has no lastVitalsAt: counted from its registration, pending uses red's 10 min.
  const swept = patient({ triage: "pending", lastVitalsAt: undefined, createdAt: new Date(baseTime).toISOString() });
  assert.deepEqual(st(swept, false, 3), { state: "not_measured", late: false, minutes: 3 });
  assert.deepEqual(st(swept, false, 12), { state: "not_measured", late: true, minutes: 12 });
  // No known time at all, and the server's null: no number, and never "ok".
  assert.deepEqual(st(patient({ lastVitalsAt: null }), true, 1), { state: "not_measured", late: false, minutes: null });
  assert.equal(st(patient({ lastVitalsAt: NaN }), true, 1).state, "not_measured");
  // Same boundaries as vitalsTimer, for every interval.
  for (const [triage, m] of [["red", 10], ["yellow", 20], ["green", 30]]) {
    assert.equal(st(patient({ triage }), true, m - 1.01).state, "ok");
    assert.equal(st(patient({ triage }), true, m - 1).state, "warn");
    assert.equal(st(patient({ triage }), true, m).state, "overdue");
  }
  // Another phone's clock ahead of this one: never more than one full interval left.
  assert.deepEqual(st(patient(), true, -5), { state: "ok", late: false, minutes: 10 });
  // The band alone does not flag 0 ("not breathing"): whoever uses it must handle 0 first.
  assert.equal(rules.rrOutOfMstartBand(0, patient()), false);
  assert.equal(rules.rrOutOfMstartBand(9, patient()), true);
  assert.equal(rules.rrOutOfMstartBand(30, patient()), false);
  assert.equal(rules.rrOutOfMstartBand(34, patient({ patientAgeGroup: "pediatric" })), false);
  assert.deepEqual(st(patient({ triage: "black" }), true, 99), { state: "none", late: false, minutes: null });
}

console.log("Domain rule tests passed.");
