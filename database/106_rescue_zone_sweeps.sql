-- Owner 2026-12-24: RPC and RCC should know about every zone a medic swept and how many casualties
-- were found there, an empty zone included ("לא נמצאו פצועים").
-- The medic's sweep summary (MSTART_SWEEP_COMPLETED, database/063) already holds this, but the
-- rescue chain may not read that event (database/074): it also carries clinical counts (colours,
-- tourniquets, airway, missing vitals). This function gives rpc / rcc / admin only the non-clinical
-- part: site, zone, medic, time, total casualties and trapped / immobile. No new event, no change to
-- the events policy or sync-log; past sweeps show up too.
-- Approved by the owner 2026-12-24 ("Apply in a different PR") and applied live with apply_migration (106_rescue_zone_sweeps).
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
      coalesce(nullif(e.payload_json->>'siteId',''), '') as site_id,
      coalesce(nullif(btrim(e.payload_json->>'zone'),''), 'אזור לא צוין') as zone,
      left(coalesce(e.payload_json->>'medicName',''), 80) as medic_name,
      least(e.local_timestamp, now()) as completed_at,
      case when (e.payload_json->>'casualtyCountInSweep') ~ '^[0-9]{1,4}$'
           then (e.payload_json->>'casualtyCountInSweep')::int end as casualty_count,
      -- 'trapped' already counts the immobile ones (sweepCounts in index.html).
      case when (e.payload_json->>'trapped') ~ '^[0-9]{1,4}$'
           then (e.payload_json->>'trapped')::int end as trapped_count
    from events e
    where e.incident_id = p_incident_id
      and e.type = 'MSTART_SWEEP_COMPLETED'
  )
  -- The latest sweep of each zone, with how many times it was swept.
  select distinct on (s.site_id, s.zone)
         s.site_id, s.zone, s.medic_name, s.completed_at, s.casualty_count, s.trapped_count,
         (count(*) over (partition by s.site_id, s.zone))::int
  from s
  order by s.site_id, s.zone, s.completed_at desc;
end;
$function$;

revoke all on function public.get_rescue_zone_sweeps(uuid) from public, anon;
grant execute on function public.get_rescue_zone_sweeps(uuid) to authenticated;
