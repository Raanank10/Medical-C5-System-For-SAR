# Metrics Dictionary

This document defines the analytics layer for C5 Sentinel-SAR as a development artifact: metric definitions, source tables, alert thresholds, and AAR-ready outputs.

## North Star

**Operational visibility under pressure**

The system should help command know the current casualty picture, the time-critical risks, and the mission bottlenecks faster than radio/paper-only workflows.

## Clinical Metrics

### Total Active Patients

Count of patients in the incident excluding closed/read-only records.

Used by: PC, CC, Medical Chamal.

### Active Red Patients

Count of active patients currently triaged red.

A red patient counts until a vehicle takes them (owner 2026-12-28, as WP-33): `evacuating`, on the way to the evacuation point or waiting there, is counted, and so is a red in an ambulance until the MIST handover is recorded (as the WP-33 alert). Such a patient is also in Transferred Patients below, so the two numbers must not be added. Not counted: `handed_over`, `closed`, `self_evacuated`, `deceased`, and the phone-only `evacuated`.

The server's `active_red_patients`, shown on the incident picker card and in the command matrix, follows the same rule since `database/118` (in each incident from its next refresh: the next clinical event or watchdog alert) (applied live 2026-12-30). Known difference: in the analytics package, the `command_summary()` fallback counts every red whatever the status, and the medic-to-critical ratio still counts `self_evacuated`.

Decision use: critical load, medic allocation, evacuation priority.

### Transferred Patients ("הועברו")

Count of patients `evacuating` or `handed_over` (`handed_over_patients`, `database/037`), and the phone-only `evacuated`. A patient on the way to the evacuation point or waiting there is included.

### Time To First Vitals

Elapsed minutes between patient creation and first `VITALS_RECORDED` event.

Target in demo analytics: 5 minutes.

The stored closing report (`timeline`, `database/119`) uses the phones' clocks for both ends and the same 5 minutes. A registration time known only from the server, or a negative result, counts as unusable, never as in target. So does a record saved together with the registration (the full assessment form stamps both when it is saved). Only a record with at least one reading counts (a number, a range button, blood pressure or AVPU). Black casualties without vitals are listed apart.

Decision use: identifies patients registered but not yet clinically assessed.

### Missing Full Assessment

Patients marked `needs_full_assessment` or missing a full vitals record.

Decision use: supports quick-patient workflow without losing the obligation to complete assessment.

### Vitals Reassessment Compliance

For active red/yellow patients, checks whether the latest vitals are within the reassessment target.

Demo targets:

- Red: 10 minutes
- Yellow: 30 minutes

Decision use: highlights who needs immediate reassessment.

### Golden Hour Compliance

Elapsed time from the golden-hour start (the earliest of the site's official T0, the incident's T0 and opening, an entered injury time and the registration; `database/099`) to handover. Report versions built before 099 count from `t_injury`; the analytics package still uses `t_injury` (to be aligned).

Target in the stored report: 60 minutes. A start known only from the registration is a lower limit and is shown as "לפחות".

Decision use: command-level patient flow and evacuation pressure.

### Waiting At The Evacuation Point (stored report)

From the arrival at the נאפ״ל to the handover (`database/114`). Target: 30 minutes. Someone still waiting at the close counts with the wait so far in the over-30 count and the longest wait; the median uses finished waits only. Black casualties and arrivals at an ambulance are counted apart, never timed.

### Tourniquet Time (stored report)

From the application until the release, the handover or the incident's close, whichever is first (`timeline.tourniquet_times`, `database/119`; owner 2026-12-30: the count stops at handover). Limit ("גבול", not a target): 120 minutes. No minutes are counted when the end is unknown (died, left alone or closed with no release or handover time) or the times cannot be true; those are listed as without a usable time. Reports stored before 119 count to the close even after a handover, and the screen says so.

### Tourniquet Reassessment Due

Active tourniquets where `next_reassessment_due_at` has passed.

Decision use: flags patients needing clinical review.

### High-Risk Clinical Violations

Watchdog/conflict records for high-risk events, such as pediatric medication without weight estimate or negative stock usage.

Decision use: preserves the field action while escalating risk.

## Command Metrics

### Patient Progression Funnel

Tracks movement through:

```text
Identified -> In Treatment -> Extricated -> Handed Over -> Closed / Deceased
```

Decision use: shows bottlenecks in the rescue/evacuation chain.

### Time Registration To Handover

Elapsed minutes from patient creation to handover.

Decision use: evacuation throughput and AAR analysis.

Source: `vw_command_incident_throughput_funnel.total_evacuation_time_seconds`.

### Command Throughput Funnel

Tracks patient lifecycle milestones from identification to handover:

- identified
- first vitals
- first intervention
- handed over

Source: `vw_command_incident_throughput_funnel`.

Primary fields:

- `seconds_to_first_vitals`
- `total_evacuation_time_seconds`
- `milestone_assessed`
- `milestone_evacuated`
- `is_triage_breach_overdue`

Decision use: high-throughput Medical Chamal/AAR analysis without forcing routine dashboard refreshes to scan raw events.

### Medic To Critical Ratio

Active red patients divided by active medics.

Decision use: shows whether command needs to redistribute manpower.

### Dead Man's Switch Events

Alerts for medics/devices that have not heartbeated within the configured window.

Demo target: 5 minutes.

Decision use: PC safety and accountability.

## Logistics Metrics

### Current Inventory

Ledger-based current quantity by item and owner.

Decision use: supports medic kit, platoon stock, and logistics officer view.

### Stockout Risk

Estimates risk level from current quantity and recent burn rate.

Decision use: identifies items that should be dispatched before a field stockout occurs.

### Negative Stock Items

Items with current ledger quantity below zero.

Decision use: preserves out-of-stock treatment documentation while creating a logistics alert.

## Sync And Data Quality Metrics

### Data Freshness

Seconds since last successful sync pull by device.

Demo thresholds:

- Fresh: under 60 seconds
- Stale: over 60 seconds
- Critical stale: over 300 seconds

Decision use: every operational screen should communicate whether the local picture is fresh.

### Sync Latency

Elapsed time between local event timestamp and server timestamp/sync timestamp.

Decision use: evaluates offline-first behavior and network degradation.

### Unsynced Backlog

Events pending delivery from a device.

Decision use: identifies devices whose local state has not reached command.

### Sync Error Summary

Malformed or dependency-blocked events quarantined in `sync_ingestion_errors`.

Decision use: one poison event should not block a whole medic queue.

## Product Interpretation

Good metrics in this system are not vanity metrics. They should answer one of three operational questions:

1. **Who needs action now?**
2. **Where is the mission bottleneck?**
3. **Can command trust the current picture?**
