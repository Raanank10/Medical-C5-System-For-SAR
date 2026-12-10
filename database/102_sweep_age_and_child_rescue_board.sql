-- WP-46 server part (owner decisions 2026-12-10). DRAFT - NOT APPLIED. Apply only after the owner
-- approves it in the conversation (CLAUDE.md "No RPC or schema change without approval").
--
-- Inspected live 2026-12-10 (read-only):
-- - trg_project_patient_age fires only on PATIENT_CREATED / QUICK_PATIENT_CREATED (database/093). The
--   MSTART sweep sends QUICK_PATIENT_CREATED on its first tap, before any age is known, so an age
--   chosen in the sweep (מבוגר / ילד / תינוק) never reaches patients.is_pediatric: every other phone
--   and command shows a sweep child as an adult (adult breathing bands, adult evacuation rank, no
--   pediatric dose guard).
-- - get_rescue_patient_board(uuid) ranks a red casualty's breathing as at risk with
--   "vit.rr > 30 or vit.rr < 8" for everyone. The phone's evacuation order (PC/CC) now uses the
--   JumpSTART band for a child under 8 (below 15 or above 45), so the rescue chain and medical
--   command could order a red child differently (rate 31-45 or 8-14).
-- - event_type has no PATIENT_AGE_RECORDED. events_insert_by_role checks the role, not the type,
--   so no policy change is needed.
--
-- 1. New event type PATIENT_AGE_RECORDED (the sweep's age buttons). Also added in the same change to
--    sync-log CLINICAL_EVENTS, index.html SYNC_ELIGIBLE_EVENT_TYPES and src/domain/event-contract.json.
-- 2. trg_project_patient_age also fires on it. project_patient_age() is unchanged: it reads
--    patient_age_group / patient_age from the payload, so a later "מבוגר" corrects a wrong "ילד".
-- 3. get_rescue_patient_board(): the breathing test follows patients.is_pediatric. Live text otherwise
--    unchanged (create or replace keeps its grants and SECURITY DEFINER).
--
-- Deploy order: this file, then sync-log, then the client (PR #172). Verify: the enum value, the
-- trigger definition, the function text, get_advisors; a rolled-back test that a
-- PATIENT_AGE_RECORDED insert sets is_pediatric and that the board ranks a red child at rr 40 as
-- not at risk and at rr 12 as at risk.

alter type public.event_type add value if not exists 'PATIENT_AGE_RECORDED';

drop trigger if exists trg_project_patient_age on public.events;
create trigger trg_project_patient_age
after insert on public.events
for each row
when (new.type::text in ('PATIENT_CREATED','QUICK_PATIENT_CREATED','PATIENT_AGE_RECORDED'))
execute function public.project_patient_age();

CREATE OR REPLACE FUNCTION public.get_rescue_patient_board(p_incident_id uuid)
 RETURNS TABLE(id uuid, visual_id text, optional_name text, identifying_description text, location_json jsonb, access_status text, trap_status text, is_trapped boolean, evac_state text, priority text, evac_order integer, updated_at timestamp with time zone, version integer, evac_point_arrived_at timestamp with time zone, was_trapped boolean)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if coalesce(app.current_user_role()::text not in ('rpc','rcc','admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  return query
  with tq as (
    select t.patient_id, min(t.applied_at) as applied_at
    from tourniquets t
    where t.incident_id = p_incident_id and t.is_active
    group by t.patient_id
  ),
  vit as (
    select distinct on (e.patient_id) e.patient_id,
           upper(e.payload_json->>'avpu') as avpu,
           case when (e.payload_json->>'rr') ~ '^[0-9]+(\.[0-9]+)?$' then (e.payload_json->>'rr')::numeric end as rr
    from events e
    where e.incident_id = p_incident_id and e.type = 'VITALS_RECORDED' and e.patient_id is not null
    order by e.patient_id, e.local_timestamp desc
  ),
  airway as (
    select distinct e.patient_id
    from events e
    where e.incident_id = p_incident_id and e.patient_id is not null
      and (e.type = 'AIRWAY_MANAGED'
           or (e.type = 'INTERVENTION_RECORDED' and coalesce(e.payload_json->>'treatment_label','') like '%נתיב אוויר%'))
  ),
  ranked as (
    select p.*,
           case when tq.applied_at is not null
                then greatest(0, floor(extract(epoch from (now() - tq.applied_at)) / 60))::int end as tq_min,
           case
             when p.current_status::text = 'deceased' or p.current_triage::text = 'black' then 5
             when tq.applied_at is not null and greatest(0, 120 - floor(extract(epoch from (now() - tq.applied_at)) / 60)) < 45 then 0
             when tq.applied_at is not null then 1
             when p.current_triage::text = 'red' and (vit.avpu in ('P','U')
                  or (case when p.is_pediatric then (vit.rr > 45 or vit.rr < 15) else (vit.rr > 30 or vit.rr < 8) end)
                  or airway.patient_id is not null) then 2
             when p.current_triage::text = 'yellow' and p.current_status::text in ('observing','stabilizing') then 3
             else 4
           end as rank_tier
    from patients p
    left join tq on tq.patient_id = p.id
    left join vit on vit.patient_id = p.id
    left join airway on airway.patient_id = p.id
    where p.incident_id = p_incident_id
  ),
  scored as (
    select r.*,
           case when r.rank_tier = 5 then 9000
                when r.rank_tier < 4 then r.rank_tier * 1000 - coalesce(r.tq_min, 0)
                else 4000 + case r.current_triage::text when 'red' then 0 when 'yellow' then 1 when 'green' then 2 when 'black' then 3 else 4 end
           end as score
    from ranked r
  )
  select r.id, r.visual_id, r.optional_name, r.identifying_description, r.location_json,
         r.access_status::text, r.trap_status::text, r.is_trapped,
         case
           when r.current_status::text = 'evacuating' then 'evacuating'
           when r.current_status::text in ('handed_over','evacuated','self_evacuated','closed') then 'evacuated'
           else 'on_site'
         end,
         case
           when r.rank_tier = 5 then 'not_urgent'
           when r.current_triage::text = 'red' or r.tq_min is not null then 'urgent'
           when r.current_triage is null or r.current_triage::text not in ('yellow','green','black') then 'pending'
           else 'not_urgent'
         end,
         (row_number() over (order by r.score, r.id))::int,
         r.updated_at, r.version,
         case when r.current_status::text = 'evacuating' then r.evac_point_arrived_at end,
         app.rescue_patient_was_trapped(r.id, r.access_status::text)
  from scored r
  order by r.score, r.id;
end;
$function$;
