-- 108: the rescue chain's phones get each trapped casualty's entrapment start from the server
-- (owner 2026-12-25, "2a go, 108").
--
-- Why. RPC / RCC read casualties only through get_rescue_patient_board() (database/074/085), which
-- gives no time at all. A casualty the RCC's phone first hears of from the board is stamped with the
-- moment that phone received it, and that phone may not have the incident's times either. So the
-- RCC card counted the entrapment from the wrong moment: "לכוד לפחות 5 דק׳" for a casualty trapped
-- since the alert an hour earlier, and the 60-minute rule (medic present at the release, crush
-- syndrome) fired late or not at all on the rescue chain's phones. The server already knows the
-- right start: database/099 computes it for the report and for the extraction check.
--
-- What. public.get_rescue_entrapment_starts(p_incident_id) returns, for each casualty of the incident
-- whose access is trapped, partial or blocked ("אין גישה" counts as trapped, owner 2026-11-20):
--   id, entrapment_start, start_source
-- The start is the one database/099 uses, unchanged: the earliest of the site's official T0, the
-- incident's alert time (t_zero) and opening (opened_at), the casualty's injury time when it is a
-- real one (t_injury_source 'entered', or the 'incident_open' default), and the casualty's
-- registration (created_at), leaving out any time more than one minute in the future. Ties go to the
-- incident's time. start_source: 'alert', 'opened', 'entered' or 'registration'; the phone shows a
-- registration start as a lower limit ("לפחות"), as it does for its own registrations.
-- No clinical data: no triage, vitals, injury or treatment; only a time and where it came from.
--
-- Access: the same gate as get_rescue_patient_board (rpc / rcc / admin and
-- app.can_read_incident_patients), SECURITY DEFINER with a fixed search_path, execute for
-- authenticated only. Read-only (stable); it writes nothing.
--
-- The phone (index.html pullRescueEntrapmentStarts, after the board) takes the earlier of its own
-- clock and this start, and keeps working when the function is missing (before this file is applied).
--
-- Not changed: get_rescue_patient_board (its RETURNS TABLE stays as it is), app.project_patient_extracted
-- (099), patients.t_injury.
--
-- Rollback: drop function if exists public.get_rescue_entrapment_starts(uuid);
-- No begin/commit: apply_migration runs it in its own transaction.

create or replace function public.get_rescue_entrapment_starts(p_incident_id uuid)
returns table(
  id uuid,
  entrapment_start timestamptz,
  start_source text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_limit timestamptz := now() + interval '1 minute';
  v_t0 timestamptz;
  v_opened timestamptz;
begin
  if coalesce(app.current_user_role()::text not in ('rpc','rcc','admin'), true)
     or not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  -- As database/099: v_t0 is the earlier of the site's official T0 and the incident's alert time.
  select least(case when a.official_t0 <= v_limit then a.official_t0 end,
               case when i.t_zero <= v_limit then i.t_zero end),
         case when i.opened_at <= v_limit then i.opened_at end
    into v_t0, v_opened
    from incidents i left join incident_site_authority a on a.incident_id = i.id
   where i.id = p_incident_id;
  return query
  with c as (
    select p.id as pid,
           least(v_t0, v_opened) as c_incident,
           case when p.t_injury_source in ('entered', 'incident_open') and p.t_injury <= v_limit
                then p.t_injury end as c_injury,
           p.t_injury_source,
           case when p.created_at <= v_limit then p.created_at end as c_registered
      from patients p
     where p.incident_id = p_incident_id
       and p.access_status::text in ('trapped', 'partial', 'blocked')
  ), s as (
    select c.*, least(c.c_incident, c.c_injury, c.c_registered) as start_at from c
  )
  select s.pid,
         s.start_at,
         case
           when s.start_at is null then null
           when s.start_at = s.c_incident and s.start_at = v_t0 then 'alert'
           when s.start_at = s.c_incident then 'opened'
           when s.start_at = s.c_injury and s.t_injury_source = 'entered' then 'entered'
           when s.start_at = s.c_injury then 'alert'
           else 'registration'
         end
    from s;
end;
$function$;

revoke all on function public.get_rescue_entrapment_starts(uuid) from public, anon;
grant execute on function public.get_rescue_entrapment_starts(uuid) to authenticated;
