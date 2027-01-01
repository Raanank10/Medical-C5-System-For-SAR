# Clinical Governance Review Framework

`docs/ROADMAP.md` Phase 5 deliverable. **This document does not contain clinical sign-off, and is not written by a qualified medical/SAR doctrine authority.** Per `docs/OPERATIONS_SAFETY.md`: "the prototype may support documentation and visibility, but it must not replace medic judgment, commander judgment, medical doctrine, evacuation policy, organizational approval, [or] clinical governance." What follows is a complete catalog of every hardcoded clinical/timing parameter and algorithmic triage decision currently in the codebase, organized as the concrete checklist a real reviewer would need — not an assessment of whether any of these values are correct. Where this document expresses an opinion, it's about software behavior (does the system let a human override the algorithm, is the value documented, is it consistent across the codebase), never about clinical appropriateness.

## Method

Every numeric threshold and triage-decision rule in `src/domain/rules.js` (the single source of truth these parameters are supposed to have, per `docs/ARCHITECTURE.md`) was extracted with its exact current value and code location. Anything with clinical/doctrine implications is listed below regardless of how confident the code's own comments sound — a well-commented default is still a default that hasn't been signed off by anyone with the authority to do so.

## 1. MSTART Triage Classification

Two related but distinct functions exist — a reviewer needs to look at both, not just one:

- **`suggestedSweepColor()`** — the initial fast-sweep classifier (walking/breathing/perfusion/AVPU/trapped), used during the first pass across a scene before any vitals are taken.
- **`computeMstartTriage()`/`suggestMstartTriage()`** — the full-vitals classifier, used once actual vitals (RR, BP estimate, AVPU, SpO2) are recorded.

Current rules (exact, from `src/domain/rules.js`):

| Condition | Assigned color |
|---|---|
| `rr === 0` (not breathing) | Red ("open the airway and recheck"), and a deterioration flag on every counted 0; Black only with `airwayOpened === true` (WP-48). No vitals screen sets `airwayOpened` today, so this classifier never returns black in the app; black comes from the sweep or the immediate screen after the airway recheck (the forms after that screen suggest it too, whatever rate was counted; owner 2026-12-31), or by hand |
| RR > 30 or (RR > 0 and RR < 10); children under 8: RR > 45 or (RR > 0 and RR < 15) (JumpSTART, WP-48) | Red |
| Pulse felt by hand: weak radial (owner 2026-12-30, as in the sweep: probable hypovolemic shock; it was yellow here before), carotid only, or none | Red |
| AVPU not "A" | Red |
| SpO2 < 94% | Red |
| AVPU "A" + strong radial pulse + RR 10-30 (children under 8: 15-45, WP-48) | Green only for a casualty recorded as walking; otherwise, or when nobody said, Yellow (owner 2026-12-30; it was Green for everyone) |
| "Walking" together with any red finding above | Red: the finding wins (owner 2026-12-30), in the sweep, the rapid form and the immediate screen, whichever was recorded first. Nothing is filled in over the finding; green is possible after it is checked again. "Walking" on a casualty marked not breathing is red, never black. In the sweep this includes findings from the vitals sheet or another phone; a colour the medic chose in the sweep's override stays over the findings known at that moment; a new red finding after it wins (owner 2026-12-30). A colour set elsewhere (the card, an accepted suggestion, another phone) is never lowered by a sweep answer, but a new red finding still raises it. A confirmed black is changed only by its own undo. An airway that was opened, and on the immediate screen "trapped", massive bleeding or any life-saving action, also refuse "walking". |
| The airway had to be opened (sweep) | Red, also when the casualty breathes after it (owner 2026-12-30, as on the immediate screen); it could end yellow before. Black only when still not breathing, after the 2/2 |
| Massive bleeding marked in the rapid form | Red (as on the immediate screen and in the MVP spec); it was not judged there before V2.99.133 |
| Anything else (partial/ambiguous data) | Yellow (never auto-Green on incomplete data) |

From vitals, yellow means nothing red was found. It is never a reason to raise a green casualty, and a red one who improves is offered yellow, not green, until "walking" is recorded again after the red. The answer is kept only for casualties of the sweep: one opened in the rapid form or the immediate screen is green when it is saved, but once raised, vitals alone never offer green again. A missing SpO2 does not prevent green for one who walks.

**Questions for the reviewer**: are these exact numeric cutoffs (RR 10/30, children under 8 RR 15/45 per JumpSTART (owner 2026-11-29), the rising-rate flag at +8 ending above the top of normal for the age, PALS 2015: adult 21, infant 46, 1-2 y 38, 3-5 y 29, 6-7 y 26 (2026-12-11; APLS UK would give infant 41 and 2-5 y 31: an infant's flag at 46 only fires on a rate already red), adult 'at risk' below 10 like MSTART (2026-12-11), SpO2 94%) the ones this organization's doctrine actually uses? Is "default to yellow on ambiguous data, never green" the correct conservative bias, or should some ambiguous cases default differently? Does the sweep classifier (pre-vitals) and the full classifier (post-vitals) disagree in any scenario in a way that would confuse a medic moving from one screen to the other?

## 2. Vitals Reassessment Cadence

`VITALS_INTERVAL_MS_BY_TRIAGE`: red every 10 minutes, yellow every 20, green every 30 (1-minute warning buffer before each). A patient with no triage yet defaults to the red/most-conservative interval.

**Questions for the reviewer**: are these intervals doctrine-correct for this organization's operating context? Is a 1-minute warning buffer enough lead time for a medic to actually act on it in a real MCI, or does it need to be longer given real cognitive load?

## 3. Tourniquet Reassessment Timing

`TOURNIQUET_NOTICE_MS`/`WARN_MS`/`CRITICAL_MS`: a 45-minute heads-up notice, 60-minute warning, 120-minute critical threshold, all measured from application.

**Questions for the reviewer**: these specific numbers were set explicitly by product direction earlier in this project's history (not derived from a cited doctrine source in the code itself) — does a real tourniquet-timing doctrine source exist that should be cited here, and do these numbers match it? A prior version of this code had 40-minute/60-minute thresholds that were corrected — worth double-checking there isn't a *third* number that's actually correct.

**Conversion and typo-cancel limits** (owner decisions, not doctrine-sourced): conversion to direct pressure allowed up to 120 minutes after application for medic and PC, 6 hours for paramedic (owner 2026-11-26; 4 hours before that), physician and admin; never with an unknown application time. A typo-cancel ("recorded by mistake") within 10 minutes of recording, by the cancelling phone's clock (owner 2026-11-28/29); after that the only way out is a conversion within the role's limit. The server checks the role on every release and the limits on a release that names its tourniquet (`database/100` + `101`); a release that fails is logged, not applied, and the tourniquet keeps alarming (owner 2026-11-29). Questions for the reviewer: is 120 minutes the right ceiling for a medic to convert without a senior, and is 6 hours right for a paramedic; is a 10-minute typo window long enough under load.

## 4. Pediatric Detection and High-Risk Medication Dosing

`PEDIATRIC_AGE_CUTOFF = 8` (under 8, or explicitly flagged as pediatric age group, triggers pediatric handling). `PEDIATRIC_HIGH_RISK_DOSE_LIMITS`: morphine 4mg max, fentanyl 50mcg max, compared against a weight estimate derived from age (`Math.max(4, age*2+8)` kg when age is known, else a conservative 4kg floor when age is unknown).

**This is the single highest-stakes item in this entire document.** A wrong pediatric age cutoff or a wrong dose limit is a direct patient-safety risk, not a UX inconvenience. **Questions for the reviewer**: is age 8 the correct pediatric/adult dosing boundary for this system's doctrine (many pediatric protocols use weight-based or different age cutoffs, e.g. 12, or "pediatric" defined by weight alone rather than age at all)? Are 4mg morphine / 50mcg fentanyl the actual correct maximum single-dose limits per the doctrine this system is meant to follow? Is the age-to-weight estimation formula (`age*2+8`) an actual accepted pediatric weight-estimation formula (this resembles a real clinical estimation heuristic but needs confirmation it's the one this organization uses, not just a plausible-looking guess), and is a 4kg floor for unknown-age patients appropriately conservative or dangerously low?

## 5. Black/Expectant Triage

`PATIENT_TRIAGED_EXPECTANT` is a fast-exit event (`docs/ARCHITECTURE.md`): bypasses remaining assessment forms, sets status to `deceased`, locked (a terminal status guard prevents any further status change, except the undo below — verified live this session, `docs/THREAT_MODEL.md`/`RLS_AUDIT_v1.md`). Since WP-48 (owner 2026-11-28/29) the algorithmic trigger is apnoea after the airway was opened: `rr === 0` with `airwayOpened === true`, the sweep's "not breathing after the airway was opened", or the immediate screen's "לא נושם אחרי פתיחה". A breathing casualty with no palpable pulse is red, never black. A human can still mark black via the UI.

Since V2.99.120 (owner 2026-12-27, `database/116`) a confirmed black also tells the rescue chain "חשד לנפטר" and removes the medic requirement at the extraction, whatever the entrapment time. **Undo (V2.99.121, owner 2026-12-27):** a physician, a paramedic or the PC (and admin) may reverse a confirmed black, with a reason ("נמצאו סימני חיים", "סומן בטעות / פצוע אחר"; "הערכה מחדש" was dropped in V2.99.122, owner 2026-12-28: the undo is for a wrong mark, not a recovery) and a new colour; once a physician confirmed the death, only a physician may (`blackReversalAllowed`). In the app a medic cannot, except "בטל סימון" in the sweep's own panel, and not after a physician's confirmation; the server itself does not check the role or the reason. Since 2026-12-30 the server asks for a full assessment again after an undo (`database/117`). Since V2.99.125 a rescue phone shows the age of a mark that is not up to date, and alerts when a mark is removed. **Decided by the owner 2027-01-01:** the server accepts, and flags, an undo sent by a medic or without a reason (not built yet).

**Answered by the owner 2026-11-28/29 (WP-48):** follow MSTART, black only after the airway was opened and the casualty still does not breathe; expectant is not black; no JumpSTART rescue breaths for children. The original question, kept for the record: is "not breathing" alone (without an airway-opened check first) the correct black-triage trigger, or does doctrine require confirming airway obstruction has been ruled out before classifying black? (The sweep classifier's `breathing === "no"` branch does check `airwayOpened`/`breathingAfterAirway` before defaulting to black vs. red — confirm this sequencing matches real MCI triage doctrine, e.g. START/JumpSTART's actual airway-reposition-then-recheck step.)

## 6. Device-Silence / Dead Man's Switch Threshold

`DEVICE_SILENCE_MS = 10 minutes`. Not itself a clinical parameter, but it gates a safety-relevant alert (a medic who's gone silent for 10 minutes triggers a command-visible watchdog).

**Question for the reviewer**: is 10 minutes an operationally appropriate silence threshold for this environment, balancing "catch a real emergency quickly" against "false alarms from normal signal gaps in a collapsed structure"?

## 7. MARCH Completion (WP-31)

`marchStatus(review, avpu)`, `mergeMarchReviews(entries)` and `marchSeenFrom(entries)` in `src/domain/rules.js` (V2.99.98). Criteria set by the owner, a medic platoon commander, on 2026-11-23, with follow-ups on 2026-11-25 and 2026-11-26 after review. That is owner product direction, not a doctrine citation:

| Rule | Current behaviour |
|---|---|
| Treated letter (M, A, R, C, H) | Not complete until a reassessment tap ("בדיקה חוזרת: הטיפול יעיל", value `effective`) confirms the treatment worked. A new treatment in the letter needs a new reassessment. |
| "Checked, nothing needed" | Completes a letter with no vitals, R and C included. It never closes or hides a treatment. |
| H | Also needs an AVPU on record (the newest one measured). |
| M from outside the MARCH screen | Every active tourniquet counts as an M treatment, and so does recorded continued bleeding (an ineffective tourniquet, "bleeding continues", active bleeding). Each needs a reassessment (owner 2026-11-25). The tourniquet's own "דימום נשלט" check counts as the reassessment for that tourniquet (not for a dressing in M), each new "bleeding continues" check reopens M, and correcting its time or limb does not reopen M (owner 2026-11-26). A tourniquet converted to direct pressure or removed stays an M treatment until a reassessment (criterion 1); conversion is a new treatment that needs its own reassessment, even after "דימום נשלט" (owner 2026-11-26). Bleeding checks from several phones: "bleeding continues" keeps M open until a "דימום נשלט" by a medic whose phone showed it. After a conversion the medic is asked whether the bleeding is controlled: "no" keeps M open; "yes" clears the bleeding flag but does not close M, because a conversion needs its own reassessment (owner 2026-12-27 / 2026-11-26). |
| Several phones | A treatment is closed only by a reassessment from the same phone stamped after it, or by one whose `march_seen` says it saw that treatment. Phone clocks are never compared across phones to decide open or closed (owner 2026-11-25, "treated wins across phones"). |
| PAWS | Not judged: documented or not documented. |
| Effect | Shown on the letter strip, the patient card and the PC's "MARCH לא הושלם" debt row (red and yellow at the site). It never blocks a save, a handover or a triage. |

**Questions for the reviewer**: Is a single "effective" tap enough as the reassessment, or should each letter name what was checked (for example distal pulse absent for a tourniquet, chest rise after a chest seal)? Should "nothing needed" for R and C require a measured rate or pulse? Should continued bleeding also raise an alert, or is reopening M on the strip and the debt row enough?

## 8. Following a Patient to the Destination (WP-32)

Owner numbers of 2026-12-25, "could be changed later"; no published source. Every colour except black.

| Rule | Value |
|---|---|
| On the way, no arrival marked (`transitAlert`, from the send) | 10 min warning, 20 min critical |
| At the נאפ״ל, rescue chain or PC marked the arrival, no medic (`evacPointWithoutMedic`) | critical at once |
| First patient left for the נאפ״ל, no medic there or sent (`evacPointMedicNeed`) | PC at once, CC after 5 min |
| Medic sent, not confirmed | PC after 10 min, CC after 15 min |
| The נאפ״ל emptied and the next patient is on the way | PC asked again (CC after 5 min), from when it emptied or from the send, the later (`database/110`) |
| Waiting at the נאפ״ל, or at an ambulance without MIST (`evacPointWaitAlert`, from the arrival) | 30 min warning, 60 min critical |

**Questions for the reviewer**: should red patients alert sooner than yellow and green? An arrival marked at 19 minutes gives the first wait alert 49 minutes after the send; is that acceptable?

## 9. Vital-Sign Words and Trend on the Patient Screen (V2.99.127)

None of these change triage, and only the last row raises an alert. The slow pulse climb is a prompt to count again and check for bleeding.

| Parameter | Value | Status |
|---|---|---|
| Pulse word and color (`pulseLimits`) | Adults: low below 60, high above 100. Children under 8: low below 70, high above 140 | Clinically verified by the owner, 2026-12-28 |
| SpO2 word and color | Low below 94, borderline 94-96 | Existing color limits; the words were approved with the screen design, 2026-12-28 |
| Trend (`vitalTrend`) | From the start of the current rise or fall; a step back of up to pulse 4, breathing 2, SpO2 1 is counting noise | The noise steps come from how each vital is counted; not separately reviewed |
| Slow pulse climb (`slowPulseClimb`, V2.99.128) | Two rising checks in a row, 16 or more since the climb began, within 90 minutes, to above 100 (children under 8: above 140); again only after another 16 | Clinically approved by the owner, 2026-12-28 |
| CRITICAL from the pulse felt by hand (`perfusionWorsened`) | Worse than the last one felt in the past 30 minutes (when it was felt, not when vitals were last taken; one inferred from walking does not count; one felt on another phone does). With none: only no radial pulse (carotid only, or none), never a first weak radial pulse. As before, only within 30 minutes of the last vitals or of the registration, so on the measuring phone a first check of a swept casualty raises no CRITICAL; MSTART still suggests red. The PC and the medical Chamal do get a critical line for it, up to 30 minutes after the registration (owner, 2026-12-31, `ALERT_OWNERSHIP_v1.3.md`) | Clinically approved by the owner, 2026-12-30 |

What the slow climb rule rests on: a simulation with our own counting-error assumptions (adults only, a check every 10 minutes, one hour), not patient data. It prompted for 54-69% of casualties climbing from 104 to 122 in 20 minutes and 85-90% climbing from 100 to 130 in an hour, and for 2-15% of casualties whose pulse was steady. The child limit was not simulated. It misses real climbs, so no prompt must never be read as "not bleeding".

MSTART ignores the pulse, so it can suggest a lower priority ("שיפור במדדים") while the pulse climbs. That suggestion waits while the prompt is open, until "נבדק" or the end of the climb; a suggestion to raise the priority never waits (owner, 2026-12-29). A check that raised a deterioration flag or CRITICAL offers no lower priority at all, and on a red casualty either one shows the "פצוע אדום מידרדר" card (owner, 2026-12-30). Raising a casualty to red after such a check shows that card right away, until it is answered or another phone's newer reading arrives (owner, 2026-12-30). A card from a check on a casualty already red stays until answered or the next check. Both show the check's age; there is no limit on how old the check may be (asked, waiting for the owner). A red casualty whose last pulse felt is a weak radial one is probably in hypovolemic shock and may lose it again: no lower priority is suggested until a strong radial pulse is felt (`weakPulseKeepsRed`, owner, 2026-12-30). The medic can still change the color by hand. A pulse that falls by 25 or more (flag), or by 20% or more within 30 minutes (CRITICAL), therefore delays the suggestion by a check, also when it is settling.

**Answered by the owner**: AVPU "V" and "P" are red here, like MSTART (2026-12-31; they were yellow). A weak radial pulse is red everywhere (2026-12-30).

## What the System Already Does to Support Human Override

Not everything above is a rigid, unoverridable rule — cataloging what already exists matters for the reviewer's assessment of overall risk:

- `overrideSweepColor()`/`manualTriageOverride()` let a human explicitly override the algorithmic sweep/full triage suggestion, with a required `overrideReason` free-text field.
- A black confirmed (2/2) in the patient form stays black there: no colour, breathing answer or treatment changes it (owner 2026-12-31, "once black always black"); the undo after saving is unchanged.
- Since WP-48 (owner 2026-11-29) every path that makes a casualty black asks for the same 2/2 confirmation (`confirmBlackTwice`): sweep "אשר חשד", sweep override, patient-screen override, the full form's first screen and the patient flow. Cancel leaves colour and status unchanged.
- `p.mstart.overrideReason` is tracked per-patient and counted in the AAR (`manualOverrideCount`), so overrides are visible in after-action review, not silent.
- None of the triage functions block a human from disagreeing with them — they produce a *suggestion* (`suggestMstartTriage`'s naming is deliberate), not an enforced final value.

**Question for the reviewer**: is the override affordance itself sufficient (a free-text reason, no second-person confirmation) for a decision this consequential, or does doctrine require a stronger control (e.g. a second reviewer's confirmation) for overriding an automated black/red classification specifically?

## Sign-Off Structure (for the actual reviewer to complete)

This document does not include a filled-in sign-off — that requires a qualified authority this session doesn't have. A real review should produce, at minimum: (1) for each numeric threshold above, either "confirmed correct per [cited doctrine source]" or "revise to X per [cited doctrine source]"; (2) for each triage-logic branch, either "confirmed correct" or a specific correction with rationale; (3) an explicit statement of what training/human-override requirements are needed before any real (non-synthetic) use, referencing `docs/PRODUCTION_READINESS.md`'s "Clinical and Operational Governance" section, which this document feeds into.

## Explicitly Out of Scope Here

- Whether the *UI* correctly displays these values to a medic under field conditions (gloves, low light, one-handed) — that's `docs/PRODUCTION_READINESS.md`'s Field Validation section, a usability question, not a doctrine-correctness one.
- Legal/regulatory approval for using algorithmic triage suggestions at all in a real deployment — an organizational/legal governance question, not a clinical-parameter one.
