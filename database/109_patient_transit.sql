-- WP-32 step 4 (owner 2026-11-26 / 2026-11-28 / 2026-12-25): follow a patient from the extraction to
-- the destination, so the team carrying them is never lost.
-- 1. patients gets the trip: where to (the site's evacuation point or an ambulance), when it was sent
--    and by whom, and when a medic took the patient over at the evacuation point.
-- 2. A trigger of its own fills them from the events the phones already send (PATIENT_STATUS_UPDATED
--    'evacuating', PATIENT_EXTRACTED, PATIENT_EVAC_POINT_ARRIVED). project_patient_state() and
--    project_patient_extracted() (099) are not changed.
-- 3. get_patient_transit() gives the medical roles and rpc / rcc the open trips of an incident. No
--    colour, vitals or treatment; a black patient is left out for everyone (no clock, owner).
-- 4. project_evac_point_arrival() (077): the same code, plus one condition: the patient must belong to
--    the event's incident. rpc / rcc can send the arrival from now on.
-- No policy change: events_insert_by_role already lets rpc / rcc insert; sync-log is what keeps them
-- from sending PATIENT_EVAC_POINT_ARRIVED today, and gets that type for them in the same change.
-- Order: this file, then sync-log, then the client.
-- DRAFT - NOT APPLIED: apply only after the owner approves it in the conversation.
-- No begin/commit: apply_migration runs it in its own transaction.

alter table patients
  add column if not exists transit_destination text
    check (transit_destination in ('evac_point', 'ambulance')),
  add column if not exists transit_sent_at timestamptz,
  add column if not exists transit_sent_by uuid references profiles(id) on delete set null,
  add column if not exists evac_point_medic_at timestamptz;

create or replace function public.project_evac_point_arrival()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_at timestamptz;
  v_status text;
begin
  if new.patient_id is null then
    return new;
  end if;

  if new.type = 'PATIENT_EVAC_POINT_ARRIVED' then
    v_at := least(new.local_timestamp, now());
    update patients
    set evac_point_arrived_at = v_at,
        evac_point_arrived_role = new.actor_role::text,
        updated_at = now(),
        version = version + 1
    where id = new.patient_id and incident_id = new.incident_id
      and (evac_point_arrived_at is null or evac_point_arrived_at > v_at)
      and (evac_point_cleared_at is null or evac_point_cleared_at < v_at);

  elsif new.type = 'PATIENT_STATUS_UPDATED' then
    -- Read after project_patient_state() ran (trigger order above).
    select current_status::text into v_status from patients where id = new.patient_id and incident_id = new.incident_id;
    if v_status is not null
       and v_status not in ('evacuating','handed_over','deceased','closed','self_evacuated') then
      -- Also when no arrival is stored yet: an arrival recorded before this status, pushed late
      -- by an offline phone, is out of date and must not mark the patient as waiting.
      update patients
      set evac_point_arrived_at = case when evac_point_arrived_at < new.local_timestamp then null else evac_point_arrived_at end,
          evac_point_arrived_role = case when evac_point_arrived_at < new.local_timestamp then null else evac_point_arrived_role end,
          evac_point_cleared_at = new.local_timestamp,
          updated_at = now(),
          version = version + 1
      where id = new.patient_id and incident_id = new.incident_id
        and (evac_point_cleared_at is null or evac_point_cleared_at < new.local_timestamp);
    end if;
  end if;

  return new;
end;
$function$;
revoke execute on function public.project_evac_point_arrival() from public, anon, authenticated;

create or replace function app.project_patient_transit()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v record;
  v_at timestamptz := least(new.local_timestamp, now());
  v_dest text;
  v_medic boolean;
  v_from uuid;
begin
  if new.patient_id is null then
    return new;
  end if;
  -- Runs after the status, extraction and arrival triggers (name order), so it reads their result.
  select current_status::text as status, status_set_by_event_id, status_recorded_at, transit_sent_at, evac_point_cleared_at
    into v
    from patients
   where id = new.patient_id and incident_id = new.incident_id
     for update;
  if not found then
    return new;
  end if;

  if new.type::text = 'PATIENT_EVAC_POINT_ARRIVED' then
    if new.actor_role::text not in ('medic', 'paramedic', 'physician', 'pc', 'admin', 'rpc', 'rcc') then
      return new;
    end if;
    -- Recorded before the patient was taken back to the site: out of date (as in 077).
    if v.evac_point_cleared_at is not null and v.evac_point_cleared_at >= v_at then
      return new;
    end if;
    -- A medical role that marks the arrival is there; the rescue chain says whether a medic is.
    v_medic := new.actor_role::text in ('medic', 'paramedic', 'physician', 'pc', 'admin')
               or coalesce(new.payload_json->>'medic_present', '') = 'true';
    v_dest := new.payload_json->>'place';
    update patients
       set evac_point_medic_at = case when v_medic then least(coalesce(evac_point_medic_at, v_at), v_at) else evac_point_medic_at end,
           -- Sent to an ambulance that was not there and brought to the evacuation point, or the reverse.
           transit_destination = case when v_dest in ('evac_point', 'ambulance') then v_dest else transit_destination end,
           updated_at = now(), version = version + 1
     where id = new.patient_id;
    return new;
  end if;

  if v.status = 'evacuating' then
    -- Only the event that made (or keeps) the patient evacuating: a refused extraction, or a status
    -- that lost the authority tie-break, changes nothing.
    if v.status_set_by_event_id is distinct from new.id then
      if new.type::text = 'PATIENT_STATUS_UPDATED' and new.payload_json->>'status' <> 'evacuating' then
        -- "Back at the site" that syncs after the next send: that send started a new trip.
        if new.payload_json->>'status' not in ('handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased')
           and v.transit_sent_at < v_at and v.status_recorded_at > v_at then
          select actor_id into v_from from events where id = v.status_set_by_event_id;
          update patients
             set transit_sent_at = least(v.status_recorded_at, now()), transit_sent_by = v_from,
                 evac_point_medic_at = case when evac_point_medic_at < v_at then null else evac_point_medic_at end,
                 evac_point_arrived_role = case when evac_point_arrived_at < v_at then null else evac_point_arrived_role end,
                 evac_point_arrived_at = case when evac_point_arrived_at < v_at then null else evac_point_arrived_at end,
                 evac_point_cleared_at = greatest(coalesce(evac_point_cleared_at, v_at), v_at),
                 updated_at = now(), version = version + 1
           where id = new.patient_id;
        end if;
      elsif v_at < v.transit_sent_at and (v.evac_point_cleared_at is null or v.evac_point_cleared_at < v_at) then
        -- An earlier send of the same trip, pushed late by an offline phone: the clock starts there.
        update patients
           set transit_sent_at = v_at, transit_sent_by = new.actor_id, updated_at = now(), version = version + 1
         where id = new.patient_id;
      end if;
      return new;
    end if;
    v_dest := case when coalesce(new.payload_json->>'destination', new.payload_json->>'next', '') = 'ambulance'
                   then 'ambulance' else 'evac_point' end;
    update patients
       set transit_destination = v_dest,
           -- The same trip marked again (two phones) keeps its first send: the clock never restarts.
           transit_sent_by = case when transit_sent_at is null or v_at < transit_sent_at then new.actor_id else transit_sent_by end,
           transit_sent_at = least(coalesce(transit_sent_at, v_at), v_at),
           -- A new trip: an arrival older than the send (its own send was refused) is not this trip's.
           evac_point_medic_at = case when transit_sent_at is null and evac_point_medic_at < v_at then null else evac_point_medic_at end,
           evac_point_arrived_role = case when transit_sent_at is null and evac_point_arrived_at < v_at then null else evac_point_arrived_role end,
           evac_point_arrived_at = case when transit_sent_at is null and evac_point_arrived_at < v_at then null else evac_point_arrived_at end,
           updated_at = now(), version = version + 1
     where id = new.patient_id;
  elsif new.type::text = 'PATIENT_STATUS_UPDATED'
        and v.status not in ('handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased')
        and v.transit_sent_at is not null then
    -- On site (whichever phone clock was first): no trip is open, a later send starts a new one.
    update patients
       set transit_destination = null, transit_sent_at = null, transit_sent_by = null, evac_point_medic_at = null,
           updated_at = now(), version = version + 1
     where id = new.patient_id;
  end if;
  return new;
end;
$function$;
revoke execute on function app.project_patient_transit() from public, anon, authenticated;

-- "patient_transit" sorts after trg_project_patient_extracted and every trg_project_patient_state*.
drop trigger if exists trg_project_patient_transit on events;
create trigger trg_project_patient_transit
after insert on events
for each row
when (new.type::text in ('PATIENT_STATUS_UPDATED', 'PATIENT_EXTRACTED', 'PATIENT_EVAC_POINT_ARRIVED'))
execute function app.project_patient_transit();

create or replace function public.get_patient_transit(p_incident_id uuid)
returns table(
  id uuid,
  destination text,
  sent_at timestamptz,
  sent_by_name text,
  sent_by_role text,
  arrived_at timestamptz,
  arrived_role text,
  medic_at timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if coalesce(app.current_user_role()::text not in
       ('medic', 'paramedic', 'physician', 'pc', 'cc', 'chamal', 'rpc', 'rcc', 'admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  return query
  select p.id,
         coalesce(p.transit_destination, 'evac_point'),
         -- Sent before this file was applied: the status time, as the phones read it since WP-40.
         coalesce(p.transit_sent_at, p.status_recorded_at),
         left(nullif(btrim(s.display_name), ''), 80),
         s.role::text,
         p.evac_point_arrived_at,
         p.evac_point_arrived_role,
         p.evac_point_medic_at
    from patients p
    left join profiles s on s.id = p.transit_sent_by
   where p.incident_id = p_incident_id
     and p.current_status::text = 'evacuating'
     and coalesce(p.current_triage::text, '') <> 'black';
end;
$function$;
revoke all on function public.get_patient_transit(uuid) from public, anon;
grant execute on function public.get_patient_transit(uuid) to authenticated;
