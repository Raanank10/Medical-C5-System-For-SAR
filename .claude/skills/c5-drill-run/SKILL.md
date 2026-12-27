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
3. Give the owner `checklist-he.md`, one page per phone.

## After (the owner sends the incident number)

1. Run `baseline.sql` with that number.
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
| Screen locked for 10 minutes while treating | WP-29 |
| Handover link opened on another phone | T6 |
| Close and stored report | WP-16 |
