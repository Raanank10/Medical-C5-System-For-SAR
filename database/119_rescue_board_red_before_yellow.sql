-- Every red casualty comes before a stabilized yellow in the evacuation order (owner 2026-12-30).
-- A red with AVPU A (or V), normal breathing, no active tourniquet and no airway care was in the last
-- step, below "yellow, stabilizing / observing", on the phone and on the rescue board alike. A weak
-- radial pulse is red since V2.99.130, so raising such a casualty to red moved it DOWN the list.
-- Order now: tourniquet near 120 min, tourniquet, red at risk (consciousness, breathing, airway),
-- other red, stabilized yellow, everyone else, the dead last. Same as evacuationPriorityRank (index.html).
-- Only the order changes: columns, priority (urgent / pending / not_urgent), access check, owner,
-- grants, SECURITY DEFINER and search_path stay (create or replace).
-- Written against the live text (read-only 2026-12-30, md5 97d2c1c66aeca79ff1653d57342eff96 = database/104).
-- NOT APPLIED YET: waits for the owner's approval. Without it the phones of medical command already use
-- the new order while the rescue chain's board keeps the old one.
-- Rollback: run database/104 again.
-- No begin/commit: apply_migration runs it in its own transaction.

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
           case when (e.payload_json->>'rr') ~ '^[0-9]+(\.[0-9]+)?$' then (e.payload_json->>'rr')::numeric
                -- 103: a quick range button sends rr null + rr_range; read it as the phone does
                -- (RR_RANGE_FOR_TRIAGE in index.html), so both orders agree.
                else case e.payload_json->>'rr_range'
                       when '<10' then 9 when '10-30' then 16 when '>30' then 35
                       when '<15' then 12 when '15-45' then 30 when '>45' then 50 end
           end as rr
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
             when p.current_status::text = 'deceased' or p.current_triage::text = 'black' then 6
             when tq.applied_at is not null and greatest(0, 120 - floor(extract(epoch from (now() - tq.applied_at)) / 60)) < 45 then 0
             when tq.applied_at is not null then 1
             when p.current_triage::text = 'red' and (vit.avpu in ('P','U')
                  or (case when p.is_pediatric then (vit.rr > 45 or vit.rr < 15) else (vit.rr > 30 or vit.rr < 10) end)
                  or airway.patient_id is not null) then 2
             when p.current_triage::text = 'red' then 3 -- 119: every red before a stabilized yellow
             when p.current_triage::text = 'yellow' and p.current_status::text in ('observing','stabilizing') then 4
             else 5
           end as rank_tier
    from patients p
    left join tq on tq.patient_id = p.id
    left join vit on vit.patient_id = p.id
    left join airway on airway.patient_id = p.id
    where p.incident_id = p_incident_id
  ),
  scored as (
    select r.*,
           case when r.rank_tier = 6 then 9000
                when r.rank_tier < 5 then r.rank_tier * 1000 - coalesce(r.tq_min, 0)
                else 5000 + case r.current_triage::text when 'red' then 0 when 'yellow' then 1 when 'green' then 2 when 'black' then 3 else 4 end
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
           when r.rank_tier = 6 then 'not_urgent'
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
