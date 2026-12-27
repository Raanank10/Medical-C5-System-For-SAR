-- 114: the stored after-action report says how long casualties waited at the נאפ״ל (WP-32 step 2,
-- docs/GAP_CLOSURE_PLAN.md). NOT APPLIED LIVE: waits for the owner's approval.
--
-- Why. The report counts who was still at the evacuation point at the close (rescue part, 085) but
-- not how long anyone waited there, so a drill cannot show whether the 30-minute rule held.
--
-- What changes.
--   1. New app.build_incident_aar_evac_point(incident): from patients.evac_point_arrived_at (077) to
--      handed_over_at. Counts, median and longest wait of those handed over; over 30 minutes; those
--      still waiting at the close and the longest of them; those who left with no handover time
--      (counted, never given an invented duration). Black / deceased casualties are counted apart and
--      never timed (owner 2026-11-19: no waiting alert for black). Patients who went to an
--      ambulance (109, transit_destination) are one count of their own (owner 2026-12-27): arrival
--      marked, or handed over there with no arrival tap (a medic only completes MIST).
--      A patient on site again whose arrival stayed on the record is not counted.
--      Limits: the destination is the last one recorded, so one marked at the נאפ״ל and then sent to
--      an ambulance counts only there; one marked at an ambulance and then at the נאפ״ל has a wait
--      from the first arrival, as on the phones.
--   2. app.build_incident_aar(): the live body (092, read live 2026-12-27, only its indentation
--      differs) plus one key, evac_point, and the rescue part's "at the נאפ״ל at the close" leaves out
--      patients at an ambulance.
-- Not changed: any table, policy or trigger; stored reports (never rebuilt; an older version simply
-- has no evac_point part). The rescue chain does not get the new part: 105 passes rpc / rcc a fixed
-- list of keys.
-- Rollback: re-run app.build_incident_aar() from 092, then drop the new function.

create or replace function app.build_incident_aar_evac_point(p_incident_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  with inc as (
    select coalesce(i.closed_at, now()) as v_end from incidents i where i.id = p_incident_id
  ), arrived as (
    select p.current_status::text as status, coalesce(p.transit_destination = 'ambulance', false) as at_ambulance,
           (p.current_triage::text = 'black' or p.current_status::text = 'deceased') is true as is_black,
           extract(epoch from (p.handed_over_at - p.evac_point_arrived_at)) / 60 as handover_min,
           greatest(extract(epoch from ((select v_end from inc) - p.evac_point_arrived_at)) / 60, 0) as to_close_min
    from patients p
    where p.incident_id = p_incident_id
      and p.current_status::text in ('evacuating', 'handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased')
      and (p.evac_point_arrived_at is not null
           or (p.transit_destination = 'ambulance' and p.handed_over_at is not null))
  ), timed as (
    -- A handover stamped before the arrival (two phone clocks) has no usable duration.
    select a.*, a.status = 'evacuating' and a.handover_min is null as waiting,
           case when a.handover_min >= 0 then a.handover_min end as wait_min
    from arrived a where not a.is_black and not a.at_ambulance
  )
  select jsonb_build_object(
    'arrived', count(*),
    'left_with_time', count(wait_min),
    'median_minutes', round((percentile_cont(0.5) within group (order by wait_min))::numeric, 1),
    'longest_minutes', round(max(wait_min)),
    'over_30_minutes', count(*) filter (where wait_min > 30 or (waiting and to_close_min > 30)),
    'waiting_at_close', count(*) filter (where waiting),
    'longest_waiting_at_close_minutes', round(max(to_close_min) filter (where waiting)),
    'left_time_unknown', count(*) filter (where wait_min is null and not waiting),
    'black_arrived', (select count(*) from arrived where is_black and not at_ambulance),
    'ambulance_arrived', (select count(*) from arrived where at_ambulance))
  from timed
$$;
revoke execute on function app.build_incident_aar_evac_point(uuid) from public, anon, authenticated;

create or replace function app.build_incident_aar(p_incident_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select r || jsonb_build_object('incident',
           coalesce(r->'incident', '{}'::jsonb)
           || jsonb_build_object('incident_types', (select to_jsonb(i.incident_types) from incidents i where i.id = p_incident_id)))
           -- 114
           || jsonb_build_object('evac_point', app.build_incident_aar_evac_point(p_incident_id))
  from (
    -- Live body as of 085; 114: not those at an ambulance.
    select app.build_incident_aar_ext(p_incident_id) || jsonb_build_object(
      'rescue', (
        select jsonb_build_object(
          'total', count(*),
          'ever_trapped', count(*) filter (where x.was_trapped),
          'extracted', count(*) filter (where x.was_trapped and not x.trapped_now),
          'trapped_at_close', count(*) filter (where x.trapped_now),
          'at_evac_point_at_close', count(*) filter (where x.status = 'evacuating' and x.evac_point_arrived_at is not null
                                                            and x.transit_destination is distinct from 'ambulance'),
          'evacuated', count(*) filter (where x.status in ('handed_over', 'evacuated', 'self_evacuated', 'closed')))
        from (select app.rescue_patient_was_trapped(p.id, p.access_status::text) as was_trapped,
                     coalesce(p.access_status::text, '') in ('trapped', 'partial', 'blocked')
                       and coalesce(p.current_status::text, '') not in ('evacuating', 'handed_over', 'evacuated', 'self_evacuated', 'closed') as trapped_now,
                     p.current_status::text as status, p.evac_point_arrived_at, p.transit_destination
              from patients p where p.incident_id = p_incident_id) x)) as r
  ) s
$$;
revoke execute on function app.build_incident_aar(uuid) from public, anon, authenticated;
