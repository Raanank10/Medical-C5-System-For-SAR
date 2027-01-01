# C5 Sentinel-SAR — API Surface v1.2

v1.2 adds field-experiment export contracts, explicit assessment-debt metadata, alert acknowledgment events, local edit conflict markers, and logistics inventory-ledger movement events.

## v1.2 Event Additions

The static demo writes these to the local outbox; production `POST /sync/log` should accept them idempotently.

```json
{
  "type": "WATCHDOG_ACKNOWLEDGED",
  "payload_json": {
    "acknowledged_by_device": "PHONE-ALFA",
    "acknowledged_reason": "in_treatment"
  }
}
```

```json
{
  "type": "INVENTORY_LEDGER_MOVEMENT",
  "payload_json": {
    "item_type": "CAT_TOURNIQUET",
    "movement_type": "treatment_consumed",
    "quantity_delta": -1,
    "patient_context": "P001",
    "local_stock_after": -1
  }
}
```

```json
{
  "type": "PATIENT_EDIT_CONFLICT_DETECTED",
  "payload_json": {
    "patient_id": "P001",
    "opened_last_modified_at": "2026-05-20T10:00:00Z",
    "stored_last_modified_at": "2026-05-20T10:02:00Z"
  }
}
```

## v1.2 Experiment Export Artifacts

The browser demo can export:

- `experiment_events.csv`
- `patients_summary.csv`
- `aar_metrics.json`
- `observer_notes.csv`

These are field-test artifacts, not production clinical records.

The client-facing API is **sync-log-first**.
Mobile devices must never wait for REST confirmation before continuing clinical work.
Every save writes to local SQLite first. Network delivery is asynchronous, idempotent, retry-safe, and individually fault-tolerant.

---

# 1. Mobile Operational Rule

```text
Mobile UI reads from local SQLite only.
Mobile writes to local SQLite first.
Mobile pushes/pulls the event log in the background.
Mobile does not call REST GET endpoints for operational patient/inventory/vitals state.
```

If the data has not reached local SQLite through local action or sync pull, it is not operationally available to the medic.

---

# 2. POST /sync/log

Primary write endpoint for mobile and web command clients.

Purpose:
- push locally saved events to the server
- process every event independently
- accept partial batches
- deduplicate by `device_id + local_event_id`
- quarantine poison events without blocking the rest of the queue
- return server cursors for pull continuation

## Authentication

Deployed as a Supabase Edge Function at `/functions/v1/sync-log`, routed by HTTP method (`POST` = push, `GET` = pull). Requires `Authorization: Bearer <user JWT>` from a real Supabase Auth session — not a service-role key. The server looks up the caller's `profiles.role`/`is_active` from the JWT itself; it does **not** accept a client-supplied `actor_id` or `actor_role` — any such fields in the request body are ignored.

## Request

```json
{
  "device_id": "device-cohen",
  "incident_id": "10000000-0000-0000-0000-000000000001",
  "last_known_server_cursor": 1842,
  "events": [
    {
      "local_event_id": "local-evt-001",
      "type": "VITALS_RECORDED",
      "patient_id": "30000000-0000-0000-0000-000000000001",
      "local_timestamp": "2026-05-13T10:35:00Z",
      "payload_json": {
        "heart_rate": {
          "raw_count": 31,
          "window_seconds": 15,
          "calculated_bpm": 124,
          "entry_method": "stepper"
        },
        "respiratory_rate": {
          "raw_count": 16,
          "window_seconds": 30,
          "calculated_per_min": 32,
          "entry_method": "stepper"
        },
        "calculation_display": {
          "heart_rate": "31 beats in 15 seconds = 124 BPM",
          "respiratory_rate": "16 breaths in 30 seconds = 32/min"
        },
        "bp": "Carotid",
        "avpu": "Pain",
        "spo2": 91
      }
    }
  ]
}
```

`VITALS_RECORDED` from the prototype may carry `bp_estimate_age_min`: the pulse felt by hand was not checked this time, and the value sent was felt that many minutes earlier. The server stores it with the payload and does not read it; other phones use it to date the finding. An older build carries the value on without the key, so it reads as felt at that check. `avpu_age_min` says the same for an AVPU that was not checked this time: since V2.99.144 (owner 2027-01-01) a phone that receives it keeps a newer AVPU on screen, found there or by a third phone, as it already did with the pulse, and also when the other phone really checked it but earlier (an older build sends no age, so its AVPU reads as just checked). And `unsent_before` (`{avpu|bp_estimate: {value, age_min}}`) is what the sweep or a quick registration on that phone had found before this check replaced it (V2.99.141); after a full registration, which sends its vitals, it repeats them. The server stores both and does not read them; the PC and the medical Chamal use them for the synced clinical alert.

`entry_method` is `stepper` for manual count controls, or `clinical_override` for explicit no-breathing respiratory-rate decisions.

## Processing semantics

The endpoint is batch-based, but the batch is **not one database transaction**.

The server processes each event with an independent savepoint / transaction unit:

```text
for event in events:
    validate envelope
    if duplicate: return duplicate
    if clinically incomplete but parseable: accept + flag
    if malformed/unparseable: quarantine + reject this event only
    continue processing next event
```

## Response

```json
{
  "accepted": [
    {
      "local_event_id": "local-evt-001",
      "server_event_id": "uuid",
      "server_cursor": 1843
    }
  ],
  "duplicates": [
    {
      "local_event_id": "already-sent-001",
      "server_event_id": "uuid",
      "server_cursor": 1838
    }
  ],
  "rejected": [
    {
      "local_event_id": "poison-evt-009",
      "terminal": true,
      "error_code": "MALFORMED_EVENT_ENVELOPE",
      "message": "Event could not be parsed into a valid envelope. Stored in sync_ingestion_errors. Do not retry unchanged."
    }
  ],
  "high_risk_flags": [
    {
      "local_event_id": "local-med-002",
      "severity": "critical",
      "code": "PEDIATRIC_MEDICATION_MISSING_WEIGHT",
      "message": "Medication saved but flagged for immediate review."
    }
  ],
  "field_conflicts": [
    {
      "local_event_id": "local-triage-004",
      "field": "current_triage",
      "won": false,
      "winning_role": "physician",
      "losing_role": "medic",
      "message": "Role-authority override on current_triage: physician edit (red) overrides medic edit (yellow)"
    }
  ],
  "next_pull_cursor": 1843,
  "redirected_to": null
}
```

`redirected_to` (sync-log v11, `database/067`): when the pushed `incident_id` was merged into another incident (closed with `metadata.merged_into`), the events are stored in that incident instead (following up to 5 merges) and `redirected_to` is its id; the client then switches to it. A patient created by such a late push whose temporary id the target already uses is created under the same renamed id rule as `merge_incident()`.

Clinical events should almost never be rejected. Bad-but-important clinical data is accepted and flagged.
Only malformed/unparseable envelopes are rejected and quarantined.

`field_conflicts` (F3, `docs/CONFLICT_RESOLUTION_DECISION.md`) reports whenever an event in this push batch was involved in a role-authority conflict resolution on `PATIENT_TRIAGE_UPDATED`/`PATIENT_STATUS_UPDATED` — read back from `conflict_log` by `sync-log` itself, not computed client-side. `won:false` means this device's own edit lost the tie-break; the field's projected value in `patients` reflects the winning edit either way. A parallel command-tier read (`conflict_log` where `conflict_type='PATIENT_FIELD_CONFLICT_DETECTED'`, RLS-gated the same as `sync_ingestion_errors`) covers every conflict for the incident, not just ones this device happened to push.

## Physician Clinical Death Confirmation Event

`PATIENT_DEATH_CONFIRMED` (`database/024`-`026`) is a real, physician-only event type — deliberately distinct from any legal/official death certification, which stays out of this repo's scope. Only submittable by `physician`; enforced at two layers, not just the Edge Function's `ROLE_ALLOWED_EVENT_TYPES`: `events_insert_by_role` itself carries a type-specific carve-out (`type <> 'PATIENT_DEATH_CONFIRMED' or actor_role = 'physician'`), needed because `project_patient_state()` runs `SECURITY DEFINER` and would otherwise let its own insert into the `death_confirmations` audit table bypass that table's RLS.

```json
{
  "type": "PATIENT_DEATH_CONFIRMED",
  "patient_id": "<uuid>",
  "local_timestamp": "2026-08-24T20:28:00.000Z",
  "payload_json": { "notes": "visual exam, no pulse/breath" }
}
```

Server-side, on acceptance: `patients.physician_death_confirmed_at`/`physician_death_confirmed_by` are set (idempotent via `coalesce()` — the first physician's confirmation wins if two somehow race), guarded to patients already field-tagged `current_status='deceased'` (a confirmation for any other patient is a silent no-op on `patients`, though the event itself is still logged); a row is written to `death_confirmations` (`incident_id`, `patient_id`, `event_id`, `actor_id`, `notes`, `confirmed_at`) unconditionally, as the durable audit record. Neither write touches `current_triage`/`current_status` — those are already `'black'`/`'deceased'` from the medic's earlier `PATIENT_TRIAGED_EXPECTANT` event; this is a second, later fact layered on top, not a replacement.

## Pediatric High-Risk Medication Event

For patients under age 8, adult-range medication doses must not be blocked in the field UI. The client requires an explicit double confirmation and appends override metadata to the local outbox.

```json
{
  "type": "MEDICATION_ADMINISTERED",
  "patient_id": "30000000-0000-0000-0000-000000000099",
  "payload_json": {
    "medication": "Fentanyl",
    "dosage": "100 mcg",
    "route": "BUCCAL",
    "estimated_weight_kg": 22,
    "weight_estimate_kg": 22,
    "is_pediatric_override": true,
    "high_risk_override": {
      "required": true,
      "confirmed_twice": true,
      "reason": "Emergency administration due to severe trauma; weight estimated via age group."
    }
  }
}
```

Backend projection:

- missing or false `confirmed_twice` creates a critical `HIGH_RISK_CLINICAL_VIOLATION` watchdog alert
- confirmed high-risk overrides create a warning `HIGH_RISK_PEDIATRIC_MEDICATION_OVERRIDE` alert for commander awareness and AAR review
- the clinical event remains immutable either way
- a pediatric patient's (`patients.is_pediatric`) medication with no weight raises a critical `PEDIATRIC_MEDICATION_MISSING_WEIGHT` alert. The phone sends the weight as both `estimated_weight_kg` and `weight_estimate_kg`, and the check accepts either name (`database/093`, V2.99.84; before it read only `weight_estimate_kg`, which the phone never sent)

`patients.is_pediatric` / `pediatric_age_years` are set by `project_patient_age()` (`database/093`) from the create event (`PATIENT_CREATED` / `QUICK_PATIENT_CREATED`) payload: `patient_age_group` (`pediatric` / `adult`), `patient_age_band` (`infant` / `child` / `adult` / `elderly`) and `patient_age` (years or null), which the full patient form sends since V2.99.84. Pediatric means `patient_age_group = 'pediatric'` or an age under 8; a create event without `patient_age_group` (sweep markers, a life-saving action, a first-responder report, older phones) leaves the row as it is. Before `093` nothing set the column, so every other phone and command showed a child as an adult. Other phones read the flag back into the patient's age group (`remotePatientRecord`, and later updates in `applyProjectedPatientState`). **Applied live 2026-12-11 (`database/103`, WP-48):** `PATIENT_AGE_RECORDED` (payload `patient_age_group`, `patient_age_band`, `patient_age`, `source:'mstart_sweep'`), sent by the sweep's age buttons, sets the same columns through its own trigger (`project_patient_age_recorded`): only from a clinical role (medic, pc, paramedic, physician, admin), only for a patient of the event's incident, and only when recorded no earlier than the age already applied (`patients.age_recorded_at`), so a late stale age cannot undo a correction. `get_rescue_patient_board()` judges a red child's breathing with the child band (below 15 or above 45) from `is_pediatric`, and reads a quick range button (`rr_range`) as the phone does.

## Binary Trap Status Event

The client no longer asks for partial/full/no-access during initial capture. Extraction state is recorded after vitals/triage as a binary rescue tasking event.

```json
{
  "type": "PATIENT_ACCESS_UPDATED",
  "patient_id": "30000000-0000-0000-0000-000000000099",
  "payload_json": {
    "trap_status": "trapped",
    "access_status": "trapped"
  }
}
```

Allowed client values:

- `trapped`
- `not_trapped`

Backend compatibility maps `not_trapped` to legacy `access_status = free`; legacy `partial` remains read-compatible but should not be emitted by new clients.

## Medical Handover Event (MIST / ATMIST)

When a medic completes `מסירת מצב רפואי לפינוי`, the client writes a local handover event before attempting network delivery.

**Implemented, both paths.** `handover_method:'mist_logged_local'` (`handoverPatient()`) is the primary offline-first path: no token fields, no external verification, MIST is read/spoken aloud to the receiving crew. `handover_method:'secure_qr_token'` (`generateQrHandover()`) is the secure-link path this section describes below: the client generates a random secret and its SHA-256 hash entirely offline (no live call needed to "issue" a token - the hash rides through the normal sync-log push like any other event field), then shows a link, `handover.html#h=<token_hash>&s=<secret>` (V2.99.125), for the receiving unit; what follows the `#` never reaches the page's server. A separate, anon-callable Edge Function, `supabase/functions/handover-consume`, is the "backend endpoint" a receiving unit consumes the token through: it looks the row up by `token_hash` (unique), recomputes `SHA-256(secret)` and compares, checks `expires_at`/`consumed_at`, and answers in JSON - no Supabase account needed on the receiving side. **Since V2.99.125 (function v6, deployed 2026-12-30; not yet clicked through between two real phones):** `GET` / `HEAD` consume nothing and redirect (303) to `handover.html`, so older links and link previews are safe; the crew taps "קיבלתי את הפצוע" and the page sends `POST {h, s}`. Answers: 200 `consumed` (visual id, triage, destination, MIST), 404 `not_found` (not synced yet, can retry), 410 `already_consumed` / `expired`, 400 / 403 `invalid`, 500 `error` (a failed read or write leaves the link usable). One conditional `UPDATE ... WHERE consumed_at IS NULL` decides, after the casualty was read, so of two crews only one gets the casualty. Limits: if the answer is lost after the update, a retry says "already consumed", and a page refresh loses the details, so the MIST is also spoken; the sending phone marks the casualty handed over when the link is made, not when it is confirmed. One deliberate scope cut: the QR is rendered as a copyable/shareable link, not a scannable QR-code image - no QR-encoding library was added (`docs/DEVELOPMENT.md`'s no-new-dependency rule), and a real QR pointed at the same URL would behave identically once scanned. `token_signature` is HMAC-SHA256 over `token_hash` using the (intentionally public, `docs/THREAT_MODEL.md` T7) Supabase anon key as key material - defense-in-depth, not the actual security boundary, which is proof of possession of the random secret itself.

The UI may explain this as `מסירת מצב רפואי לפינוי` / MIST: mechanism, injuries, signs, and treatment. `mist_summary` also carries the injury time (`injury_time`, `injury_time_estimated`, and since V2.99.96 `injury_time_source`: `entered`, `incident_open`, `event_time`, since V2.99.105 `site_open` (signed out, no incident time: the site's opening, a lower limit), or since V2.99.101 `unknown` with `injury_time` null: no alert, opening or record time). The receiving page (`handover.html` since V2.99.125; before it `handover-consume` itself, live v5 from 2026-12-12 to 2026-12-30; overwritten by an older v4 on 2026-12-10, v5 redeployed 2026-12-12) shows it as "שעת פציעה: HH:MM", with "(משוערת)" for an estimate, and as "לא ידועה (נרשם HH:MM)" when the only time is the registration (`event_time`), and (`handover-consume` v5, deployed 2026-12-12) as "לא ידועה (המוקד נפתח HH:MM, לפחות מאז)" for `site_open`. With `injury_time` null `handover.html` shows "לא ידועה" (v5 showed no line). The receiving unit may scan a secure QR link, but the QR must contain a temporary encrypted token/signature, not embedded clinical files.

Example payload:

```json
{
  "device_id": "device-cohen",
  "incident_id": "10000000-0000-0000-0000-000000000001",
  "events": [
    {
      "local_event_id": "evt-mstart-mist-8812",
      "type": "PATIENT_HANDED_OVER",
      "patient_id": "30000000-0000-0000-0000-000000000099",
      "local_timestamp": "2026-05-19T21:30:15.123Z",
      "payload_json": {
        "handover_method": "secure_qr_token",
        "destination_facility": "Tel Hashomer (Sheba)",
        "receiving_unit_transport": "HELO_CHOPPER_12",
        "token_hash": "sha256:server-side-token-hash",
        "token_signature": "ed25519-or-hmac-signature",
        "encrypted_link": "https://handover.example/t/opaque-token",
        "token_expires_at": "2026-05-19T21:45:15.123Z",
        "mist_summary": {
          "mechanism": "Blast injury, structure collapse",
          "injuries": "Amputation right lower limb, blast lung",
          "signs": "HR 128, RR 26, AVPU=V",
          "treatment": "TQ x1 right thigh at 21:02, Morphine 10mg IV at 21:10",
          "injury_time": "2026-05-19T20:55:00.000Z",
          "injury_time_estimated": false,
          "injury_time_source": "entered"
        },
        "active_tourniquets_at_handover": 1,
        "device_telemetry": {
          "battery_percent": 34,
          "power_mode": "normal"
        }
      }
    }
  ]
}
```

Server projection rules:

- update `patients.current_status = 'handed_over'` — this is the final custody state; distinct from `'evacuating'`, which is a separate, earlier status set by `PATIENT_STATUS_UPDATED` when the rescuers move a patient from the extraction site to the site's evacuation point (נאפ״ל) or straight to an ambulance (WP-32), not yet formally handed to MDA (still under the platoon commander's supervision). A completed handover must not leave a patient looking identical to one still waiting at the collection point.
- set `patients.needs_full_assessment = false`
- set `patients.handed_over_at` and `patients.handed_over_to`
- resolve active vitals, reassessment, tourniquet, and missing-full-assessment watchdog alerts for that patient
- tag resolved alerts with `resolved_by_event_id`
- store token metadata in `patient_handover_tokens` when `token_hash` and `token_signature` are supplied
- skip the `current_status`/`handed_over_at`/`handed_over_to` update entirely if the patient is already in a terminal status (`deceased`, `handed_over`, `closed`, `self_evacuated`) — prevents a duplicate/replayed handover packet from silently reopening or overwriting a closed patient record. Watchdog-alert resolution and token-metadata storage are unconditional and idempotent regardless (resolving an already-resolved alert or inserting a token that already exists is a no-op, not an error)

Idempotency remains `device_id + local_event_id`. If a weak network resends the handover packet, the duplicate must not re-run treatment/status side effects.

## Black / Expectant Fast Exit Event

When a medic confirms Black triage, the client should skip remaining assessment, treatment, and medical handover forms and write a lightweight terminal event.

Canonical event type: `PATIENT_TRIAGED_EXPECTANT`.

```json
{
  "local_event_id": "evt-black-bypass-9912",
  "type": "PATIENT_TRIAGED_EXPECTANT",
  "patient_id": "30000000-0000-0000-0000-000000000099",
  "local_timestamp": "2026-05-19T21:44:00Z",
  "payload_json": {
    "current_triage": "black",
    "current_status": "deceased",
    "needs_full_assessment": false,
    "reason": "No spontaneous breathing after airway opening",
    "bypass_flow": true
  }
}
```

Server projection rules:

- set `patients.current_triage = 'black'`
- set `patients.current_status = 'deceased'`
- set `patients.needs_full_assessment = false`
- bypass normal vitals/intervention/medical handover completion requirements

## Patient Lifecycle Status Pipeline

`patients.current_status` is a projected operational custody state, not a manual form field.

| Status | Production meaning / trigger |
| --- | --- |
| `identified` | Point of impact. Quick Patient created or tag assigned, but no care started yet. |
| `stabilizing` | Care is ongoing at the treatment site, such as tourniquet, medication, or airway management. |
| `observing` | Care milestone completed; patient waits for extraction or reassessment. |
| `extricating` | Casualty is being physically moved through the structure or ruins. |
| `evacuating` | Moved by the rescuers from the extraction site to the site's evacuation point (נאפ״ל, נקודת איסוף פלוגתית, where the PC truck stands), waiting for an MDA ambulance, still under the platoon commander's supervision - not yet formally handed to MDA. The stored payload keeps `destination: 'company_collection_point'` (renamed in the UI only, V2.99.62), or `'ambulance'` when sent straight to one (WP-32). Set via `PATIENT_STATUS_UPDATED` (`payload_json.status = 'evacuating'`), an optional intermediate step before `handed_over`. |
| `handed_over` | Transferred to MDA / evacuation force through `מסירת מצב רפואי לפינוי` (MIST) or secure QR. Final custody state. |
| `deceased` | Black triage fast-path or casualty expired during care. |

The projection is event-driven (`project_patient_state()` in the schema - the single trigger function responsible for every `patients` column write from an event, after a 2026-08 fix consolidated two independent triggers that had raced on this exact projection):

- `PATIENT_TRIAGED_EXPECTANT` or payload `current_triage = black` -> `deceased`
- `TOURNIQUET_APPLIED`, `MEDICATION_ADMINISTERED`, `AIRWAY_MANAGED` -> `stabilizing`
- `VITALS_RECORDED` from stabilizing -> `observing`
- `PATIENT_STATUS_UPDATED` with payload `status` -> that status (e.g. `evacuating` for the step to the evacuation point (נאפ״ל) or an ambulance)
- `PATIENT_HANDED_OVER` -> `handed_over`

One deliberate exception to "single trigger function": `project_evacuation_tracking()` (`database/044`, V2.99.33) writes only `patients.evacuation_destination`, `mda_classification` and `evacuation_updated_at` (plus `version`/`updated_at`), from `PATIENT_HANDED_OVER` and `PATIENT_EVACUATION_UPDATED`, and inserts `external_reports` rows from `EXTERNAL_REPORT_CREATED`. It never touches triage, status or any column `project_patient_state()` owns, so the race that consolidation fixed cannot recur. It was kept separate so the triage-authority logic in `project_patient_state()` (021/041) did not have to be redefined to add three columns.

`PATIENT_HANDED_OVER` / `PATIENT_EVACUATION_UPDATED` evacuation fields (both optional, either may be sent alone):
- `destination_facility`: free text (hospital / receiving facility). Clients before V2.99.33 sent the placeholder `'pending'`; the projection ignores it.
- `mda_classification`: Magen David Adom's own scale, one of `minor` (קל), `anxiety` (נפגע חרדה), `moderate` (בינוני), `serious` (קשה), `critical` (אנוש), `deceased` (נקבע מותו). Recorded beside `current_triage`, never replacing it. Unknown values are ignored, not rejected.
- The newest `local_timestamp` wins, so an older offline update that syncs late cannot overwrite a newer one.

`EXTERNAL_REPORT_CREATED` payload: `source` (`mda`/`united_hatzalah`/`yedidim`/`police`/`idf`/`civilian`/`other`; anything else becomes `other`), `reported_red`/`reported_yellow`/`reported_green`/`reported_black`, `evacuation_destination`, `notes`, `external_reference` (the client's local report id, used to de-duplicate on pull), and optional `linked_patient_id` (kept in the payload rather than `events.patient_id` so a report about a patient that never synced cannot fail the events FK). Idempotent by `external_reports.source_event_id`.

`EXTERNAL_REPORT_LINKED` (`database/069`, V2.99.53, WP-16 PR B) links an existing report to a patient later, from the report card ("שייך לפצוע"; pc / cc / chamal / physician / admin). The event's `patient_id` is the patient; payload `external_report_id` (the server row id, when the phone has it) and `external_reference` (the creating phone's report id, used when the server id is not known yet), optional `action: 'unlink'`. Projected into `external_patient_links` (`match_reason.method` `manual_link`) only for those roles and only when the report and the patient are both in the event's incident; anything else is kept in the events log and ignored. A link never changes triage, status, destination or MDA classification; MDA's classification for the patient, when chosen in the same sheet, is sent as its own `PATIENT_EVACUATION_UPDATED`. Clients read the links embedded in the `external_reports` read (`external_patient_links(patient_id)`); direct writes to both tables are refused. Before `database/115` (below, live 2026-12-27), a link recorded offline before an unlink but synced after it re-created the link.

`database/115` (WP-37, applied live 2026-12-27): when a link and an unlink of the same report and patient arrive out of order, the newest by phone time wins (never counted later than its arrival). The older one stays in the event log, changes nothing, and gets a low `conflict_log` row `EXTERNAL_REPORT_LINK_OUT_OF_DATE` naming the newer event.

Stored report, `evac_point` (`database/114`, WP-32, applied live 2026-12-27): `arrived`, `left_with_time`, `median_minutes`, `longest_minutes`, `over_30_minutes` (handed over after more than 30 minutes, or still waiting past 30 at the close), `waiting_at_close`, `longest_waiting_at_close_minutes`, `left_time_unknown`, `black_arrived` (counted, never timed), `ambulance_arrived` (`patients.transit_destination` is an ambulance, and the arrival was marked or the handover completed there; in none of the other numbers). The rescue part's `at_evac_point_at_close` leaves them out too. From `evac_point_arrived_at` to `handed_over_at`. Not sent to rpc / rcc (`105` passes a fixed list of keys). Older versions have no such part and the screen says so.

Stored report, `timeline` (`database/119`, applied live 2026-12-30), minutes from the incident's opening, one decimal, may be negative (another phone's clock, or a real event before the opening): `basis` (`minutes_from_opening`), `rows[]` with `visual_id`, `registered_min`, `registered_source` (`phone` / `server`), `first_vitals_min`, `evac_arrived_min`, `evac_place` (`evac_point` / `ambulance`), `handed_over_min`, `tourniquets[]` (`applied_min`, `end_min`, `end`: `released` / `handover` / `close` / `unknown`, `minutes`); and `tourniquet_times` (`total`, `with_time`, `longest_minutes`, `over_120_minutes`, `still_on_at_close`, `without_minutes`). The key is missing in versions stored before 119, and `null` when that part failed (the rest of the report is still stored). Logistics may read it, like the rest of the report (owner 2026-12-30); not sent to rpc / rcc.

`SITE_PRE_EVACUATION_REPORTED` (`database/049`/`050`, V2.99.36): casualties evacuated before the medical force arrived. Not patient-scoped (`patient_id` null). Payload: `groups` (array, at most 50) of `{count` (1-9999), `condition` (`light`/`moderate`/`severe`), `evacuated_by` (`mda`/`united_hatzalah`/`yedidim`/`fire`/`police`/`idf`/`civilian`/`self`/`other`; anything else becomes `other`), `destination` (free text, may be null)`}`, and `note`. Invalid rows are dropped, never raised. Each event carries the whole report and replaces the previous one. sync-log accepts it from medic/paramedic/physician/pc/cc/admin; `project_pre_evacuation()`, a separate trigger like 044's, decides what it does, reading the role from `profiles` by `actor_id` (not `events.actor_role`, which the client row supplies):
- no report for the incident yet: any of those roles creates `incident_pre_evacuations` (one row per incident). `insert ... on conflict do nothing` makes the first sync win when two medics sync at once.
- report exists: pc/cc/admin replace it, newest `local_timestamp` wins.
- anyone else: the event stays in the log, the report is unchanged, and a `conflict_log` row with `conflict_type = 'PRE_EVACUATION_REPORT_LOCKED'` (payload: rejected role/name, owner, the rejected groups) is written for command review.
`incident_pre_evacuations` is readable by anyone who can access the incident (`app.can_access_incident`) and has no write policy.

Medical reinforcement and death-certification requests (`database/051`/`052`, V2.99.38, WP-5). Not patient-scoped (`patient_id` null); linked casualties travel in the payload. Projected by `project_medical_resource_request()` into `medical_resource_requests`:
- `MEDICAL_REINFORCEMENT_REQUESTED` / `DOCTOR_DEATH_CERTIFICATION_REQUESTED` payload: `id` (the device's local request id; with the device id it is the idempotency key), `resourceType` (`one_medic`/`two_medics`/`paramedic`/`doctor_treatment`/`doctor_death_cert`/`urgent_evac`/`routine_evac`/`evac_coordination`/`cat_tourniquets`/`hemostatic_gauze`/`airway_equipment`/`iv_fluids`/`hypothermia_blankets`/`medical_equipment`; anything else creates no row; the death-certification event always means `doctor_death_cert`), `urgency` (`immediate`/`high`/`routine`, default `high`), `reasonCodes` (lowercase codes, at most 12), `linkedPatientIds` (uuids, at most 20), `siteId`, `targetLocation`, `freeText`, `quantity`, `autoGenerated`. Created by medic/paramedic/pc/cc/chamal/physician/admin.
- `MEDICAL_REINFORCEMENT_STATUS_UPDATED` payload: `request_id` (local id), `server_request_id` (the row's uuid once the device has pulled it; matched first, so any device can update a request), `status` (`pending`/`acknowledged`/`assigned`/`en_route`/`arrived`/`denied`/`cancelled`/`resolved`/`fulfilled`/`closed`) and/or `urgency`. Applied for pc/cc/chamal/physician/admin; the original requester may only cancel or change urgency. Newest `local_timestamp` wins. A refused update stays in the event log and changes nothing.
- `PATIENT_DEATH_CONFIRMED` (physician/admin) resolves the open death-certification requests linked to that patient.
Alert acknowledgment (`database/054`, V2.99.40, WP-4, decision D4). `WATCHDOG_ACKNOWLEDGED` is sent patient-scoped when someone presses "בטיפול" (payload: `patient_id`, informational `alert_kind`). `project_alert_acknowledgment()` sets `patients.alert_acknowledged_at` / `_by` / `_by_name` / `_by_role` (newest `local_timestamp` wins) and marks that patient's open, unacknowledged `watchdog_alerts` rows acknowledged. `WATCHDOG_ALERT` with `payload_json.reason = 'reescalated'` (sent when the patient gets worse after an acknowledgment: red/black triage, critical vitals, a counted breathing rate of 0 on a living casualty (cause `apnoea`, WP-48)) clears the patient's four columns when the acknowledgment is not newer; `watchdog_alerts.acknowledged_at` is kept as history. Any role may acknowledge; the name and role come from `profiles`.

Tourniquet alert delays (V2.99.70, repo owner 2026-10-26, no schema change). "Remind me later" on a tourniquet time alert is sent as `WATCHDOG_ALERT`, patient-scoped, with `payload_json.reason = 'tourniquet_snoozed'` and `level` (`notice` / `warn` / `decision` / `critical`), `tourniquet_id` (the sending phone's id), `limb`, `minutes_on_limb`, `snooze_minutes`, `snoozed_until`, `used`, `max`, `escalated` (true on the last allowed delay at that level) and `by_name`. Opening the patient after a delay sends `reason = 'tourniquet_alert_opened'` with `level`. Neither changes server state: `project_alert_acknowledgment()` acts only on `reason = 'reescalated'`. Command phones read them from `events` (`pullTourniquetSnoozes`, RLS decides who sees them). The server watchdog (`database/079`) adds `TOURNIQUET_TIME_DECISION` (100 minutes, severity `warning`) between `TOURNIQUET_TIME_WARNING` and `TOURNIQUET_TIME_CRITICAL`.

Converting a tourniquet to direct pressure (V2.99.70, owner 2026-10-27; server checks `database/100`) is sent as `TOURNIQUET_RELEASED` with `payload_json.reason = 'converted_direct_pressure'`, `limb`, `tourniquet_id` and `minutes_on_limb`. The reason stays in the event log. Since `database/100` + `101` (both applied live 2026-11-29) the server also checks releases. Every release: the sender must be medic, pc, paramedic, physician or admin. A release that names its tourniquet (below) is also judged per row: a conversion must be within the role's limit from application (medic / pc 120 min, paramedic, physician and admin 6 h) and is never allowed while the time is unknown (`time_source = 'unknown'`); `reason = 'entry_cancelled'` must come within 10 minutes of the tourniquet being recorded, by the cancelling phone's `local_timestamp` against the recording event's; a `local_timestamp` more than 5 minutes before the time it is compared with (application, or recording for a cancel) is refused as `TOURNIQUET_CLOCK_BEHIND` (`101`, owner 2026-11-29). A release without a name is not judged on time (`101`): phones from before V2.99.115 send one by-limb release when the last tourniquet on that limb goes, standing for several actions made at different times, so it releases every active row on that limb as before `100`. A release past a limit is still accepted into the event log (`sync-log` returns it as accepted, never as a rejection) but does not release the row: the tourniquet stays active and alarming, and a critical `watchdog_alerts` row `TOURNIQUET_RELEASE_REFUSED` (`payload_json`: `event_id`, `tourniquet_id`, `limb`, `refusal` = `TOURNIQUET_RELEASE_ROLE` / `TOURNIQUET_CONVERSION_PAST_LIMIT` / `TOURNIQUET_TIME_UNKNOWN` / `TOURNIQUET_CANCEL_WINDOW_PASSED` / `TOURNIQUET_CLOCK_BEHIND`) comes back to the sender in `high_risk_flags` (not to rpc / rcc, who cannot read `watchdog_alerts`); since V2.99.115 phones list it from `watchdog_alerts` (`SERVER_TOURNIQUET_RELEASE_REFUSED`) and the sender's tourniquet goes back to active; a later allowed release of that tourniquet, or the handover, resolves it. `TOURNIQUET_REASSESSMENT`, `TOURNIQUET_CONTEXT_UPDATED`, `TOURNIQUET_RELEASED` and `TOURNIQUET_LIMB_RECORDED` act on one row when the payload names it (`tourniquet_row_id`, or `tourniquet_applied_local_event_id` + `tourniquet_applied_device_id` of its `TOURNIQUET_APPLIED`); without a name the first three keep the old rule, every active row on that limb, and `TOURNIQUET_LIMB_RECORDED` keeps its `previous_limb` + `application_time` single-row match. A name by event id needs both fields: without `tourniquet_applied_device_id` any phone's `TOURNIQUET_APPLIED` with that `local_event_id` on the patient matches. A name that matches no row, or a malformed `tourniquet_row_id`, acts on nothing. Since V2.99.115 (WP-46) the client names every tourniquet it can: the event id for its own, `tourniquet_row_id` (plus the event id when known) for one read from the server; one recorded before the phone kept the id stays by limb. The phone's own limits match the server's, the 10-minute cancel window included (`tourniquetCancelAllowed`). Since V2.99.115 (WP-46) the release also carries `tq_key` (`tq:<device>:<local_event_id>` of its `TOURNIQUET_APPLIED`, or `row:<id>` when the phone knows only the server row), `limb_others` and, for a conversion only, `ask_bleeding: true`, and every `TOURNIQUET_REASSESSMENT` carries `tq_key` and `checks_seen` (the `<device>:<local_event_id>` keys of the checks that phone was showing, or `ev:<event id>`). The answer to "is the bleeding controlled?" after a conversion is a `NOTE_ADDED` with `kind: 'bleeding_check'`, `bleeding_status` (`effective` / `bleeding_continues`), `limb`, `after_conversion` (the `<device>:<local_event_id>` keys of the `TOURNIQUET_RELEASED` events it answers for) and `checks_seen`. The server stores these fields and does not act on them.

Tourniquet time entered from the body (V2.99.72, owner 2026-11-08, `database/080`-`081`). `TOURNIQUET_APPLIED` carries `payload_json.time_source`: `phone` (placed now, the phone's time), `entered` (the time typed in the New Patient form, with `time_code` and `time_entered_at`) or `unknown` (already on the patient, no time; `application_time` is then the registration time). `TOURNIQUET_TIME_RECORDED` (patient-scoped, every clinical role and admin) enters or corrects the time later: `limb`, `application_time`, `previous_application_time` (what the server row has; null when unknown on this phone), `time_code`, `time_entered_at`, `previous_time_source`. `app.project_tourniquet_time()` stores `tourniquets.time_source` / `time_entered_at` / `time_entered_by` and `time_alert_baseline` (the level reached when the time was entered), moves the row's `applied_at` (the row with `previous_application_time`, else the only active one on that limb; not applied if the time is more than 5 minutes after its entry or would clash with another row) and resolves its open tourniquet time alerts. The watchdog raises a level only above `time_alert_baseline`, and its dedupe key carries the start time (`tq-time:<id>:<level>:<epoch>`). Phones read `time_source` / `time_entered_at` in a separate query (`SERVER_TOURNIQUET_TIME_COLUMNS`).

Tourniquet follow-ups (`database/056`-`058`, V2.99.42, WP-2b). `TOURNIQUET_LIMB_RECORDED` (patient-scoped; payload `limb`, `previous_limb` default `unknown`, `application_time`, `tourniquet_id`) moves the matching active `tourniquets` row to the new limb (the named row when the payload carries `tourniquet_row_id` or `tourniquet_applied_local_event_id`, since `database/100`). `TOURNIQUET_REASSESSMENT` may carry `tourniquet_status` `effective` or `bleeding_continues` (allowed by `tourniquets_tourniquet_status_check` since 058) and `next_reassessment_interval_minutes` (clamped 10-120). `PATIENT_HANDED_OVER` sets the patient's active tourniquet rows `is_active = false` without marking them released.

`medical_resource_requests` is readable (decision D3) by pc/cc/chamal/physician/admin with access to the incident, and by whoever made the request; it has no write policy.

Every branch above except the black-triage fast path refuses to run once a patient is already in a terminal status (`deceased`, `handed_over`, `closed`, `self_evacuated`) - a stray or replayed event cannot reopen or overwrite a closed patient record. Exception (`database/041`): a winning red / yellow / green `PATIENT_TRIAGE_UPDATED` over a black restores the status from before it; after a physician's confirmation only from a physician or admin (`database/047`). An undo in the app sends `black_reversed: true` and `reason` (`signs_of_life` / `wrong_patient` / `medic_sweep_cancel`; V2.99.121 phones may also send `reassessed`).

---

# 3. GET /sync/log

Primary pull endpoint.

```http
GET /sync/log?incident_id=<uuid>&since_cursor=<bigint>&limit=500
```

Rules:
- `since_cursor` maps to `events.sync_cursor`.
- Results are ordered by `sync_cursor ASC`.
- Default limit: 500.
- Maximum limit: 2000.
- Client repeats until `has_more = false`.

## Response

```json
{
  "events": [
    {
      "server_cursor": 1844,
      "server_event_id": "uuid",
      "device_id": "device-pc",
      "local_event_id": "pc-local-006",
      "type": "PATIENT_TRIAGE_UPDATED",
      "patient_id": "patient_uuid",
      "local_timestamp": "2026-05-13T10:36:00Z",
      "server_timestamp": "2026-05-13T10:36:03Z",
      "payload_json": {"triage": "red"}
    }
  ],
  "next_cursor": 1844,
  "has_more": false
}
```

## Client cursor behavior

The web client persists `since_cursor` per-incident in `localStorage` (`c5_sync_cursor_<incidentId>`), not globally — `sync_cursor` is a single shared sequence across all incidents server-side, but each incident's "how far this device has pulled" is tracked separately. A successful push also advances the stored cursor from the response's `next_pull_cursor`, so a device doesn't immediately re-pull events it just pushed itself. Pull runs on a 45s interval plus opportunistically right after a successful push, paginating via `has_more`/`next_cursor` until exhausted. Events whose `device_id` matches the pulling device are filtered out of the client's pulled-event feed (they're already represented locally via the outbox) — this is a client-side display choice, not a server-side filter.

---

# 4. Immediate Sync Triggers

The app attempts immediate `/sync/log` after:

- draft incident created
- new patient / quick patient created
- body-map injury zones updated
- vitals recorded
- treatment recorded
- tourniquet applied / reassessed / released
- triage updated
- handover
- supply request
- building unstable
- Dead Man's Switch alert
- site clear
- command context note

Fallback sync runs every 60–90 seconds with exponential retry:

```text
5s → 15s → 30s → 60s → 90s max
```

---

# 5. Command Dashboard APIs

These are not mobile operational APIs. They are service-role backed read models for חוג״ד / מ״פ רפואה / Medical Chamal / Log-O dashboards.

```http
GET /command/incidents/:incidentId/dashboard-state
GET /command/incidents/:incidentId/heatmap
GET /command/incidents/:incidentId/inventory
GET /command/incidents/:incidentId/watchdog-alerts
GET /command/incidents/:incidentId/watchdog-alerts?severity=critical
GET /command/incidents/:incidentId/conflict-log
GET /command/incidents/:incidentId/aar/live-timeline
```

Dashboard aggregation should use precomputed current-state tables/materialized views, not repeated heavy joins over raw events.

Command alert slicers should read severity-aware alert views. `critical` alerts are shown separately from routine reminders so medics and חוג״דים are not overwhelmed by low-priority operational debt.

---

# 6. Command Actions

Command actions may be implemented as events through `/sync/log` or as thin server-side wrappers that append events.

```http
POST /command/incidents/:incidentId/confirm-draft   (superseded by D10: no drafts)
POST /command/incidents/:incidentId/merge-draft     (superseded by D8/D10: merge_incident(), database/067)
POST /command/incidents/:incidentId/reject-draft    (superseded by D10: no drafts)
POST /command/sectors/:sectorId/site-clear
POST /command/sectors/:sectorId/building-status
POST /command/incidents/:incidentId/aar/context-note
POST /command/incidents/:incidentId/aar/voice-memo
```

**Partly implemented**: `confirm-draft` and `reject-draft` exist as `confirm_draft()`/`reject_draft()` RPCs (`database/038_incident_lifecycle_rpcs.sql`) - see "Incident Lifecycle API" below. `merge-draft` is not built yet.

---

# 7. AAR API

The AAR is continuously built during the incident.

```http
GET  /command/incidents/:incidentId/aar/live-timeline
POST /command/incidents/:incidentId/aar/context-note
POST /command/incidents/:incidentId/aar/voice-memo
POST /command/incidents/:incidentId/aar/generate-final
GET  /command/incidents/:incidentId/aar
POST /command/incidents/:incidentId/aar/unlock
```

Behavior:
1. Rolling timeline is updated throughout the incident.
2. Commanders may attach context notes or voice memo metadata during the incident.
3. `generate-final` produces the exportable report after unlock conditions are satisfied.
4. `unlock` marks the report available for PDF/export.

---

# 8. Internal Worker APIs

Realtime outbox processing is internal-only. It has no client-facing route. Only backend worker/service-role code may read and mark `realtime_outbox` entries as processed. (No such worker was ever built: since `database/070`, WP-15, nothing writes the outbox and the table, with its rows, is in the `archive` schema.)


---

# 9. v1.1 Alignment Notes

## Atomic Individual Event Processing

`POST /sync/log` must not wrap the entire batch in a single all-or-nothing database transaction.

Required server behavior:

```text
for each event:
  begin independent savepoint/transaction unit
  if valid or clinically incomplete:
    insert event
    run projection/safety triggers
    return accepted/high_risk_flags
  if duplicate:
    return duplicate
  if malformed/unparseable:
    insert sync_ingestion_errors
    return rejected for that event only
  continue
```

A poison event must never trap the device in an infinite retry loop. Rejected poison events are marked `terminal: true` unless the server says otherwise.

## No Mobile Convenience Reads

Mobile operational screens must not call command GET APIs for patient/vitals/inventory state. They read local SQLite only. Pull sync is the only mechanism that updates mobile operational state from the server.

## Internal Outbox

`realtime_outbox` remains internal-only. There is no public outbox route.

## Command State Reads

Dashboard read APIs should read from precomputed command state such as `incident_command_state`, not raw event joins on every request.


## RLS and Membership Scope

Read-only access (`database/096`, WP-27; applied live 2026-11-26): `app.can_access_incident()` is full access, and a read-only membership (`incident_memberships.read_only_since`) or an open read-only `incident_unit_links` row of the caller's company / platoon does not count for it. Reads use `app.can_view_incident()` (full or read-only), through `app.can_read_incident_patients()` and the incident-level SELECT policies. A read-only caller's push is refused by RLS (`events_insert_by_role`, `patients_insert`) unless the record's phone time (`local_timestamp`; `t_injury` for the patients row) is not later than the moment that caller became read-only, so records made offline before a handover are still accepted.

Direct table access is scoped by `incident_memberships`. Mobile clients should normally avoid direct table reads/writes and use local SQLite plus `/sync/log`, but any fallback direct access must still be incident-scoped.

`index.html`'s periodic patient-state projection pull (`pullProjectedPatientState`, `docs/ROADMAP.md` Phase 3) is a deliberate use of this fallback: it reads the `patients` table directly (RLS-scoped via `patients_read_authenticated`) rather than extending `/sync/log`'s response, specifically to avoid re-implementing `project_patient_state()`'s triage/status projection logic a second time client-side — see that trigger's own history (`database/013_consolidate_patient_status_projection.sql`) for why a second copy of that logic is a real risk, not a theoretical one. If `/sync/log` is ever extended to carry projected snapshots directly, this should move onto that path instead.


---

# v1.1 Sync and Command API Updates

## Dependency-Aware `POST /sync/log`

The sync endpoint processes events individually, but not blindly. Events may declare dependencies.

### Patient row creation

`PATIENT_CREATED`, `QUICK_PATIENT_CREATED`, and `FIRST_RESPONDER_REPORT` (rpc/rcc's only patient-creating event type — they're never allowed to write the other two) create the `patients` row on first sight, keyed by the event's top-level `patient_id` (must be a real UUID, generated client-side) and `payload_json.visual_id` (the human-readable display id, e.g. `P-004`). This runs via the caller's own JWT, so the `patients_insert` RLS policy is the real gate, not duplicated logic in the function. A retried push with the same `patient_id` is idempotent (treated as success, not an error). `patients` has `UNIQUE (incident_id, visual_id)`. Signed in, the client puts the registrant's initials in the id (`P004-DK`, sweep markers `TMP-004-DK`, V2.99.51) so two phones offline at once do not pick the same one. Ids are Latin letters, digits and `-` only: a Hebrew name's initials are transliterated (`דני כהן` gives `DK`), falling back to the email address and then the device id. If another patient in the incident still has this `visual_id` (two people with the same initials, or a merged incident), `sync-log` creates the patient under `<visual_id>-<last 4 characters of the device id>` (after a merge, of the duplicate incident's id, as `merge_incident()` does), returns it as `patient_visual_id` on that accepted entry, and the phone shows it at once and on every pull. Before V2.99.51 such a clash was also taken as a retried push, so the patient was never created and its events failed the foreign key (9 sweep patients lost live, 2026-10-20). If no free name is found after 5 tries the event is rejected with `PATIENT_CREATE_FAILED`. A full-flow create event (not a quick capture or black triage) also carries `march_review` (V2.99.62): `{m, a, r, c, h, p, ab, w, s}`, each `'treated'`, `'effective'` (MARCH letters m/a/r/c/h only, since V2.99.98 / WP-31: treated, then a reassessment tap confirmed it worked), `'clear'` (checked, no treatment needed) or `null`. On the create event `null` means not documented; on a `march_update` `NOTE_ADDED` it means nothing new in this save (only the letters touched are set). A save that marks a letter `effective` or `clear` also carries `march_seen`: `{letter: {source: ms}}`, the latest treated stamp it knew per source (a device id; `tq:<device_id>:<local_event_id>` of the tourniquet's `TOURNIQUET_APPLIED`, which other phones reach through `tourniquets.applied_event_id`; `bleed:` plus that key for a tourniquet marked "bleeding continues"; `bleed:<device_id>:<local_event_id>` of the newest "bleeding continues" `TOURNIQUET_REASSESSMENT` (`tourniquets.last_reassessed_event_id`); `bleed:<device_id>:<minute>` for recorded active bleeding with no tourniquet, this phone only; `tq:<limb>:<minute>` as an alias, and alone only while a tourniquet's event cannot be traced yet). A tourniquet alone is not recorded as M `treated` in `march_review`; its own record is the treatment, and the save lists the tourniquets it recorded in `march_tq` (an array of their `tq:` keys), which stay M treatments on every phone after the tourniquet is converted or removed until a reassessment that saw them (since V2.99.115 a conversion also writes `march_tq`, and a typo-cancel writes `march_tq_cancelled`, in a `march_review` note with no letters; the newest of the two for a key wins, and a cancelled one is no M treatment); and a tourniquet whose `tourniquet_status` is `effective` ("דימום נשלט") counts as M reassessed for that tourniquet. A treatment is closed only by an `effective` from the same device stamped after it or one whose `march_seen` covers it (owner 2026-11-25). It stays in the event's payload for audit and AAR; no column is projected from it. Treatments from the MARCH-PAWS step carry `payload_json.march_section` (one of those keys) on their `INTERVENTION_RECORDED` / `AIRWAY_MANAGED` events, where A's treatments (`airway_mgmt`, `npa`, `recovery_position`, `cric`) are always `AIRWAY_MANAGED`. For a casualty already on the board ("טיפולים MARCH-PAWS" on the patient card, V2.99.85) the same events are sent with `source: 'march_update'`, and the per-letter review travels as `NOTE_ADDED` with `payload_json.kind = 'march_review'` and `march_review` in the same shape; no new event type and no server change. Since V2.99.98 phones read these back (`pullRemoteMarchReviews`, a plain `events` select of `PATIENT_CREATED` / `NOTE_ADDED` with a review, taking only `march_review`, `march_seen`, `march_tq`, `march_tq_cancelled` and `kind` from the payload, and keeping only rows whose `actor_role` records treatments: medic, paramedic, physician, pc, admin); `mergeMarchReviews` combines them. `sync-log` does not validate the values. A `cric` or `needle_decompression` treatment from any role other than `paramedic` / `physician` (admin included) is rejected as `FORBIDDEN_ACTOR_ROLE` (terminal) and quarantined; `events_insert_by_role` refuses the same row on a direct insert (`database/075`). `t_injury` (required by the schema) is first set to the event's own `local_timestamp` by `sync-log`; since `database/088` the create event's trigger replaces it with the incident's `t_injury_default` (the alert time), `t_injury_source = 'incident_open'`. Medical staff then change it with `PATIENT_T_INJURY_UPDATED` (`payload_json.t_injury`, ISO; medic, paramedic, physician, pc or admin, not CC; not more than 5 minutes after the entry nor 26 hours before it; the newest entry by phone time wins), `t_injury_source = 'entered'` (WP-23). Rows from before 088 keep their value as `t_injury_source = 'event_time'`. Any event referencing a `patient_id` before its creating event has been accepted will fail its foreign key and land in `sync_ingestion_errors` like any other malformed event.

### Request envelope

```json
{
  "device_id": "demo-device-cohen",
  "battery_percent": 78,
  "power_mode": "normal",
  "last_pull_cursor": 12345,
  "events": [
    {
      "local_event_id": "evt-001",
      "type": "PATIENT_CREATED",
      "incident_id": "10000000-0000-0000-0000-000000000001",
      "patient_id": "30000000-0000-0000-0000-000000000099",
      "local_timestamp": "2026-05-13T10:00:00Z",
      "payload_json": { "visual_id": "P-004" },
      "depends_on": []
    },
    {
      "local_event_id": "evt-002",
      "type": "VITALS_RECORDED",
      "incident_id": "10000000-0000-0000-0000-000000000001",
      "local_timestamp": "2026-05-13T10:01:00Z",
      "payload_json": { "heart_rate": { "raw_count": 25, "window_seconds": 15, "calculated_bpm": 100, "entry_method": "stepper" } },
      "depends_on": [
        { "device_id": "demo-device-cohen", "local_event_id": "evt-001" }
      ]
    }
  ]
}
```

### Response

```json
{
  "server_time": "2026-05-13T10:01:05Z",
  "accepted": [
    { "local_event_id": "evt-001", "event_id": "uuid", "sync_cursor": 12346 }
  ],
  "duplicates": [],
  "blocked_dependency": [
    {
      "local_event_id": "evt-002",
      "parent_local_event_id": "evt-001",
      "reason": "parent_rejected_or_quarantined"
    }
  ],
  "rejected": [],
  "high_risk_flags": [],
  "field_conflicts": []
}
```

If a parent event is malformed, dependent child events are stored in `sync_ingestion_errors` with `dependency_status = blocked_dependency`. They are not inserted into the clinical event log as orphans.

Closing a rejection (`database/071`, V2.99.55). A rejection closes by itself when an event with the same `device_id` + `local_event_id` is later accepted (the phone resent it): `resolved_at` is set and `reconciled_event_id` names the accepted event. Command closes one by hand with `resolve_sync_ingestion_error(p_id, p_reason, p_note)`: reasons `resent`, `duplicate`, `test_data`, `not_recoverable`, `other` (the last two need a note); roles pc, cc, chamal, physician and admin who can still read the incident's patients (a rejection with no incident: admin only); an already closed one is returned with `changed: false`. The row keeps who closed it, when and why (`resolved_by`, `reviewed_by`, `reviewed_at`, `resolution_notes`). Clients still cannot write the table directly.

## Data Freshness in Pull Response

`GET /sync/log` returns:

```json
{
  "server_time": "2026-05-13T10:05:00Z",
  "next_cursor": 12390,
  "events": [],
  "freshness": {
    "last_successful_pull_at": "2026-05-13T10:04:50Z",
    "stale_after_seconds": 60,
    "critical_stale_after_seconds": 300
  }
}
```

The mobile app must update its local `device_sync_state` and show freshness warnings from SQLite, not from a live network call.

## Adaptive Sync

Mobile client includes `battery_percent` and `power_mode` in sync envelopes. The server records this for command visibility. The client locally decides which noncritical event classes to defer when in `critical_only` mode.

## Command Dashboard API

Command dashboard APIs read from `incident_command_state`, a precomputed snapshot table.

```http
GET /command/incidents/:incidentId/state
```

This endpoint uses one API-level permission check. It must not perform RLS-heavy joins over `events` for routine dashboard refreshes.

**Implemented** (`database/014_command_dashboard_state_rpc.sql`, `docs/ROADMAP.md` Phase 3) as `get_incident_command_state(p_incident_id uuid)`, a `SECURITY DEFINER` Postgres function callable via `client.rpc('get_incident_command_state', {p_incident_id})` — not a literal HTTP path, same as `/sync/log` being a real Edge Function rather than a literal `/sync/log` route (`docs/ARCHITECTURE.md`'s "Backend Deployment Status"). `incident_command_state` has RLS disabled and `EXECUTE`/table grants revoked from `anon`/`authenticated` by design, so this function — which performs the same `app.can_access_incident()` gate used by every other RLS policy in this schema, then returns the row — is the only permitted read path for a non-service-role caller. `index.html` polls it every 45s (same interval as sync push/pull) rather than the 5-second interval recommended below.

As of `database/030`/`031`, the row's `state_json` column carries more than the flat aggregate columns: `state_json.sectors` is a real per-building/floor breakdown (sourced from `vw_command_spatial_heatmap`, refreshed by the same `refresh_incident_command_state()` trigger as everything else in this table) — triage counts and a structural-danger flag per sector. The command dashboard's sector heatmap panel now reads this as its primary source when connected and synced, falling back to a locally-computed equivalent only offline/in local-demo mode (`docs/PRODUCTION_READINESS.md`). The rest of the dashboard (reinforcement requests, device/sync counts, per-patient watchdog detail, per-sector inventory) still has no equivalent in this snapshot and stays local-primary with the numeric summary shown as a labeled server-authoritative cross-check, not a replacement.

Recommended dashboard behavior:

- poll `GET /command/incidents/:incidentId/state` on a fixed interval such as 5 seconds
- do not recalculate command aggregates on arbitrary button clicks
- use `vw_command_incident_throughput_funnel` for backend analytics and AAR throughput analysis, not as the hot dashboard endpoint

### Zones swept, for the rescue chain (`database/106`, owner 2026-12-24)

`get_rescue_zone_sweeps(p_incident_id uuid)`, `SECURITY DEFINER`, called with `client.rpc` by rpc / rcc (and admin) with the same gate as `get_rescue_patient_board()`: the caller's role, and `app.can_read_incident_patients()` for the incident (a closed incident: admin only). It returns, from the medics' `MSTART_SWEEP_COMPLETED` events, only the non-clinical part, one row per zone: `site_id`, `zone`, `medic_name` (the names of the medics who swept it, from `profiles.display_name` by the server-set `actor_id`, or "חובש"; `database/107`), `completed_at` (the latest, never in the future), `casualty_count` and `trapped_count` (trapped, including immobile), each the sum of every phone's latest sweep of the zone, since a sweep counts only that phone's patients (`database/107`; 0 only when every phone that swept it found nobody), and `sweeps_in_zone`. No colours, tourniquets, airway or vitals counts: the rescue chain still cannot read the event itself (`database/074`). No new event and no change to the `events` read policy or `sync-log`. The client pulls it with the rescue board (`pullRescueZoneSweeps`) and shows "אזורים שנסרקו" on the RPC/RCC incident view; before 106 the call fails and the panel says nothing has been reported yet.

### Entrapment start per trapped casualty, for the rescue chain (`database/108`, owner 2026-12-25)

`get_rescue_entrapment_starts(p_incident_id uuid)`, `SECURITY DEFINER`, called with `client.rpc` by rpc / rcc (and admin) with the same gate as `get_rescue_patient_board()`. For every casualty of the incident whose `access_status` is `trapped`, `partial` or `blocked` it returns `id`, `entrapment_start` and `start_source` (`alert` / `opened` / `entered` / `registration`), computed as in `database/099`: the earliest of the site's official T0, the incident's `t_zero` and `opened_at`, a real injury time (`t_injury_source` `entered` or `incident_open`) and `created_at`, leaving out times more than a minute in the future. No clinical fields. The RCC phone (`pullRescueEntrapmentStarts` after the board, and each incident's starts for the overview) takes the earlier of its own clock and this start; a `registration` start is a lower limit ("לפחות"). Without the function the phone keeps its own clock. Status: applied live 2026-12-25 with the connector (`apply_migration`, migration `108_rescue_entrapment_starts`), owner approved in chat; rolled-back role check with real profiles passed (see `docs/RLS_AUDIT_v1.md`).

### Who is marked dead, for the rescue chain (`database/116`, owner 2026-12-27)

`get_rescue_suspected_dead(p_incident_id uuid)`, `SECURITY DEFINER`, called with `client.rpc` by rpc / rcc (and admin) with the same gate as `get_rescue_patient_board()`. It returns `id` only, for every casualty of the incident whose status is `deceased` or triage black. The phone shows them as "חשד לנפטר", last and counted apart; when the board refreshes but this call fails, the marks are dropped and they show as "לא דחוף", as before. Since V2.99.125 the phone keeps when this call last answered (the mark's age once it is over 2 minutes old or the phone is offline), and an answer without a casualty that was marked, or a board row that is urgent / not sorted, raises the "mark removed" alert; a failed call never does.

### The patient's trip to the destination (`database/109`, WP-32)

109 applied live 2026-12-25, `sync-log` v24 deployed the same day.

`patients.transit_destination` (`evac_point` / `ambulance`), `transit_sent_at`, `transit_sent_by`, `evac_point_medic_at`, filled by the trigger `app.project_patient_transit()`:
- `PATIENT_STATUS_UPDATED` `evacuating`: payload `destination` `ambulance`, anything else (`company_collection_point`) is the נאפ״ל. `PATIENT_EXTRACTED`: payload `next` `evac_point` / `ambulance`, absent for a casualty marked dead (no trip; `suspected_dead: true` instead). Only when that event set the status. A second send keeps the earliest time and its sender, whichever syncs first; the newest destination counts. An arrival older than the trip's first send is dropped.
- `PATIENT_EVAC_POINT_ARRIVED`: payload `place`, `medic_present`. A medical role means a medic is there; rpc / rcc say so. The arrival time itself stays with `database/077` (earliest wins), which 109 also limits to a patient of the event's own incident.
- An on-scene status ends the trip.

`get_patient_transit(p_incident_id)`, `SECURITY DEFINER`, for medic, paramedic, physician, pc, cc, chamal, rpc, rcc and admin who pass `app.can_read_incident_patients()`: the open trips (`evacuating`, not black) with `id, destination, sent_at, sent_by_name, sent_by_role, arrived_at, arrived_role, medic_at`. Nothing clinical. A PC's or admin's arrival counts as a medic being there unless the payload says `medic_present: false`. `sync-log` (v24) accepts `PATIENT_EVAC_POINT_ARRIVED` from rpc / rcc with the same change.

### A medic for the evacuation point (`database/109`, WP-32)

Applied live 2026-12-25. Existing event types, no `sync-log` change:
- `MEDICAL_REINFORCEMENT_REQUESTED`, `resourceType: 'evac_point_medic'`, `assignedTo` (profile id; null means "a medic is already there"). From pc / cc / admin (role from `profiles`); the assignee must be an active medic or paramedic with a working membership in the incident, otherwise nothing is stored. A row in `medical_resource_requests` (`assigned_to` is new), status `assigned` or `acknowledged`. The newest one counts; older unanswered ones become `cancelled` (reason `replaced`).
- `MEDICAL_REINFORCEMENT_STATUS_UPDATED` with `server_request_id` and `status` `arrived` or `denied`: only from the assignee.
- `get_evac_point_medic(p_incident_id)`: always one row, for the same roles and gate as `get_patient_transit()`: `id, assigned_to, medic_name, status, sent_at, sent_by_name, updated_at` of the latest one (nulls when none; a refusal only when nothing else stands) and `medic_seen_at`, when a medic last received a patient there (it outlives the handover). Since `database/110` (applied live 2026-12-25): once the point has emptied at T (the last patient there was handed over, with or without the arrival tap, died or was taken back to the site), a medic who answered before T reads `status: 'left'`, `updated_at: T`; one not confirmed stays `assigned` unless a medic received a patient after that send and before T; `medic_seen_at` counts only patients after T; nobody ever sent reads `left` with a null id. T stays until a medic is there again. Computed on read; no row changes.

## Logistics Resupply Queue API

Backs the Logistics Hub's supply request queue (`C5_SENTINEL_SAR_MVP_SPEC_v1.2.md` §5.6).

```http
GET /logistics/incidents/:incidentId/supply-requests
```

**Implemented** (`database/033_supply_request_projection.sql`; since `database/102` it returns an empty set for rpc / rcc, as does `get_incident_stock_movements()`, and their `supply_requests` and ledger reads return no rows) as `get_supply_request_queue(p_incident_id uuid)`, a `SECURITY DEFINER` Postgres function callable via `client.rpc('get_supply_request_queue', {p_incident_id})` — same non-literal-HTTP-path pattern as `get_incident_command_state` above, and the same `app.can_access_incident()` gate. Unlike `incident_command_state`, `supply_requests` is a real per-row table (not a precomputed snapshot), so this function is plain `RETURN QUERY` over it rather than a single-row lookup.

The write side is a trigger, not a client-facing endpoint: `project_supply_request_event()` runs `AFTER INSERT ON events` (mirroring `project_patient_state()`) and projects the medic's existing resupply-request creation/escalation events, plus the schema-native `SUPPLY_REQUEST_DISPATCHED`/`SUPPLY_REQUEST_IN_TRANSIT`/`SUPPLY_REQUEST_RECEIVED` event types, into real `supply_requests` rows. A client's local request id (e.g. `REQ-SUP-001`) is only unique per-device, so rows are keyed by `(origin_device_id, origin_client_request_id)` for idempotency rather than by that id alone.

`index.html` polls this every 45s (same cadence as `get_incident_command_state`), and renders it on the pc, cc, and logistics boards — with the PC decision (approve from truck / truck unavailable / escalate / delivered, sent with `payload_json.supply_request_id`) on pc/cc since V2.99.43 (`database/059`: only pc/cc/admin change the row), and real dispatch/runner-assign write actions on the logistics screen (log_o-only, per `AUTH_MATRIX`'s "Dispatch resupply runner"). Since V2.99.75 (`database/083`-`084`, WP-24) command cancels a request with `SUPPLY_REQUEST_CANCELLED` (`payload_json.supply_request_id`, `reason` one of `not_needed` / `duplicate` / `supplied_otherwise` / `other`, `note` required for `other`): cc / chamal / admin while `requested`, `dispatched` or `in_transit`, pc only while `requested` at `medic_to_pc`, never `approved` or `delivered`; the row keeps `cancelled_at`, `cancelled_by`, `cancel_reason`, `cancel_note`. `supply_requests` has no client write policy since `084`: rows are written only by the trigger. `supply_request_items` (the schema's normalized, `inventory_items`-FK'd item table) is deliberately left unpopulated by the trigger: its vocabulary (`inventory_items.sku` values like `TQ`/`COMBAT_GAUZE`) doesn't match the client's real item keys (`tourniquets`/`pressureDressings`/etc.) — the same mismatch `inventory_ledger_v12` already exists to route around for `inventory_ledger`. Items are carried instead on a plain `items_json` column on `supply_requests`.

Receipt by the medic (`database/082`, V2.99.74, WP-38, owner 2026-11-18). `SUPPLY_REQUEST_RECEIVED` from the PC ("סמן נמסר") or logistics now means handed over: the row becomes `delivered` with `received_at` null, shown as "נמסר · ממתין לאישור החובש" and kept on the PC/CC open boards. The requester confirms on their own phone ("קיבלתי", sync-log v18 lets medic and paramedic send the type) with `payload_json.received_items` = what arrived (`[{item, quantity}]`, partial allowed); 082 sets `received_at` / `received_by` / `received_items_json`, first receipt wins, and ignores a medic or paramedic marking someone else's request. The bag's increase is separate: one `INVENTORY_LEDGER_MOVEMENT` `resupply_received` per item into the medic's bag, no patient (`database/062`, unchanged).

Dispatch/runner-assign is real, not simulated: the logistics screen writes `SUPPLY_REQUEST_DISPATCHED` (with `runner_name`/`eta_minutes`), `SUPPLY_REQUEST_IN_TRANSIT`, and `SUPPLY_REQUEST_RECEIVED` — the schema-native event types `SUPPLY_LOGISTICS_EVENTS` already allow-listed for `logistics_officer` before this session, previously unused by the client. `database/034_supply_request_dispatch_by_real_id.sql` fixes a real bug `033`'s own live-verification missed: the trigger's update path originally resolved the target row via `(device_id, client-local id)`, which assumes the update comes from the same device that created the request — never true for dispatch, since the whole point is a logistics device acting on a medic's request. Fixed by having these three event types carry `payload_json.supply_request_id` (the real server UUID, known once the client has pulled the row via `get_supply_request_queue`) and resolving by that instead; live-verified with a three-device chain (medic creates, a different device dispatches, a third marks in-transit) before merge.

## Incident Lifecycle API

Lets an incident come into existence from the field instead of from seed data (`C5_SENTINEL_SAR_MVP_SPEC_v1.2.md` sec 141, 202-221). **Implemented** (`database/038_incident_lifecycle_rpcs.sql`) as six `SECURITY DEFINER` RPCs called via `client.rpc(...)`, same non-literal-HTTP-path pattern as `get_incident_command_state`. Each does its own role check; `EXECUTE` is granted to `authenticated` only.

| RPC | Who | What it does |
|---|---|---|
| `open_incident(p_incident_id, p_location_name, p_address?, p_incident_type?, p_t_zero?, p_device_id?, p_local_event_id?)` | medic, paramedic, pc, cc, chamal, admin, physician, rpc, rcc -> `active` (since `064`, D10: no drafts); logistics_officer denied | Creates the incident with a client-generated id (a retry by the same opener returns the existing row with `created:false`; anyone else reusing the id gets `23505`), generates `visual_id` (`INC-YYMMDD-XXXXXX`), sets the opener's company (pc, rcc, rpc, medic, paramedic) and platoon (rpc, medic, paramedic, when the roster sets one), makes the opener a member, appends `INCIDENT_OPENED` (payload carries `opened_by_role`, `company_id`, `platoon_id`), and seeds `incident_command_state`. |
| `list_open_incidents()` | any active profile | Minimal header fields of every `draft`/`staging`/`active` incident: id, visual_id, location, address, type, status, t_zero, opened_at, opener display name, draft_acknowledged_at, patient count, whether the caller is a full member, `read_only` (the caller reaches it only read-only, `database/096`) and `company_id`. No clinical data. |
| `join_incident(p_incident_id)` | any active profile; pc/rpc/rcc/medic/paramedic only where `app.can_access_incident` allows (`045`/`053`), and since `064` a medic or paramedic also into an open incident of their own company | Adds the caller's own `incident_memberships` row (`role_at_incident` = their role). Only for `draft`/`staging`/`active` incidents. Idempotent. |
| `confirm_draft(p_incident_id, p_device_id?, p_local_event_id?)` | command roles (`app.is_command_role()`: pc, cc, chamal, admin, physician) | `draft` -> `active`, stamps `confirmed_by/at` and `draft_resolved_at`, clears the incident's patients' `pending_incident_approval`, makes the confirmer a member, appends `INCIDENT_CONFIRMED`. Idempotent. |
| `reject_draft(p_incident_id, p_reason?, p_device_id?, p_local_event_id?)` | command roles | `draft` -> `closed` with `metadata.draft_resolution='rejected'`. Nothing is deleted; the patients keep `pending_incident_approval=true`. Appends `INCIDENT_DRAFT_REJECTED`. Idempotent. |
| `acknowledge_draft(p_incident_id)` | command roles | Stamps `draft_acknowledged_by/at` so the approval banner stops blinking, without confirming or rejecting. |
| `list_unit_open_incidents()` (`064`) | any active profile | Header fields of the active incidents of the caller's company opened in the last 12 hours, with patient count and whether the caller is a member. The client shows them to a medic or paramedic before `open_incident` ("join this instead?"). Empty when the caller has no company. |
| `list_incident_open_alerts()` (`064`) | pc, rcc, rpc, cc, chamal, admin (others get no rows) | Incidents a medic or paramedic opened in the last 24 hours that the caller has not acknowledged: active ones, and ones the opener cancelled as a false alarm. pc and rcc get their own company's; rpc its own platoon's, plus (`064d`) every incident of its company whose platoon is not chosen yet; cc/chamal/admin all. Flags: `no_unit` (no company), `needs_platoon` (company set, platoon not), `cancelled` with `cancel_reason`. |
| `acknowledge_incident_opened(p_incident_id)` (`064`) | pc, rcc, rpc, cc, chamal, admin, with access to the incident (an rpc also for its company's incident with no platoon yet, `064d`) | Records the caller's own acknowledgment (`incident_open_acknowledgments`); the incident leaves only the caller's banner. Idempotent. |
| `set_incident_platoon(p_incident_id, p_platoon_id)` (`064`) | the incident company's pc or rcc, or company-level command (`app.is_unit_manager()`) | Sets the platoon of an incident (an active platoon of the incident's company), which informs that platoon's rpc. Passes the unit guard (`053`) through its own flag, and the guard still writes `unit_audit`. |
| `merge_incident(p_source_id, p_target_id, p_reason, p_device_id?, p_local_event_id?)` (`067`, D8) | cc, chamal, admin | Merges a duplicate open incident (source) into another open incident (target); reason required. Moves the source's patients and every per-incident record to the target; a temporary patient id the target already uses is renamed `<id>-<last 4 characters of the source's visual id>` (a counter if taken), listed in `renamed_patients`. Memberships follow `database/098` (a decision made on the target stands: someone the target ended stays ended and is listed in `memberships_kept_ended`; a copy from an earlier merge (`merged_copy_from` set) is made full again, in `memberships_restored`; each change is in `unit_audit`). Sectors, device rows, active alerts, site authority and the pre-evacuation report follow the rules in the file header (no duplicates; the target's own values win, the source's fill gaps; a second pre-evacuation report stays on the source and `pre_evacuation_kept_on_source` says so). Events are re-tagged to the target with `events.origin_incident_id` = the incident they were first recorded in (the one exception to append-only, allowed only inside this function). The source is closed with `metadata.merged_into {target_id, target_visual_id, at, by, reason}` and an `INCIDENT_CLOSED` event; the target gets an `INCIDENT_MERGED` event with the counts and renames. Returns `{changed, moved, renamed_patients, pre_evacuation_kept_on_source, target_visual_id}`, and since `098` (applied live 2026-11-27, rolled-back live test 121/121) `memberships_restored` and `memberships_kept_ended` (`[{profile_id, display_name}]`, kept-ended entries also with `read_only_since` and `access_ended_at`, and the same list on a repeat); `moved` then also has `memberships_added` (new rows only), `memberships_late_records_only`, `relief_wait_set` and `relief_wait_cleared`; a repeat returns `changed:false`. |
| `handover_incident_unit(p_incident_id, p_company_id, p_reason, p_device_id?, p_local_event_id?)` (`096`, WP-27, applied live 2026-11-26; same for the rows below) | cc, chamal, admin | The site becomes `p_company_id`'s (its PC, RCC and rescue chain); `platoon_id` is cleared for B's PC / RCC to choose with `set_incident_platoon`. The old company gets a `former` row in `incident_unit_links`; its medical staff (pc, medic, paramedic) wait for relief with full access (`relief_pending_since`, its active PCs are added as members for this), its rcc / rpc memberships become read-only at once (`read_only_since`). If the new company was reinforcing or had the site before, that row ends and its memberships are full again. Reason required; open site only. Writes `INCIDENT_UNIT_HANDED_OVER` and `unit_audit`. Returns `{from_company_id, to_company_id, changed_at, relief_pending, read_only, memberships_restored}`. |
| `reinforce_incident_unit(p_incident_id, p_company_id, p_reason, p_device_id?, p_local_event_id?)` (`096`) | cc, chamal, admin | Another company helps; the site stays with its company and its PC leads. Adds the company's active PC(s) as full members (they assign their own medics with the usual assign flow). Refused for the site's own company or a company already reinforcing. Writes `INCIDENT_UNIT_REINFORCED`. Returns `{link_id, pcs_added, memberships_restored}`. |
| `release_incident_unit(p_incident_id, p_company_id, p_reason?, p_device_id?, p_local_event_id?)` (`096`) | cc, chamal, admin | Ends a reinforcement: the company's link becomes read-only and its medical staff wait for relief, as on a handover. Writes `INCIDENT_UNIT_RELEASED`. Returns `{changed_at, relief_pending, read_only}`. |
| `confirm_incident_relief(p_incident_id, p_profile_id?, p_device_id?, p_local_event_id?)` (`096`; direct API writes to the relief fields: cc, chamal and admin only, including removing a membership that carries them or moving it to another incident or person; re-assigning a relieved member clears them when his own PC, the CC, chamal or admin does it, and is refused for anyone else) | the person himself (`p_profile_id` null), a pc of his company, cc, chamal, admin | "הוחלפתי - מסרתי": a member waiting for relief becomes read-only now. Writes `INCIDENT_UNIT_RELIEF_CONFIRMED`. |
| `end_incident_unit_access(p_incident_id, p_company_id, p_device_id?, p_local_event_id?)` (`096`) | cc, chamal, admin | Ends a read-only company's access (former, or released reinforcement); whoever still waits for relief is relieved and ended too; allowed on a closed site too. Writes `INCIDENT_UNIT_ACCESS_ENDED`. |
| `get_incident_unit_links(p_incident_id)` (`096`) | anyone who reaches the incident (full or read-only) | `{company_id, company_name, platoon_id, my_access: 'full'|'relief_pending'|'read_only', my_read_only_since, my_relief_pending_since, relief_pending: [{profile_id, display_name, role, company_id, since}], links: [...]}`; `relief_pending` lists everyone for cc / chamal / admin / physician, the caller's company for a pc, otherwise the caller only. |
| `list_incident_unit_notices()` / `acknowledge_incident_unit_notice(p_link_id)` (`096`) | pc, rcc, rpc | A site handed to the caller's company (pc, rcc, and the company's rpcs until the platoon is chosen), or the caller's company sent to reinforce one (pc); last 12 hours, open sites, until acknowledged; `relief_pending` counts the old company's staff still waiting. |
| `list_pending_reliefs()` (`096`) | pc (sites of his company), cc, chamal, admin | Everyone still waiting for relief on open sites: `incident_id, visual_id, location_name, profile_id, display_name, role_at_incident, company_name, pending_since, server_now`. The phone alerts from 30 minutes (`reliefOverdueMinutes`), counted on `server_now`. |
| `cancel_incident_false_alarm(p_incident_id, p_reason?, p_device_id?, p_local_event_id?)` (`064`) | the opener only | Only while the incident is `active` and has no patients: closes it through the close guard (`040`) with `metadata.false_alarm {reason, at, by}` and appends `INCIDENT_CLOSED` with `false_alarm: true`. A repeat returns `changed:false`. After a reopen, a later ordinary close is not a false alarm (`app.is_false_alarm_close`: `false_alarm.at` equals `closed_at`). |

Joining is recorded on the membership row itself (`assigned_by`, `created_at`); there is no join event type. Since `064` (D10) the client no longer opens drafts or calls `confirm_draft` / `reject_draft` / `acknowledge_draft`; they stay on the server for history. Draft merge (`INCIDENT_DRAFT_MERGED`) is replaced by merging duplicate official incidents (D8, WP-11 part 2, not built yet).

### Closing and reopening (`database/040_close_incident_guard.sql`)

An incident cannot be closed while any of its patients is still open: `current_status` not in `handed_over`, `closed`, `self_evacuated`, `deceased` (`evacuating` counts as open, the patient has not been handed over yet).

| RPC | Who | What it does |
|---|---|---|
| `close_incident(p_incident_id, p_override_reason?, p_device_id?, p_local_event_id?)` | pc, cc, chamal, admin, physician, rpc, rcc (plus `app.can_access_incident`) | No open patients: closes (`status='closed'`, `closed_by/at`) and appends `INCIDENT_CLOSED`. Open patients and no usable override: changes nothing and returns `{closed:false, open_patient_count, open_patients:[{id, visual_id, triage, status}], can_override, reason_required}`. Override: only pc/cc/chamal/admin/physician, only with a non-blank reason; the reason, role and the list of patients still open are stored in `incidents.metadata.close_override` and in the `INCIDENT_CLOSED` payload. rpc/rcc can never override. A draft cannot be closed (confirm or reject it). Closing a closed incident returns `{closed:true, changed:false}`. |
| `reopen_incident(p_incident_id, p_device_id?, p_local_event_id?)` | same roles | `closed` -> `active`, appends `INCIDENT_REOPENED`. A rejected draft cannot be reopened. |

Since `database/068` (D9) a close also ends patient access for everyone but admin and stores a statistics-only report (trigger `trg_store_incident_aar_on_close`, `app.build_incident_aar()`, one locked `aar_reports` row per close with its `version`; not for a duplicate closed by `merge_incident()`). `get_incident_aar_reports(p_incident_id)` (members, and pc / rcc / cc / chamal / physician / admin with access) returns `{status, closed_at, late_records_after_close, reports: [{version, generated_at, report}]}`, newest version first. Since `database/105` (2026-12-12) an rpc / rcc gets each `report` reduced to `kind`, `version`, `generated_at`, `closed_at`, `incident` and `rescue` (counts only; absent in reports stored before the rescue part existed); every other role gets the full report. Clients can no longer write `aar_reports`. `sync-log` v12 accepts pushes for a closed incident and answers `incident_closed: true` with `server_event_id` / `server_cursor` null (the caller cannot read the rows back).

A `BEFORE UPDATE OF status` trigger (`app.guard_incident_close()`) rejects (`42501`) any other transition to `closed` made by a signed-in user, so the `incidents_update` RLS policy can no longer be used to close an incident directly. Only `close_incident()` and `reject_draft()` pass it. Service-role and migration updates (no `auth.uid()`) are not affected. Closing needs a server round trip: an offline device cannot close an incident.

## High-Risk Override Payload

Medication/treatment events with safety issues should include:

```json
{
  "high_risk_override": {
    "required": true,
    "confirmed_twice": true,
    "reason": "Emergency administration; weight unavailable during extraction",
    "confirmed_at": "2026-05-13T10:02:00Z"
  }
}
```

If the payload lacks this metadata, the server still accepts the event where possible and creates a high-risk violation alert.
