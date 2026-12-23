# Role Authorization and Watchdog Stack v1.2

This document defines the operating roles, the demo authorization matrix, and the local/server watchdog rules for the C5 Sentinel-SAR development prototype.

## Roles

| Role | Meaning |
| --- | --- |
| Medic | Field clinician. Creates casualty records, captures vitals/interventions, requests resupply, and opens an official incident when no open incident of their company fits (D10). |
| חוג״ד / חפ״ק רפואי | Opens official incidents, is informed of incidents its company's medics open and chooses their platoon, supervises clinical and command state, dispatches supply to Log-O, and unlocks live incident summary / AAR. |
| Logistics Officer (Log-O) | Manages kit templates, resupply runners, and company equipment status. Does not create or edit clinical casualty records. |
| מ״פ רפואה | Company medical-resource command authority for official incident confirmation, closure/reopen, site clear, resource allocation, dashboard, conflict log, and AAR. |
| Medical Chamal | Higher command/operations room. Informed of every incident a medic opens, manages official incident state, sees command dashboards, conflict log, and AAR. |

There are no draft incidents (D10, `database/064`, V2.99.48). A medic opens an official incident after the phone offered to join an open incident of the medic's company; חוג״ד, מ״פ חילוץ, the company's מ״מים (only the chosen platoon's once it is set), מ״פ רפואה and Medical Chamal are informed by a banner until each acknowledges it. The opener may cancel it as a false alarm while it has no patients. Earlier drafts were confirmed by חוג״ד, מ״פ רפואה, or Medical Chamal with an auditable event; those server functions remain for history.

## Authorization Matrix

| Action | Medic | חוג״ד | Log-O | מ״פ רפואה | Medical Chamal |
| --- | ---: | ---: | ---: | ---: | ---: |
| Open official incident (D10) | Yes | Yes | No | Yes | Yes |
| Set T0 (site authority) | No | Yes | No | Yes | Yes |
| Informed of an incident a medic opened, acknowledge | No | Yes | No | Yes | Yes |
| Cancel own incident as a false alarm while it has no patients | Yes | Yes | No | Yes | Yes |
| Close / reopen official incident | Limited | Yes | No | Yes | Yes |
| Register new patient | Yes | Yes | No | No | No |
| Record vitals and interventions | Yes | Yes | No | No | No |
| Override MSTART / JumpSTART triage | Yes | Yes | No | No | No |
| Mark patient handed over | Yes | Yes | No | No | No |
| Request resupply | Yes | No | No | No | No |
| Dispatch supply to Log-O | No | Yes | No | No | No |
| Manage kit templates | No | Yes | Yes | Yes | No |
| Dispatch resupply runner | No | No | Yes | No | No |
| Update building status | Yes | Yes | No | Yes | Yes |
| Confirm Site Clear | No | Yes | No | Yes | Yes |
| View full command dashboard | No | Yes | Yes | Yes | Yes |
| View conflict log | No | Yes | No | Yes | Yes |
| Unlock and export AAR | No | Yes | No | Yes | Yes |

## Watchdog Stack

Watchdogs run locally for field awareness and must also be reproducible server-side for Medical Chamal/AAR validation.

| Watchdog | Trigger | Threshold | Alert |
| --- | --- | ---: | --- |
| Crush Syndrome | Access = Trapped or no access | Golden-hour start +45m | Amber, escalating to Red if prolonged |
| Golden Hour | Any registered patient | Golden-hour start +45m | Amber |
| Golden Hour | Any registered patient | Golden-hour start +60m | Red |

Golden-hour start (owner 2026-11-27/28, V2.99.96): the earliest of the incident's alert time (T0), its opening, an entered injury time and the casualty's registration, never a time in the future; the registration counts as a lower limit ("לפחות"). With none of these, the start is unknown (never now) and the rows wait (owner 2026-12-11, V2.99.101). Signed out with no T0, the site's opening (its first medic arrival) is a second lower limit beside the first record (V2.99.105), and a sorted trapped casualty whose time is only a lower limit under 60 minutes needs a medic's check before a rescue-chain extraction (owner 2026-12-12). See [C5_SENTINEL_SAR_MVP_SPEC_v1.2.md](C5_SENTINEL_SAR_MVP_SPEC_v1.2.md) §T_injury.
| Tourniquet Warning | Tourniquet per limb | +60m from application | Amber |
| Tourniquet Critical | Tourniquet per limb | +120m from application | Red |
| Reassessment RED | Triage = RED | Every 10m | Prompt |
| Reassessment YELLOW | Triage = YELLOW | Every 30m | Prompt |
| Dead Man's Switch | Medic inactivity | >5m with no events/heartbeat | Supervisor alert |

## Current Implementation Notes

- The static demo now exposes the roles and authorization matrix in the `roles` screen.
- The command screen now shows a local Watchdog Stack panel using the same thresholds above.
- The PostgreSQL v1.2 schema already has a `user_role` enum with `medic`, `pc`, `logistics_officer`, `cc`, `chamal`, and `admin`, plus draft incident confirmation fields and RLS scaffolding.
- Production enforcement must still happen in the API/database layer, not only in the static HTML demo.
