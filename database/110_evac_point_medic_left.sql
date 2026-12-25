-- WP-32 step 6 (owner 2026-12-25): when the evacuation point has emptied, its medic may be sent
-- elsewhere, so a medic known from before that no longer counts and the PC is asked again when the
-- next patient leaves for it.
-- Changes only what public.get_evac_point_medic() (database/109) returns. Same signature, same roles
-- and access check, no table, column, trigger, policy or stored row changes.
-- * A stay at the point: from the arrival until the patient was handed over, died, was closed, or was
--   taken back to the site (077 clears that arrival, so its event is read). Not at an ambulance.
--   Finished without the arrival tap: a stay of no length, at the handover.
-- * emptied_at: the latest time a stay ended with nobody else there. It stands after the next patient
--   arrives, until a medic is there again. A leave time is never later than when the server got it (a
--   phone clock that is ahead) and never before that patient's own arrival or takeover (one behind).
-- * medic_seen_at: only a medic who received a patient whose stay is after emptied_at.
-- * The medic sent reads status 'left', updated_at = emptied_at, when the answer is from before that
--   time. One not confirmed stays 'assigned', unless a medic received a patient after the send and
--   before emptied_at. One who still counts comes first, then the newest: a refusal of the medic sent
--   next is not hidden by the one before. Nobody ever sent: 'left' with a null id.
-- * A client from before this file treats 'left' as "nobody is there": the reminder returns there too.
-- DRAFT - NOT APPLIED: apply only after the owner approves it in the conversation.
-- No begin/commit: apply_migration runs it in its own transaction.

create or replace function public.get_evac_point_medic(p_incident_id uuid)
returns table(
  id uuid,
  assigned_to uuid,
  medic_name text,
  status text,
  sent_at timestamptz,
  sent_by_name text,
  updated_at timestamptz,
  medic_seen_at timestamptz
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_seen timestamptz;
  v_emptied timestamptz;
  v_took timestamptz;
begin
  if coalesce(app.current_user_role()::text not in
       ('medic', 'paramedic', 'physician', 'pc', 'cc', 'chamal', 'rpc', 'rcc', 'admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  with ended as (
    select p.*,
           case when p.current_status::text = 'evacuating' then 'infinity'::timestamptz
                else greatest(least(p.status_recorded_at, coalesce(e.server_timestamp, p.updated_at)),
                              p.evac_point_arrived_at, p.evac_point_medic_at) end as t_out
      from patients p
      -- The event that set the status, by its time: a handover does not touch status_set_by_event_id (041).
      left join lateral (select max(x.server_timestamp) as server_timestamp from events x
                          where x.patient_id = p.id and x.incident_id = p.incident_id
                            and x.local_timestamp = p.status_recorded_at) e on true
     where p.incident_id = p_incident_id and p.transit_destination is distinct from 'ambulance'
       and ((p.current_status::text = 'evacuating' and coalesce(p.current_triage::text, '') <> 'black')
            or p.current_status::text in ('handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased'))
  ), stay as (
    select d.evac_point_arrived_at as t_in, d.evac_point_medic_at as t_medic, d.t_out
      from ended d where d.evac_point_arrived_at is not null
    union all
    -- Sent to the point and finished without the arrival tap (it is optional): a stay of no length.
    select d.t_out, d.evac_point_medic_at, d.t_out
      from ended d where d.evac_point_arrived_at is null and d.transit_sent_at is not null
       and d.transit_destination = 'evac_point' and d.t_out < 'infinity'
    union all
    -- Taken back to the site: until the first on-site status after that arrival.
    select b.t_in, null, coalesce((
             select min(least(s.local_timestamp, s.server_timestamp)) from events s
              where s.patient_id = b.id and s.incident_id = p_incident_id and s.type::text = 'PATIENT_STATUS_UPDATED'
                and s.local_timestamp > b.t_in
                and s.payload_json->>'status' not in ('evacuating', 'handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased')),
             b.cleared)
      from (select p.id, least(p.evac_point_cleared_at, p.updated_at) as cleared,
                   max(least(a.local_timestamp, a.server_timestamp)) as t_in
              from patients p
              join events a on a.patient_id = p.id and a.incident_id = p.incident_id
                           and a.type::text = 'PATIENT_EVAC_POINT_ARRIVED'
                           and a.local_timestamp < p.evac_point_cleared_at
                           and coalesce(a.payload_json->>'place', '') <> 'ambulance'
             where p.incident_id = p_incident_id and p.evac_point_cleared_at is not null
             group by p.id) b
  ), emptied as (
    select max(s.t_out) as at from stay s
     where s.t_out < 'infinity'
       and not exists (select 1 from stay o where o.t_in < s.t_out and o.t_out > s.t_out)
  )
  select m.at,
         max(s.t_medic) filter (where m.at is null or s.t_out > m.at),
         max(s.t_medic) filter (where s.t_out <= m.at)
    into v_emptied, v_seen, v_took
    from emptied m left join stay s on true
   group by m.at;
  return query
  select r.id, r.assigned_to, left(nullif(btrim(m.display_name), ''), 80),
         case when r.gone or (r.id is null and v_emptied is not null) then 'left' else r.status end,
         r.requested_at, left(r.requested_by_name, 80),
         case when r.gone or (r.id is null and v_emptied is not null) then v_emptied else r.status_updated_at end,
         v_seen
    from (select 1) one
    left join lateral (
      select q.*, g.gone
        from medical_resource_requests q
        cross join lateral (select coalesce(case when q.status = 'assigned' then v_took >= q.requested_at
                                                 else q.status_updated_at <= v_emptied end, false) as gone) g
       where q.incident_id = p_incident_id and q.resource_type = 'evac_point_medic' and q.status <> 'cancelled'
       order by (q.status <> 'denied' and not g.gone) desc, q.requested_at desc, q.id desc
       limit 1) r on true
    left join profiles m on m.id = r.assigned_to;
end;
$function$;
revoke all on function public.get_evac_point_medic(uuid) from public, anon;
grant execute on function public.get_evac_point_medic(uuid) to authenticated;
