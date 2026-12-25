-- WP-32 step 6 (owner 2026-12-25): when the evacuation point has emptied, its medic may be sent
-- elsewhere, so a medic known from before that no longer counts and the PC is asked again when the
-- next patient leaves for it.
-- Changes only what public.get_evac_point_medic() (database/109) returns. Same signature, same roles
-- and access check, no table, column, trigger, policy or stored row changes.
-- * The point is empty when nobody is there now (evacuating and arrived, not at an ambulance) and
--   someone was: emptied_at is the latest time such a patient left (handed over, died, closed).
-- * Then medic_seen_at is null, and the latest medic sent reads status 'left', updated_at = emptied_at,
--   when it is from before that time. A medic sent but not confirmed stays 'assigned', unless a
--   medic received a patient after it was sent. With nobody ever sent: 'left' with a null id.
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
begin
  if coalesce(app.current_user_role()::text not in
       ('medic', 'paramedic', 'physician', 'pc', 'cc', 'chamal', 'rpc', 'rcc', 'admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  select max(p.evac_point_medic_at),
         case when not coalesce(bool_or(p.current_status::text = 'evacuating' and p.evac_point_arrived_at is not null
                                        and p.transit_destination is distinct from 'ambulance'), false)
              then max(p.status_recorded_at) filter (
                where p.current_status::text in ('handed_over', 'evacuated', 'self_evacuated', 'closed', 'deceased')
                  and p.evac_point_arrived_at is not null
                  and p.transit_destination is distinct from 'ambulance') end
    into v_seen, v_emptied
    from patients p
   where p.incident_id = p_incident_id;
  return query
  select r.id, r.assigned_to, left(nullif(btrim(m.display_name), ''), 80),
         case when x.gone then 'left' else r.status end,
         r.requested_at, left(r.requested_by_name, 80),
         case when x.gone then v_emptied else r.status_updated_at end,
         case when v_emptied is null or v_seen > v_emptied then v_seen end
    from (select 1) one
    left join lateral (
      select q.* from medical_resource_requests q
       where q.incident_id = p_incident_id and q.resource_type = 'evac_point_medic' and q.status <> 'cancelled'
       order by (q.status <> 'denied') desc, q.requested_at desc, q.id desc
       limit 1) r on true
    cross join lateral (
      select v_emptied is not null
             and case when r.id is null then true
                      when r.status = 'assigned' then coalesce(v_seen >= r.requested_at and v_seen <= v_emptied, false)
                      else r.status_updated_at <= v_emptied end as gone) x
    left join profiles m on m.id = r.assigned_to;
end;
$function$;
revoke all on function public.get_evac_point_medic(uuid) from public, anon;
grant execute on function public.get_evac_point_medic(uuid) to authenticated;
