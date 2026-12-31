-- 119: the stored after-action report keeps each casualty's own times (WP-16, debrief page).
-- Owner approved 2026-12-30 in the conversation (the count stops at handover); applied live the same day
-- with apply_migration as 119_report_casualty_timeline. Both live bodies compared by md5 right after.
--
-- Why. The debrief page shows registration and handover only, so a drill cannot show where care
-- stalled in between. Two stored numbers also mislead:
--   - patient_rows.minutes_from_open is when the SERVER received the casualty (patients.created_at).
--     A phone that was offline shows a late registration, even one after its own handover.
--   - tourniquets.max_minutes / over_120_minutes run to the incident's close for a tourniquet that was
--     handed over with the casualty (a handover sets is_active = false and leaves released_at empty).
--     Read live 2026-12-30: one handed over 1 minute after it was applied is counted as 1,805 minutes.
--
-- What changes.
--   1. New app.build_incident_aar_timeline(incident). Minutes from the incident's opening, one decimal,
--      from times already recorded:
--        registered_min     first PATIENT_CREATED / QUICK_PATIENT_CREATED / FIRST_RESPONDER_REPORT,
--                           the phone's clock; without such an event the server's time, and
--                           registered_source says 'server'.
--        first_vitals_min   first VITALS_RECORDED holding at least one reading: a number, a range button
--                           (rr_range / pulse_range), blood pressure or AVPU. "SpO2 not available" alone
--                           is not a reading.
--        evac_arrived_min   patients.evac_point_arrived_at, for a casualty who left the site (114's list
--                           of statuses); evac_place says 'evac_point' or 'ambulance' (the last
--                           destination recorded; an ambulance handover may have no arrival time).
--        handed_over_min    patients.handed_over_at.
--        tourniquets        applied_min, end_min, end and minutes. No limb. end says what stopped the
--                           count: 'released', 'handover', 'close' (still on at the close) or 'unknown'.
--                           'unknown' has no minutes: the casualty died, left alone or was closed with
--                           no release or handover time, or that time is a wrong clock.
--      And tourniquet_times: total, with_time, longest_minutes, over_120_minutes, still_on_at_close and
--      without_minutes. The count stops at release or handover, whichever was recorded first.
--      Wrong clocks: an event stamped over a minute later than the server received it, and any other
--      time over a minute in the future, is left out. An end before its start gives no minutes, never 0.
--      Entries cancelled as a recording mistake (reason 'entry_cancelled') are left out.
--   2. app.build_incident_aar(): the body of 114 plus one key, timeline.
-- Limits.
--   - A phone clock that is slow, or fast by less than its sync delay, cannot be detected.
--   - Registration and vitals are compared with when the server received them. The handover, release and
--     application times are compared only with the time of the report: a fast phone's handover passes once
--     the incident closes after it, and can lengthen or shorten a tourniquet's minutes (review 2026-12-30;
--     no such record existed live that day).
--   - Minutes can be negative: a casualty moved here by merge_incident() from an incident that opened
--     earlier, or a tourniquet time entered from before the opening. True, and not clamped.
--   - A release or cancel that reaches the server after the handover changes no tourniquet row (100), so
--     the count then stops at the handover, and a mistaken entry cancelled that late stays.
--   - After a reopen, 'close' is the latest close; the earlier report version keeps its own.
-- A failure in the new part logs a warning and leaves timeline null; the rest of the report is stored
-- (the close trigger of 068 would otherwise drop all of it). An older report has no timeline key at all.
-- Not changed: every existing key and its meaning; any table, policy or trigger; stored reports (never
-- rebuilt, so only incidents closed after this have the part). rpc / rcc do not get it: 105 passes them
-- a fixed list of keys. Everyone else who reads the stored report gets it, as they get patient_rows,
-- logistics included. No names: casualties appear by visual_id, as in patient_rows.
-- Rollback: re-run app.build_incident_aar() from 114, then drop the new function.

create or replace function app.build_incident_aar_timeline(p_incident_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_open timestamptz;
  v_end timestamptz;
  v_limit timestamptz := now() + interval '1 minute';
  v_result jsonb;
begin
  select coalesce(i.opened_at, i.t_zero), coalesce(i.closed_at, now()) into v_open, v_end
    from incidents i where i.id = p_incident_id;
  if v_open is null then
    return null;
  end if;

  with c as (
    select p.id, p.visual_id, p.created_at, p.transit_destination,
           p.current_status::text in ('evacuating', 'handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased') as left_site,
           (p.current_triage::text = 'black' or p.current_status::text in ('deceased', 'self_evacuated', 'closed')) is true as gone,
           p.handed_over_at as handed_raw,
           case when p.evac_point_arrived_at <= v_limit then p.evac_point_arrived_at end as arrived_at,
           case when p.handed_over_at <= v_limit then p.handed_over_at end as handed_at,
           (select min(e.local_timestamp) from events e
             where e.patient_id = p.id and e.local_timestamp <= e.server_timestamp + interval '1 minute'
               and e.type::text in ('PATIENT_CREATED', 'QUICK_PATIENT_CREATED', 'FIRST_RESPONDER_REPORT')) as reg_at,
           (select min(e.local_timestamp) from events e
             where e.patient_id = p.id and e.local_timestamp <= e.server_timestamp + interval '1 minute' and e.type::text = 'VITALS_RECORDED'
               and coalesce(nullif(e.payload_json->>'pulse', ''), nullif(e.payload_json->>'rr', ''),
                            nullif(e.payload_json->>'spo2', ''), nullif(e.payload_json->>'bp_estimate', ''),
                            nullif(e.payload_json->>'avpu', ''), nullif(e.payload_json->>'bp', ''),
                            nullif(e.payload_json->>'rr_range', ''), nullif(e.payload_json->>'pulse_range', '')) is not null) as vitals_at
      from patients p where p.incident_id = p_incident_id
  ), tq as (
    select t.id, t.patient_id,
           case when t.time_source is distinct from 'unknown' and t.applied_at <= v_limit then t.applied_at end as on_at,
           x.ended_by,
           case x.ended_by when 'released' then t.released_at when 'handover' then c.handed_at when 'close' then v_end end as off_at
      from tourniquets t join c on c.id = t.patient_id
      cross join lateral (select case
        when t.released_at > v_limit or c.handed_raw > v_limit then 'unknown'
        when t.released_at <= coalesce(c.handed_at, t.released_at) then 'released'
        when c.handed_at is not null then 'handover'
        when t.is_active and not c.gone then 'close'
        else 'unknown' end as ended_by) x
     where not exists (select 1 from events e where e.id = t.released_event_id
                         and e.payload_json->>'reason' = 'entry_cancelled')
  ), tm as (
    select tq.*, case when off_at >= on_at then round((extract(epoch from (off_at - on_at)) / 60)::numeric, 1) end as mins
      from tq
  )
  select jsonb_build_object(
    'basis', 'minutes_from_opening',
    'rows', coalesce((select jsonb_agg(jsonb_build_object(
        'visual_id', c.visual_id,
        'registered_min', round((extract(epoch from (coalesce(c.reg_at, c.created_at) - v_open)) / 60)::numeric, 1),
        'registered_source', case when c.reg_at is null then 'server' else 'phone' end,
        'first_vitals_min', round((extract(epoch from (c.vitals_at - v_open)) / 60)::numeric, 1),
        'evac_arrived_min', case when c.left_site then round((extract(epoch from (c.arrived_at - v_open)) / 60)::numeric, 1) end,
        'evac_place', case when not c.left_site then null
                           when c.transit_destination = 'ambulance' and coalesce(c.arrived_at, c.handed_at) is not null then 'ambulance'
                           when c.arrived_at is not null then 'evac_point' end,
        'handed_over_min', round((extract(epoch from (c.handed_at - v_open)) / 60)::numeric, 1),
        'tourniquets', coalesce((select jsonb_agg(jsonb_build_object(
            'applied_min', round((extract(epoch from (tm.on_at - v_open)) / 60)::numeric, 1),
            'end_min', round((extract(epoch from (tm.off_at - v_open)) / 60)::numeric, 1),
            'end', tm.ended_by, 'minutes', tm.mins) order by tm.on_at, tm.id)
          from tm where tm.patient_id = c.id), '[]'::jsonb))
        order by coalesce(c.reg_at, c.created_at), c.visual_id) from c), '[]'::jsonb),
    'tourniquet_times', (select jsonb_build_object(
        'total', count(*), 'with_time', count(mins), 'longest_minutes', max(mins),
        'over_120_minutes', count(*) filter (where mins > 120),
        'still_on_at_close', count(*) filter (where ended_by = 'close'),
        'without_minutes', count(*) filter (where mins is null)) from tm))
  into v_result;
  return v_result;
exception when others then
  raise warning 'build_incident_aar_timeline(%) failed: %', p_incident_id, sqlerrm;
  return null;
end;
$$;
revoke execute on function app.build_incident_aar_timeline(uuid) from public, anon, authenticated;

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
           -- 119
           || jsonb_build_object('timeline', app.build_incident_aar_timeline(p_incident_id))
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
