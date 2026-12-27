-- 105: the rescue chain (rpc / rcc) reads only the rescue part of a stored after-action report
-- (owner 2026-12-10).
--
-- Owner approved 2026-12-12 in the conversation; applied live 2026-12-12 with apply_migration as
-- 105_rescue_chain_aar_rescue_only (103-104 are held by #172, already live). Base re-read live the
-- same day: get_incident_aar_reports unchanged since 2026-12-10 (md5 compared).
--
-- Why. get_incident_aar_reports() (SECURITY DEFINER, last rebuilt by database/096) returns the
-- full stored report_json to any member of the incident and to an rcc who can see it. A stored
-- report holds patient_rows (each patient's triage, status, tourniquets, MDA classification,
-- minutes to handover), tourniquets, alerts_by_type, mda_vs_field, golden_hour, supply_consumed,
-- supply_requests_by_status, medical_requests and external_reports with MDA links: the clinical
-- picture database/074 hides from the rescue chain, and the supply data 102 closed. Read live
-- 2026-12-10: 7 stored reports, the newest with all of those keys. The aar_reports table itself is
-- closed to rpc / rcc (aar_read_command: app.is_command_role(), which excludes them), so this
-- function is the only path.
--
-- What rpc / rcc get. Per stored report: kind, version, generated_at, closed_at, incident (visual
-- id, location, type, company, platoon, opened / closed, duration, false alarm, closed with
-- override) and rescue (counts only: total, ever trapped, extracted, trapped at close, at the
-- evacuation point at close, evacuated; built by app.build_incident_aar). The same counts the
-- rescue panel shows; no patient row, colour, status, tourniquet, vitals or supply. A report
-- stored before the rescue part existed simply has no rescue key. late_records_after_close (a
-- count of late events) stays. Every other role: unchanged, byte for byte.
--
-- Client. renderIncidentReport() already defaults every missing section; index.html (same PR)
-- shows rpc / rcc only the header and the rescue box, so they never see medical boxes reading 0.

create or replace function public.get_incident_aar_reports(p_incident_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_role text := app.current_user_role()::text;
  v_inc incidents;
  v_rescue boolean;
begin
  if v_role is null then
    raise exception 'no active profile' using errcode = '42501';
  end if;
  select * into v_inc from incidents where id = p_incident_id;
  if not found then
    raise exception 'incident % not found', p_incident_id using errcode = 'P0002';
  end if;
  -- 096: a member whose access the CC ended no longer reads the stored reports.
  if not (exists (select 1 from incident_memberships m where m.incident_id = p_incident_id and m.profile_id = auth.uid()
                  and m.access_ended_at is null)
          or (v_role in ('pc','rcc','cc','chamal','physician','admin') and app.can_view_incident(p_incident_id))) then
    raise exception 'access denied to the reports of incident %', p_incident_id using errcode = '42501';
  end if;
  -- 105: the rescue chain gets the rescue part of each report only (owner 2026-12-10).
  v_rescue := v_role in ('rpc','rcc');
  return jsonb_build_object(
    'incident_id', p_incident_id,
    'status', v_inc.status,
    'closed_at', v_inc.closed_at,
    'late_records_after_close', case when v_inc.status = 'closed' and v_inc.closed_at is not null
      then (select count(*) from events e where e.incident_id = p_incident_id and e.server_timestamp > v_inc.closed_at
              and e.type not in ('INCIDENT_CLOSED','INCIDENT_REOPENED')) else 0 end,
    'reports', coalesce((select jsonb_agg(jsonb_build_object('version', (r.report_json->>'version')::int, 'generated_at', r.generated_at,
                                                             'report', case when v_rescue
                                                               then jsonb_strip_nulls(jsonb_build_object(
                                                                      'kind', r.report_json->'kind',
                                                                      'version', r.report_json->'version',
                                                                      'generated_at', r.report_json->'generated_at',
                                                                      'closed_at', r.report_json->'closed_at',
                                                                      'incident', r.report_json->'incident',
                                                                      'rescue', r.report_json->'rescue'))
                                                               else r.report_json end)
                                          order by (r.report_json->>'version')::int desc, r.generated_at desc)
                         from aar_reports r where r.incident_id = p_incident_id), '[]'::jsonb));
end;
$function$;
