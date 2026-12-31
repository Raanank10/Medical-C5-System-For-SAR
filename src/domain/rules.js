(function initDomainRules(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.C5DomainRules = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : window, function buildDomainRules() {
  "use strict";

  // Vitals reassessment interval varies by triage color - higher acuity gets checked more
  // often. A patient with no/unset triage yet (freshly created, not yet MSTART-triaged)
  // defaults to the red interval: most conservative until an actual color is known.
  const VITALS_INTERVAL_MS_BY_TRIAGE = {
    red: 10 * 60 * 1000,
    yellow: 20 * 60 * 1000,
    green: 30 * 60 * 1000,
  };
  const VITALS_WARN_BUFFER_MS = 60 * 1000;
  // Tourniquet review thresholds, correctly at 60m/120m (this used to disagree with a second,
  // independent implementation in index.html's command-view watchdog panel, which already had
  // the right numbers - see computeWatchdogRows). TOURNIQUET_NOTICE_MS is an early heads-up for
  // the medic, well before the 60-minute review point actually arrives.
  const TOURNIQUET_NOTICE_MS = 45 * 60 * 1000;
  const TOURNIQUET_WARN_MS = 60 * 60 * 1000;
  // Repo owner, 2026-10-26 / 27: a medic may convert a tourniquet to direct pressure only up to 120
  // minutes after it went on; a paramedic or a physician up to 6 hours (paramedic 4 until 2026-11-26; see
  // TOURNIQUET_CONVERSION_LIMIT_MS). The 100-minute
  // alert gives the medic 20 minutes to decide (convert / evacuate) before that window closes.
  const TOURNIQUET_DECISION_MS = 100 * 60 * 1000;
  const TOURNIQUET_CRITICAL_MS = 120 * 60 * 1000;
  // Past 120 minutes the phone alerts again every hour while the tourniquet is on (owner,
  // 2026-10-26): 3, 4, 5 hours, 6 hours (the end of the physician's release window) and on.
  const TOURNIQUET_HOURLY_PING_MS = 60 * 60 * 1000;
  const TOURNIQUET_PHYSICIAN_RELEASE_MAX_MS = 6 * 60 * 60 * 1000;
  // Converting a tourniquet to direct pressure (repo owner, 2026-10-26 / 27 / 11-08): how long after
  // application each role may do it. A medic (and a PC, the platoon's medical commander) up to 120
  // minutes, a paramedic or a physician up to 6 hours (owner 2026-11-26; the paramedic's was 4);
  // past that the phone blocks them.
  // Any other role may not convert (no admin exception, as with cric / needle decompression).
  const TOURNIQUET_CONVERSION_LIMIT_MS = {
    medic: TOURNIQUET_CRITICAL_MS,
    pc: TOURNIQUET_CRITICAL_MS,
    paramedic: TOURNIQUET_PHYSICIAN_RELEASE_MAX_MS, // owner 2026-11-26: 6 h, as a physician (was 4 h)
    physician: TOURNIQUET_PHYSICIAN_RELEASE_MAX_MS,
    // The owner's test / monitoring profile (2026-11-08): every option open, with the physician's
    // limits so the blocked states can be seen too.
    admin: TOURNIQUET_PHYSICIAN_RELEASE_MAX_MS,
  };
  // A tourniquet time read from the 4 digits written on the body (owner, 2026-11-08). There is no
  // date, so the day is inferred: up to 5 minutes after the phone's clock counts as "just now" (a
  // first responder's watch running a little fast); 5 to 60 minutes after it is not read at all,
  // the medic is asked (owner, 2026-11-14): type it again (a typo or a wrong watch), yesterday at
  // that time (reported here as yesterdayAtMs / yesterdayMinutesAgo), or no time; later than that it
  // is yesterday (2350 entered at 00:20). A time more than 12 hours ago, either way, is accepted only
  // after the medic confirms it, which shows how long that would be.
  const TOURNIQUET_TIME_FUTURE_TOLERANCE_MS = 5 * 60 * 1000;
  const TOURNIQUET_TIME_FUTURE_REFUSE_MS = 60 * 60 * 1000;
  const TOURNIQUET_TIME_CONFIRM_AFTER_MS = 12 * 60 * 60 * 1000;
  const DEVICE_SILENCE_MS = 10 * 60 * 1000;
  // Server contact freshness for the command status strip (repo owner, V2.99.62). The phone
  // syncs every 45 seconds, so under 2 minutes since the last successful server response
  // (one missed cycle) still reads as connected; up to 5 minutes is stale; beyond that, or
  // when the device reports no network, or no server response yet, it is offline.
  const SERVER_CONTACT_FRESH_MS = 2 * 60 * 1000;
  const SERVER_CONTACT_STALE_MS = 5 * 60 * 1000;
  // Inventory burn-rate / stock-out risk, matching the KPI definitions in
  // docs/C5_SENTINEL_SAR_MVP_SPEC_v1.2.md ("Supply burn rate: items consumed per 10m",
  // "Stock-out risk: current stock / recent burn rate"). A warning-tier count is flagged well
  // before it's actually critical - critical defaults to 40% of the warning threshold unless a
  // specific value is given for that item.
  const SUPPLY_BURN_WINDOW_MS = 10 * 60 * 1000;
  const SUPPLY_CRITICAL_RATIO = 0.4;
  const AVPU_RANK = { A: 0, V: 1, P: 2, U: 3 };
  const PEDIATRIC_AGE_CUTOFF = 8;
  const PEDIATRIC_HIGH_RISK_DOSE_LIMITS = {
    morphine: { max: 4, unit: "mg" },
    fentanyl: { max: 50, unit: "mcg" },
  };
  const VITALS_CLOSED_STATUSES = new Set([
    "closed",
    "deceased",
    "evacuated",
    "evacuating",
    "handed_over",
    "self_evacuated",
  ]);

  function needsVitals(patient) {
    if (!patient) return false;
    if (VITALS_CLOSED_STATUSES.has(patient.patientStatus)) return false;
    if (patient.triage === "black") return false;
    return true;
  }

  // Nobody counts the breathing of a casualty who is black, or who did not breathe after the airway was
  // opened and waits for the 2/2 (owner 2026-12-31): "black", "suspected" or null (count as usual).
  function noBreathingCount(patient) {
    const p = patient || {};
    if (p.triage === "black" || p.patientStatus === "deceased") return "black";
    return p.triage === "red" && p.mstart?.blackPending === true ? "suspected" : null;
  }

  function isPediatricPatient(patient = {}) {
    if (patient.patientAge == null || patient.patientAge === "") return patient.patientAgeGroup === "pediatric";
    const age = Number(patient.patientAge);
    return patient.patientAgeGroup === "pediatric" || (Number.isFinite(age) && age < PEDIATRIC_AGE_CUTOFF);
  }

  function isHighRiskDose(medicationName, selectedDose, patient = {}) {
    if (!isPediatricPatient(patient)) return false;
    const key = String(medicationName || "").toLowerCase();
    const limit = PEDIATRIC_HIGH_RISK_DOSE_LIMITS[key];
    const dose = Number(selectedDose);
    if (!limit || !Number.isFinite(dose)) return false;
    const hasAge = patient.patientAge != null && patient.patientAge !== "";
    const age = Number(patient.patientAge);
    const kg = hasAge && Number.isFinite(age) ? Math.max(4, Math.round(age * 2 + 8)) : 4;
    const dynamicMax =
      key === "morphine" ? Math.min(4, Math.max(0.5, kg * 0.1))
      : key === "fentanyl" ? Math.min(50, kg)
      : limit.max;
    return dose > dynamicMax;
  }

  function vitalsAgeMs(patient, nowMs = Date.now()) {
    return nowMs - (patient?.lastVitalsAt || 0);
  }

  function vitalsIntervalMsFor(triage) {
    return VITALS_INTERVAL_MS_BY_TRIAGE[triage] || VITALS_INTERVAL_MS_BY_TRIAGE.red;
  }

  function isVitalsOverdue(patient, nowMs = Date.now()) {
    return needsVitals(patient) && vitalsAgeMs(patient, nowMs) >= vitalsIntervalMsFor(patient?.triage);
  }

  function vitalsTimer(patient, nowMs = Date.now()) {
    if (!needsVitals(patient)) return null;
    const intervalMs = vitalsIntervalMsFor(patient.triage);
    const age = vitalsAgeMs(patient, nowMs);
    if (age >= intervalMs) {
      return { cls: "overdue", minutes: Math.floor(age / 60000), remainingMinutes: 0 };
    }
    const remainingMinutes = Math.ceil((intervalMs - age) / 60000);
    if (age >= intervalMs - VITALS_WARN_BUFFER_MS) {
      return { cls: "warn", minutes: Math.floor(age / 60000), remainingMinutes };
    }
    return { cls: "ok", minutes: Math.floor(age / 60000), remainingMinutes };
  }

  // Did the pulse felt by hand get worse (CRITICAL, owner 2026-12-30)? With nothing felt earlier there
  // is nothing to compare: a first weak radial pulse is not a drop. No radial pulse at all (carotid
  // only, or none) is dangerous on a first check too.
  const PERFUSION_RANK = { radial_strong: 0, radial: 0, radial_weak: 1, weak: 1, carotid_strong: 2, carotid: 2, carotid_weak: 3, absent: 4 };
  function perfusionWorsened(previous, next) {
    const to = PERFUSION_RANK[next];
    const from = PERFUSION_RANK[previous];
    if (to === undefined) return false;
    return from === undefined ? to >= PERFUSION_RANK.carotid_strong : to > from;
  }

  // Pulse limits for the word and colour on the patient screen, clinically verified by the owner
  // 2026-12-28: "low" below the first, "high" above the second. "High" is also where slowPulseClimb
  // starts. MSTART never uses pulse.
  function pulseLimits(patient) {
    return isPediatricPatient(patient) ? { low: 70, high: 140 } : { low: 60, high: 100 };
  }

  // How one vital moved (patient screen, owner 2026-12-28): from the start of the current rise or
  // fall to the last counted reading, so a slow climb adds up (104, 114, 122 = +18) and an older
  // rise never hides a fall that came after it. A step back of one count (one missed beat in 15 s is
  // 4/min, one missed breath in 30 s is 2/min, 1% SpO2) does not end the run: 104, 114, 113, 122 is
  // still +18. It has no limit of its own and raises nothing; slowPulseClimb builds on it. Null when fewer than two
  // readings were counted, or when the last one is not the value on the screen.
  const TREND_COUNT_STEP = { pulse: 4, rr: 2, spo2: 1 };
  function vitalTrend(history, key, shownValue) {
    const points = (Array.isArray(history) ? history : [])
      .filter((h) => h && Number.isFinite(h.t) && Number.isFinite(h[key]))
      .map((h) => ({ t: h.t, v: h[key] }))
      .sort((a, b) => a.t - b.t);
    const last = points[points.length - 1];
    if (points.length < 2 || last.v !== shownValue) return null;
    const step = TREND_COUNT_STEP[key] || 0;
    let direction = 0;
    let start = points[0];
    for (let i = points.length - 2; i >= 0; i -= 1) {
      const point = points[i];
      if (!direction) {
        if (Math.abs(last.v - point.v) <= step) continue;
        direction = Math.sign(last.v - point.v);
        start = point;
      } else if ((point.v - start.v) * direction > step) {
        break;
      } else if ((start.v - point.v) * direction > 0) {
        start = point;
      }
    }
    return { from: start.v, since: start.t, delta: last.v - start.v, minutes: Math.floor((last.t - start.t) / 60000), points };
  }

  // Slow pulse climb (owner, clinically approved 2026-12-28): the deterioration flag needs a jump of
  // 25 between two checks, so 104, 114, 122 raised nothing. A yellow "count again, check for bleeding"
  // prompt when the last two counted checks each rose, by 16 or more since the climb began, counted
  // within 90 minutes, to above the "high" limit (pulseLimits: 100, children under 8: 140). Once per
  // climb, and again only after another 16. Never for a casualty who needs no vitals (deceased, black,
  // handed over). It changes no triage and is not an alert; no prompt never means no bleeding.
  // Returns null, or the open climb: `at` is the reading that raised it (a tap on "checked" closes
  // that one only), from / to / minutes are the whole climb up to the last counted pulse.
  const PULSE_CLIMB_RISE = 16;
  const PULSE_CLIMB_WINDOW_MS = 90 * 60000;
  function slowPulseClimb(patient = {}) {
    if (!needsVitals(patient)) return null;
    const points = (Array.isArray(patient.vitalsHistory) ? patient.vitalsHistory : [])
      .filter((h) => h && Number.isFinite(h.t) && h.pulse > 0)
      .sort((a, b) => a.t - b.t);
    const high = pulseLimits(patient).high;
    let raised = null;
    for (let i = 2; i < points.length; i += 1) {
      const now = points[i];
      if (now.pulse <= high || now.pulse <= points[i - 1].pulse || points[i - 1].pulse <= points[i - 2].pulse) continue;
      const recent = points.slice(0, i + 1).filter((h) => now.t - h.t <= PULSE_CLIMB_WINDOW_MS);
      const climb = vitalTrend(recent, "pulse", now.pulse);
      if (!climb || climb.delta < PULSE_CLIMB_RISE) continue;
      // The same climb is judged on all its readings, not on the 90 minutes: a climb that outlasts the
      // window is still one climb and needs another 16.
      const whole = vitalTrend(points.slice(0, i + 1), "pulse", now.pulse);
      if (raised && raised.t > whole.since && now.pulse < raised.pulse + PULSE_CLIMB_RISE) continue;
      raised = now;
    }
    const last = points[points.length - 1];
    if (!raised || last.pulse <= high) return null;
    const whole = vitalTrend(points, "pulse", last.pulse);
    if (!whole || whole.delta <= 0 || whole.since >= raised.t) return null; // that climb is over
    return { at: raised.t, from: whole.from, to: last.pulse, minutes: whole.minutes };
  }

  // What the medic's patient list shows for the vitals clock. "measured" = a real vitals reading
  // exists (the caller knows; lastVitalsAt alone may be only the clock's start, and a swept
  // casualty has none at all). An unmeasured casualty never gets a number counted from 1970; late
  // turns true once the interval has passed since the clock's start or the registration.
  // state none | not_measured | overdue | warn | ok. minutes: late by (overdue), left (warn / ok),
  // since registration (not_measured, null when unknown).
  function vitalsBoardStatus(patient, measured, nowMs = Date.now()) {
    if (!needsVitals(patient)) return { state: "none", late: false, minutes: null };
    const last = Number(patient.lastVitalsAt);
    const hasLast = Number.isFinite(last) && last > 0;
    const from = hasLast ? last : Date.parse(patient.createdAt || "");
    const age = Number.isFinite(from) ? Math.max(0, nowMs - from) : NaN;
    const intervalMs = vitalsIntervalMsFor(patient.triage);
    if (!measured || !hasLast) {
      return { state: "not_measured", late: age >= intervalMs, minutes: Number.isFinite(age) ? Math.floor(age / 60000) : null };
    }
    if (age >= intervalMs) return { state: "overdue", late: true, minutes: Math.floor((age - intervalMs) / 60000) };
    return { state: age >= intervalMs - VITALS_WARN_BUFFER_MS ? "warn" : "ok", late: false, minutes: Math.ceil((intervalMs - age) / 60000) };
  }

  function elapsedMinutes(timestamp, nowMs = Date.now()) {
    const parsed = typeof timestamp === "string" ? Date.parse(timestamp) : timestamp;
    return Number.isFinite(parsed) ? Math.max(0, Math.floor((nowMs - parsed) / 60000)) : 0;
  }

  function tourniquetTimer(patient, nowMs = Date.now()) {
    const tourniquet = patient?.tourniquet;
    if (!tourniquet || !tourniquet.appliedAt) return null;
    const elapsedMs = nowMs - tourniquet.appliedAt;
    const minutes = elapsedMinutes(tourniquet.appliedAt, nowMs);
    const cls =
      elapsedMs >= TOURNIQUET_CRITICAL_MS ? "critical"
      : elapsedMs >= TOURNIQUET_WARN_MS ? "warn"
      : elapsedMs >= TOURNIQUET_NOTICE_MS ? "notice"
      : "";
    // stage is the alert level: cls (the colour) plus the 100-minute decision point, which keeps
    // the orange "warn" colour everywhere a timer is shown, and from 3 hours one level per full
    // hour ("hours_3", "hours_4", ...), which keep the red "critical" colour.
    const stage =
      cls === "warn" && elapsedMs >= TOURNIQUET_DECISION_MS ? "decision"
      : cls === "critical" && elapsedMs >= TOURNIQUET_CRITICAL_MS + TOURNIQUET_HOURLY_PING_MS
        ? `hours_${Math.floor(elapsedMs / TOURNIQUET_HOURLY_PING_MS)}`
      : cls;
    return { cls, stage, minutes, limb: tourniquet.limb || "לא צוין" };
  }

  // D1 (repo owner, 2026-10-20): the phone raises tourniquet time alerts itself, from its own clock,
  // with or without a server connection. Given the timer level now (tourniquetTimer().stage) and the
  // level this tourniquet was last alerted at, returns the level to alert now, or null. Each level
  // alerts once; a level skipped while the app was closed is not replayed, only the current one.
  const TOURNIQUET_ALERT_RANK = { "": 0, notice: 1, warn: 2, decision: 3, critical: 4 };
  // hours_3 ranks just above critical, hours_4 above that, and so on.
  function tourniquetAlertRank(stage) {
    if (Object.prototype.hasOwnProperty.call(TOURNIQUET_ALERT_RANK, stage || "")) return TOURNIQUET_ALERT_RANK[stage || ""];
    const hourly = /^hours_(\d+)$/.exec(String(stage));
    return hourly && Number(hourly[1]) >= 3 ? TOURNIQUET_ALERT_RANK.critical + Number(hourly[1]) - 2 : 0;
  }
  function tourniquetAlertToRaise(timerStage, lastAlertedStage) {
    const now = tourniquetAlertRank(timerStage);
    const last = tourniquetAlertRank(lastAlertedStage);
    return now > last ? timerStage : null;
  }

  // "Remind me later" on a tourniquet time alert (repo owner, 2026-10-26). Per level: how long one
  // delay lasts and how many delays a tourniquet gets at that level. A delay never hides the alert:
  // it shrinks to a chip and comes back when the time is up, and a new level cancels it. Using the
  // last allowed delay tells command (escalates); after that the only way out is to open the patient.
  const TOURNIQUET_SNOOZE_POLICY = {
    notice: { minutes: 5, max: 2 },
    warn: { minutes: 5, max: 2 },
    decision: { minutes: 2, max: 1 },
    critical: { minutes: 1, max: 1 },
    hourly: { minutes: 5, max: 2 },
  };
  function tourniquetSnoozeOption(stage, usedAtStage) {
    const key = tourniquetAlertRank(stage) > TOURNIQUET_ALERT_RANK.critical ? "hourly" : stage || "";
    const policy = Object.prototype.hasOwnProperty.call(TOURNIQUET_SNOOZE_POLICY, key) ? TOURNIQUET_SNOOZE_POLICY[key] : null;
    const used = Math.max(0, Number(usedAtStage) || 0);
    if (!policy || used >= policy.max) return null;
    return { minutes: policy.minutes, used: used + 1, max: policy.max, escalates: used + 1 >= policy.max };
  }

  // PC review of a deteriorating casualty (WP-26, repo owner 2026-11-19/21).
  // Which way an MSTART re-check moved the casualty. 'better' is only red -> yellow / green and
  // yellow -> green: it offers update / keep, no PC review (a down-triage is the medic's call to
  // confirm, not something to escalate). Every other change is 'worse' and asks for a decision with a
  // PC review on offer: up the ladder, an unsorted casualty getting a category, a casualty who stops
  // breathing (-> black) and a black casualty who breathes again (-> red: back in the evacuation order).
  const PRIORITY_RANK = { green: 1, yellow: 2, red: 3 };
  const MSTART_CATEGORIES = ["green", "yellow", "red", "black"];
  // A red casualty whose last pulse felt by hand is a weak radial one is probably in hypovolemic shock and
  // may lose it again: no suggestion to lower the priority until a strong one is felt (owner 2026-12-30).
  function weakPulseKeepsRed(currentTriage, bpEstimate) {
    return currentTriage === "red" && ["radial_weak", "weak"].includes(bpEstimate);
  }

  function priorityRecommendationDirection(current, suggested) {
    if (!MSTART_CATEGORIES.includes(suggested) || current === suggested) return null;
    const from = PRIORITY_RANK[current];
    const to = PRIORITY_RANK[suggested];
    if (from && to && to < from) return "better";
    return "worse";
  }
  // A yellow casualty who keeps getting worse without crossing into red (owner 2026-11-21, option
  // B): one flagged re-check can be pain, stress or a counting error, two in a row is a trend. The
  // streak counts consecutive re-checks with a deterioration flag; a clean re-check or a new
  // category starts it again. The prompt (PC review / paramedic / keep watching) shows from 2.
  const YELLOW_TREND_MIN_STREAK = 2;
  function nextDeteriorationStreak(previous, flagged, categoryChanged = false) {
    if (!flagged) return 0;
    if (categoryChanged) return 1; // counted again within the new category
    return Math.max(0, Number(previous) || 0) + 1;
  }
  function shouldPromptYellowTrend(triage, streak, hasRecommendation) {
    return triage === "yellow" && !hasRecommendation && (Number(streak) || 0) >= YELLOW_TREND_MIN_STREAK;
  }
  // "I will come later" for the PC (owner 2026-11-21). A red casualty gets one 3-minute delay; others
  // two of 5 minutes. Using the last one tells the CC (escalates); after that the only way out is to
  // close the review. A review nobody has answered for 5 minutes (or whose delay ran out) is unanswered.
  const PC_REVIEW_SNOOZE_POLICY = {
    immediate: { minutes: 3, max: 1 },
    high: { minutes: 5, max: 2 },
    routine: { minutes: 5, max: 2 },
  };
  const PC_REVIEW_UNANSWERED_MS = 5 * 60 * 1000;
  const PC_REVIEW_CLOSED_STATUSES = ["arrived", "resolved", "cancelled", "denied", "closed", "fulfilled"];
  function pcReviewSnoozeOption(urgency, used) {
    const policy = Object.prototype.hasOwnProperty.call(PC_REVIEW_SNOOZE_POLICY, urgency || "") ? PC_REVIEW_SNOOZE_POLICY[urgency] : PC_REVIEW_SNOOZE_POLICY.high;
    const n = Math.max(0, Number(used) || 0);
    if (n >= policy.max) return null;
    return { minutes: policy.minutes, used: n + 1, max: policy.max, escalates: n + 1 >= policy.max };
  }
  // 'closed' | 'snoozed' (put off, time not up) | 'waiting' (under 5 minutes) | 'unanswered'.
  function pcReviewState(review, nowMs = Date.now()) {
    if (!review || PC_REVIEW_CLOSED_STATUSES.includes(review.status)) return "closed";
    const until = Date.parse(review.snoozedUntil || "");
    if (Number.isFinite(until)) return until > nowMs ? "snoozed" : "unanswered";
    const at = Date.parse(review.createdAt || "");
    if (!Number.isFinite(at)) return "waiting";
    return nowMs - at >= PC_REVIEW_UNANSWERED_MS ? "unanswered" : "waiting";
  }

  // { allowed, limitMs, reason }. reason is null when allowed, 'role' for a role that may not
  // convert, 'time' past the role's limit, or 'time_unknown' when the application time is not known
  // (it cannot be shown to be within the limit; every role, physician included, owner 2026-11-08).
  function tourniquetConversionAllowed(role, elapsedMs) {
    if (!Object.prototype.hasOwnProperty.call(TOURNIQUET_CONVERSION_LIMIT_MS, role || "")) {
      return { allowed: false, limitMs: null, reason: "role" };
    }
    const limitMs = TOURNIQUET_CONVERSION_LIMIT_MS[role];
    if (!(Number.isFinite(elapsedMs) && elapsedMs >= 0)) return { allowed: false, limitMs, reason: "time_unknown" };
    if (elapsedMs > limitMs) return { allowed: false, limitMs, reason: "time" };
    return { allowed: true, limitMs, reason: null };
  }

  // Cancelling a tourniquet recorded by mistake (owner 2026-11-29; database/100-101 holds the same
  // rule on the server): only within 10 minutes of recording it, by the cancelling phone's clock. A
  // clock more than 5 minutes behind the recording time cannot show it is within the window. After
  // that the way out is a conversion within the role's limit. { allowed, reason }: reason is null,
  // 'time', 'clock' or 'time_unknown'.
  const TOURNIQUET_CANCEL_WINDOW_MS = 10 * 60 * 1000;
  const TOURNIQUET_CLOCK_TOLERANCE_MS = 5 * 60 * 1000;
  function tourniquetCancelAllowed(recordedAtMs, nowMs = Date.now()) {
    if (!(Number.isFinite(recordedAtMs) && recordedAtMs > 0)) return { allowed: false, reason: "time_unknown" };
    const elapsed = nowMs - recordedAtMs;
    if (elapsed < -TOURNIQUET_CLOCK_TOLERANCE_MS) return { allowed: false, reason: "clock" };
    if (elapsed > TOURNIQUET_CANCEL_WINDOW_MS) return { allowed: false, reason: "time" };
    return { allowed: true, reason: null };
  }

  // Bleeding checks from several phones (WP-46, owner 2026-12-27). Phone clocks are never compared:
  // each check names the checks its phone was showing (`seen`). A "bleeding continues" stays open
  // until a "controlled" check that saw it. check: { key, ev, effective, seen: [..], on: [..] }; `on`
  // names what was checked (a tourniquet, its server row, or the conversions it answers for), `ev` is
  // the check's server event id, which a phone may know (as "ev:<id>") before it knows the key.
  function openBleedingChecks(checks, names) {
    const list = Array.isArray(checks) ? checks : [];
    const wanted = new Set(names);
    const closed = new Set();
    list.forEach((c) => { if (c.effective) (c.seen || []).forEach((k) => closed.add(k)); });
    return list.filter((c) => !c.effective && !closed.has(c.key) && !(c.ev && closed.has("ev:" + c.ev)) && (c.on || []).some((k) => wanted.has(k)));
  }
  // A real disagreement: a "controlled" check that did not see the open bleeding, and that the phone
  // which recorded the bleeding had not seen either. Otherwise the bleeding is simply the newer word.
  function bleedingChecksConflict(open, controlledKey) {
    return open.length > 0 && !open.some((c) => (c.seen || []).includes(controlledKey));
  }
  // One limb after its tourniquets were converted to direct pressure (owner 2026-12-27): "bleeding"
  // until a check that saw it; "replaced" when a new tourniquet was put on that limb since;
  // "unchecked" until every conversion (by its own id: an earlier answer does not count for a later
  // conversion) was answered "controlled" and every report of bleeding on that limb was closed by such
  // an answer: an older "yes" does not come back. When a report was closed only by the check of a
  // tourniquet still on, the limb is "replaced", also on a phone that does not list it yet
  // (releasedNames: tourniquets taken off, whose checks say nothing any more). Never "controlled" by itself,
  // nor beside another tourniquet on that limb (tourniquetNames) reported bleeding: that one speaks.
  function afterConversionStatus({ checks, names, conversionIds, limbHasNewTourniquet, releasedNames = [], tourniquetNames = [] }) {
    if (openBleedingChecks(checks, names).length) return "bleeding";
    if (limbHasNewTourniquet) return "replaced";
    const list = Array.isArray(checks) ? checks : [];
    const released = new Set(releasedNames), limb = new Set([...names, ...conversionIds]);
    const isOn = (c, wanted) => (c.on || []).some((k) => wanted.has(k));
    const closes = (c, b) => (c.seen || []).includes(b.key) || (!!b.ev && (c.seen || []).includes("ev:" + b.ev));
    const answers = list.filter((c) => c.effective && isOn(c, new Set(conversionIds)));
    const worn = list.filter((c) => c.effective && !answers.includes(c) && !isOn(c, released));
    const reports = list.filter((b) => !b.effective && isOn(b, limb));
    const open = reports.filter((b) => !answers.some((c) => closes(c, b)));
    if (!open.length && conversionIds.every((k) => answers.some((c) => (c.on || []).includes(k)))) {
      const still = new Set(tourniquetNames);
      return list.some((b) => !b.effective && isOn(b, still) && !answers.some((c) => closes(c, b))) ? "replaced" : "controlled";
    }
    return open.length && open.every((b) => worn.some((c) => closes(c, b))) ? "replaced" : "unchecked";
  }

  // Who may cancel a resupply request, and when (WP-24, repo owner 2026-11-18; database/084 holds
  // the same rule on the server). cc, chamal and admin: any open request (requested, dispatched,
  // in transit). pc: only while the request still waits at its own level (medic_to_pc, requested).
  // Never once the PC truck has issued it (approved), never after delivery or a cancel.
  const SUPPLY_CANCEL_REASONS = ["not_needed", "duplicate", "supplied_otherwise", "other"];
  function supplyRequestCancelAllowed(role, status, level) {
    if (["cc", "chamal", "admin"].includes(role)) return ["requested", "dispatched", "in_transit"].includes(status);
    if (role === "pc") return status === "requested" && level === "medic_to_pc";
    return false;
  }
  // A reason from the list; "other" needs a note that is not blank.
  function supplyCancelReasonValid(reason, note) {
    if (!SUPPLY_CANCEL_REASONS.includes(reason)) return false;
    return reason !== "other" || String(note || "").trim().length > 0;
  }

  function isDeviceSilent(lastSeenMs, nowMs = Date.now()) {
    return !lastSeenMs || nowMs - lastSeenMs > DEVICE_SILENCE_MS;
  }

  function serverContactFreshness(lastServerOkMs, nowMs = Date.now(), online = true) {
    const ageMs = Number.isFinite(lastServerOkMs) && lastServerOkMs > 0 ? Math.max(0, nowMs - lastServerOkMs) : null;
    if (ageMs === null || online === false || ageMs > SERVER_CONTACT_STALE_MS) return { level: "offline", ageMs };
    return { level: ageMs <= SERVER_CONTACT_FRESH_MS ? "fresh" : "stale", ageMs };
  }

  function supplyCriticalThreshold(warningThreshold) {
    return Math.max(0, Math.round(warningThreshold * SUPPLY_CRITICAL_RATIO));
  }

  function supplyRiskTier(remaining, warningThreshold, criticalThreshold) {
    if (remaining <= criticalThreshold) return "critical";
    if (remaining <= warningThreshold) return "warning";
    return "ok";
  }

  // events: local event log entries (state.localEvents), each shaped like
  // {type, local_timestamp, payload_json:{item_type|item, quantity_delta}} - as emitted by
  // consumeFieldSupply()/reconcileSupplySource() in index.html. Counts only real consumption
  // (negative quantity_delta) inside the trailing 10-minute window; restocks/corrections don't
  // count as burn.
  function supplyBurnRatePer10Min(events, itemType, nowMs = Date.now()) {
    const windowStart = nowMs - SUPPLY_BURN_WINDOW_MS;
    return (events || []).reduce((sum, e) => {
      if (e.type !== "SUPPLY_CONSUMED") return sum;
      const payload = e.payload_json || {};
      if ((payload.item_type || payload.item) !== itemType) return sum;
      const ts = typeof e.local_timestamp === "string" ? Date.parse(e.local_timestamp) : e.local_timestamp;
      if (!Number.isFinite(ts) || ts < windowStart || ts > nowMs) return sum;
      const delta = Number(payload.quantity_delta) || 0;
      return delta < 0 ? sum + Math.abs(delta) : sum;
    }, 0);
  }

  // "Current stock / recent burn rate" per the spec, expressed in minutes. Returns null when
  // there's no recent consumption to extrapolate from (an idle burn rate says nothing about
  // when stock will run out, not that it never will).
  function minutesToStockout(remaining, burnRatePer10Min) {
    if (!Number.isFinite(burnRatePer10Min) || burnRatePer10Min <= 0) return null;
    return Math.max(0, Math.round((remaining / burnRatePer10Min) * 10));
  }

  // Alerting policy on top of the KPI numbers above: flag "critical" once stock is already at/
  // below the critical threshold or projected to run out within 15 minutes at the current pace;
  // "warning" at the warning threshold or a 30-minute projection. Both horizons are deliberately
  // adjustable - not part of the KPI definition itself, just when it's worth surfacing.
  function supplyBurnAlertLevel({ remaining, warningThreshold, criticalThreshold, minutesToStockout: minsToZero }) {
    const isCritical = remaining <= criticalThreshold || (minsToZero != null && minsToZero <= 15);
    const isWarning = remaining <= warningThreshold || (minsToZero != null && minsToZero <= 30);
    if (isCritical) return "CRITICAL";
    if (isWarning) return "HIGH";
    return null;
  }

  function timeCodeToTodayMs(code, nowMs = Date.now()) {
    if (!code || !/^\d{4}$/.test(code)) return nowMs;
    const now = new Date(nowMs);
    const day = new Date(nowMs);
    day.setHours(Number(code.slice(0, 2)), Number(code.slice(2)), 0, 0);
    if (day.getTime() > now.getTime() + 60000) day.setDate(day.getDate() - 1);
    return day.getTime();
  }

  // { ok, appliedAtMs, minutesAgo, needsConfirm }, { ok: false, reason: 'format' } or
  // { ok: false, reason: 'future', aheadMinutes, yesterdayAtMs, yesterdayMinutesAgo }.
  function parseTourniquetTimeCode(code, nowMs = Date.now()) {
    const text = String(code == null ? "" : code).trim();
    if (!/^\d{4}$/.test(text)) return { ok: false, reason: "format" };
    const hh = Number(text.slice(0, 2));
    const mm = Number(text.slice(2));
    if (hh > 23 || mm > 59) return { ok: false, reason: "format" };
    const day = new Date(nowMs);
    day.setHours(hh, mm, 0, 0);
    const todayMs = day.getTime();
    if (todayMs <= nowMs) {
      const age = nowMs - todayMs;
      return { ok: true, appliedAtMs: todayMs, minutesAgo: Math.floor(age / 60000), needsConfirm: age > TOURNIQUET_TIME_CONFIRM_AFTER_MS };
    }
    if (todayMs - nowMs <= TOURNIQUET_TIME_FUTURE_TOLERANCE_MS) {
      return { ok: true, appliedAtMs: nowMs, minutesAgo: 0, needsConfirm: false };
    }
    day.setDate(day.getDate() - 1);
    if (todayMs - nowMs <= TOURNIQUET_TIME_FUTURE_REFUSE_MS) {
      return { ok: false, reason: "future", aheadMinutes: Math.ceil((todayMs - nowMs) / 60000),
        yesterdayAtMs: day.getTime(), yesterdayMinutesAgo: Math.floor((nowMs - day.getTime()) / 60000) };
    }
    const age = nowMs - day.getTime();
    return { ok: true, appliedAtMs: day.getTime(), minutesAgo: Math.floor(age / 60000), needsConfirm: age > TOURNIQUET_TIME_CONFIRM_AFTER_MS };
  }

  // MSTART (owner 2026-11-28/29): black only for a casualty who does not breathe after the airway
  // was opened. A counted rate of 0 with no recorded airway opening is red: open the airway and
  // recheck. No JumpSTART rescue breaths for children (owner 2026-11-29: no time in the field), so a
  // child follows the same rule.
  function apneaAfterAirway(vitals) {
    return vitals.rr === 0 && vitals.airwayOpened === true;
  }

  // Breathing-rate band that makes a casualty red. Adults (MSTART): below 10 or above 30. Children
  // under PEDIATRIC_AGE_CUTOFF (JumpSTART, owner 2026-11-29): below 15 or above 45. A rate of 0 is
  // handled before this (airway recheck); no rescue breaths, no CPR at the site.
  function rrOutOfMstartBand(rr, patient) {
    if (!(rr > 0)) return false;
    return patient && isPediatricPatient(patient) ? (rr < 15 || rr > 45) : (rr < 10 || rr > 30);
  }

  // Green is for casualties who walk (MSTART, owner 2026-12-30): with normal vitals, one who does not walk,
  // or nobody said, is yellow. Known from the sweep (mstart), or from the new-patient forms while they are
  // open: the rapid form's answer replaces the one from the immediate screen before it. Not saved from them.
  function casualtyWalks(patient) {
    const p = patient || {};
    if (p.mstart?.walking === "yes") return true;
    return typeof p.rapidWalking === "boolean" ? p.rapidWalking : p.immediate?.walking === true;
  }

  function computeMstartTriage(vitals, patient) {
    if (!vitals) return null;
    if (vitals.rr === 0) return apneaAfterAirway(vitals) ? "black" : "red";
    const highRR = rrOutOfMstartBand(vitals.rr, patient);
    // A weak radial pulse is red too, as in the sweep: probable hypovolemic shock (owner 2026-12-30).
    const poorPulse = ["weak", "radial_weak"].includes(vitals.bp_estimate) || vitals.bp_estimate === "absent" || vitals.bp_estimate === "carotid" || vitals.bp_estimate === "carotid_strong" || vitals.bp_estimate === "carotid_weak";
    const badAVPU = vitals.avpu && vitals.avpu !== "A";
    const badSpo2 = vitals.spo2 && vitals.spo2 < 94;
    const normalRR = vitals.rr > 0 && !rrOutOfMstartBand(vitals.rr, patient); // adults 10-30, children 15-45
    const hasPerfusion = vitals.bp_estimate === "radial" || vitals.bp_estimate === "radial_strong";
    if (highRR || poorPulse || badAVPU || badSpo2) return "red";
    if (vitals.avpu === "A" && hasPerfusion && normalRR && casualtyWalks(patient)) return "green";
    return "yellow";
  }

  function suggestMstartTriage({ vitals, patient } = {}) {
    const v = vitals || {};
    if (v.rr === 0) {
      if (apneaAfterAirway(v)) return { triage: "black", reason: "MCI: לא נושם לאחר פתיחת נתיב אוויר — מסווג שחור", reasons: [] };
      return { triage: "red", reason: "לא נושם — פתח נתיב אוויר ובדוק שוב", reasons: ["לא נושם — פתח נתיב אוויר ובדוק שוב"] };
    }

    const reasons = [];
    if (rrOutOfMstartBand(v.rr, patient)) reasons.push(patient && isPediatricPatient(patient) ? `נשימות ${v.rr}/דקה (ילד: 15-45)` : `נשימות ${v.rr}/דקה`);
    if (v.bp_estimate === "absent" || v.bp_estimate === "carotid" || v.bp_estimate === "carotid_strong" || v.bp_estimate === "carotid_weak") reasons.push("אין דופק רדיאלי");
    if (v.bp_estimate === "weak" || v.bp_estimate === "radial_weak") reasons.push("דופק רדיאלי חלש");
    if (v.avpu && v.avpu !== "A") reasons.push(`AVPU ${v.avpu}`);
    if (v.spo2 && v.spo2 < 94) reasons.push(`SpO₂ ${v.spo2}%`);

    if (reasons.length) return { triage: "red", reason: reasons.join(" · "), reasons };
    if (v.avpu === "A" && (v.bp_estimate === "radial" || v.bp_estimate === "radial_strong") && v.rr > 0 && !rrOutOfMstartBand(v.rr, patient)) {
      return casualtyWalks(patient) ? { triage: "green", reason: "הולך · מדדים תקינים · AVPU A", reasons: [] }
        : { triage: "yellow", reason: "מדדים תקינים — ירוק רק למי שהולך", reasons: [] };
    }
    return { triage: "yellow", reason: "מידע חלקי — לא מסווג אוטומטית כירוק", reasons: [] };
  }

  function suggestedSweepColor(m = {}) {
    if (m.overrideReason && m.color) return m.color;
    if (m.lifeThreateningHemorrhage) return "red";
    if (m.breathing === "no") return m.airwayOpened === true && m.breathingAfterAirway === "no" ? "black" : "red";
    // Whoever needed the airway opened is red, also when they breathe after it (MSTART; owner 2026-12-30).
    if (m.airwayOpened === true) return "red";
    // Breathing means there is cardiac output: a pulse that cannot be felt is a palpation failure or
    // profound shock, the most urgent red, never black (owner 2026-11-28).
    if (m.perfusion === "absent") return "red";
    if (["carotid_only", "radial_weak"].includes(m.perfusion)) return "red";
    if (["V", "P", "U"].includes(m.avpu)) return "red";
    // After the findings: a red finding beats "walking" (owner 2026-12-30).
    if (m.walking === "yes") return "green";
    if (["trapped", "immobile"].includes(m.trapped)) return "yellow";
    if (m.breathing === "yes" && m.perfusion === "radial_strong" && m.avpu === "A") return "yellow";
    return "yellow";
  }

  function detectDeterioration(prev = {}, next = {}, patient) {
    const flags = [];
    if (next.spo2 && prev.spo2 && next.spo2 <= prev.spo2 - 5) {
      flags.push(`⬇ SpO₂ ${prev.spo2}→${next.spo2}%`);
    }
    if (next.avpu && prev.avpu && AVPU_RANK[next.avpu] > AVPU_RANK[prev.avpu]) {
      flags.push(`⬇ AVPU ${prev.avpu}→${next.avpu}`);
    }
    if (Number.isFinite(next.pulse) && Number.isFinite(prev.pulse) && Math.abs(next.pulse - prev.pulse) >= 25) {
      flags.push(`⚡ דופק ${prev.pulse}→${next.pulse}`);
    }
    // Breathing rate climbing (owner 2026-11-21): often the earliest sign, before SpO₂ falls. A rise
    // of 8/min or more ending at 21 or above. The rate is counted over 30 s and doubled, so one
    // missed breath is 2/min; 8 is four extra breaths in 30 s, past counting noise. 21+ is where the
    // NEWS2 score starts (21-24 scores 2, 25+ scores 3). A rise that ends at 20 or below (10 -> 18)
    // is a return towards normal, not a deterioration. Above 30 the casualty is red anyway (MSTART).
    // Children under 8 (owner 2026-12-11, WP-48): the same rise of 8 (counting noise does not change
    // with age), ending above the top of normal for the age (rrRiseFloor).
    const floor = rrRiseFloor(patient);
    if (Number.isFinite(next.rr) && Number.isFinite(prev.rr) && prev.rr > 0
        && next.rr - prev.rr >= RR_RISE_FLAG_PER_MIN && next.rr >= floor) {
      flags.push(`⬆ נשימות ${prev.rr}→${next.rr}`);
    }
    // WP-48: a rate of 0 no longer suggests black by itself, so a red casualty who is not breathing
    // would otherwise raise nothing. Every counted 0 is a deterioration, also a second one in a row
    // (a re-check that confirms apnoea must not switch the alert off): open the airway.
    if (next.rr === 0) {
      flags.push("⛔ לא נושם — פתח נתיב אוויר ובדוק שוב");
    }
    return flags;
  }

  // The same deterioration checks for a screen that only reads other phones' vitals (חמ״ל רפואי, owner
  // 2026-12-29). `readings` of one casualty: [{at, vitals, bpAgeMin, avpuAgeMin, before, registration}].
  // bpAgeMin / avpuAgeMin: that check did not take it and carries on one found that many minutes earlier.
  // before: {avpu|bp_estimate: {value, ageMin}}, found earlier by that phone and first told with this check.
  // registration: taken while registering, so with nothing before it, it is no change.
  // Each vital's newest finding is judged against the finding before it and against the last one the
  // earlier checks had told: what a sweep found unsent must neither hide a change nor pass unjudged. On a
  // casualty already red a check that skipped a vital never takes its alert away (owner 2026-12-31); on
  // any other colour only what the newest check told is judged.
  // Two sharp falls are flagged as on the phone that measured: a pulse down 20% or more between checks at
  // most 30 minutes apart (one not counted this time is not a drop to zero, WP-26), and a pulse felt by
  // hand that is worse (perfusionWorsened) than the last one felt within 30 minutes. With none, no radial
  // pulse is flagged up to 30 minutes after the check before it or, for a first check, the registration
  // (patient.createdAt) - after a sweep the measuring phone itself stays silent there.
  // suggestsRed: the values now known read red by MSTART while the casualty is not red. covered(reading):
  // already handled, not raised again. items: each flag with when it was found and the check that told it.
  const READING_VITALS = ["spo2", "avpu", "pulse", "rr", "bp_estimate"];
  const SHARP_DROP_WINDOW_MS = 30 * 60000;
  function vitalFindings(list, k) {
    const all = [];
    list.forEach((r, i) => {
      const b = r.before && r.before[k];
      if (b && b.value != null) all.push({ r, i, value: b.value, at: r.at - b.ageMin * 60000, told: true });
      const age = Math.max(0, (k === "bp_estimate" ? r.bpAgeMin : k === "avpu" ? r.avpuAgeMin : 0) || 0);
      if (r.vitals[k] != null) all.push({ r, i, value: r.vitals[k], at: r.at - age * 60000, told: age > 0 });
    });
    const kept = [];
    all.sort((x, y) => x.at - y.at || x.i - y.i).forEach((f) => {
      const prev = kept[kept.length - 1];
      if (!prev || !f.told) { kept.push(f); return; }
      if (f.value !== prev.value) {
        // Ages are whole minutes: the finding before prev, told on, may seem up to half a minute too new.
        const older = kept[kept.length - 2];
        if (!(older && older.value === f.value && f.at <= prev.at + 45000)) kept.push(f);
        return;
      }
      prev.lastAt = f.at; prev.lastR = f.r; // found again, the same: for the 30 minutes only
      if (prev.told && f.i < prev.i) { prev.i = f.i; prev.r = f.r; } // the same finding told again: the first telling counts
    });
    return kept;
  }
  function deteriorationFromReadings(readings, patient, covered = () => false) {
    if (!patient || patient.triage === "black" || patient.patientStatus === "deceased") return null;
    const list = (readings || []).filter((r) => r && r.vitals && Number.isFinite(r.at)).sort((a, b) => a.at - b.at);
    if (!list.length) return null;
    const newest = list[list.length - 1];
    const items = [];
    const known = {};
    READING_VITALS.forEach((k) => {
      const found = vitalFindings(list, k);
      const hit = found.pop();
      if (!hit) return;
      known[k] = hit.value;
      if (covered(hit.r) || (patient.triage !== "red" && hit.r !== newest)) return;
      const pool = found.filter((f) => f.i <= hit.i);
      const toldBefore = pool.filter((f) => f.i < hit.i);
      const checkBefore = list.filter((r, i) => i !== hit.i && (r.at < hit.at || (r.at === hit.at && i < hit.i))).pop();
      const add = (flag) => items.push({ at: hit.at, flag, reading: hit.r });
      if (k === "bp_estimate") {
        const recent = (fs) => fs.filter((f) => hit.at - (f.lastAt || f.at) <= SHARP_DROP_WINDOW_MS).pop();
        const from = [recent(pool), recent(toldBefore)].filter(Boolean);
        const same = (f) => f.value === "carotid" && hit.value === "carotid_weak"; // the old name of the same answer
        if (from.some((f) => !same(f) && perfusionWorsened(f.value, hit.value))) { add("⬇ החמרה במישוש הדופק"); return; }
        const since = checkBefore ? checkBefore.at : from.length || hit.told || hit.r.registration ? NaN : Date.parse(patient.createdAt || "");
        if (!recent(toldBefore) && hit.at - since <= SHARP_DROP_WINDOW_MS && perfusionWorsened(null, hit.value)) add("⬇ מישוש ראשון: אין דופק רדיאלי");
        return;
      }
      const judge = (f) => {
        const last = f ? f.value : null;
        const flags = detectDeterioration({ [k]: last }, { [k]: hit.value }, patient);
        if (k === "pulse" && !flags.length && last > 0 && checkBefore && hit.at - checkBefore.at <= SHARP_DROP_WINDOW_MS
          && ((last - hit.value) / last) * 100 >= 20) flags.push(`⚡ דופק ${last}→${hit.value}`);
        return flags;
      };
      const flags = judge(pool[pool.length - 1]);
      (flags.length ? flags : judge(toldBefore[toldBefore.length - 1])).forEach(add);
    });
    const suggestsRed = patient.triage !== "red" && !covered(newest) && computeMstartTriage(known, patient) === "red";
    if (!items.length && !suggestsRed) return null;
    return { at: suggestsRed ? newest.at : Math.max(...items.map((x) => x.at)), flags: items.map((x) => x.flag), suggestsRed, items };
  }
  // The checks worth keeping of a long list: the newest 20, and for each vital the ones that first told its
  // last findings and the check before the newest of them, so an open alert never leaves with age and a
  // handled one never comes back. Newest first, in and out.
  function keepReadings(readings) {
    const list = readings.filter((r) => Number.isFinite(r.at)).sort((a, b) => a.at - b.at);
    const keep = new Set(list.slice(-20));
    READING_VITALS.forEach((k) => {
      const found = vitalFindings(list, k).slice(-5);
      found.forEach((f) => { keep.add(f.r); if (f.lastR) keep.add(f.lastR); });
      const hit = found[found.length - 1];
      const before = hit && list.filter((r) => r.at < hit.at).pop();
      if (before) keep.add(before);
    });
    return list.filter((r) => keep.has(r)).reverse();
  }
  const RR_RISE_FLAG_PER_MIN = 8;
  const RR_RISE_FLAG_FLOOR = 21;
  // Where a rising breathing rate counts as a deterioration for a child under 8 (owner 2026-12-11,
  // WP-48): one above the top of the normal resting rate for the age in the PALS 2015 table (infant
  // under 1: 30-53, 1-2 y: 22-37, 3-5 y: 20-28, 6-11 y: 18-25), as the adult 21 is one above the
  // adult normal 20. The age is the form's pediatric age slider (0-7, setPediatricAge), or the age
  // band's default (infant 1, child 7), and it reaches other phones as pediatric_age_years. An
  // infant's floor (PALS 54) is capped at JumpSTART's red line: over 45 is red anyway, so 46. A child
  // with no age gets the 6-7 y floor, the lowest.
  const RR_RISE_FLOOR_INFANT = 46;
  const RR_RISE_FLOOR_BY_AGE = [
    { below: 1, floor: RR_RISE_FLOOR_INFANT },  // infant (PALS 53, capped at the red line)
    { below: 3, floor: 38 },                    // 1-2 y (PALS 22-37)
    { below: 6, floor: 29 },                    // 3-5 y (PALS 20-28)
    { below: 8, floor: 26 },                    // 6-7 y (PALS 18-25)
  ];
  const RR_RISE_FLOOR_CHILD_NO_AGE = 26;

  function rrRiseFloor(patient) {
    if (!patient || !isPediatricPatient(patient)) return RR_RISE_FLAG_FLOOR;
    // The age decides, not the band: the band stays on the phone that recorded it, the age reaches
    // every phone (pediatric_age_years), so every phone uses the same floor. The infant band's
    // default age (1) therefore gets the 1-2 y floor, the more sensitive one; the slider at 0 gets 46.
    const age = patient.patientAge == null || patient.patientAge === "" ? NaN : Number(patient.patientAge);
    if (!Number.isFinite(age) || age < 0) return patient.patientAgeBand === "infant" ? RR_RISE_FLOOR_INFANT : RR_RISE_FLOOR_CHILD_NO_AGE;
    const band = RR_RISE_FLOOR_BY_AGE.find((b) => age < b.below);
    return band ? band.floor : RR_RISE_FLOOR_CHILD_NO_AGE;
  }

  function isRoutineAlert(patient, nowMs = Date.now()) {
    return isVitalsOverdue(patient, nowMs);
  }

  function isCriticalAlert(patient) {
    return !!(patient && (patient.alert || (patient.deterioration && patient.deterioration.length)));
  }

  // Statuses a patient's record must not be silently overwritten out of once reached.
  // Deliberately excludes "evacuating": a patient the rescuers moved to the site's evacuation
  // point (נאפ״ל, נקודת איסוף פלוגתית) is still under the platoon commander's supervision, waiting for an
  // ambulance and the final handover to MDA, so status must still be able to advance from there
  // to "handed_over".
  const FINAL_PATIENT_STATUSES = new Set([
    "closed",
    "deceased",
    "evacuated",
    "handed_over",
    "self_evacuated",
  ]);

  function isFinalPatientStatus(status) {
    return FINAL_PATIENT_STATUSES.has(status);
  }

  // Guard for anything that mutates an already-saved patient's triage/status/handover
  // fields (handover, manual triage override, sweep color override, life-saving-treatment
  // logging). Once a patient is in a final status, those actions must no-op rather than
  // silently overwrite it. The one sanctioned exception (undoing a suspected-not-salvageable
  // black call) is deliberately not routed through this guard - it checks its own
  // narrower condition instead.
  function canChangePatientStatus(patient) {
    return !isFinalPatientStatus(patient?.patientStatus);
  }

  // Who may reverse a confirmed black (owner 2026-12-27: "build the undo"): physician, paramedic, the PC
  // (and admin). A clinically confirmed death is reversed by a physician only. The app is stricter
  // than the server here, which also lets admin (database/047) and does not check the undo role. Only status "deceased": a casualty handed over or
  // evacuated stays closed. role null = no one signed in (local demo).
  const BLACK_REVERSAL_ROLES = new Set(["physician", "paramedic", "pc", "admin"]);
  // A wrong mark, not a recovery: "reassessed" was dropped (owner 2026-12-28), it read as if the casualty improved.
  const BLACK_REVERSAL_REASONS = {
    signs_of_life: "נמצאו סימני חיים",
    wrong_patient: "סומן בטעות / פצוע אחר",
  };
  function blackReversalAllowed(patient, role) {
    const p = patient || {};
    if (p.patientStatus !== "deceased") return { allowed: false, reason: "not_black" };
    if (p.physicianDeathConfirmedAt && role !== "physician") return { allowed: false, reason: "physician_confirmed" };
    if (role && !BLACK_REVERSAL_ROLES.has(role)) return { allowed: false, reason: "role" };
    return { allowed: true, reason: null };
  }

  // Magen David Adom's own casualty scale, as it reports hospital-bound patients. Recorded next to
  // field triage, never in place of it: our triage is a field decision, MDA's is a separate
  // organization's classification at handover. A difference is shown to command as information
  // (the patient may have improved or worsened), never auto-corrected in either direction.
  const MDA_CLASSIFICATIONS = Object.freeze(["minor", "anxiety", "moderate", "serious", "critical", "deceased"]);
  const MDA_EXPECTED_BY_TRIAGE = Object.freeze({
    red: Object.freeze(["serious", "critical"]),
    yellow: Object.freeze(["moderate"]),
    green: Object.freeze(["minor", "anxiety"]),
    black: Object.freeze(["deceased"]),
  });

  function isValidMdaClassification(value) {
    return MDA_CLASSIFICATIONS.includes(value);
  }

  function mdaClassificationDiffersFromTriage(triage, mdaClassification) {
    const expected = MDA_EXPECTED_BY_TRIAGE[triage];
    if (!expected || !isValidMdaClassification(mdaClassification)) return false;
    return !expected.includes(mdaClassification);
  }

  // Casualties evacuated before the medical force arrived (V2.99.36, database/050). The first
  // medical staff on site enters the report; after that only pc / cc (and admin) may change it.
  // The server applies the same rule in project_pre_evacuation(), first sync wins; this copy
  // decides what the device lets its user edit. Conditions map onto the triage colors that the
  // site counters already use: light = green, moderate = yellow, severe = red.
  const PRE_EVAC_CONDITIONS = Object.freeze(["light", "moderate", "severe"]);
  const PRE_EVAC_CONDITION_TO_TRIAGE = Object.freeze({ light: "green", moderate: "yellow", severe: "red" });
  const PRE_EVAC_EVACUATORS = Object.freeze([
    "mda", "united_hatzalah", "yedidim", "fire", "police", "idf", "civilian", "self", "other",
  ]);
  const PRE_EVAC_FIRST_REPORT_ROLES = Object.freeze(["medic", "paramedic", "physician", "pc", "cc", "admin"]);
  const PRE_EVAC_EDIT_ROLES = Object.freeze(["pc", "cc", "admin"]);
  const PRE_EVAC_MAX_GROUPS = 50;
  const PRE_EVAC_MAX_GROUP_COUNT = 9999;

  function canWritePreEvacuationReport(role, alreadyReported) {
    return (alreadyReported ? PRE_EVAC_EDIT_ROLES : PRE_EVAC_FIRST_REPORT_ROLES).includes(role);
  }

  function normalizePreEvacuationGroups(groups) {
    if (!Array.isArray(groups)) return [];
    const out = [];
    for (const g of groups.slice(0, PRE_EVAC_MAX_GROUPS)) {
      if (!g || typeof g !== "object") continue;
      const count = Number(g.count);
      if (!Number.isInteger(count) || count < 1 || count > PRE_EVAC_MAX_GROUP_COUNT) continue;
      if (!PRE_EVAC_CONDITIONS.includes(g.condition)) continue;
      const evacuatedBy = PRE_EVAC_EVACUATORS.includes(g.evacuatedBy) ? g.evacuatedBy : "other";
      const destination = String(g.destination || "").trim().slice(0, 200);
      out.push({ count, condition: g.condition, evacuatedBy, destination });
    }
    return out;
  }

  function preEvacuationTotals(groups) {
    const totals = { light: 0, moderate: 0, severe: 0, total: 0 };
    for (const g of normalizePreEvacuationGroups(groups)) {
      totals[g.condition] += g.count;
      totals.total += g.count;
    }
    return totals;
  }


  // Evacuation priority for the rescue chain (rpc / rcc, database/074): triage reaches them only
  // as urgent / not urgent, never as a colour. Urgent: red, or an active tourniquet. Not yet
  // sorted (pending / unknown) is its own value and is never shown as not urgent. The server
  // computes the same in get_rescue_patient_board().
  const RESCUE_PRIORITIES = ["urgent", "pending", "not_urgent"];
  // Following a patient from the extraction to the destination (WP-32, owner 2026-11-26 / 2026-12-25).
  // Two clocks, one after the other, every colour except black, only while the status is "evacuating"
  // (a handover to MDA ends both):
  // 1. On the way: from the send until someone marks the arrival, to the נאפ״ל or an ambulance. 10
  //    minutes warns, 20 is critical, so the team carrying the patient is never lost.
  // 2. Waiting there for the vehicle or the MIST handover: from the arrival. 30 minutes warns, 60 is
  //    critical. Until 2026-12-25 this ran from the send (WP-40) to catch a patient nobody marked as
  //    arrived; the first clock now catches them, sooner.
  const TRANSIT_WARN_MS = 10 * 60 * 1000;
  const TRANSIT_CRITICAL_MS = 20 * 60 * 1000;
  const EVAC_POINT_WAIT_WARN_MS = 30 * 60 * 1000;
  const EVAC_POINT_WAIT_CRITICAL_MS = 60 * 60 * 1000;

  function clockTime(v) {
    const t = v === null || v === undefined || v === "" ? NaN : Number(v);
    return Number.isFinite(t) && t > 0 ? t : NaN;
  }

  function clockAlert(startMs, nowMs, warnMs, criticalMs) {
    const ms = nowMs - startMs;
    if (!(ms >= warnMs)) return null;
    return { level: ms >= criticalMs ? "critical" : "warning", minutes: Math.floor(ms / 60000) };
  }

  function transitAlert(patient, nowMs = Date.now()) {
    if (!patient || patient.patientStatus !== "evacuating" || patient.triage === "black") return null;
    if (Number.isFinite(clockTime(patient.evacPointArrivedAt))) return null;
    return clockAlert(clockTime(patient.evacSentAt), nowMs, TRANSIT_WARN_MS, TRANSIT_CRITICAL_MS);
  }

  function evacPointWaitAlert(patient, nowMs = Date.now()) {
    if (!patient || patient.patientStatus !== "evacuating" || patient.triage === "black") return null;
    return clockAlert(clockTime(patient.evacPointArrivedAt), nowMs, EVAC_POINT_WAIT_WARN_MS, EVAC_POINT_WAIT_CRITICAL_MS);
  }

  // The rescue chain (rpc / rcc) may mark the arrival at the נאפ״ל, but does not leave the patient
  // alone when no medic is there (owner): an alert at once, until a medic takes the patient over. An
  // arrival marked by a medical role means a medic is there. At an ambulance its crew is with them.
  function evacPointWithoutMedic(patient) {
    return !!patient && patient.patientStatus === "evacuating" && patient.triage !== "black"
      && patient.transitDestination !== "ambulance"
      && Number.isFinite(clockTime(patient.evacPointArrivedAt))
      && ["rpc", "rcc", "pc", "admin"].includes(patient.evacPointArrivedRole)
      && !Number.isFinite(clockTime(patient.evacPointMedicAt));
  }

  // The PC sends a medic to the נאפ״ל when the first patient leaves for it (owner 2026-12-25).
  // patients: the site's; dispatch: the latest medic sent, {status, sentAt, updatedAt}, or null.
  // {kind:'send'}: nobody is there and nobody was sent; 5 minutes unanswered it goes to the CC too.
  // {kind:'sent'}: on the way, not confirmed; overdue after 10 minutes, the CC too after 15 (escalated).
  // null: a medic confirmed being there (or the PC says one is), until a patient arrives after that and
  // finds no medic, or the point emptied (owner 2026-12-25: that medic may be sent elsewhere; again:true
  // when the next patient leaves). Emptied: the server says status 'left' at updatedAt (database/110);
  // without it, patients who left the point carry leftAt.
  // evacPointEmptiedAt: the latest time a patient left the point (leftAt) with nobody else there, 0 if never.
  function evacPointEmptiedAt(patients) {
    // Sent there and handed over without the arrival tap (it is optional): a stay of no length.
    const stays = (patients || []).filter((p) => p.transitDestination !== "ambulance"
        && (Number.isFinite(clockTime(p.evacPointArrivedAt)) || (p.patientStatus !== "evacuating" && Number.isFinite(clockTime(p.evacSentAt)))))
      .map((p) => {
        const left = clockTime(p.leftAt), arrived = clockTime(p.evacPointArrivedAt), from = Number.isFinite(arrived) ? arrived : left;
        if (p.patientStatus === "evacuating") return { from, to: p.triage === "black" ? NaN : Infinity };
        return { from, to: Number.isFinite(left) ? Math.max(left, from, clockTime(p.evacPointMedicAt) || 0) : NaN };
      }).filter((s) => !Number.isNaN(s.to));
    return stays.filter((s) => s.to < Infinity && !stays.some((o) => o.from < s.to && o.to > s.to)).reduce((a, s) => Math.max(a, s.to), 0);
  }
  const EVAC_MEDIC_ESCALATE_MS = 5 * 60 * 1000;
  const EVAC_MEDIC_CONFIRM_MS = 10 * 60 * 1000;
  const EVAC_MEDIC_UNCONFIRMED_CC_MS = 15 * 60 * 1000;
  function evacPointMedicNeed(patients, dispatch, nowMs = Date.now()) {
    const list = patients || [];
    const latest = (times) => times.map(clockTime).filter(Number.isFinite).reduce((a, b) => Math.max(a, b), 0);
    const medicSeen = latest(list.filter((p) => p.transitDestination !== "ambulance").map((p) => p.evacPointMedicAt));
    const sentAt = clockTime(dispatch?.sentAt), updatedAt = clockTime(dispatch?.updatedAt), status = dispatch?.status;
    const trips = list.filter((p) => p.patientStatus === "evacuating" && p.triage !== "black" && p.transitDestination !== "ambulance");
    const emptied = Math.max(status === "left" ? updatedAt || 0 : 0, evacPointEmptiedAt(list));
    if (status === "assigned" && !(medicSeen >= sentAt)) {
      const minutes = Math.max(0, Math.floor((nowMs - sentAt) / 60000));
      return { kind: "sent", minutes, overdue: trips.length > 0 && nowMs - sentAt >= EVAC_MEDIC_CONFIRM_MS,
        escalated: trips.length > 0 && nowMs - sentAt >= EVAC_MEDIC_UNCONFIRMED_CC_MS };
    }
    const known = Math.max(medicSeen, status === "arrived" ? updatedAt || 0 : 0, status === "acknowledged" ? sentAt || 0 : 0);
    const present = known > emptied ? known : 0;
    const alone = trips.filter((p) => evacPointWithoutMedic(p) && clockTime(p.evacPointArrivedAt) > present);
    const onWay = present ? [] : trips.filter((p) => !Number.isFinite(clockTime(p.evacPointArrivedAt)) && Number.isFinite(clockTime(p.evacSentAt)));
    const need = [...alone, ...onWay];
    if (!need.length) return null;
    const starts = need.map((p) => clockTime(alone.includes(p) && present ? p.evacPointArrivedAt : p.evacSentAt || p.evacPointArrivedAt));
    // "לא יכול", or the point just emptied: the PC gets the full time again.
    const since = Math.max(Math.min(...starts), status === "denied" ? updatedAt || 0 : 0, emptied);
    return { kind: "send", minutes: Math.max(0, Math.floor((nowMs - since) / 60000)), escalated: nowMs - since >= EVAC_MEDIC_ESCALATE_MS,
      arrived: alone.length > 0, again: emptied > 0, patientIds: need.map((p) => p.id) };
  }

  // Incident clock (owner 2026-11-27): the golden hour of a casualty with no injury time entered
  // starts when the incident began: the alert time (T0) or when anyone opened the incident,
  // whichever came first. Never the time a phone registered the casualty, which can be late or
  // the sync time. NaN when neither time is known, so the caller shows "unknown" instead of a clock.
  function incidentClockStartMs(tZeroMs, openedAtMs) {
    const times = [Number(tZeroMs), Number(openedAtMs)].filter((t) => Number.isFinite(t) && t > 0);
    return times.length ? Math.min(...times) : NaN;
  }

  // Golden-hour start (owner 2026-11-27: "the earlier beats everything else"): the earliest of the
  // times that say when the casualty could have been injured: the incident's alert time (T0), when
  // anyone opened it, and an injury time entered in the field. Earliest, so the clock never runs
  // short; an entered time later than the incident start does not shorten it. A time in the future
  // (wrong clock) is not used. NaN when none is known; the caller then uses the registration time
  // only as a lower limit ("לפחות").
  function goldenHourStartMs(times, nowMs = Date.now()) {
    const valid = (times || []).map(Number).filter((t) => Number.isFinite(t) && t > 0 && t <= nowMs + 60000);
    return valid.length ? Math.min(...valid) : NaN;
  }

  // Long-running incident (owner 2026-11-28): every drill or new event opens its own incident,
  // because the injury timers run from the incident's start ("the earlier beats all"). An incident
  // that began more than 12 hours ago is flagged when someone is about to work in it.
  const LONG_RUNNING_INCIDENT_HOURS = 12;
  function isLongRunningIncident(startMs, nowMs = Date.now()) {
    const t = Number(startMs);
    return Number.isFinite(t) && t > 0 && nowMs - t > LONG_RUNNING_INCIDENT_HOURS * 3600000;
  }

  // Relief not confirmed (WP-27, owner 2026-11-22/23): after a handover or a release, the leaving
  // company's medical staff keep recording until each confirms "הוחלפתי - מסרתי". Still waiting
  // 30 minutes later: the site's PC and the CC are alerted, so nobody keeps writing on a site he
  // has left without anyone noticing. Counted from when that person started waiting.
  const RELIEF_OVERDUE_MS = 30 * 60 * 1000;
  function reliefOverdueMinutes(pendingSinceMs, nowMs = Date.now()) {
    const since = Number(pendingSinceMs);
    if (!Number.isFinite(since) || since <= 0) return null;
    const ms = nowMs - since;
    return ms >= RELIEF_OVERDUE_MS ? Math.floor(ms / 60000) : null;
  }

  function rescueEvacPriority(triage, tourniquetActive) {
    if (triage === "red" || tourniquetActive === true) return "urgent";
    if (triage === "yellow" || triage === "green" || triage === "black") return "not_urgent";
    return "pending";
  }

  // Who may extract a trapped casualty (owner, 2026-11-19). The rescue chain (rpc / rcc) marks an
  // extraction itself only when a medic has sorted the casualty and the entrapment is short. Not
  // yet sorted: a medic checks first ("medic_check"). Trapped for 60 minutes or more: a medic is
  // present at the release and records the extraction ("medic_present"), for crush syndrome
  // (fluids before release, a tourniquet if needed, cardiac monitoring). Long entrapment wins
  // over unsorted, since it asks for more. trappedMinutes counts from the incident's start unless
  // recorded otherwise. database/086 applies the same rule on the server.
  const LONG_ENTRAPMENT_MINUTES = 60;
  // Owner 2026-11-29: a sorted trapped casualty whose entrapment time cannot be known (no usable
  // time at all, or only a time in the future) is not released without a medic's check either
  // ("medic_check_unknown_time"): releasing a crush casualty unprepared can kill; an unneeded check
  // only costs time.
  // Owner 2026-12-12: the same when the time is only a lower limit under 60 minutes (no incident
  // time; counted from the registration or the site's opening, "לפחות"): the real entrapment may
  // already be past 60 minutes. trappedIsLowerLimit is optional; a lower limit of 60 or more is
  // already "medic_present".
  // Owner 2026-12-27: a casualty a medic marked dead (black / deceased) needs no medic at the
  // extraction, whatever the entrapment time; rescue extracts them after all the living.
  function rescueExtractionRequirement(priority, trappedMinutes, trappedIsLowerLimit, deceased) {
    if (deceased === true) return null;
    if (Number.isFinite(trappedMinutes) && trappedMinutes >= LONG_ENTRAPMENT_MINUTES) return "medic_present";
    if (priority !== "urgent" && priority !== "not_urgent") return "medic_check";
    if (!Number.isFinite(trappedMinutes) || trappedIsLowerLimit === true) return "medic_check_unknown_time";
    return null;
  }

  // How urgent the rescue chain's medic call is when sent (owner 2026-12-11 / 2026-12-27): immediate for
  // 60 minutes or more, and for a sorted casualty with no usable time at all (may already be past 60);
  // a lower limit under 60 and an unsorted casualty stay high. The dead need no medic at the
  // extraction (owner 2026-12-27), so no call is sent for them; the option only stays as a guard.
  function extractionMedicCallUrgency(requirement, { trappedMinutes = null, deceased = false } = {}) {
    if (requirement === "medic_present") return "immediate";
    return requirement === "medic_check_unknown_time" && !Number.isFinite(trappedMinutes) && !deceased ? "immediate" : "high";
  }

  // Automatic escalation of a call for an extraction medic (owner 2026-12-25, "2b automatic"). A
  // call sent while the casualty needed only a medic's check (unsorted, or an unknown / lower-limit
  // entrapment time) becomes, once the same casualty reaches "medic_present" (60 minutes trapped or
  // more), an immediate call for a medic present at the release. Nothing new is written: every phone
  // works it out from the casualty's own clock, offline too, so there are no duplicate calls.
  // escalated: the call's own reason does not already say long entrapment (show "הוסלם").
  // Only an open call for a casualty still trapped (or with no access). Not for a casualty confirmed
  // dead (black / deceased): the dead are treated last, after all the living, even days later
  // (owner 2026-12-25) and need no medic at the extraction (owner 2026-12-27; extractionCallNotNeeded).
  // Also (owner 2026-12-27): a "high" call whose casualty was sorted after it was sent, with no usable
  // entrapment time (state.noUsableTime), shows as immediate, as a new call would be sent
  // (extractionMedicCallUrgency). cause "sorted_no_time" tells it apart: a medic's check, not 60+.
  function extractionMedicCallEscalation(urgency, reasonCodes, requirement, state) {
    const s = state || {};
    const none = { urgency: urgency, escalated: false };
    if (s.open === false || s.trapped === false || s.deceased === true) return none;
    if (requirement === "medic_check_unknown_time" && s.noUsableTime === true && urgency !== "immediate") {
      return { urgency: "immediate", escalated: true, cause: "sorted_no_time" };
    }
    if (requirement !== "medic_present") return none;
    const reasons = Array.isArray(reasonCodes) ? reasonCodes : [];
    return { urgency: "immediate", escalated: !reasons.includes("long_entrapment") };
  }

  // MARCH completion (WP-31, owner 2026-11-23). Each MARCH letter is documented as "treated" (a
  // treatment in that letter), "effective" (treated, then a reassessment tap confirmed it worked)
  // or "clear" (checked, nothing needed). Treated alone is not complete: a tourniquet on is not
  // bleeding controlled until someone looks again. Clear is complete with no vitals needed (R and
  // C included: the medic's check stands). H (hypothermia / head injury) also needs an AVPU on
  // record, so the head-injury half is covered. PAWS letters are not judged here: they stay
  // documented / not documented. Documentation only: nothing here blocks a save or a handover.
  const MARCH_LETTERS = ["m", "a", "r", "c", "h"];
  const MARCH_REVIEW_VALUES = ["treated", "effective", "clear"];
  function marchLetterStatus(letter, value, avpu) {
    if (!MARCH_REVIEW_VALUES.includes(value)) return "not_documented";
    if (value === "treated") return "needs_reassessment";
    if (letter === "h" && !["A", "V", "P", "U"].includes(avpu)) return "needs_avpu";
    return "complete";
  }
  function marchStatus(review, avpu) {
    const letters = {};
    MARCH_LETTERS.forEach((id) => {
      letters[id] = marchLetterStatus(id, review && typeof review === "object" ? review[id] : null, avpu);
    });
    const missing = MARCH_LETTERS.filter((id) => letters[id] !== "complete");
    return { letters, complete: missing.length === 0, missing };
  }
  // A casualty's review is built from every MARCH-PAWS save on every phone (the New Patient form's
  // march_review, then each later "טיפולים MARCH-PAWS" save, which carries only the letters touched
  // then), plus M treatments the phone knows from elsewhere (an active tourniquet, recorded continued
  // bleeding). For PAWS letters the newest documented value wins; MARCH letters follow the rule below.
  // For MARCH letters (owner 2026-11-25, "treated wins across phones"): a treatment is closed only by
  // a reassessment from the same source stamped after it (one clock), or by one whose `seen` says it
  // knew that treatment. Phone clocks are never compared across sources, so a phone with a fast clock or
  // one that was offline and never saw the treatment cannot hide it.
  // Entries: {at: ms, review, source?, seen?, aliases?}. `source` names whose clock `at` is (a phone
  // id, or a stable key for a tourniquet / bleeding record); `seen` is {letter: {source: latest
  // treated at}}. PAWS letters keep plain newest-wins.
  // A treatment may also carry `aliases`: other names the same treatment had on some phone (a
  // tourniquet's limb + minute before its event key was known), so a reassessment that saw it under
  // that name still covers it.
  function marchEntryCovers(closer, treated, letter) {
    const seen = closer.seen && closer.seen[letter];
    return [treated.source, ...treated.aliases].some((source) => {
      if (closer.source === source && closer.at >= treated.at) return true;
      const t = seen && typeof seen === "object" && Object.prototype.hasOwnProperty.call(seen, source) ? Number(seen[source]) : NaN;
      return Number.isFinite(t) && t >= treated.at;
    });
  }
  function normalizeMarchEntries(entries) {
    const list = [];
    (Array.isArray(entries) ? entries : []).forEach((entry) => {
      const at = Number(entry && entry.at);
      const review = entry && entry.review;
      if (!Number.isFinite(at) || !review || typeof review !== "object") return;
      const source = entry.source === undefined || entry.source === null ? "" : String(entry.source);
      const seen = entry.seen && typeof entry.seen === "object" ? entry.seen : null;
      const aliases = Array.isArray(entry.aliases) ? entry.aliases.filter((a) => typeof a === "string" && a && a !== source) : [];
      list.push({ at, review, source, seen, aliases });
    });
    return list;
  }
  function mergeMarchReviews(entries) {
    const list = normalizeMarchEntries(entries);
    const out = {};
    const at = {};
    list.forEach((entry) => {
      Object.keys(entry.review).forEach((id) => {
        const value = entry.review[id];
        if (!MARCH_REVIEW_VALUES.includes(value)) return;
        if (at[id] === undefined || entry.at >= at[id]) {
          out[id] = value;
          at[id] = entry.at;
        }
      });
    });
    // MARCH letters: a treatment is closed only by a reassessment ("effective") that covers it; a
    // later "nothing needed" never closes or hides one (owner 2026-11-23 criterion 1). So the letter
    // is "treated" while any treatment is uncovered, "effective" once every one is, and otherwise
    // "clear" if anyone checked it. Clocks are never compared across sources here.
    MARCH_LETTERS.forEach((id) => {
      const treated = list.filter((e) => e.review[id] === "treated");
      const reassessed = list.filter((e) => e.review[id] === "effective");
      if (treated.some((t) => !reassessed.some((c) => marchEntryCovers(c, t, id)))) out[id] = "treated";
      else if (treated.length || reassessed.length) out[id] = "effective";
      else if (list.some((e) => e.review[id] === "clear")) out[id] = "clear";
      else delete out[id];
    });
    return out;
  }
  // What a closing save records as seen: per MARCH letter, the latest treated stamp per source among
  // the entries this phone knows now. Sent with the review (march_seen) so other phones can tell a
  // reassessment of their treatment from one that never saw it.
  function marchSeenFrom(entries) {
    const seen = {};
    normalizeMarchEntries(entries).forEach((entry) => {
      MARCH_LETTERS.forEach((id) => {
        if (entry.review[id] !== "treated") return;
        const bySource = seen[id] || (seen[id] = {});
        // Only the name the phone knows it by: an alias (limb + minute) is shared by two tourniquets on
        // one limb in one minute, so seeing one must not cover the other. A phone that knew only the
        // alias has it as the source, and the alias then covers the event-keyed entry later.
        if (bySource[entry.source] === undefined || entry.at > bySource[entry.source]) bySource[entry.source] = entry.at;
      });
    });
    return seen;
  }

  return {
    AVPU_RANK,
    DEVICE_SILENCE_MS,
    FINAL_PATIENT_STATUSES,
    SERVER_CONTACT_FRESH_MS,
    SERVER_CONTACT_STALE_MS,
    SUPPLY_BURN_WINDOW_MS,
    SUPPLY_CRITICAL_RATIO,
    TOURNIQUET_CONVERSION_LIMIT_MS,
    TOURNIQUET_CRITICAL_MS,
    TOURNIQUET_DECISION_MS,
    TOURNIQUET_HOURLY_PING_MS,
    TOURNIQUET_NOTICE_MS,
    TOURNIQUET_PHYSICIAN_RELEASE_MAX_MS,
    TOURNIQUET_SNOOZE_POLICY,
    TOURNIQUET_TIME_CONFIRM_AFTER_MS,
    TOURNIQUET_TIME_FUTURE_REFUSE_MS,
    TOURNIQUET_TIME_FUTURE_TOLERANCE_MS,
    TOURNIQUET_WARN_MS,
    VITALS_INTERVAL_MS_BY_TRIAGE,
    VITALS_WARN_BUFFER_MS,
    canChangePatientStatus,
    canWritePreEvacuationReport,
    computeMstartTriage,
    casualtyWalks,
    detectDeterioration,
    deteriorationFromReadings,
    keepReadings,
    rrRiseFloor,
    rrOutOfMstartBand,
    elapsedMinutes,
    EVAC_POINT_WAIT_CRITICAL_MS,
    EVAC_POINT_WAIT_WARN_MS,
    TRANSIT_WARN_MS,
    TRANSIT_CRITICAL_MS,
    transitAlert,
    evacPointWithoutMedic,
    evacPointMedicNeed,
    evacPointWaitAlert,
    incidentClockStartMs,
    goldenHourStartMs,
    LONG_RUNNING_INCIDENT_HOURS,
    isLongRunningIncident,
    reliefOverdueMinutes,
    RELIEF_OVERDUE_MS,
    isCriticalAlert,
    isDeviceSilent,
    isFinalPatientStatus,
    isHighRiskDose,
    isPediatricPatient,
    isRoutineAlert,
    isValidMdaClassification,
    parseTourniquetTimeCode,
    isVitalsOverdue,
    MDA_CLASSIFICATIONS,
    MDA_EXPECTED_BY_TRIAGE,
    mdaClassificationDiffersFromTriage,
    minutesToStockout,
    needsVitals,
    noBreathingCount,
    normalizePreEvacuationGroups,
    PEDIATRIC_AGE_CUTOFF,
    PEDIATRIC_HIGH_RISK_DOSE_LIMITS,
    PRE_EVAC_CONDITIONS,
    PRE_EVAC_CONDITION_TO_TRIAGE,
    PRE_EVAC_EDIT_ROLES,
    PRE_EVAC_EVACUATORS,
    PRE_EVAC_FIRST_REPORT_ROLES,
    preEvacuationTotals,
    serverContactFreshness,
    RESCUE_PRIORITIES,
    rescueEvacPriority,
    LONG_ENTRAPMENT_MINUTES,
    MARCH_LETTERS,
    marchStatus,
    mergeMarchReviews,
    openBleedingChecks,
    bleedingChecksConflict,
    afterConversionStatus,
    marchSeenFrom,
    BLACK_REVERSAL_REASONS,
    blackReversalAllowed,
    rescueExtractionRequirement,
    extractionMedicCallUrgency,
    extractionMedicCallEscalation,
    suggestedSweepColor,
    suggestMstartTriage,
    supplyBurnAlertLevel,
    supplyBurnRatePer10Min,
    supplyCriticalThreshold,
    supplyRiskTier,
    SUPPLY_CANCEL_REASONS,
    nextDeteriorationStreak,
    pcReviewSnoozeOption,
    shouldPromptYellowTrend,
    pcReviewState,
    priorityRecommendationDirection,
    weakPulseKeepsRed,
    supplyCancelReasonValid,
    supplyRequestCancelAllowed,
    timeCodeToTodayMs,
    tourniquetAlertRank,
    tourniquetCancelAllowed,
    tourniquetConversionAllowed,
    tourniquetAlertToRaise,
    tourniquetSnoozeOption,
    tourniquetTimer,
    vitalsAgeMs,
    vitalsBoardStatus,
    rrOutOfMstartBand,
    vitalsIntervalMsFor,
    vitalsTimer,
    vitalTrend,
    slowPulseClimb,
    pulseLimits,
    perfusionWorsened,
  };
});
