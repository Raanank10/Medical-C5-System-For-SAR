# Tactical UI Guidelines

These guidelines capture the design intent for C5 Sentinel-SAR as a development and future-production system. The UI should support medics under pressure, not merely look polished.

## Panic-Mode Principles

- Use high contrast for every operationally important state.
- Keep touch targets large enough for stress, movement, rain, dust, and gloves.
- Prefer steppers, toggles, and large tap choices over free typing.
- Keep critical controls at least 56px by 56px. Since V2.99.56 (owner, 2026-10-22) the main field buttons (tap choices, primary and secondary actions, vitals steppers, AVPU, pulse felt by hand) are 60-64px tall, every other field control is at least 56px, and small toggles, filters and links at least 44px; the body-map injury hotspots are about 49x44px.
- Show the current clinical clock when time changes the risk.
- Never communicate triage by color alone; pair color with text.
- A selected tap choice must be unmistakable at a glance, not a faint tint: since V2.99.59 (owner, 2026-10-22, AVPU on the MSTART card) a selected button gets a solid fill, an outer ring and a white check mark, so the choice reads without comparing colors.
- Nothing in a field screen may need sideways scrolling. The pulse and breathing count steppers (-5/-1/+1/+5) take the full row width and share it, with "ספירה:" and the multiplier on a small line above (V2.99.59): at least 56px per button on a 360px-wide phone.
- Treat stale data, missing data, and pending triage as first-class states.
- Do not block forward movement for optional or incomplete fields; save the record and surface missing data as a background alert.

## Phone Layout (owner, 2026-10-23)

Checked by `scripts/browser_mobile_layout_test.js` at 375x812 and 412x915, RTL, field mode on.

- One top nav, 60px tall: "ראשי", "מצב שטח" and an account menu ("חשבון": user management for admins, bug report, sign out), equal-size buttons with a one-line label. Nothing else floats over the top of a screen; each screen's own sticky header sits under the nav.
- Signed in, the nav shows the role and the email. "לא מקוון" (saved offline profile) comes first and is never cut short; only the email is.
- No floating control above a screen's bottom bar (owner, 2026-12-24: the sweep's floating "+ פצוע | אותו אזור" covered "פצוע הבא" and the finish button, and was removed). The screen reserves room for its bottom bar so no content ends up under it.
- One control per action on a screen (owner, 2026-10-23; sweep redone 2026-12-24): the MSTART sweep shows one red "add / next" control at a time. With a casualty card open it is "שמור ועבור לפצוע הבא באזור", which closes the card and opens the next casualty in the same zone in one tap (it stays pinned while scrolling, also in the box after black). With no card open (start of the sweep, or back to it) it is the in-page "סמן פצוע באזור" above the list. For whoever runs the sweep (a חוג״ד can too).
- A red finding beats "הולך" (owner, 2026-12-30): the button is not selected, nothing is filled in, and the screen names the finding and asks to check it again. A sweep card that is red because of a finding the sweep did not ask (for example SpO₂ from another phone) says "אדום לפי ממצא".
- One finish button for the sweep (owner, 2026-12-24): "סיימתי סריקת MSTART באזור הזה" in the bottom bar, dark so the red button stays the main action, and nowhere else (not on the card, the zone bar, after black or on the medic's home screen). After the last casualty the medic presses it rather than the red button. It asks first, because it sends the zone's summary to the חוג״ד and leaves the screen: the counts ("לא נמצאו פצועים באזור" for an empty zone), and a warning naming an open card with no colour or nothing marked; "חזור לסריקה" sends nothing.
- Inside a casualty card nothing is positioned out of flow and nothing is wider than the card. Below 480px the ID takes its own line and the triage banner stacks its text above its source pill. Mixed Hebrew/Latin labels ("אדום / RED") are isolated per direction.
- One red frame per card: the triage banner inside a card has no border of its own, and an unacknowledged alert pulses as a ring on the card's outline, without a blur around it.
- Critical chips are solid white with dark-red text and a "!", overdue chips have a "⏱" (owner, 2026-10-23): a red chip on a red card measured 3.6-4.6:1 and looked almost the same as an orange one. The icons also keep the tier from being shown by colour alone.
- Missing-data chips have three tiers: red only for what changes care of a red casualty now (no measured vitals, stale vitals, evacuation status, no reassessment, tourniquet time unknown), orange for a clock that is late or cannot run (stale vitals, tourniquet time or limb unknown, on any casualty that is not red), a neutral outline for the rest. All of them stay visible.
- "No vitals" is one key, `missing_vitals` ("אין מדדים מלאים", owner 2026-10-23): it clears only once all five vital signs were measured, on any phone: an exactly counted pulse and breathing rate (a range button is not enough), SpO₂ or "אין מד סטורציה", AVPU, and the pulse felt by hand (perfusion). AVPU and perfusion the medic answered in MSTART count as observed; answers inferred from walking do not. The server's `last_vitals_at` alone does not clear it. The server follows the same rule since `database/073` (live 2026-10-23): `needs_full_assessment` clears only once the casualty's vitals events together hold all five, and a casualty created through the full flow no longer counts as assessed before any vitals. It replaces `full_vitals`, which no code ever cleared, and `missing_treatment` is no longer shown (it flagged every casualty who needed no treatment).
- Nothing nobody measured is recorded or shown as measured (owner, 2026-10-23). MSTART "breathing yes" leaves the breathing rate empty; the quick flow invents no rate from breathing or AVPU and no pulse rate from a pulse location. SpO₂, once switched on, starts at 98 only as a starting point and records nothing until changed or its number is tapped to confirm; "אין מד סטורציה" records that no oximeter was available. The range buttons on the patient flow's vitals screen ("10-30", "60-100", ...) record the range itself, never a stand-in number (16, 80); triage uses the range's band, and an exact count replaces it. A vitals counter (vitals sheet and patient flow) starts at 20 / 15 s or 8 / 30 s only as a starting point: it shows "לא נספר" and records nothing until the medic changes it, picks a bracket, or taps the number to confirm. A vitals sheet saved with nothing counted or chosen is refused, and a patient flow with nothing measured sends no `VITALS_RECORDED`, because either would restart the reassessment clock and tell the server vitals were taken. A breathing rate that was not counted never triggers a "deterioration" recommendation by itself. The patient screen and MIST say "נושם — לא נספר" and tag values taken from MSTART ("(MSTART)") or inferred from walking ("(נגזר מהליכה)"); the vitals sheet does not pre-select an AVPU or perfusion inferred from walking.
- The patient screen's bar shows only "עדכן מדדים" and "יצא לפינוי" (asks where to, WP-32), then "הגיע לנאפ״ל" while the casualty is on the way (WP-18; on the way to an ambulance the handover), then handover once the casualty is at the evacuation point, with the rest under "עוד". Every screen with a bottom bar leaves room equal to the bar's measured height, so nothing at the end of a page stays under it.
- A recorded tourniquet's limb can be corrected, or an entry recorded by mistake cancelled, from the patient screen as well as from the sweep card. Cancelling asks first, because it stops that tourniquet's 45/60/120-minute alerts. Only roles that may write clinical events get these controls.
- No internal key (such as `stale_vitals`) is ever shown: every missing-data key has a Hebrew label in `DEBT_LABELS` (`tests/debt-labels.test.js`).

## Medic's Patient List (V2.99.124, owner chose option B, 2026-12-28)

`screen-dashboard`, checked by `scripts/browser_medic_patient_list_test.js` at 412, 375 and 360px.

- Six colour buttons on top (all, red, yellow, green, black, pending) are both the counts of the casualties on the list and the filter. When the incident's totals differ (casualties on the way or evacuated, or reported before arrival), one line under them gives the totals.
- One compact row per casualty, framed in the triage colour with the colour written in words; pending is dashed. In order: ID, injury, age group, "✓ טיפלתי"; location, trapped status, patient status; tourniquet; deterioration and other warnings; other life-saving treatment; vitals (left out when there are none); the elderly caution; the next step, what is missing and what has not synced. Only the first missing item is written, with "ועוד N"; the full list with its colour tiers, the source of the triage and the responsible medic are in "מה חסר" on the patient's screen. A tap opens the patient.
- Order inside each group: red, pending, yellow, green, black, and by urgency within a colour (pending was last until 2026-12-29, owner: an unsorted casualty may be red).
- The vitals clock is its own button on the row and opens the vitals sheet. It shows how late the check is ("באיחור 3 דק׳" is 3 minutes past the interval, not the age of the reading), or how long is left.
- A casualty with no real vitals reading shows "לא נמדד", never a number counted from nothing and never "stable" (`vitalsBoardStatus` in `src/domain/rules.js`, `hasVitalsReading` in `index.html`). MSTART answers are not a reading; a range button is; "אין מד סטורציה" alone is not. The PC tile uses the same answer and also shows lateness, not age. After the interval passes from registration, or at once on a red casualty, the block turns white and dark red.
- Vitals are marked (colour and "!") only by limits MSTART already treats as red: AVPU other than A, breathing 0 or outside the band for the age (a range button too), SpO₂ below 94, a weak radial pulse ("רדיאלי חלש") or none (red everywhere since 2026-12-30, owner). MSTART has no limit for the pulse rate, so it is not marked (owner 2026-12-30: keep it so for now); a slow pulse climb has its own line on the row. The pulse felt by hand is written as what was felt ("רדיאלי", "קרוטיד בלבד", "לא נמוש"), never as a blood pressure: medics carry no monitor. Everywhere else the number beside it is called an estimate ("הערכה: מעל 80"; owner 2026-12-30). An unobserved vital is "–". A value older than the interval says how old it is when newer readings restarted the clock.
- The tourniquet strip is outlined at first, orange from 60 minutes, white with dark-red text and "!" from 120.
- The most severe "act now" alert (critical before high; among equals, one nobody has marked "בטיפול" first) is open above the list; the others open from the alerts bar. "סריקת MSTART" and "עוד" stay in the bottom bar. "עוד" holds the site update, supply request, zone change, full patient form, observer note, the other filters and the drill data. A filter chosen there is announced above the list with "הצג הכל". A supply request tied to one casualty is in the patient screen's "עוד".

## New Patient Flow

The New Patient flow prioritizes speed and minimum safe capture.

Required early capture:

- access status
- massive bleeding / tourniquet status
- consciousness / AVPU
- pulse
- respiration
- optional SpO2
- blood pressure estimate
- initial triage

The flow should feel like tactical documentation, not a form. Each screen should answer one operational question.

The app should offer two entry paths:

- Quick Patient: 10-15 second casualty creation with location/access/triage and all other fields treated as optional debt.
- Extended Patient: full vitals, body map, interventions, and treatment detail.

Extended Patient's treatment step is ordered by MARCH-PAWS (V2.99.62): M massive hemorrhage, A airway, R respiration, C circulation, H hypothermia / head injury, then P pain, A antibiotics, W wounds, S splinting. Each letter shows "טופל" (a treatment in it, or for M the step 3 immediate tourniquet), "נבדק - ללא טיפול" (the medic marked it checked) or "לא תועד". Since V2.99.69 (owner, 2026-10-26) the step shows one letter at a time under a strip of nine letter tiles (MARCH on one row, PAWS below), not nine open cards in a long scroll: each tile shows its letter's state ("טופל", "✓ נבדק", "לא תועד" in orange), any tile opens its letter, entering the step opens the first letter not yet documented, and "נבדק - לא נדרש טיפול" moves on to the next undocumented letter (wrapping round; choosing a treatment keeps the letter open for its details). It is a tab strip, not a modal: the tourniquet reminder, stock warnings and the continue button stay on screen, and the strip fits on the first screen at 375px. Treatments are in two columns, and with nothing low the stock panel is one line ("ציוד אישי: אין חוסרים קריטיים"); a low or empty item is still listed. It is documentation only: no letter blocks saving, changes triage or raises an alert, and undocumented letters are shown as such on the summary, never hidden. Choosing a treatment withdraws that letter's "no treatment needed"; "no treatment needed" cannot be set on a letter that has a treatment. Each treatment is sent as its own event (A's as `AIRWAY_MANAGED`, the rest as `INTERVENTION_RECORDED`, tourniquets and pain medications on their existing events) with `march_section`, and the create event carries `march_review`. Since WP-31 (V2.99.98, owner 2026-11-23) a treated MARCH letter reads "טופל - חסרה בדיקה חוזרת" (orange tile "בדיקה חוזרת") until "בדיקה חוזרת: הטיפול יעיל" is tapped, then "טופל - בדיקה חוזרת: יעיל" (tile "✓ יעיל"); a new treatment in the letter clears the reassessment. H also needs an AVPU on record and says so when it is missing. An active tourniquet or recorded continued bleeding (ineffective tourniquet, "bleeding continues") counts as an M treatment, so M waits for a reassessment and "נבדק - לא נדרש טיפול" is refused on it (owner 2026-11-25); the tourniquet's own "דימום נשלט" check counts as that reassessment, and correcting a tourniquet's time or limb does not reopen M (owner 2026-11-26); "nothing needed" never closes or hides a treatment. PAWS keeps treated / checked / not documented. The progress line counts completed MARCH letters ("MARCH הושלמו n/5 · PAWS תועדו n/4"). Still documentation only: nothing blocks a save or a handover. TXA and antibiotics are recorded as given, without a dose: MARCH-PAWS adds no drug-dose calculation (owner 2026-10-23). The existing morphine and Actiq (fentanyl) handling is kept unchanged (owner 2026-10-24): the medic sets the morphine dose (default 5 mg; 0.5 mg steps for a child), Actiq is a fixed 100 mcg, and for a child the app estimates weight from age (age x 2 + 8 kg, at least 4 kg), shows and pre-fills the suggested pediatric dose, and asks for a double confirmation above it (see the pediatric dosing rule below). New treatments do not change patient status (owner 2026-10-23). Cric and needle decompression can be recorded only by a paramedic or a physician (owner 2026-10-23): for any other role the buttons are dimmed, marked "פרמדיק / רופא", and a tap is refused with a toast. The server enforces it too (owner 2026-10-23): `sync-log` refuses such an event from any other role with `FORBIDDEN_ACTOR_ROLE` (the phone shows a sync rejection), and `events_insert_by_role` refuses a direct insert (`database/075`).

MARCH-PAWS for a casualty already on the board (V2.99.85, owner 2026-11-21): the patient card's "עוד" panel has "טיפולים MARCH-PAWS" for the roles that record treatments (medic, paramedic, physician, PC, admin; not CC, logistics or the rescue chain). It opens the same treatment screen for that casualty: the header names it, earlier treatments are listed, the casualty's age group drives the pediatric dose guard, and "שמור טיפולים" returns to the card. Nothing chosen and no letter marked is refused; back discards. Saving sends each treatment, medication and new tourniquet with the casualty's id (source `march_update`) and the per-letter review as a `NOTE_ADDED` (`kind: march_review`); like the form, it changes no triage, status or alert. Since WP-31 (V2.99.98) the screen opens with the casualty's merged review (from this phone and others; a treatment stays open until a reassessment that saw it), offers "בדיקה חוזרת" on a letter treated earlier and refuses "נבדק - לא נדרש טיפול" on it, and the `NOTE_ADDED` carries only the letters that changed. The patient card shows "MARCH: הושלם" or what is missing (not for black). The medic panel and the zone bar also offer "פצוע חדש - טופס מלא", which opens the full New Patient form, so a medic no longer reaches the MARCH-PAWS step only through command screens.

A treatment that uses up an item from the medic's kit shows a "supply used" banner, not a sheet (V2.99.71, owner 2026-10-26): before, a bottom sheet covered the screen after every such treatment and had to be closed before the next tap. The stock is deducted when the treatment is chosen, as before; the banner, at the top of the screen over the step title, says what was recorded, for whom and what is left (kit and PC truck), and offers "בטל שימוש", "שנה כמות", "בקש השלמה" and a close button. It never blocks a tap. With stock left it closes by itself after 6 seconds; a low or empty stock warning, or a treatment recorded with the kit already at 0, stays until the medic closes it or acts on it (low stock also stays listed in the step 7 stock panel). The patient still being documented is named "הפצוע בתיעוד", a saved patient by its number; an internal `draft-...` id is never shown. A cancel or quantity change also updates the treatment's counted quantity, so unselecting the treatment afterwards returns only what is still counted.

Quick Patient records must create `needs_full_assessment = true` and a commander-visible incomplete-assessment alert.

Extraction status should be asked late, after vitals/triage, and should be binary:

- `trapped`: extraction team must physically free or move the casualty from the structure/vehicle/rubble.
- `not_trapped`: the casualty can be moved without a dedicated extraction task.

Avoid early `partial/full/no access` choices in the medic flow; those blur clinical access with rescue tasking and slow first registration.

Lifecycle status must be projected from events, not manually selected by the medic:

- quick patient created: `identified`
- tourniquet, medication, or airway action: `stabilizing`
- vitals recorded after immediate care: `observing`
- extraction movement: `extricating`
- `מסירת מצב רפואי לפינוי` (MIST handover) / evacuation asset scan: `handed_over`
- black triage fast exit: `deceased`

## Vitals Entry

Vitals should use counting steppers:

- pulse: count 15 seconds, multiply by 4
- respiration: count 30 seconds, multiply by 2

The UI must show the math confirmation near the control, for example:

- `20 פעימות ב-15 שניות = 80 BPM`
- `8 נשימות ב-30 שניות = 16 / דקה`

This gives the medic confidence that the app is calculating correctly.

## Pending Triage

`pending` is not `green`.

Pending means one of these:

- the patient has not been triaged yet
- the system does not have enough data to support a triage suggestion
- the patient was created through a fast capture path and still needs full assessment

Visual requirements:

- pending must use a hollow or dashed treatment
- pending must use explicit text
- pending must never share the green/minor visual treatment
- command views must surface pending patients as incomplete work

## Black Triage Fast Exit

Black triage must not force the medic through vitals, interventions, or medical handover forms.

Black means deceased: a casualty who does not breathe after the airway was opened (MSTART, owner 2026-11-28/29, WP-48). Expectant is not black. A breathing casualty with no palpable pulse is red, never black; a counted rate of 0 with no recorded airway opening is red ("פתח נתיב אוויר ובדוק שוב"), and the full form's first screen asks for the airway recheck before black. In the sweep, MSTART's black stays a suggestion: the casualty is shown and synced as red until "אשר חשד" passes 2/2. No rescue breaths, no CPR at the site.

When Black is selected:

- require the same 2/2 double confirmation on every path (`confirmBlackTwice`: sweep "אשר חשד", sweep override, patient-screen override, the full form's first screen, the patient flow); cancel leaves colour and status unchanged
- set tactical status to deceased
- clear full-assessment debt
- write a lightweight local `PATIENT_TRIAGED_EXPECTANT` event
- avoid empty vitals or treatment payloads

## Pediatric Medication Guardrail

For children under age 8, the UI must not require exact weight before treatment. Use age group or age estimate locally, warn on adult-range doses, require double confirmation, and write override metadata into the event payload. The save action still completes locally; risk is escalated through watchdog alerts and AAR review. The age group chosen in the full form reaches the server (V2.99.84, `database/093`), so every other phone and command shows the casualty as a child and applies the same pediatric guard; the sweep asks the age (מבוגר / ילד / תינוק, owner 2026-12-10) and applies the child bands on that phone, but the server does not learn it yet (it reads the age only from the create event, which the sweep sends on its first tap), so other phones still show a sweep child as an adult.

## Patient Detail Order (V2.99.65)

Owner request: vital signs come first. The patient detail screen ("פרטי פצוע") reads top to bottom in the order a medic needs it in the field, following the monitor convention of large color-coded numbers plus how fresh they are:

1. Safety banners (sync rejection, shared "בטיפול" acknowledgment).
2. Hero card, framed in the triage color (dashed muted frame while triage is pending, never green): triage, status, age band, how old the vitals are and when the next reassessment is due (red when overdue or missing), the tourniquet clock, the deterioration line, then the vital signs and the priority recommendation. "עדכן מדדים" is in the bottom bar only (owner 2026-12-28). The vital signs (V2.99.127, owner 2026-12-28, replacing the two dials):
   - Pulse and SpO2 show a large colored value, a word beside the color, a small line of the last readings, and a range bar: the dial made flat, same scale (40-180, 80-100%) and zones, a solid mark for now and a hollow one for where the current rise or fall began (left out when the two would overlap).
   - Words and colors share one set of limits. Pulse, clinically verified by the owner 2026-12-28 (`pulseLimits`): "נמוך" below 60, "גבוה" above 100; children under 8: 70 and 140. SpO2: "נמוך" below 94, "גבולי" 94-96. Breathing is red only where MSTART is red ("חריג", also for a quick range button such as ">30"; a counted 0 says "לא נושם"), otherwise white with no word. AVPU: "ער" green, "מגיב לקול" and "מגיב לכאב" yellow, "לא מגיב" red. The pulse felt by hand ("מישוש"): strong radial green, anything weaker red, like MSTART.
   - The change ("↑ +18 ב־20 דק׳") is counted from the start of the current rise or fall (`vitalTrend`), so a slow climb adds up and an old rise never hides a newer fall; a step back of one count (pulse 4, breathing 2, SpO2 1) does not restart it. It turns red only when the deterioration rule or the CRITICAL drop rule named that vital in a check saved on this phone.
   - Slow pulse climb (V2.99.128, clinically approved by the owner 2026-12-28, `slowPulseClimb`): a yellow card above the vital signs and below any red deterioration line, "דופק בעלייה הדרגתית: ספור שוב ובדוק דימום", when the last two counted checks each rose, by 16 or more since the climb began, within 90 minutes, to above 100 (children under 8: above 140). Raised once per climb and again only after another 16. It stays until "נבדק" is tapped or the climb ends (a real fall, or back to the limit). Saving the vitals also says it in a short message, and while the climb lasts the medic's list has a line "↑ דופק בעלייה הדרגתית" on the row, beside any other warning and also after "נבדק"; the medic's role panel says the same in its text. It is not an alert: no triage change, no CRITICAL, nothing new sent to the server; the jump-of-25 flag is unchanged. While the card is open, a suggestion to lower the priority ("שיפור במדדים", from MSTART, which ignores the pulse) waits, and the card says so; it is offered after "נבדק" or when the climb ends (owner 2026-12-29). It belongs to the check that gave it: a later check here that does not confirm it, any newer reading from another phone and any colour change remove it, and the next check on this phone can offer it again. A check that raised a deterioration flag or CRITICAL offers none: the warning wins, and a later check without one can offer it (owner 2026-12-30). For a red casualty, CRITICAL alone also shows the "פצוע אדום מידרדר" card with its call buttons, and a new request to the חוג"ד sent from that card carries the CRITICAL text (owner 2026-12-30). A change away from red removes the card. A first weak radial pulse, with none felt in the 30 minutes before it, is not CRITICAL; no radial pulse is (`perfusionWorsened`, owner 2026-12-30; limits in `docs/CLINICAL_GOVERNANCE_REVIEW_FRAMEWORK.md` section 9). A weak radial pulse keeps a red casualty from any suggestion to lower the priority until a strong one is felt, and raising a casualty to red after a check that warned shows "פצוע אדום מידרדר" at once (owner 2026-12-30). A suggestion to raise the priority never waits, and after a colour change it stays only if it still raises the new colour. Never for a deceased, black or handed-over casualty. No prompt never means no bleeding. Each phone judges the readings it holds: it receives only the newest reading of another phone at each pull and sorts by each phone's clock, so two phones can disagree about one casualty (a phone with a slow clock can have its newer reading skipped), and "נבדק" closes the card on that phone only, with no server record.
   - "תקין" is never said of a value that is overdue ("היה תקין", grey), that was just flagged (white, no word) or that belongs to a deceased casualty. A bad value keeps its color and word when old. A vital kept from an earlier check says "נמדד לפני N דק׳". The block redraws itself while the screen is open.
   - A vital nobody measured says "לא נמדד" ("אין מד סטורציה", or the range that was tapped) and has no bar, line or change.
3. Active tourniquets with the limb / record correction (when any), then the vitals trend.
4. Elderly warning, injury and location, treatments (this device and other devices).
5. Evacuation, late MDA update, manual triage override, optional identity.
6. Timeline.

The title shows the patient number (`visualId`, e.g. P004-DK), not the internal UUID.

## Tourniquet Clock

Once a tourniquet is recorded, it becomes a persistent clinical timer.

The timer must stay visible in:

- patient card
- patient detail view
- commander row
- AAR / incident summary

The rescue chain (מ״מ, מ״פ חילוץ) does not see it (owner, 2026-10-23, `database/074`): tourniquet status is clinical. A patient with an active tourniquet still shows to them as **urgent** and comes first in their evacuation order, from the same ranking medical command uses (breathing at risk: adult below 10 or above 30, child below 15 or above 45, the same on both since `database/103` / `104`, WP-48).

The timer is not passive history. It is an active risk clock.

The phone alerts on its own clock (D1, repo owner, 2026-10-20), with or without a server connection: at 45, 60, 100 and 120 minutes from application, once per level per tourniquet, it vibrates (where the browser supports it) and shows a banner that stays until it is answered (`checkTourniquetTimeAlerts`, rules `tourniquetTimer().stage` and `tourniquetAlertToRaise` in `src/domain/rules.js`).

Converting a tourniquet to direct pressure (repo owner, 2026-10-26 / 27 / 11-08): a medic or PC may do it up to 120 minutes after the tourniquet went on, a paramedic or a physician up to 6 hours (paramedic raised from 4 hours, owner 2026-11-26). The 100-minute alert reads "חסם עורקים: 20 דקות ל-120 - הכן החלטה (המרה / פינוי)"; the 120-minute alert adds "המרה ללחץ ישיר אחרי 120 דק׳: פראמדיק / רופא עד 6 שעות". Past 120 minutes the phone alerts again every full hour while the tourniquet is on (owner, 2026-10-26): "חסם עורקים: עברו 3 שעות", 4, 5, then 6 hours with "עבר חלון ההמרה (פראמדיק / רופא, 6 שעות)", and on (`tourniquetTimer().stage` `hours_3`, `hours_4`, ...; each once; same red colour and vibration as 120).

The patient screen has "המרה ללחץ ישיר" on every active tourniquet, for the roles that write clinical events (`tourniquetConversionAllowed` in `src/domain/rules.js`). It asks first, then the tourniquet is no longer active (status "הומר ללחץ ישיר"), its alerts and any delay stop, and `TOURNIQUET_RELEASED` is sent with reason `converted_direct_pressure`. Past the role's limit the button is greyed and says who may ("עברו 120 דק׳ · פראמדיק / רופא בלבד", for a paramedic or a physician "עברו 6 שעות · חלון ההמרה נסגר"), and a tap is refused. With no known application time (the "שעת חסם לא ידועה" case, below), every role is refused, physician and admin included ("שעת הנחה לא ידועה · לא ניתן להמיר"); since V2.99.72 other phones know it from the server row (`time_source`). Admin (the owner's test profile, 2026-11-08) has every option, with the physician's limits. Other roles see it greyed ("חובש / פראמדיק / רופא בלבד"), and command roles without clinical writes do not see it. Since `database/100` + `101` (2026-11-29) the server checks releases too. Any release from a role other than medic, PC, paramedic, physician or admin is kept in the event log but does not release the tourniquet. A release that names its tourniquet (from the V2.99.115 client on) is also judged on time: past the role's limit (server: medic / PC 120 min, paramedic, physician and admin 6 h, owner 2026-11-26, the same on the phone since V2.99.99), with an unknown time, a typo-cancel more than 10 minutes after recording, or from a phone clock more than 5 minutes behind; it is kept in the log, the tourniquet stays active and alarming, and a critical `TOURNIQUET_RELEASE_REFUSED` alert is raised on the server (owner 2026-11-29: the phone warns first; the log never loses the act). Since V2.99.115 (WP-46) a release names its tourniquet (one with no stored event id is still released by limb), and the refusal is shown: command and medic phones list "שחרור חסם לא אושר (שרת)" as a critical alert, and on the phone that sent it the tourniquet goes back to active (with a notice when it is that phone's own casualty). Phones from before that send no name, and their release is not judged on time (`101`): it stands for several actions on one limb made at different times. "Cancel an entry recorded by mistake" stays separate; since V2.99.115 the phone allows it only within 10 minutes of the recording (`tourniquetCancelAllowed`), and after that the button is greyed and says so. Any clinical role may act on a tourniquet another phone recorded (owner 2026-11-26): the recording phone follows the check, limb correction, conversion or cancel. "Bleeding continues", a conversion and a cancel show a notice with the role, until "הבנתי"; "דימום נשלט" and a limb correction are only logged on the casualty. The patient screen has the check buttons ("דימום נשלט" / "דימום ממשיך") for every active tourniquet. When one medic recorded "bleeding continues" and another, whose phone showed it, marks "דימום נשלט", it closes on every phone (owner 2026-12-27). If his phone had not received it, every phone keeps "bleeding continues" with a red "סתירה" box saying who recorded what and when, until any medic checks again (no box when the phone that recorded the bleeding had already seen that "דימום נשלט": the bleeding is then the newer word). The phone that opened the casualty also lists tourniquets other phones put on it, with their timers and buttons, and never shows a limb closed by such a tourniquet as held by pressure. After a conversion to direct pressure the patient and sweep screens ask "האם הדימום נשלט?" (orange, "טרם נבדק"); the casualty is never shown as controlled before an answer. "לא" turns it red, with "הנח חסם חדש" for the same limb; the casualty stays bleeding until that tourniquet is checked as "דימום נשלט" (owner 2026-12-27). After "כן" a "הדימום חזר" button stays, because pressure can fail later. The recording phone stops every alert of a tourniquet that was converted or cancelled. After 10 minutes the way out is a conversion within the role's limit (owner 2026-11-29).

Tourniquet time from the body (repo owner, 2026-11-08, V2.99.72, `database/080`-`081`). First responders write the time a tourniquet went on, in 4 digits, on the patient; the medic may see the patient much later. A tourniquet placed with the app keeps the phone's time. One already on the patient is recorded with the time written on it, or with no time:
- Sweep: tapping a limb in "M — דימום מסכן חיים" asks "הונח עכשיו (שעת הטלפון)" or "היה על הפצוע (הונח לפני שהגעתי)". "היה על הפצוע" records it with no time, takes no tourniquet from the medic's bag (it is the first responder's), and opens the time entry at once ("השאר ללא שעה" closes it).
- New Patient form: the time field is filled with the phone's time when the tourniquet is ticked; a time the medic types is the one from the body; an empty field means no time. Only a tourniquet with the phone's time ("עכשיו") is taken from the medic's bag; typing a time or emptying the field gives it back, "עכשיו" takes it again (owner, 2026-11-13).
- Patient screen and sweep card: a tourniquet with no time shows "שעת הנחה לא ידועה · לפחות +N דק׳" and "הזן שעת הנחה (כפי שנכתבה על הגוף)"; an entered time shows "שעה מהגוף HH:MM" and "תקן שעת הנחה". Medic, paramedic, physician, PC and admin may enter or correct it; every change is kept (`tq.timeHistory`) and sent.
- Reading 4 digits (`parseTourniquetTimeCode` in `src/domain/rules.js`): up to 5 minutes after the phone's clock counts as now; 5 to 60 minutes after it is not refused but asked about (owner, 2026-11-14): "השעה HH:MM מאוחרת ב-N דק׳ מהשעה בטלפון (HH:MM). מה נכון?" with three buttons, "הקלד שוב" (back to the field), "אתמול HH:MM (לפני X שעות ו-Y דק׳)" (saves that time) and "השאר ללא שעה" (time stays unknown; when correcting an entered time, "השאר את השעה הקודמת"); further ahead it is yesterday (2350 entered at 00:20 is 30 minutes ago). More than 12 hours ago, either way, asks "החסם הונח לפני X שעות ו-Y דק׳?" first.
- On entry no banner and no vibration: the levels already passed are taken as seen and the screen shows how long the tourniquet has been on (past 120 minutes the confirmation says who may still convert). The next level alerts as usual. Other phones and the server watchdog skip the same levels.
- With no time, alerts still run from the registration time (a lower bound), the "שעת חסם לא ידועה" debt stays, and nobody may convert the tourniquet, physician and admin included.

The banner never pulls the medic out of what they are doing (repo owner, 2026-10-26): it has "פתח מטופל" and, within limits, "הזכר לי בעוד N דק׳" (buttons only, no swipe). Putting it off shrinks it to a chip that stays on screen (tap opens the patient) and brings the banner back, vibrating, when the time is up. Limits per level (`TOURNIQUET_SNOOZE_POLICY`, `tourniquetSnoozeOption`): 45 and 60 minutes, 5 minutes up to 2 times; 100 minutes, 2 minutes once; 120 minutes, 1 minute once; each hourly alert after that, 5 minutes up to 2 times. A new level cancels a running delay and alerts at once, so a delay never hides a later level. The last allowed delay says it will tell command ("יעדכן חוג״ד" on a medic's phone) and, after it, only "פתח מטופל" is offered. Every delay is logged and sent; command sees it in the alert strip ("נדחה ע״י ... · תזכורת עד HH:MM"), and the last allowed delay vibrates the PC and CC phones with a banner ("ראיתי" / "פתח מטופל"), once per delay. Opening the patient after a delay clears the line on command phones. Only opening the patient answers the alert. It does not wait for the server's reassessment watchdog. Limits of a web page: iOS Safari has no vibration API, and a locked phone or a backgrounded browser pauses the page, so the alert fires when the app is opened again (only the current level, not every level missed).

Since V2.99.58 the server raises the same levels too (`database/072`, WP-12), every minute, with no phone needed, into `watchdog_alerts`, along with red/yellow vitals overdue. A phone lists a server alert only when it does not already raise the same one from its own data, and marks it "(שרת)"; it never replaces the phone's own alert or its timer.

## Logistics Resupply Queue

The resupply queue (`supply_requests`, real and cross-device — `docs/API_SURFACE_v1.2.md`'s "Logistics Resupply Queue API") is the one place a logistics officer sees a request from a medic or PC on a different device. It must stay a genuine cross-device queue, not silently fall back to the local-only demo state (`reinforcementRequests`) it replaced — the whole point of building it was that the old board only ever showed the current device's own local copy.

Status must always be legible at a glance, matching the tourniquet clock's "not passive history" principle: `requested`/`approved` (needs a dispatch decision), `dispatched` (runner + ETA assigned, in transit not yet confirmed), `in_transit`, `delivered`. A request with no runner assigned must never look the same as one that's actively moving.

Burn-rate/stockout predictions (`evaluateSupplyBurn`, surfaced on the Logistics Hub via `forLogistics()`) are recommendations, not automatic reorders — same `RECOMMENDATION_LABEL` / "Recommendation only – Human decision required" framing as every other role's decision-support panel. Never auto-dispatch a runner or auto-create a resupply request from a burn-rate prediction alone.

Kit templates (`kit_templates`/`kit_template_items`) are editable only when the incident is genuinely known to be non-active (`draft`/`staging`/`closed`) — an unknown status (not yet pulled, or offline) must be treated as locked, never as an implicit "assume it's fine to edit." This is a fail-safe default, not a UX nicety: getting it backwards would let someone reconfigure kit contents while an incident is live.

## Local-First Interaction

The medic should never wait for the network while standing over a patient.

UI expectations:

- local write first
- immediate screen transition
- visible sync freshness
- no blocking spinner for primary capture
- failed or delayed sync shown as status, not as user failure

Sync freshness means the last answer from the server, not the last local save (V2.99.62). Signed in, every sync pill and the command strip show it: under 2 minutes "מחובר לשרת" (green), up to 5 minutes "עדכון אחרון מהשרת" (orange), beyond that, with no network or with no answer yet "אין קשר לשרת" (red), plus the number of events still waiting to be sent. The limits live in `serverContactFreshness` in `src/domain/rules.js`. Local demo mode says "מצב דמו · ללא שרת" and never claims a connection.

## PC / CC Command Panel

Since V2.99.62 the PC (חוג"ד) and CC (מ״פ רפואה) panels are a sticky status strip above four tabs instead of one long scroll.

- Tabs, right to left: תמונת מצב, פעולה, כוחות, ציוד. Tap only, no swipe. Entering the panel always opens תמונת מצב; automatic re-renders (sync, acknowledgements) keep the tab the commander is on.
- תמונת מצב: per site, how many patients by triage colour (red, yellow, green, black, trapped), split into stages that must never be merged: still at the extraction site, on the way to the site's evacuation point (נאפ״ל, נקודת איסוף פלוגתית; each site has its own, owner 2026-11-18), at the evacuation point waiting for an MDA ambulance (with minutes since arrival and the longest wait), and evacuated by MDA / handed over (WP-18). A patient sent to the evacuation point counts as "on the way" until a medic, paramedic, physician, PC, or the rescue chain (RPC / RCC, WP-32) records the arrival; one going straight to an ambulance stays in this stage, marked "לאמבולנס", until the MIST handover; never shown as arrived without one. The company's own ambulance carries the doctor between the company's sites and is not a patient evacuation resource. The evacuation point is where the PC truck stands; the PC's own site shows the truck stock there. Then the evacuation funnel and the evacuation priority list (the PC's company, every site for CC), which is the evacuation-to-hospital list: it keeps patients at the evacuation point (marked "בנקודת פינוי" with the wait) or on the way to it ("בדרך לנקודת פינוי") until MDA takes them, next to ranked patients still at the extraction site ("באתר החילוץ").
- "Evacuation not closed" counts on the command panels (CC metrics, the bottleneck card and suggestion, the company resource row, the evacuation bottleneck recommendation) count red/yellow patients until MDA takes them, split into two parts: still at the extraction site, and waiting for MDA at the evacuation point (owner, 2026-10-23). A patient at the evacuation point is never counted as evacuated, and the sector risk score and the operational pressure gauge count them the same way.
- Evacuation advice follows where patients wait (owner, 2026-10-24). At the evacuation point the shortage is civilian ambulances: any red waiting, or two or more patients, raises "ask for more civilian ambulances" for both PC and CC (both can ask). At the extraction site the rescuers carry patients to the evacuation point and medical staff treat them there, trapped patients included; CC can send more medics or the physician's ambulance. The evacuation list's hint for a trapped patient is "treat before extraction, waiting for extraction", for a free one "the rescuers move them to the evacuation point; short of civilian ambulances? ask for more". The app never tells a commander to assign an ambulance: the company ambulance only carries the doctor between sites.
- CC's תמונת מצב opens with two tables of every open incident (owner, 2026-10-25): patients still at the site (extraction site and evacuation point) and patients evacuated. Each has a row per incident, columns red / yellow / green / black / pending / total, and a total row. Tapping another incident's row opens that incident. The "not yet triaged" column is labelled "טרם מוין" (not "ממתין", which reads like waiting for MDA).
- A signed-in CC starts from every open incident, not from one site (owner, 2026-10-26): after login, also offline, no incident is open. The overview tab shows the two tables; the strip shows the triage totals of all incidents and one line per open incident with alerts (V2.99.76, WP-33, owner 2026-11-18), the other tabs ask to choose an incident. Each line is coloured by the incident's worst alert and shows the location, how many patients / requests have alerts, the most urgent one and "(+N)" for the rest; lines are ordered worst first, then by count; a tap opens the incident, where every alert has its own line. There is no "בטיפול" on this page (the patient is not on this phone). The alerts come from each incident's server data (patients without names, active tourniquets, open server watchdog alerts, open reinforcement and death-certification requests, supply requests escalated to company level), run through the same alert checks as inside an incident and filtered to the CC's alerts. The strip says they are from the server, with their age, and that what the field has not sent yet is missing. Alerts that need the incident open on this phone (external report conflict, incident type mismatch) appear only inside the incident. Inside an incident the strip offers "כל האירועים" to come back. Unsent events keep their own incident and are still sent. Signed in, other incidents come from one read of their patients (the CC may read every open incident), refreshed with the incident list every 45 seconds and marked with its age; the CC's own incident is counted from the phone so unsent patients are not missed.
- A patient is followed from the extraction to the destination (WP-32, owner 2026-11-26 / 2026-12-25; replaces WP-40's single clock from the send). "חולץ" and "יצא לפינוי" ask where to: straight to an ambulance ("עדיף שחובש ילווה את הפצוע עד האמבולנס", advice, never a block) or the נאפ״ל (the rescue chain's "חולץ" for a casualty marked dead asks only for a confirmation). Three alerts, one at a time, every colour except black: on the way with no arrival marked (10 minutes warns, 20 is critical; names who sent the patient), at the נאפ״ל with no medic (at once, critical, "צוות החילוץ נשאר עם הפצוע"), and waiting there (30 warns, 60 is critical, from the arrival; at an ambulance it asks for the missing MIST handover). They go to medics, physician, PC, CC, RPC and RCC (`transitAlert`, `evacPointWithoutMedic`, `evacPointWaitAlert`), in the alert list and once as a banner on medical and rescue phones. A phone that has not pulled the trip yet waits two minutes, then says "אין מידע על הגעה" (never a false "לא סומנה הגעה", never silence). A trip alert has no "בטיפול": that acknowledges the clinical alert. The physician gets them for every colour, not only the red and black in their list. Uses `database/109` and `sync-log` v24 (live 2026-12-25).
- The PC sends a medic to the נאפ״ל when the first patient leaves for it (owner 2026-12-25, `evacPointMedicNeed`). A card above the tabs asks for it at once; 5 minutes unanswered it goes to the CC too. The PC picks a medic working in the incident (each with the patients still at the site that they recorded) or says one is already there. "Sent" is shown to PC, CC, RPC and RCC and is never shown as "there": the "בלי חובש" alert of an arrived patient stays until a medic takes that patient. The PC can send another medic instead from the moment one was sent; the newest one counts. Not confirmed after 10 minutes alerts the PC, after 15 the CC too (who then can send another as well). The medic gets "נשלחת לנאפ״ל" with "הגעתי" / "לא יכול"; "לא יכול" returns it to the PC. Once a medic was there the reminder does not repeat, unless a patient arrives later and finds none, or the נאפ״ל emptied and the next patient is on the way (the medic may have been sent elsewhere, owner 2026-12-25; `database/110`): "הנאפ״ל התרוקן ופצוע נוסף בדרך", timed from when it emptied, or from the send if that is later. If the medic stayed, "כבר יש חובש" closes it.
- The rescue chain and the PC may mark the arrival and must say whether a medic is there; without one the team stays until a medic taps "קיבלתי את הפצוע" (the arrival time does not move). It never closes a patient: at an ambulance the patient stays "ממתין למסירת MIST" until a medic or the PC hands over, and RPC / RCC can correct it ("לא באמבולנס — הפצוע בנאפ״ל").
- A relief still unconfirmed 30 minutes after it started alerts the site's PC and the CC (WP-27, owner 2026-11-23; `reliefOverdueMinutes`): a banner naming each person still waiting and for how long, with a vibration, until he taps "הוחלפתי - מסרתי", is marked relieved, or his access ends; counted on the server's clock. Not the leaving PC, not a reinforcing PC, not the rescue chain. A medic who taps "הוחלפתי - מסרתי" with records still unsent is told first and the phone tries to send them; a record refused after his relief says so on the card ("נרשם אחרי שהוחלפת") instead of offering a resend that cannot work.
- Every medical role in the incident (medic, paramedic, physician) sees a patient leave for and arrive at the נאפ״ל when another phone records it (WP-41, owner 2026-11-18/19): a banner with "פתח פצוע" and "סגור" that closes by itself after 15 seconds; several in one pull make one banner. It comes from the 45-second pull, so up to about a minute late, and an offline phone sees it after reconnecting; news older than 10 minutes is not shown. The phone that recorded it gets no banner. PC and CC see the same on their boards instead.
- A red patient is an alert for PC and CC ("פצוע אדום") until MDA or another vehicle takes them (owner, 2026-11-18): at the extraction site and at the evacuation point the patient is still the platoon's. Once handed over, evacuated or self-evacuated, the alert stops.
- A confirmed black is never a dead end (owner 2026-12-27, V2.99.121): the card shows the undo to whoever may use it, and to everyone else who can. Nothing changes before a reason and a colour are chosen, and a refusal by the server is shown.
- Rescue screens name the dead "חשד לנפטר", never a colour (owner 2026-12-27, `database/116`): last, muted, counted apart from the trapped, with "אחרי כל החיים · לא נדרש חובש לחילוץ"; never hidden and never blocked. A mark that is not up to date shows its age, and a removed mark is an alert that stays until "ראיתי" or sign-out, also over a reload (V2.99.125).
- Rescue guided tour (WP-44, owner 2026-11-28): signed in, RPC and RCC start it from their all-incidents view under the same rule as below. No step may name or show a triage colour, a tourniquet, vitals or a recorded injury (the general crush-syndrome reason for the 60-minute extraction rule is not patient data); the reason given for the missing colour is that medical information is restricted to medical staff. `browser_guided_tour_test.js` fails on any such word on a rescue card or screen.
- Guided tour (WP-43, owner 2026-11-26): signed in, only when the server has said within the last 2 minutes that no incident is open at all (owner 2026-11-26: with no incident there is no team on site whose first minutes a held-back update could cost; a failed pull keeps the old list, so an empty list alone is not enough); PC starts it from the incident picker, CC, RPC and RCC from their all-incidents view. On sample data, with "נתוני הדגמה" on its card the whole time; it ends by itself after 3 minutes or when the screen locks, and exiting re-checks the phone's alarms and syncs at once. Also refused while the phone has an active tourniquet and for a CC while the all-incidents strip shows an alert line.
- The strip, on every tab: server contact, the longest active tourniquet timer, unresolved blocked events (tap opens the full command screen's blocked-events panel), triage totals, and the alerts.
- No alert may be visible only inside a tab. Every alert routed to the role (the alert pipeline, including server watchdog alerts) is in the strip, one line per patient, coloured by its most severe alert, most severe first. Collapsed, the strip shows the top line and "+N התראות"; tapping opens the rest inside the strip.
- Tab badges count patients (a site-level alert counts once), from the same alert list; the UI only maps alert types to tabs and adds no rule logic.
- The full command screen (חפ״ק) is reached from the "מסך בקרה מלא (חפ״ק)" button at the bottom of כוחות.
- MARCH is not on the command panels: it belongs to the medic's and, when going hands-on, the PC's patient flow (backlog B2 in `GAP_CLOSURE_PLAN.md`). The one command-side trace is the PC's "חוב הערכה" row "MARCH לא הושלם" (WP-31): a count and ids, never the letters.
- A treated MARCH letter is never shown as complete until it is reassessed ("טופל - חסרה בדיקה חוזרת", orange); H without an AVPU says so. Never hide an undocumented or unreassessed letter to make the strip look finished (WP-31, owner 2026-11-23).

## Production Watch Items

Before field pilots, validate:

- sunlight/high-glare readability
- low-light readability
- gloved touch accuracy
- one-handed use
- Hebrew RTL layout under stress
- degraded connectivity behavior
- stale-data comprehension by commanders
- medic trust in MSTART suggestions and override flow
