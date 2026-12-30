-- 118: a red patient stays in active_red_patients until a vehicle takes them (owner 2026-12-28, as WP-33).
-- Only change against 037: 'evacuating' (on the way to the evacuation point, waiting there, or in an
-- ambulance before the MIST handover) no longer removes a red from the count. handed_over_patients
-- still includes 'evacuating', so such a patient is in both numbers.
-- red_patients_per_active_medic uses the same count and rises with it.
-- No column, grant, RLS policy, trigger or data change. Undo: run the view from 037 again.
-- incident_command_state takes the new rule at each incident's next refresh (next clinical event or watchdog alert).

create or replace view vw_kpi_incident_command_summary as
with patient_counts as (
  select
    incident_id,
    count(*) filter (where current_triage = 'red' and current_status not in ('handed_over','closed','self_evacuated','deceased')) as active_red_patients,
    count(*) filter (where needs_full_assessment = true and current_status not in ('evacuating','handed_over','closed','self_evacuated','deceased')) as patients_missing_full_vitals,
    count(*) filter (where current_status in ('evacuating','handed_over')) as handed_over_patients,
    count(*) as total_patients
  from patients
  group by incident_id
), alert_counts as (
  select
    incident_id,
    count(*) filter (where resolved_at is null) as active_watchdog_alerts
  from watchdog_alerts
  group by incident_id
), medic_counts as (
  select
    incident_id,
    count(*) filter (where last_heartbeat_at < now() - interval '5 minutes') as dead_man_switch_active,
    count(*) filter (where last_heartbeat_at >= now() - interval '5 minutes') as active_medics
  from device_presence
  group by incident_id
)
select
  i.id as incident_id,
  coalesce(pc.active_red_patients, 0) as active_red_patients,
  coalesce(pc.patients_missing_full_vitals, 0) as patients_missing_full_vitals,
  coalesce(pc.handed_over_patients, 0) as handed_over_patients,
  coalesce(pc.total_patients, 0) as total_patients,
  coalesce(ac.active_watchdog_alerts, 0) as active_watchdog_alerts,
  coalesce(mc.dead_man_switch_active, 0) as dead_man_switch_active,
  coalesce(pc.active_red_patients, 0)::numeric / nullif(coalesce(mc.active_medics, 0), 0) as red_patients_per_active_medic,
  i.status as status
from incidents i
left join patient_counts pc on pc.incident_id = i.id
left join alert_counts ac on ac.incident_id = i.id
left join medic_counts mc on mc.incident_id = i.id;
