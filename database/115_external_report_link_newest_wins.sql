-- 115: an old link or unlink of an external report that arrives late no longer undoes a newer one
-- (WP-37, docs/GAP_CLOSURE_PLAN.md; the "known limit" in 069). NOT APPLIED LIVE: waits for the
-- owner's approval.
--
-- Why. external_patient_links keeps no trace of an unlink, so a link recorded offline before the
-- unlink but pushed after it came back. The opposite happened too: an unlink recorded offline before a
-- newer link removed that newer link.
--
-- What changes: public.project_evacuation_tracking(), the EXTERNAL_REPORT_LINKED branch only. The
-- events log already holds every link and unlink, so no tombstone table is needed: an event with a
-- newer one for the same report and patient (by phone time, never later than its arrival) is not
-- applied. It stays in the log, and a low conflict_log row names the newer event.
-- Everything else is 069's body (live md5 fa827dc9a2ab1353bc2e3007909ca24f, read again 2026-12-27).
-- Known limit: "newest" is by the phones' clocks. A phone whose clock is slow by more than the gap
-- between two decisions loses its later one (today the last to arrive wins instead). The phone then
-- shows the server's state (V2.99.118), so the person sees it was not applied and can tap again.
-- Not changed: tables, policies, triggers, sync-log.
-- Rollback: re-run public.project_evacuation_tracking() from 069.

create or replace function public.project_evacuation_tracking()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_destination text;
  v_mda text;
  v_report_id uuid;
  v_source text;
  v_linked text;
  v_ref text;
  v_at timestamptz;
  v_newer uuid;
begin
  if new.type in ('PATIENT_HANDED_OVER','PATIENT_EVACUATION_UPDATED') and new.patient_id is not null then
    v_destination := nullif(btrim(coalesce(new.payload_json->>'destination_facility','')), '');
    -- Pre-V2.99.33 clients sent the placeholder 'pending'; it is not a destination.
    if v_destination = 'pending' then v_destination := null; end if;
    v_mda := new.payload_json->>'mda_classification';
    if v_mda is not null and v_mda not in ('minor','anxiety','moderate','serious','critical','deceased') then
      v_mda := null;
    end if;

    if v_destination is not null or v_mda is not null then
      update patients
      set evacuation_destination = coalesce(v_destination, evacuation_destination),
          mda_classification = coalesce(v_mda, mda_classification),
          evacuation_updated_at = new.local_timestamp,
          updated_at = now(),
          version = version + 1
      where id = new.patient_id
        and (evacuation_updated_at is null or evacuation_updated_at <= new.local_timestamp);
    end if;

  elsif new.type = 'EXTERNAL_REPORT_CREATED' then
    v_source := new.payload_json->>'source';
    if v_source is null or v_source not in ('mda','united_hatzalah','yedidim','police','idf','civilian','other') then
      v_source := 'other';
    end if;

    insert into external_reports (
      incident_id, source, external_reference,
      reported_red, reported_yellow, reported_green, reported_black,
      evacuation_destination, notes, created_by, source_event_id
    )
    values (
      new.incident_id,
      v_source::external_source,
      left(new.payload_json->>'external_reference', 200),
      case when new.payload_json->>'reported_red' ~ '^[0-9]{1,5}$' then (new.payload_json->>'reported_red')::integer else 0 end,
      case when new.payload_json->>'reported_yellow' ~ '^[0-9]{1,5}$' then (new.payload_json->>'reported_yellow')::integer else 0 end,
      case when new.payload_json->>'reported_green' ~ '^[0-9]{1,5}$' then (new.payload_json->>'reported_green')::integer else 0 end,
      case when new.payload_json->>'reported_black' ~ '^[0-9]{1,5}$' then (new.payload_json->>'reported_black')::integer else 0 end,
      nullif(btrim(coalesce(new.payload_json->>'evacuation_destination','')), ''),
      nullif(btrim(coalesce(new.payload_json->>'notes','')), ''),
      new.actor_id,
      new.id
    )
    on conflict (source_event_id) where source_event_id is not null do nothing
    returning id into v_report_id;

    -- Kept in the payload (not events.patient_id) so a report about a patient this device never
    -- synced cannot fail the events FK and lose the report itself.
    v_linked := new.payload_json->>'linked_patient_id';
    if v_report_id is not null and v_linked ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      insert into external_patient_links (external_report_id, patient_id, match_score, match_reason, linked_by)
      select v_report_id, p.id, 100, jsonb_build_object('method','manual_late_update','event_id',new.id), new.actor_id
      from patients p
      where p.id = v_linked::uuid and p.incident_id = new.incident_id
      on conflict (external_report_id, patient_id) do nothing;
    end if;

  elsif new.type = 'EXTERNAL_REPORT_LINKED' and new.patient_id is not null
        and new.actor_role::text in ('pc','cc','chamal','physician','admin') then
    v_linked := new.payload_json->>'external_report_id';
    if v_linked ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      select er.id into v_report_id from external_reports er
      where er.id = v_linked::uuid and er.incident_id = new.incident_id;
    end if;
    if v_report_id is null then
      v_ref := left(new.payload_json->>'external_reference', 200);
      if v_ref is not null then
        select er.id into v_report_id from external_reports er
        where er.incident_id = new.incident_id and er.external_reference = v_ref
        order by er.created_at limit 1;
      end if;
    end if;

    if v_report_id is not null
       and exists (select 1 from patients p where p.id = new.patient_id and p.incident_id = new.incident_id) then
      -- 115: the newest decision by phone time wins, whichever arrives first. A phone clock ahead of
      -- the server never counts as later than its arrival.
      v_at := least(new.local_timestamp, now());
      select er.external_reference into v_ref from external_reports er where er.id = v_report_id;
      select e.id into v_newer from events e
      where e.incident_id = new.incident_id and e.patient_id = new.patient_id
        and e.type = 'EXTERNAL_REPORT_LINKED' and e.id <> new.id
        and e.actor_role::text in ('pc','cc','chamal','physician','admin')
        and (e.payload_json->>'external_report_id' = v_report_id::text
             or (coalesce(e.payload_json->>'external_report_id', '') = '' and e.payload_json->>'external_reference' = v_ref))
        and least(e.local_timestamp, e.server_timestamp) > v_at
      order by least(e.local_timestamp, e.server_timestamp) desc limit 1;

      if v_newer is not null then
        insert into conflict_log (incident_id, event_id, patient_id, actor_id, conflict_type, severity, human_value, reason, description, payload_json)
        values (new.incident_id, new.id, new.patient_id, new.actor_id, 'EXTERNAL_REPORT_LINK_OUT_OF_DATE', 'low',
                coalesce(new.payload_json->>'action', 'link'), 'newer_decision_exists',
                'An older link / unlink of an external report arrived after a newer one and was not applied',
                jsonb_build_object('external_report_id', v_report_id, 'newer_event_id', v_newer));
      elsif new.payload_json->>'action' = 'unlink' then
        delete from external_patient_links
        where external_report_id = v_report_id and patient_id = new.patient_id;
      else
        insert into external_patient_links (external_report_id, patient_id, match_score, match_reason, linked_by)
        values (v_report_id, new.patient_id, 100,
                jsonb_build_object('method','manual_link','event_id',new.id), new.actor_id)
        on conflict (external_report_id, patient_id) do nothing;
      end if;
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function public.project_evacuation_tracking() from public, anon, authenticated;
