-- WP-48 server part (owner decisions 2026-12-10). APPLIED LIVE 2026-12-11 (owner approval in the
-- conversation, apply_migration "103_sweep_age_and_child_rescue_board"). Verified live the same day in
-- a rolled-back block (medic correction wins, stale age ignored, rpc refused, cross-incident untouched,
-- board: child at rr 40 not ahead, child at "<15" ahead of a red adult); advisors: no new finding.
-- Number: 102 is taken live by PR #174 (102_rescue_chain_no_supply, applied 2026-12-10).
--
-- Inspected live 2026-12-10/11 (read-only; Postgres 17.6):
-- - trg_project_patient_age fires only on PATIENT_CREATED / QUICK_PATIENT_CREATED (database/093). The
--   MSTART sweep sends QUICK_PATIENT_CREATED on its first tap, before any age is known, so an age
--   chosen in the sweep (מבוגר / ילד / תינוק) never reaches patients.is_pediatric.
-- - get_rescue_patient_board(uuid) (md5 763bef006f57ab0dd3440ff62d617c14 before this file; the live
--   text has no "-- 085: only while..." comment that the repo's 085 has) ranks a red casualty's
--   breathing with "vit.rr > 30 or vit.rr < 8" for everyone and reads only a counted rr.
-- - app.can_write_clinical_event(): medic, pc, paramedic. events_insert_by_role checks the role, not
--   the type, and admits non-clinical roles for any type.
--
-- 1. event_type PATIENT_AGE_RECORDED (the sweep's age buttons). Also in this change: sync-log
--    CLINICAL_EVENTS, index.html SYNC_ELIGIBLE_EVENT_TYPES, src/domain/event-contract.json.
-- 2. patients.age_recorded_at + project_patient_age_recorded(), a trigger of its own (093's
--    project_patient_age() and its trigger are unchanged). It applies an age event only when:
--    - the actor is clinical (medic, pc, paramedic, physician, admin), so a direct REST insert by
--      rpc / rcc / cc / chamal / logistics cannot change the pediatric flag;
--    - the patient belongs to the event's incident;
--    - it was recorded (local_timestamp) no earlier than the age already applied, so a stale "ילד"
--      or "מבוגר" pushed late from an offline phone cannot undo a newer correction.
-- 3. get_rescue_patient_board(): the breathing test follows patients.is_pediatric (child below 15 or
--    above 45, adult unchanged), and a quick range button counts like the phone reads it. Live text
--    otherwise unchanged (create or replace keeps owner, grants, SECURITY DEFINER, search_path).
--
-- Deploy order: this file, then sync-log, then merge PR #172 (the client sends PATIENT_AGE_RECORDED;
-- an older sync-log quarantines it as FORBIDDEN_ACTOR_ROLE and the phone does not resend it).
-- Verify: scripts/rls_test_103_sweep_age.sql (rolled back), get_advisors, and the checks at its end.
-- No begin/commit: apply_migration runs the file in its own transaction (and records it). For a manual
-- run, wrap it in begin/commit.
-- The full form's PATIENT_CREATED age (093) does not set age_recorded_at, so a later sweep age
-- event of any time overrides it; today a sweep age only goes on sweep-created patients.

alter type public.event_type add value if not exists 'PATIENT_AGE_RECORDED';

alter table public.patients add column if not exists age_recorded_at timestamptz;
comment on column public.patients.age_recorded_at is
  'local_timestamp of the PATIENT_AGE_RECORDED event last applied to is_pediatric / pediatric_age_years (database/103). An older one arriving later is ignored.';

create or replace function public.project_patient_age_recorded()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_group text := new.payload_json->>'patient_age_group';
  -- never later than the server's clock: a phone running fast cannot lock the age against a later
  -- correction (rls-sync-reviewer 2026-12-11)
  v_at timestamptz := least(coalesce(new.local_timestamp, now()), now());
  v_age integer;
  v_pediatric boolean;
begin
  if new.patient_id is null or v_group is null or v_group not in ('pediatric', 'adult') then
    return new;
  end if;
  if not (app.can_write_clinical_event(new.actor_role) or new.actor_role in ('physician', 'admin')) then
    raise warning 'project_patient_age_recorded: role % may not set the age (event %)', new.actor_role, new.id;
    return new;
  end if;
  begin
    if (new.payload_json->>'patient_age') ~ '^[0-9]{1,3}$' then
      v_age := (new.payload_json->>'patient_age')::integer;
    end if;
    v_pediatric := v_group = 'pediatric' or (v_age is not null and v_age < 8);
    update patients p
       set is_pediatric = v_pediatric,
           pediatric_age_years = case when v_pediatric then v_age end,
           age_recorded_at = v_at,
           updated_at = now(),
           version = coalesce(p.version, 0) + 1
     where p.id = new.patient_id
       and p.incident_id = new.incident_id
       and (p.age_recorded_at is null or p.age_recorded_at <= v_at);
  exception when others then
    raise warning 'project_patient_age_recorded: % (event %)', sqlerrm, new.id;
  end;
  return new;
end;
$function$;

revoke all on function public.project_patient_age_recorded() from public, anon, authenticated;

create or replace trigger trg_project_patient_age_recorded
after insert on public.events
for each row
when (new.type::text = 'PATIENT_AGE_RECORDED')
execute function public.project_patient_age_recorded();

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
