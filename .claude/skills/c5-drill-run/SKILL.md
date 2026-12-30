---
name: c5-drill-run
description: Prepare a C5 Sentinel-SAR drill on real phones (WP-21) and read its results - baseline counts, the Hebrew checklist per phone, and the after-drill report with every sync rejection explained. Use before a two-phone run or a field session, and when the owner sends an incident number after one.
---

# Drill run (WP-21)

The run itself is the owner's. This skill prepares it and reads the results. The steps come from WP-21 and "Part 2: scripted two-phone run" in `docs/GAP_CLOSURE_PLAN.md`; if they disagree with this folder, the plan wins and this folder is fixed.

**Never** clean, close, resolve or edit anything in a drill incident (CLAUDE.md, "Drill data is treated as real"). Everything here is read-only.

## Before

1. `main` is what the phones will run: note `APP_VERSION`. Anything the drill should test must be merged and live (migration, `sync-log`, client) first.
2. Accounts, read-only: at least two active `medic` and one `pc`, all with a company. An admin account proves nothing: until 2026-12-24 every client event on the server came from one role, admin, apart from the August RLS tests.
   Company = `coalesce(profiles.company_id, the platoon's company)`; all three in the same one. The two medics need display names with the same initials (`latinInitials()` in `index.html`), or the WP-17 step proves nothing. Look at `auth.users.last_sign_in_at`: an account unused for months needs a password-reset link from the admin screen.
3. Check every button name in `checklist-he.md` against the current `index.html`; the app moves faster than the page. For a new tap path, run it in a browser: on 2026-12-28 the "מסלול מהיר" button turned out to skip the tourniquet question.
4. Run `baseline.sql` once, to see that it still runs on the live schema.
5. Give the owner `checklist-he.md`, one page per phone.

Known before the run, so not a surprise finding:
- The app has no screen wake lock, and alerts run on page timers: with the screen locked nothing alerts. The checklist turns auto-lock off on every phone.
- **Defect found 2026-12-30, reproduced in a browser, not fixed in V2.99.125:** a signed-in user who closes and reopens the app offline gets an empty casualty list, and the saved copy on the phone is overwritten with the empty list (`activateIncident()` calls `resetWorkingStateForIncident()`; `loadStoredDemoState()` runs only in local demo mode). Unsent events stay in the outbox. Until the network returns there are no casualties and so no tourniquet or vitals alerts. The checklist therefore reopens offline only after the tourniquet alerts. `browser_offline_cold_start_test.js` checks the casualties only in demo mode.
- The handover link opens `handover.html` next to the app (V2.99.125), and a tap there asks `handover-consume` (v6, deployed 2026-12-30). The deployed code was compared with the repo, but no real request had reached it by then: this run is its first live test (T6). Expected: page, tap, details once, "כבר נמסר" the second time. `handover_links` in `baseline.sql` shows the server's side.
- Out of this run on purpose, so say "not tested" and not "works": undoing a black (V2.99.121, and `database/117`, live since 2026-12-30: the undone casualty needs a full assessment again) and the rescue chain's phones ("חשד לנפטר", V2.99.120). They wait for a second run: the rescue phones need an RPC / RCC, and the undo needs a paramedic, physician or PC (a PC only while no physician confirmed the death).

## After (the owner sends the incident number)

1. Run `baseline.sql` and `heartbeats.sql` with that number.
2. Explain **every** row in `rejections`: event type, device, cause in the code or the policy, and whether the record was lost or resent. "Unknown" is a valid answer; a guess is not.
3. Compare with the paper: casualties per phone against `patients`, alert times against the tourniquet rows, the locked-screen times against the gaps in that person's `device_heartbeats` (`database/111`, by `actor_id`, all incidents) and between the device's events (this is what WP-29 waits for).
4. In `docs/GAP_CLOSURE_PLAN.md` write the numbers under "Baseline results", and mark each WP the run touched **confirmed**, **changed** or **not needed**. Every red item gets a WP. What the drill did not reach stays "not verified live".

## What each step proves

| Step | WP |
| --- | --- |
| Full form, morphine, tourniquet on a known limb | WP-2, WP-3 |
| Quick capture, limb recorded later | WP-2b |
| Two medics with the same initials registering offline | WP-17 |
| Alerts at 45 / 60 with the network off, "later" once | D1 |
| Conversion made on the other phone | WP-46 |
| Reopening the app in airplane mode, Android and iPhone | WP-10 |
| Supply request, truck, "קיבלתי" | WP-6, WP-19, WP-38 |
| Sent to and arrived at the נאפ״ל | WP-18, WP-41 |
| The PC sends a medic to the נאפ״ל, the medic answers | WP-32 |
| Two phones change one casualty's colour in the same minute | F3 (`docs/CONFLICT_RESOLUTION_DECISION.md`), field Session 2 |
| Screen locked for 10 minutes while treating | WP-29 |
| Handover link opened on another phone, confirmed, opened again | T6 |
| Sweep casualty with no reading shows "לא נמדד" | Medic patient list (V2.99.124) |
| Close and stored report | WP-16 |
