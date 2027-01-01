# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this repo is

C5 Sentinel-SAR is a development prototype for an offline-first medical command-and-control system for search-and-rescue mass-casualty incidents (MCI). It is **not** a certified medical device and must never be used with real patient-identifiable data — all data in this repo must stay synthetic (see "Safety and data policy" below).

The field/command UI is still a single-file HTML/JS prototype and there is no mobile app yet, but the backend is no longer a draft: the PostgreSQL schema is deployed to a real Supabase project with RLS enforced and audited, real Supabase Auth, and a real `/sync/log` Edge Function that `index.html` pushes to and pulls from. See `docs/ARCHITECTURE.md`'s "Backend Deployment Status" for the full detail and `docs/PHASE_4_PLAN.md` for the plan to split the repo into `apps/`, `packages/`, `services/` (not started yet — `index.html` must keep working unmodified until that split reaches parity).

## Commands

The prototype itself has no build step — plain HTML/CSS/JS loaded directly in a browser — and its core tests use each language's standard library only. The one exception is a root `package.json` that exists solely to run a real-browser smoke test via Playwright (see below); it is dev-only, manual, and not required to open or use the prototype.

```bash
# Open the prototype (no build step)
start index.html                      # or just open the file in a browser

# Repository health check (required before any PR) — stdlib only, no deps
python scripts/check_repo.py

# Domain rule unit tests (required when triage/vitals/alert/timing rules change)
node tests/domain-rules.test.js
node tests/debt-labels.test.js         # every missing-data key index.html emits has a Hebrew label (no raw stale_vitals on screen)

# Manual smoke tests against the built HTML (string-assertion checks, run individually as needed)
node scripts/smoke_v2_991_medic_cc.js
node scripts/smoke_v2_992_decision_support.js
# ...other scripts/smoke_*.js files follow the same pattern, one per feature milestone. They no longer
# pin a version: scripts/lib/smoke_version.js only checks the visible labels match APP_VERSION.
for f in scripts/smoke_*.js; do node "$f" || echo "FAILED: $f"; done

# Real-browser smoke test (Playwright, headless Chromium) — loads index.html and
# checks it actually renders, not just that the HTML text contains expected strings. All of them run in CI (WP-13); locally `npm test` runs every browser, other and smoke test after `npm install` once.
npm install
npm run test:browser-smoke            # or: node scripts/browser_smoke_test.js
# One line per feature test (what each covers): .claude/skills/c5-pr-workflow/browser-tests.md
# `npm test` runs all of them; CI runs `npm test` on every PR.

# Analytics package
cd analytics/c5_sentinel_sar_analytics_v1_1
python -m venv .venv
.venv\Scripts\activate            # Windows; use `source .venv/bin/activate` on macOS/Linux
pip install -r requirements.txt
python seed_demo_db.py
python -m pytest                  # pytest suite for db.py/kpis.py/charts.py/report.py — seeds its own temp DBs, doesn't touch rescue_demo_v1_1.db
python -c "from db import DB; from kpis import KPIEngine; from report import ReportGenerator; db=DB('rescue_demo_v1_1.db'); kpi=KPIEngine(db); ReportGenerator(kpi).save('aar_report_v1_1.html')"
```

CI (`.github/workflows/validate.yml`) runs three jobs on every PR and push to `main`: `repo-check` (`python scripts/check_repo.py`, `node tests/domain-rules.test.js` and `node tests/debt-labels.test.js`, fast) and, since WP-13, `browser-and-smoke-tests` (`npm ci`, Playwright's Chromium, then `npm test` = `scripts/run_tests.js`: every `scripts/browser_*.js`, the other `scripts/test_*.js` and every `scripts/smoke_*.js`, one after the other, about 4 minutes). `analytics-tests` (WP-34) runs the analytics package's `pytest` suite.

`scripts/check_repo.py` enforces (stdlib only, no deps):
- a fixed list of required paths exist (`REQUIRED_PATHS` in the script — update it when adding/renaming core docs, schema files, or archive folders)
- `index.html` has a doctype and closing `</html>`, and its three visible version labels ("Demo V2.99143", "ROLE // V2.99143", "Role-Based Medical Command System V2.99143") match `APP_VERSION`
- every relative markdown link across the repo resolves to a real file (no broken/external-repo links)
- the domain-rules module inlined in `index.html` hasn't drifted from `src/domain/rules.js`
- `database/*.sql` structural sanity: balanced parens/`$$` dollar-quoted blocks, and every `references table(...)` target resolves to a real `create table` — see docs/DEVELOPMENT.md's "Validating SQL Drafts" for what this does and doesn't catch (it's not a real SQL parser; a Postgres instance is still the only full validation)
- every `database/*.sql` name starts with a three-digit number no other file uses (only the v1.1/v1.2 pairs of `001`/`002` are exempt). Take the next free number from `main` when the PR is ready, not when the branch starts; PR CI runs on the merge with `main`, so a clash fails there - see `docs/MULTI_AGENT_DEV_PLAN.md` section 3
- every `*.py` file parses without a syntax error
- every event type `index.html` writes is classified in `src/domain/event-contract.json` (`synced` must equal `SYNC_ELIGIBLE_EVENT_TYPES` and be allowed by `sync-log`; otherwise `local_only`, `not_events` or `known_gaps` with its work package) - see docs/DEVELOPMENT.md "Event Contract"
- every synced type `index.html` never writes is listed in the contract's `server_writes` (a server RPC writes it) or `server_accepts_unused` (allowed, not built yet; do not assume the feature exists) - WP-28

## Architecture

### The prototype is one HTML file

`index.html` is the whole prototype, and the file GitHub Pages serves as the live demo. It used to have a byte-identical copy, `demo/rescue-app.html`; that copy was removed (decision D5 in `docs/GAP_CLOSURE_PLAN.md`), so there is only one file to edit. It is ~24,000 lines of self-contained HTML/CSS/JS, with no bundler and no framework. Its one external script is the pinned supabase-js build from jsDelivr (real auth and sync; bump the pinned version deliberately, never float `@2`). Next to it, `sw.js` + `manifest.webmanifest` + `icon.svg` (WP-10) keep the page and that exact supabase-js build cached for an offline cold start; `check_repo.py` fails if the pinned URL in `sw.js` differs from `index.html`'s. `handover.html` (V2.99.125) is a second, separate page: what a receiving crew sees when it opens a secure handover link. It is not part of the app and `sw.js` never caches it. The `src/domain/rules.js` logic is inlined directly into the HTML (the standalone `src/domain/rules.js` module is a separately extracted, testable copy of that logic, see below).

Inside the HTML, look for:
- `const APP_VERSION = '2.99.143';` — bump this and the three visible label strings ("Demo V2.99143", "ROLE // V2.99143", "Role-Based Medical Command System V2.99143") together when shipping a version; `scripts/check_repo.py` fails CI if they disagree. After 2.99.99 the patch number keeps counting (2.99.100, 2.99.101, ...); 3.0.0 is reserved for the split into separate files (owner 2026-12-11).
- `const ROLE_LABELS` / `const ROLE_DEFS` — defines the role-based views. Ten roles exist in the live `user_role` enum: `medic`, `paramedic` and `physician` (added in `database/019`/`020`), `pc` (חוג"ד — the medical commander of a rescue company; sees every site of its company, like `rcc`), `cc` (מ״פ רפואה — company/command medical), `logistics_officer` (mapped to the client-side `logistics` key via `SERVER_ROLE_TO_CLIENT_ROLE`), `chamal` (חמ״ל רפואי, the medical command center; a separate rescue חמ״ל is planned and will need its own role), `rpc`/`rcc` (rescue-chain platoon/company commander — site-authority actions per `docs/ROLE_COMMAND_MODEL_v2.8.md`, added in `database/006`/`007`), and `admin`. New users are invited by an admin from the in-app "ניהול משתמשים" screen (`supabase/functions/admin-users/index.ts`, `database/042`), or with the fallback CLI `scripts/invite_user.js`; never the Supabase dashboard button, which can't set a role. Both keep a `VALID_ROLES` list that must match this enum.
- `render*` functions (e.g. `renderDashboard`, `renderCommander`, `renderMstartSweep`, `renderAar`, `renderCcHeroDashboard`, `renderLogisticsOfficer`) — each is a self-contained view renderer for one role/screen. Grep for `^function render` to find the current screen inventory before adding a new one.
- A legacy step-based New Patient flow (`screen-step1`..`screen-step8`, guarded by a `LEGACY_FULL_ASSESSMENT_DO_NOT_DELETE_WITHOUT_TESTS` comment) coexists with the newer Quick/Extended patient flows — don't delete it without checking what still depends on it (smoke scripts assert on its presence).

### Extracted domain rules (`src/domain/rules.js`)

This is the one piece of logic that has been pulled out of the HTML prototype into a standalone, testable module. It's written as a UMD-style wrapper (`module.exports` under Node, `window.C5DomainRules` in the browser) specifically so the same file can be `require()`d by `tests/domain-rules.test.js` **and** loaded unmodified by the HTML prototype with no build step.

It owns:
- how a vital moved for the patient screen (`vitalTrend`: change since the start of the current rise or fall, one-count wobble ignored) and the verified pulse word limits (`pulseLimits`: adults 60-100, under 8 70-140); display only, no alert (owner 2026-12-28)
- when the pulse felt by hand got worse for CRITICAL (`perfusionWorsened`, owner 2026-12-30): a weak radial pulse with none felt in the 30 minutes before is not a drop, no radial pulse is; and a weak one keeps a red casualty from a lower-priority suggestion (`weakPulseKeepsRed`)
- vitals reassessment timing (`vitalsTimer`, interval varies by triage color — red 10m / yellow 20m / green 30m — 1-minute warning buffer before each) and what the medic's patient list shows for it (`vitalsBoardStatus`: minutes late or left, or "not measured" when there is no real reading)
- tourniquet timing (`tourniquetTimer`, 45-minute heads-up notice / 60-minute warning / 100-minute decision `stage` / 120-minute critical / then hourly `hours_N` stages, ordered by `tourniquetAlertRank`) and when the phone raises each level (`tourniquetAlertToRaise`: once per level per tourniquet, from the device clock, offline too; D1), plus how often each level may be put off (`tourniquetSnoozeOption`, owner 2026-10-26) and who may convert a tourniquet to direct pressure and until when (`tourniquetConversionAllowed`: medic / PC 120 min, paramedic, physician and admin 6 h; paramedic raised from 4 h, owner 2026-11-26) and until when an entry recorded by mistake may be cancelled (`tourniquetCancelAllowed`: 10 min from the recording; the server holds the same rule, `database/100`-`101`) and reading the 4-digit time written on the body (`parseTourniquetTimeCode`: 5 min tolerance, 5-60 min later asks (type again / yesterday / no time), over 12 h asks)
- device-silence detection (`isDeviceSilent`, 10-minute threshold, one shared constant across the medic load board, command-view device panel, and Dead Man's Switch watchdog row)
- MSTART triage computation (`computeMstartTriage(vitals, patient)`, `suggestMstartTriage({vitals, patient})`) — the auto-triage suggestion logic from vitals/SABCDE. Black only for a casualty who does not breathe after the airway was opened (WP-48, owner 2026-11-28/29): a counted 0 without `airwayOpened === true` is red ("פתח נתיב אוויר ובדוק שוב"), breathing with no palpable pulse is red (`suggestedSweepColor`), a weak radial pulse is red from vitals too, green is only for one who walks (`casualtyWalks`) a red finding beats "walking" and an earlier colour chosen in the sweep, and whoever needed the airway opened is red (owner 2026-12-30), expectant is not black, no rescue breaths or CPR at the site. Every path that makes a casualty black asks the same 2/2 confirmation in `index.html` (`confirmBlackTwice`). Breathing-rate band (`rrOutOfMstartBand`): adults red below 10 or above 30, children under 8 (JumpSTART, infants too) below 15 or above 45; JumpSTART's AVPU rule is not used (any AVPU other than A is red)
- when nobody counts breathing (`noBreathingCount`, owner 2026-12-31): a black casualty, or one not breathing after the airway was opened who waits for the 2/2; black stays on offer whatever rate was counted
- pediatric detection and high-risk medication dose guardrails (`isPediatricPatient`, `isHighRiskDose` — age cutoff 8, dose limits currently hardcoded for morphine/fentanyl); the same cutoff picks the child breathing band above. The sweep asks the age (מבוגר / ילד / תינוק) and sends `PATIENT_AGE_RECORDED` (`database/103`)
- slow pulse climb prompt (`slowPulseClimb`, owner 2026-12-28): two rising checks in a row, 16 or more within 90 minutes, to above 100 (under 8: 140), once per climb and again after another 16; a yellow "count again, check for bleeding" prompt on the phone only, never an alert or a triage change
- deterioration detection (`detectDeterioration(prev, next, patient)`; `deteriorationFromReadings` for vitals synced from other phones, used by the חמ״ל רפואי, owner 2026-12-29, and the PC, owner 2026-12-30; on a red casualty a check that skipped a vital never clears its alert, and what the sweep found is told with the next check, `unsent_before`, owner 2026-12-31) and alert classification (`isRoutineAlert`/`isCriticalAlert`). Every counted breathing rate of 0 flags "⛔ לא נושם" and brings an acknowledged alert back on every device (WP-48); a rising rate flags at a rise of 8/min or more ending above the top of normal for the age (PALS 2015, owner 2026-12-11): adults 21; children by the form's age slider or band default: infant 46 (slider at 0; capped at the red line), 1-2 y 38, 3-5 y 29, 6-7 y or no age 26; the age decides, not the band, so every phone agrees (`rrRiseFloor`); adult breathing below 10 warns and counts as at risk in the phone's evacuation order, like MSTART's red (the rescue board too, `database/104`)
- when the golden hour and every other injury timer (Crush) start (`goldenHourStartMs`, owner 2026-11-27/28 "the earlier beats everything else": the earliest of T0, the incident's opening, an entered injury time and the registration, never a future time) and when a casualty's incident began (`incidentClockStartMs`: the earlier of the alert time T0 and the opening time; NaN when neither is known, never the registration time; owner 2026-11-27)
- when an incident counts as long-running (`isLongRunningIncident`, over `LONG_RUNNING_INCIDENT_HOURS` = 12 h since it began; owner 2026-11-28: every drill opens its own incident, and the incident list and entry warn) and who must be present to extract a trapped casualty (`rescueExtractionRequirement`: unsorted `medic_check`, trapped 60 min or more `medic_present`, since 2026-11-29 an unknown entrapment time `medic_check_unknown_time`, and since 2026-12-12 the same for a lower-limit time under 60 min); a casualty marked dead needs no medic at the extraction (owner 2026-12-27); a medic call sent for a check is shown everywhere as immediate once its casualty reaches `medic_present` (`extractionMedicCallEscalation`, owner 2026-12-25: nothing new is written), and since 2026-12-27 also once a casualty that was unsorted when the call went out is sorted with no usable entrapment time
- how long a relief may stay unconfirmed before the site's PC and the CC are alerted (`reliefOverdueMinutes`: 30 min from when the person started waiting; WP-27)
- following a patient to the destination (WP-32, owner 2026-12-25), every colour except black: on the way without an arrival (`transitAlert`: 10 min warning, 20 critical, from the send), at the נאפ״ל with no medic after the rescue chain marked the arrival (`evacPointWithoutMedic`, at once), waiting there (`evacPointWaitAlert`: 30 min warning, 60 critical, from the arrival; WP-40 counted from the send), and the medic the PC sends to the נאפ״ל when the first patient leaves for it (`evacPointMedicNeed`: CC too after 5 min, unconfirmed after 10, that to the CC too after 15; asked again when the point emptied, `database/110`)
- MDA classification beside field triage (`MDA_CLASSIFICATIONS`, `isValidMdaClassification`, `mdaClassificationDiffersFromTriage`) — Magen David Adom's own scale recorded at/after handover; a difference from field triage is informational only and never changes triage
- MARCH completion (`marchStatus`, `mergeMarchReviews`, `marchSeenFrom`; WP-31, owner 2026-11-23 / 2026-11-25 / 2026-11-26): a treated letter needs a reassessment tap (`effective`), "checked, nothing needed" completes one with no vitals but never closes a treatment, H also needs an AVPU; an active tourniquet or recorded continued bleeding counts as an M treatment (its own "דימום נשלט" check closes it, a time or limb correction does not reopen it); across phones a treatment is closed only by a reassessment that saw it (`march_seen`), never by comparing phone clocks; PAWS is not judged; never blocks
- bleeding checks from several phones and after a conversion (`openBleedingChecks`, `bleedingChecksConflict`, `afterConversionStatus`; WP-46, owner 2026-12-27): "bleeding continues" is closed only by a check that saw it, never by clocks; a converted limb is "unchecked" until someone answers, never "controlled" by itself
- who may undo a confirmed black (`blackReversalAllowed`: physician, paramedic, PC, admin; after a physician's clinical confirmation a physician only; owner 2026-12-27)
- evacuation priority for the rescue chain (`rescueEvacPriority`: urgent / not urgent / not yet sorted, never the colour; database/074; the one exception is "חשד לנפטר", database/116)
- inventory burn-rate / stock-out risk (`supplyBurnRatePer10Min`, `minutesToStockout`, `supplyBurnAlertLevel`, `supplyCriticalThreshold`/`supplyRiskTier`) — burn rate is items consumed per 10 minutes from real `SUPPLY_CONSUMED` events, matching `docs/C5_SENTINEL_SAR_MVP_SPEC_v1.2.md` §10.3's KPI definitions; signed in, the events are incident-wide (every medic bag's movements from `inventory_ledger_v12`, WP-9) rather than this phone's only

When product rules like these change, prefer extending `src/domain/rules.js` and its test file over adding more inline logic to the HTML — this is the stated direction in `docs/ROADMAP.md` (Phase 2: "Extract Product Rules").

### Event-sourced data model — deployed to a real Supabase project

The architecture (`docs/ARCHITECTURE.md`) is an append-only event log: field devices (medic/logistics/commander) write local events first, sync them to a Postgres `events` table, and command views read *projected* state (`incident_command_state`) rather than replaying raw history. This is now real, not aspirational: `database/001_postgresql_schema_v1.2.sql` is deployed to a live Supabase project (`c5-sentinel-sar`), RLS is enabled and audited (`docs/RLS_AUDIT_v1.md` — 86 policies across 32 tables when first audited; 75 live across 34 public tables on 2026-10-22 (`docs/RLS_AUDIT_v1.md`), after `database/070` archived the unused tables and later files added new ones), and `index.html` does real login, real sync push/pull, and real pull-side state projection against it. Two events worth knowing because they're referenced across docs, schema, and UI guidelines:
- `PATIENT_HANDED_OVER` — MIST handover, idempotent by `device_id + local_event_id`, clears `needs_full_assessment` and resolves patient watchdog alerts.
- `PATIENT_TRIAGED_EXPECTANT` — black/expectant triage fast-exit; bypasses remaining forms, sets `current_triage='black'`, `current_status='deceased'`. Subject to the same role-authority tie-break as other triage (`database/041`): within 5 minutes a higher role's triage wins, and a winning non-black triage restores the previous status.

Invalid/dependency-blocked sync events go to `sync_ingestion_errors` (a blocked dependency in its `dependency_status` / `parent_*` columns; the never-written `sync_event_dependencies` table is in the `archive` schema since `database/070`) rather than blocking the whole batch ("poison event quarantine") — don't design new sync logic that fails a whole batch on one bad event. Both are now readable in-app: a command-only "אירועים חסומים / סיכון גבוה" review panel reads unresolved `sync_ingestion_errors` and `high_risk_flags` from each sync push response. Since `database/071` a rejection closes by itself when the phone resends the record and it is accepted, and command closes one from that panel with a reason (`resolve_sync_ingestion_error`).

`/sync/log` (`docs/API_SURFACE_v1.2.md`) is implemented as a Supabase Edge Function, `supabase/functions/sync-log/index.ts` — not a literal HTTP path, deployed as `https://btvvjmuwdzirjyauyijx.supabase.co/functions/v1/sync-log` (POST = push, GET = pull). The Command Dashboard read side has one real slice, `get_incident_command_state()`, a `SECURITY DEFINER` RPC (`database/014_command_dashboard_state_rpc.sql`) rather than a literal `GET /command/...` endpoint. Command Actions and most of the AAR API (`docs/API_SURFACE_v1.2.md` sections 5-7) are still unbuilt. See `docs/ARCHITECTURE.md`'s "Backend Deployment Status" for the full account, including real gaps found only by deploying and testing against live accounts (RLS bypassed by views until fixed, missing `SECURITY DEFINER` on trigger functions, no `profiles` row auto-created on signup, an invite-link flow that silently logged people in without ever setting a password).

`database/001_postgresql_schema_v1.2.sql` is the base schema (`create table if not exists`, no migration framework yet — Phase 4 plans to convert to real Supabase CLI migrations, see `docs/PHASE_4_PLAN.md` 4C). `002_seed_demo_data_v1.2.sql` is matching synthetic seed data, `003_mci_ui_alignment.sql` a small delta on top, and `004` through `121` (`113` and `121` not applied yet, wait for the owner) are the incremental fixes and features applied directly against the live project (up to `112`, and `114`-`120`, all applied live as of 2026-12-30; live migration names do not always match the repo numbers - see `docs/LIVE_SCHEMA_STATUS.md`), starting with deployment/RLS-audit work (RLS gaps, `rpc`/`rcc` roles and their site-authority RLS, auto-create-profile-on-signup, new rescue-chain event types, the command-dashboard RPC, incident-scoping the sync-error read policy, locking out inactive profiles, etc. — each file's name says what it fixes). Older `_v1.1` files and `archive/v0.6`, `archive/v0.7` are kept for history — don't edit them; add a new numbered file instead.

### Analytics package (`analytics/c5_sentinel_sar_analytics_v1_1/`)

A standalone local Python package (`DB`, `KPIEngine`, `ReportGenerator`) that reads a SQLite DB and produces AAR (after-action review) HTML reports and KPIs (triage funnel, vitals/tourniquet timers, inventory burn, stale-data/sync-gap metrics), with a pytest suite (`tests/`) covering all four modules. It mirrors concepts from the Postgres schema in its own SQLite schema (`seed_demo_db.SCHEMA`) rather than sharing one, and normally runs against `rescue_demo_v1_1.db`, seeded via `seed_demo_db.py`. `export_live_incident.py` (stdlib-only, no new dependency) can also export a real incident from the live Supabase database into a SQLite file shaped like that same schema, so the same `DB`/`KPIEngine`/`ReportGenerator` code runs against real event data unmodified — see its module docstring for the per-table mapping and the deliberately-skipped `incident_command_state` table (schema mismatch; `KPIEngine.command_summary()` already falls back to computing it from real exported data).

### Docs are the spec — read before changing behavior

This repo's actual product/API/data contracts live in `docs/`, not in code comments, and several are versioned (e.g. `ROLE_COMMAND_MODEL_v2.8.md`, `API_SURFACE_v1.2.md`, `C5_SENTINEL_SAR_MVP_SPEC_v1.2.md`). Before changing triage, vitals, alerting, handover, or role/command logic, check the matching doc — `docs/TACTICAL_UI_GUIDELINES.md` in particular encodes hard product rules (e.g. "pending must never share the green/minor visual treatment", Quick Patient must set `needs_full_assessment=true`, tourniquet timer must stay visible everywhere) that the UI is expected to enforce. Update the doc in the same change if behavior, terminology, roles, or metrics shift (required by `docs/DEVELOPMENT.md`'s change checklist).

### Roadmap status and how work on this repo actually gets planned

`docs/ROADMAP.md` tracks five phases with `[x]`/`[~]`/`[ ]` markers. As of the last update, Phases 1 (dev-surface stabilization), 2 (domain rules extracted), 3 (local-first hardening — real sync/auth/RLS/device-presence, not simulated), and 5 (operational-readiness research: threat model, auth/role model, RLS audit, encrypted local storage, privacy review, audit/retention policy, failure-mode review, clinical-governance framework, field-usability plan) are done or substantially done. Phase 4 — splitting the single-file prototype into `apps/field-mobile` (PWA, not Expo — no-cost iOS distribution was the deciding constraint), `apps/command-web` (React), `packages/domain`, `packages/fixtures`, `services/sync-api`, and real `database/migrations` — is planned but not started; read `docs/PHASE_4_PLAN.md` in full before touching it, it records six architectural decisions already made with the user so a fresh session doesn't re-litigate them.

`docs/MULTI_AGENT_DEV_PLAN.md` documents the actual working pattern for this repo: one human owner, Claude Code sessions doing bounded work (research → present findings → ask before ambiguous/architecturally-significant decisions → implement → verify live against real accounts/data → ship in small focused PRs → wait for explicit merge approval), not autonomous agents. Medical-logic changes (`src/domain/rules.js`) and RLS changes are explicitly called out as never auto-merged and always human-verified against real accounts.

## Safety and data policy

- All data committed to this repo (fixtures, seeds, screenshots, examples) must be synthetic — no real names, IDs, phone numbers, operational locations, unit rosters, or medical records (`docs/OPERATIONS_SAFETY.md`).
- Changes to triage color assignment, pediatric triage logic, tourniquet timing, vitals reassessment intervals, handover status, patient status transitions, inventory criticality thresholds, device-silence thresholds, sync conflict resolution, or audit/event retention need extra-careful review even when small.
- Never remove audit history or hide stale-data/sync-failure/missing-vitals states to make a workflow look cleaner.
- Clinically-relevant `localStorage` is now encrypted at rest: a device PIN (never persisted) derives an AES-256-GCM key via PBKDF2, gated by `screen-pin-gate` ahead of login on every fresh load. The Supabase session token itself is a deliberately deferred follow-up — see `docs/THREAT_MODEL.md` T2.
- `docs/OPERATIONS_SAFETY.md`'s Phase 5 security/privacy checklist is now mostly checked off against real docs (threat model, auth/role model, RLS audit, encrypted local storage, audit/retention policy, privacy/data-minimization review) — only a backup/incident-response plan and full clinical/legal governance sign-off remain open. Read the relevant doc before assuming a gap still exists.

## Owner rules (every session, every change)

Set by the repo owner. They apply even when no skill is loaded.

- **Find before delete.** Before deleting or removing anything (a file, a function, a line of logic, a doc section, a table, column, policy or row, a branch), show the evidence that nothing still depends on it: the `grep -rn` output across the repo, or the read-only SQL query and its result for live objects. Then wait for the owner's OK. A "probably unused" without evidence is not enough. The `LEGACY_FULL_ASSESSMENT_DO_NOT_DELETE_WITHOUT_TESTS` flow is the standing example.
- **No RPC or schema change without approval.** Any change to a Postgres function or RPC, a table, column, enum, trigger or RLS policy, or the `sync-log` Edge Function's accepted events: present the change and the SQL first, and apply nothing live until the owner approves it in the conversation. Read-only checks need no approval.
- **Drill data is treated as real.** Every incident and patient in the live project is a drill, not a real event, until the owner says otherwise, but it is handled as if it were real: never clean up, delete, reset or "fix" drill records to make the data look better, and analyse them as real operational data. This does not change the synthetic-only rule for anything committed to this repo.
- **Verify by running, not by reading.** A change is verified when the matching browser test (or a new one) has executed against the DOM and passed. Reading the code or a syntax check is not verification.

## Project skills (`.claude/skills/`)

- `c5-pr-workflow`: shipping any change as a PR (branch, version bump, which tests, docs, PR body).
- `c5-db-change`: any database, RPC, RLS, enum or `sync-log` change, from read-only inspection to an approved, applied migration.
- `c5-drill-run`: prepare a drill on real phones (WP-21) and read its results, read-only.
- `c5-wp-status`: what is done and what is open in `docs/GAP_CLOSURE_PLAN.md`, separating "the plan says done" from "verified live".

## Review agents (`.claude/agents/`) - run before asking for merge

Three read-only reviewer subagents exist (`docs/MULTI_AGENT_DEV_PLAN.md` section 2). They report findings and never edit; they do not replace the owner's clinical sign-off or real-account RLS verification. Before asking the owner to merge a PR, run every one that matches the diff, once, on the finished diff, fix or answer what it finds, and put each agent's verdict (findings and how each was handled) in the PR description:
- `clinical-rules-reviewer` - the diff touches `src/domain/rules.js`, its inlined copy, `tests/domain-rules.test.js`, or triage / vitals / tourniquet / pediatric-dose / deterioration / evacuation-wait / patient-status logic
- `rls-sync-reviewer` - the diff touches `database/*.sql`, `supabase/functions/*`, `src/domain/event-contract.json`, sync push/pull, or role / incident access scope
- `docs-drift-checker` - every feature or fix PR

This standing instruction is the owner's request to use these subagents; it covers only these three, at this point in the workflow. Skip them for a docs-only typo fix, and say so in the PR.

## Conventions

- Branch names: `feature/...`, `fix/...`, `docs/...`, `analytics/...` (short, descriptive).
- UI strings are in Hebrew (RTL); the app is field-tested in Hebrew, so keep new UI copy consistent with existing terminology rather than introducing English strings.
- No new production dependencies until there's a clear module boundary (per `docs/DEVELOPMENT.md`); the prototype and its core tests are meant to run with nothing beyond Python stdlib, Node stdlib (`node:assert/strict`), and a browser. The one deliberate, scoped exception is the root `package.json`'s Playwright dev dependency, used only by the browser test scripts (`scripts/browser_*.js`) — dev-only, run in CI by the `browser-and-smoke-tests` job, and not required to open or use the prototype.
- Preserve historical versions under `archive/` rather than deleting superseded docs/schema.
