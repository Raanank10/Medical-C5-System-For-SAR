-- 100: tourniquet actions reach the one tourniquet they name, and the server does not release a
-- tourniquet past the sender's limit: the event is logged, the tourniquet stays active, command is
-- flagged (owner 2026-11-26 / 2026-11-28 / 2026-11-29: any clinical role may act on a tourniquet
-- another phone recorded).
--
-- Why. project_tourniquet_events() applied TOURNIQUET_REASSESSMENT, TOURNIQUET_CONTEXT_UPDATED and
-- TOURNIQUET_RELEASED to EVERY active tourniquet of that patient on that limb. Two tourniquets on
-- one limb is a normal flow ("הוסף חסם מעל"), so converting one released both, and a check on one
-- was stamped on the other. Once the recording phone follows its server row (client follow-up, not
-- built yet), that bug would stop the alarms of a tourniquet still on the patient.
--
-- What changes.
--  1. app.tourniquet_event_targets(patient, payload): the rows an event acts on.
--       payload.tourniquet_row_id                         -> that row (a server tourniquet).
--       payload.tourniquet_applied_local_event_id (+ _device_id) -> the row created by that
--                                                          TOURNIQUET_APPLIED event (this phone's own).
--       neither                                           -> the old rule, every row on that limb
--                                                          (phones from before V2.99.99).
--     A key that matches no row, or a malformed tourniquet_row_id, acts on nothing: the
--     tourniquet stays active and keeps alarming.
--  2. project_tourniquet_events(): reassessment, context and release use those targets. The
--     TOURNIQUET_APPLIED branch is unchanged.
--  3. project_tourniquet_followups(): a TOURNIQUET_LIMB_RECORDED that names its tourniquet moves
--     that row; without a key the old previous_limb + application_time match is kept.
--     PATIENT_HANDED_OVER is unchanged.
--  4. app.tourniquet_release_refusal(): the server's limits on a release (owner 2026-11-28: "the
--     server should enforce the limits"; 2026-11-29: the phone warns first, and an act past the
--     limit is never lost from the log). Checked per tourniquet row:
--       every reason: the sender must be a clinical role (medic, pc, paramedic, physician, admin).
--       reason entry_cancelled (typo)  -> within 10 minutes of recording it: the cancelling phone's
--                                         clock against the recording phone's clock at the time of
--                                         recording (owner 2026-11-29: the cancelling phone's clock,
--                                         so an offline cancel synced late is judged by when it was
--                                         tapped). No other way out after 10 minutes: a clinical
--                                         role converts it within their limit (owner 2026-11-29).
--       any other reason (conversion)  -> within the sender's role limit from application: medic /
--                                         pc 120 min; paramedic, physician, admin 6 h (owner
--                                         2026-11-26); never while the application time is unknown.
--     A release past a limit is ACCEPTED into the event log (append-only, nothing is lost) but does
--     not release the row: the tourniquet stays active and keeps alarming, and a critical
--     watchdog_alerts row TOURNIQUET_RELEASE_REFUSED is raised for it. sync-log returns that row to
--     the sending phone as a high_risk_flag (payload event_id). An allowed release later, or the
--     handover, resolves it. The limits use the phone's local_timestamp, so they catch old apps
--     and bugs, not a deliberately backdated direct insert.
--
-- Not changed: TOURNIQUET_APPLIED, TOURNIQUET_TIME_RECORDED (081 already moves one row), the
-- event log (append-only, no event is refused here), RLS, sync-log, triggers (no new trigger).
--
-- Deploy order: this migration, then the client (V2.99.99). A client that sends row keys to a
-- server without this file falls back to the old by-limb rule, so the migration goes first.

create schema if not exists app;

-- 1. Which tourniquet rows an event acts on --------------------------------------------------
create or replace function app.tourniquet_event_targets(p_patient uuid, p_payload jsonb)
returns setof uuid
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row text := p_payload->>'tourniquet_row_id';
  v_leid text := p_payload->>'tourniquet_applied_local_event_id';
  v_dev text := p_payload->>'tourniquet_applied_device_id';
begin
  if coalesce(v_row, '') <> '' then
    if v_row ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return query select t.id from tourniquets t where t.id = v_row::uuid and t.patient_id = p_patient;
    end if;
    return; -- a malformed key names nothing: never fall back to every row on the limb
  end if;
  if v_leid is not null and v_leid <> '' then
    return query
      select t.id from tourniquets t
      join events e on e.id = t.applied_event_id
      where t.patient_id = p_patient
        and e.type = 'TOURNIQUET_APPLIED'
        and e.local_event_id = v_leid
        and (v_dev is null or v_dev = '' or e.device_id = v_dev);
    return;
  end if;
  -- Old phones: every row on that limb (or every row when no limb is given), as before.
  return query
    select t.id from tourniquets t
    where t.patient_id = p_patient
      and t.limb = coalesce(p_payload->>'limb', t.limb);
end;
$$;
revoke execute on function app.tourniquet_event_targets(uuid, jsonb) from public, anon, authenticated;

-- 4. The server's limits on a release (defined here because the projection below calls it) ------
-- Returns null when this release may release this row, else the refusal code.
create or replace function app.tourniquet_release_refusal(p_tourniquet uuid, p_event public.events)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reason text := coalesce(p_event.payload_json->>'reason', '');
  v_role text := p_event.actor_role::text;
  v_limit interval;
  v_tq record;
  v_recorded_at timestamptz;
begin
  if v_role is null or v_role not in ('medic','pc','paramedic','physician','admin') then
    return 'TOURNIQUET_RELEASE_ROLE';
  end if;
  select t.applied_at, t.time_source, t.applied_event_id into v_tq from tourniquets t where t.id = p_tourniquet;
  if not found then
    return null;
  end if;

  if v_reason = 'entry_cancelled' then
    -- When the tourniquet was recorded: the TOURNIQUET_APPLIED event's own tap time.
    select e.local_timestamp into v_recorded_at from events e where e.id = v_tq.applied_event_id;
    v_recorded_at := coalesce(v_recorded_at, v_tq.applied_at);
    if v_recorded_at is null or p_event.local_timestamp - v_recorded_at > interval '10 minutes' then
      return 'TOURNIQUET_CANCEL_WINDOW_PASSED';
    end if;
    return null;
  end if;

  v_limit := case v_role when 'medic' then interval '120 minutes' when 'pc' then interval '120 minutes'
                         else interval '6 hours' end;
  if coalesce(v_tq.time_source, '') = 'unknown' or v_tq.applied_at is null then
    return 'TOURNIQUET_TIME_UNKNOWN';
  end if;
  if p_event.local_timestamp - v_tq.applied_at > v_limit then
    return 'TOURNIQUET_CONVERSION_PAST_LIMIT';
  end if;
  return null;
end;
$$;
revoke execute on function app.tourniquet_release_refusal(uuid, public.events) from public, anon, authenticated;

-- 2. Projection: reassessment, context and release act on the targets -------------------------
create or replace function public.project_tourniquet_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_context text;
  v_interval integer;
  v_applied_at timestamptz;
  v_tq record;
  v_refusal text;
begin
  if new.type = 'TOURNIQUET_APPLIED' and new.patient_id is not null then
    v_context := coalesce(new.payload_json->>'clinical_context', 'unknown');
    v_interval := coalesce(
      nullif(new.payload_json->>'reassessment_interval_minutes','')::integer,
      case v_context
        when 'crush_entrapment' then 30
        when 'uncertain' then 30
        when 'unknown' then 30
        when 'arterial_bleed' then 60
        when 'amputation' then 60
        when 'venous_bleed' then 60
        else 60
      end
    );
    v_interval := least(greatest(v_interval, 10), 120);
    v_applied_at := coalesce((new.payload_json->>'application_time')::timestamptz, new.local_timestamp);

    insert into tourniquets (
      incident_id, patient_id, limb, applied_event_id, applied_at, reassessment_due_at,
      clinical_context, reassessment_interval_minutes, next_reassessment_due_at, is_active
    )
    values (
      new.incident_id, new.patient_id, coalesce(new.payload_json->>'limb','unknown'), new.id,
      v_applied_at, v_applied_at + make_interval(mins => v_interval), v_context, v_interval,
      v_applied_at + make_interval(mins => v_interval), true
    )
    on conflict (patient_id, limb, applied_at) do nothing;

  elsif new.type = 'TOURNIQUET_REASSESSMENT' and new.patient_id is not null then
    v_context := coalesce(new.payload_json->>'clinical_context', new.payload_json->>'tourniquet_context', 'unknown');
    v_interval := coalesce(nullif(new.payload_json->>'next_reassessment_interval_minutes','')::integer, nullif(new.payload_json->>'reassessment_interval_minutes','')::integer, 60);
    v_interval := least(greatest(v_interval, 10), 120);

    update tourniquets
    set last_reassessed_event_id = new.id,
        last_reassessment_event_id = new.id,
        last_reassessed_at = new.local_timestamp,
        reassessment_due_at = new.local_timestamp + make_interval(mins => v_interval),
        next_reassessment_due_at = new.local_timestamp + make_interval(mins => v_interval),
        reassessment_interval_minutes = v_interval,
        clinical_context = case when v_context = 'unknown' then clinical_context else v_context end,
        tourniquet_status = coalesce(new.payload_json->>'tourniquet_status', 'reassessed'),
        updated_at = now()
    where id in (select app.tourniquet_event_targets(new.patient_id, new.payload_json))
      and is_active = true;

  elsif new.type = 'TOURNIQUET_CONTEXT_UPDATED' and new.patient_id is not null then
    v_context := coalesce(new.payload_json->>'clinical_context','unknown');
    v_interval := coalesce(nullif(new.payload_json->>'reassessment_interval_minutes','')::integer, 60);
    v_interval := least(greatest(v_interval, 10), 120);

    update tourniquets
    set clinical_context = v_context,
        reassessment_interval_minutes = v_interval,
        reassessment_due_at = new.local_timestamp + make_interval(mins => v_interval),
        next_reassessment_due_at = new.local_timestamp + make_interval(mins => v_interval),
        updated_at = now()
    where id in (select app.tourniquet_event_targets(new.patient_id, new.payload_json))
      and is_active = true;

  elsif new.type = 'TOURNIQUET_RELEASED' and new.patient_id is not null then
    for v_tq in
      select t.id, t.limb, t.applied_at from tourniquets t
      where t.id in (select app.tourniquet_event_targets(new.patient_id, new.payload_json))
        and t.is_active = true
    loop
      v_refusal := app.tourniquet_release_refusal(v_tq.id, new);
      if v_refusal is null then
        update tourniquets
        set is_active = false,
            released_event_id = new.id,
            released_by_event_id = new.id,
            released_at = new.local_timestamp,
            tourniquet_status = 'released',
            updated_at = now()
        where id = v_tq.id;
        update watchdog_alerts
        set resolved_at = coalesce(resolved_at, now()),
            resolved_by_event_id = new.id
        where incident_id = new.incident_id
          and alert_type = 'TOURNIQUET_RELEASE_REFUSED'
          and resolved_at is null
          and payload_json->>'tourniquet_id' = v_tq.id::text;
      else
        -- Kept in the log, not applied: the tourniquet stays active and alarming.
        insert into watchdog_alerts (incident_id, patient_id, actor_id, alert_type, severity, message, payload_json, dedupe_key, triggered_at)
        select new.incident_id, new.patient_id, new.actor_id, 'TOURNIQUET_RELEASE_REFUSED', 'critical',
               'Tourniquet release refused (' || v_refusal || '): the tourniquet stays active',
               jsonb_build_object('event_id', new.id, 'tourniquet_id', v_tq.id, 'limb', v_tq.limb,
                                  'applied_at', v_tq.applied_at, 'refusal', v_refusal,
                                  'reason', new.payload_json->>'reason', 'actor_role', new.actor_role,
                                  'source', 'server_projection'),
               'tq-release-refused:' || new.id || ':' || v_tq.id,
               now()
        where not exists (select 1 from watchdog_alerts wa
                          where wa.incident_id = new.incident_id
                            and wa.dedupe_key = 'tq-release-refused:' || new.id || ':' || v_tq.id);
      end if;
    end loop;
  end if;

  perform silence_resolved_watchdogs_for_event(new.id);
  return new;
end;
$function$;

-- 3. Limb record / correction moves the named tourniquet --------------------------------------
create or replace function public.project_tourniquet_followups()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_limb text;
  v_prev text;
  v_applied timestamptz;
  v_keyed boolean;
begin
  if new.patient_id is null or new.type not in ('TOURNIQUET_LIMB_RECORDED', 'PATIENT_HANDED_OVER') then
    return new;
  end if;

  if new.type = 'PATIENT_HANDED_OVER' then
    begin
      update tourniquets
      set is_active = false,
          updated_at = now()
      where patient_id = new.patient_id
        and is_active = true;
    exception when others then
      null;
    end;
    begin
      update watchdog_alerts
      set resolved_at = coalesce(resolved_at, now()),
          resolved_by_event_id = new.id
      where incident_id = new.incident_id
        and patient_id = new.patient_id
        and alert_type = 'TOURNIQUET_RELEASE_REFUSED'
        and resolved_at is null;
    exception when others then
      null;
    end;
    return new;
  end if;

  v_limb := new.payload_json->>'limb';
  if v_limb is null or v_limb not in ('left_arm','right_arm','left_leg','right_leg','unknown') then
    return new;
  end if;
  v_keyed := coalesce(new.payload_json->>'tourniquet_row_id', new.payload_json->>'tourniquet_applied_local_event_id', '') <> '';

  if v_keyed then
    begin
      update tourniquets
      set limb = v_limb,
          updated_at = now()
      where id in (select app.tourniquet_event_targets(new.patient_id, new.payload_json))
        and is_active = true
        and limb <> v_limb;
    exception when others then
      null; -- e.g. the unique (patient, limb, applied_at) would clash: leave the row as it is
    end;
    return new;
  end if;

  v_prev := coalesce(new.payload_json->>'previous_limb', 'unknown');
  if v_prev = v_limb then
    return new;
  end if;
  begin
    v_applied := (new.payload_json->>'application_time')::timestamptz;
  exception when others then
    v_applied := null;
  end;

  begin
    update tourniquets
    set limb = v_limb,
        updated_at = now()
    where id = (
      select t.id from tourniquets t
      where t.patient_id = new.patient_id
        and t.limb = v_prev
        and t.is_active = true
        and (v_applied is null or t.applied_at = v_applied)
      order by t.applied_at desc
      limit 1
    );
  exception when others then
    null;
  end;
  return new;
end;
$function$;
