# Alert Ownership and Reinforcement Workflow v1.3

v1.3 separates alert severity from alert ownership. An alert is not useful just because it is red; it is useful when the interface says who must act, what action is required, who needs awareness, and when the alert escalates.

## Alert Object Contract

Every routed alert should carry:

| Field | Purpose |
|---|---|
| `owner` | Primary responsible role: `medic`, `pc`, `cc`, `logistics`, or `chamal`. |
| `audience` | Roles allowed to see the alert. The owner is not always the only viewer. |
| `escalatesTo` | Role that receives escalation if unresolved. |
| `escalateAfterMin` | Minutes until escalation or `null` when escalation is not required. |
| `actionRequired` | Operational action such as `update_vitals`, `assign_medic`, `request_evac`, `request_reinforcement`, or `verify_report`. |
| `scope` | `patient`, `team`, `site`, `company`, or `system`. |
| `category` | UI routing bucket such as `urgent`, `rescue`, `evac`, `data`, `integrity`, or `forces`. |

## Role Routing

Medic alerts focus on direct action: treat, reassess, complete missing rescue-critical fields, and local system status. The medic should not receive company-level command noise.

חוג״ד alerts focus on decisions: prioritize red casualties, assign medics, handle trapped patients, coordinate evacuation, resolve duplicate/count uncertainty, and watch stale critical data.

מ״פ רפואה alerts are aggregated operational risks: multiple red casualties, evacuation bottlenecks, logistics shortages, silent teams, cross-site report mismatch, and unresolved reinforcement requests.

Medical Chamal alerts focus on data integrity and cross-incident picture quality: sync gaps, external report conflicts, duplicate suspicion, and official incident visibility.

**Clinical alerts for the medical Chamal (owner, 2026-12-29).** It also sees `TOURNIQUET_CRITICAL` (120 minutes; not for the dead or the handed over), the three trip alerts below, `TRAPPED_NO_MEDIC_CONTACT` (living casualties still in the field) and `CRITICAL_CLINICAL_ACTION`, for awareness: owners, escalation and every other role's audience are unchanged, except the PC, who also gets `CRITICAL_CLINICAL_ACTION` from synced vitals (2026-12-30, below), and the admin page, which lists the medical Chamal's alerts (without the check on synced vitals). `RED_WITHOUT_EVAC_STATUS` stays with the PC and CC: it is raised at once for every red casualty, whom the medical Chamal already sees as `RED_CASUALTY_CREATED`. The phone that takes the vitals raises `CRITICAL_CLINICAL_ACTION` only for itself, so the medical Chamal runs its own checks on the synced readings (`deteriorationFromReadings`): a change flagged by `detectDeterioration`, a pulse down 20% or a worse pulse felt by hand between checks up to 30 minutes apart (`perfusionWorsened`, as on the phone that felt it; one carried on from an earlier check never counts as newly felt), or values that read red by MSTART while the casualty is not red. Unlike the phone, it does not alert when the values suggest a worse category other than red (green to yellow). Two more differences, only for a casualty already red (owner decision open): the first synced check has nothing to compare with, so a pulse or consciousness that got worse since the registration is not listed; and only the newest check is judged, so a later check on another phone that did not feel the pulse takes the line for a worse pulse away. "בטיפול" from another phone hides what was measured before it; a worse reading after it is listed again. The medical Chamal has no "בטיפול" on these lines: it would silence the clinical alert on the medic's phone. The PC gets the same alert from synced vitals since 2026-12-30 (owner), inside an incident, with "בטיפול", which is shared: it marks the casualty as handled on every phone, the medic's included. On the PC phone where it was pressed it covers only the readings that phone already held, so one from a phone that was offline still alerts when it arrives. If the vitals cannot be read, or the read may be cut, the PC and the medical Chamal see a line that alerts may be missing. The CC is not in this alert's audience.

### Trip alerts (WP-32)

`EVAC_TRANSIT_LONG` (on the way, no arrival), `EVAC_POINT_NO_MEDIC` and `EVAC_POINT_WAIT_LONG`: owner `pc`, audience medic, physician, PC, CC, medical Chamal (since 2026-12-29), RPC and RCC, escalates to `cc` (at once when critical, else after 10 minutes). Actions `contact_transit_team`, `send_medic_evac_point`, `request_evac`, `complete_handover`. `EVAC_POINT_MEDIC_NEEDED` (no medic at the נאפ״ל and none sent; again after it emptied): PC, and CC after 5 minutes. `EVAC_POINT_MEDIC_UNCONFIRMED` (sent 10 minutes ago, not confirmed): PC, and CC after 15 minutes, action `contact_evac_medic`. They close when the arrival, the medic's takeover or the handover is recorded, not by "בטיפול".

## Commander UI Buckets

The חוג״ד/Medical Chamal board routes alerts into:

- `טיפול דחוף`
- `חילוץ / לכודים`
- `פינוי`
- `פערי מידע`
- `אמינות תמונת מצב`
- `חובשים / מכשירים`

Each alert card displays the owner, required action, category, and escalation status.

## Medical Reinforcement Request

v1.3 adds `MEDICAL_REINFORCEMENT_REQUESTED` as a command object, not a generic help button.

Required fields:

| Field | Meaning |
|---|---|
| `resourceType` | v2.0 values include `one_medic`, `two_medics`, `paramedic`, `doctor_treatment`, `doctor_death_cert`, `urgent_evac`, `routine_evac`, `evac_coordination`, and equipment-specific request types. |
| `reasonCodes` | Structured reasons such as `red_patient`, `tourniquet`, `trapped`, `evac_delay`, or `equipment_shortage`. |
| `urgency` | `immediate`, `high`, or `routine`. |
| `targetLocation` | Site/building/floor or free location. |
| `status` | `pending`, `acknowledged`, `assigned`, `en_route`, `arrived`, `denied`, `cancelled`, or `resolved`. |

The חוג״ד creates the request. מ״פ רפואה/Medical Chamal can track, acknowledge, assign, and close it. The event export includes both alert ownership rows and reinforcement request state.
