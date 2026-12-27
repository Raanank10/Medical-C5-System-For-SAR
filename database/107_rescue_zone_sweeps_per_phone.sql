-- Fixes database/106 (review of PR #183, 2026-12-24) before anyone relies on it:
-- 1. A sweep summary counts only the patients of the phone that finishes it, in that zone
--    (sweepPatientsForCurrentZone in index.html). 106 kept only the latest sweep per zone, so after
--    medic A finished "קומה 2" with 4 casualties and medic B finished it with 0 of his own, RPC/RCC
--    saw "לא נמצאו פצועים" - a false "zone clear", the one thing the owner asked to avoid.
--    Now: the latest sweep of each phone in the zone, summed. A zone shows 0 only when every phone
--    that swept it found nobody. One phone sweeping a zone again still replaces its own earlier
--    count (its list holds all its patients there).
-- 2. The medic's name came from the phone's payload (free text; a phone with no display name sent
--    the sign-in email). Now it is profiles.display_name of the event's actor_id, which the server
--    sets, or "חובש". All the medics who swept the zone are listed.
-- Same signature, so create or replace keeps the owner, grants, SECURITY DEFINER and search_path.
-- Approved by the owner 2026-12-25 ("Yes") and applied live with apply_migration (107_rescue_zone_sweeps_per_phone).
-- No begin/commit: apply_migration runs it in its own transaction.

create or replace function public.get_rescue_zone_sweeps(p_incident_id uuid)
returns table(
  site_id text,
  zone text,
  medic_name text,
  completed_at timestamptz,
  casualty_count integer,
  trapped_count integer,
  sweeps_in_zone integer
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  -- Same gate as get_rescue_patient_board (database/085).
  if coalesce(app.current_user_role()::text not in ('rpc','rcc','admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  return query
  with s as (
    select
      e.device_id,
      e.actor_id,
      left(coalesce(nullif(e.payload_json->>'siteId',''), ''), 40) as site_id,
      left(coalesce(nullif(btrim(e.payload_json->>'zone'),''), 'אזור לא צוין'), 80) as zone,
      least(e.local_timestamp, now()) as completed_at,
      case when (e.payload_json->>'casualtyCountInSweep') ~ '^[0-9]{1,4}$'
           then (e.payload_json->>'casualtyCountInSweep')::int end as casualty_count,
      -- 'trapped' already counts the immobile ones (sweepCounts in index.html).
      case when (e.payload_json->>'trapped') ~ '^[0-9]{1,4}$'
           then (e.payload_json->>'trapped')::int end as trapped_count
    from events e
    where e.incident_id = p_incident_id
      and e.type = 'MSTART_SWEEP_COMPLETED'
  ),
  -- Each phone's latest sweep of the zone.
  latest as (
    select distinct on (s.site_id, s.zone, s.device_id) s.*
    from s
    order by s.site_id, s.zone, s.device_id, s.completed_at desc
  ),
  times as (
    select s.site_id, s.zone, count(*)::int as n from s group by s.site_id, s.zone
  )
  select l.site_id, l.zone,
         string_agg(distinct coalesce(nullif(btrim(p.display_name),''), 'חובש'), ', '),
         max(l.completed_at),
         sum(l.casualty_count)::int,
         sum(l.trapped_count)::int,
         t.n
  from latest l
  join times t on t.site_id = l.site_id and t.zone = l.zone
  left join profiles p on p.id = l.actor_id
  group by l.site_id, l.zone, t.n;
end;
$function$;
