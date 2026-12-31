-- Rolled-back RLS test for database/105 (owner 2026-12-10): rpc / rcc get only the rescue part of a
-- stored after-action report; every other role gets the full report. Same pattern as rls_test_074 /
-- rls_test_102: it ends with an error on purpose so nothing persists; the error text is the result.
-- Uses the synthetic test accounts of the live project, looked up by role; the unit, site and stored
-- report it needs are created inside the block and rolled back. No drill row is read or touched.
do $test$
declare
  PC   uuid := (select id from profiles where role = 'pc' and is_active order by created_at limit 1);
  CC   uuid := (select id from profiles where role = 'cc' and is_active order by created_at limit 1);
  RCC  uuid := (select id from profiles where role = 'rcc' and is_active order by created_at limit 1);
  RPC  uuid := (select id from profiles where role = 'rpc' and is_active order by created_at limit 1);
  M1   uuid := (select id from profiles where role = 'medic' and is_active order by created_at limit 1);
  M2   uuid := (select id from profiles where role = 'medic' and is_active order by created_at offset 1 limit 1);
  PHY  uuid := (select id from profiles where role = 'physician' and is_active order by created_at limit 1);
  CHM  uuid := (select id from profiles where role = 'chamal' and is_active order by created_at limit 1);
  ADM  uuid := (select id from profiles where role = 'admin' and is_active order by created_at limit 1);
  X uuid := gen_random_uuid();
  CA uuid; A1 uuid;
  pc_co uuid; pc_pl uuid; rcc_co uuid; rcc_pl uuid; rpc_pl uuid; rpc_co uuid;
  r text := ''; j jsonb; rep jsonb; who text;
  full_report jsonb := jsonb_build_object(
    'kind', 'incident_aar_statistics', 'version', 1, 'generated_at', now(), 'closed_at', now(),
    'incident', jsonb_build_object('visual_id', 'TEST105-X', 'location_name', 'TEST105 X'),
    'rescue', jsonb_build_object('total', 2, 'ever_trapped', 1, 'extracted', 1, 'trapped_at_close', 0, 'at_evac_point_at_close', 0, 'evacuated', 2),
    'patients', jsonb_build_object('total', 2, 'by_triage', jsonb_build_object('red', 1, 'green', 1)),
    'patient_rows', jsonb_build_array(jsonb_build_object('visual_id', 'T105-1', 'triage', 'red', 'tourniquets', 1)),
    'tourniquets', jsonb_build_object('total', 1), 'alerts_by_type', jsonb_build_object('TOURNIQUET_TIME_WARNING', 1),
    'mda_vs_field', '[]'::jsonb, 'golden_hour', jsonb_build_object('handed_over_within_60', 1),
    'timeline', jsonb_build_object('rows', jsonb_build_array(jsonb_build_object('visual_id', 'P-01', 'first_vitals_min', 3))),
    'supply_consumed', jsonb_build_object('tourniquets', 1), 'supply_requests_by_status', jsonb_build_object('requested', 1),
    'medical_requests', '{}'::jsonb, 'external_reports', jsonb_build_object('total', 0));
  forbidden text[] := array['patients','patient_rows','tourniquets','alerts_by_type','mda_vs_field','golden_hour','timeline',
                            'supply_consumed','supply_requests_by_status','medical_requests','external_reports'];
begin
  if PC is null or CC is null or RCC is null or RPC is null then
    raise exception 'TEST105: a synthetic test account is missing (pc %, cc %, rcc %, rpc %)', PC, CC, RCC, RPC;
  end if;
  select company_id, platoon_id into pc_co, pc_pl from profiles where id = PC;
  select company_id, platoon_id into rcc_co, rcc_pl from profiles where id = RCC;
  select company_id, platoon_id into rpc_co, rpc_pl from profiles where id = RPC;

  -- Fixtures as the SQL editor (auth.uid() null)
  insert into companies(name, kind) values ('TEST105-CO', 'rescue') returning id into CA;
  insert into platoons(company_id, name) values (CA, 'A1') returning id into A1;
  update profiles set company_id = CA, platoon_id = null where id in (PC, RCC);
  update profiles set platoon_id = A1, company_id = null where id = RPC;
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id)
    values (X, 'TEST105-X', now(), now(), 'TEST105 X', 'active', now(), CA, A1);
  -- The rpc reads stored reports through his membership (the function's role list has no rpc).
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (X, RPC, 'rpc', CC);
  -- A medic member reads the full report; a medic whose access the CC ended is refused (096).
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (X, M1, 'medic', CC);
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by, access_ended_at) values (X, M2, 'medic', CC, now());
  insert into aar_reports (incident_id, report_json) values (X, full_report);

  foreach who in array array['rpc','rcc','pc','cc','medic','physician','chamal','admin','ended_medic'] loop
    perform set_config('request.jwt.claims', json_build_object('sub',
      case who when 'rpc' then RPC when 'rcc' then RCC when 'pc' then PC when 'cc' then CC when 'medic' then M1 when 'physician' then PHY
               when 'chamal' then CHM when 'admin' then ADM else M2 end, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin
      j := get_incident_aar_reports(X);
      rep := j->'reports'->0->'report';
      if who in ('rpc','rcc') then
        r := r || who || ' keys=' || (select string_agg(k, ',' order by k) from jsonb_object_keys(rep) k)
               || ' (want closed_at,generated_at,incident,kind,rescue,version); '
               || who || ' forbidden keys=' || (select count(*) from unnest(forbidden) f where rep ? f) || ' (want 0); '
               || who || ' rescue.extracted=' || coalesce(rep->'rescue'->>'extracted', 'null') || ' (want 1); ';
      elsif who = 'ended_medic' then
        r := r || 'FAIL ended medic read the reports; ';
      else
        r := r || who || ' full report=' || (rep = full_report) || ' (want true); ';
      end if;
    exception when others then
      r := r || who || case when who = 'ended_medic' and sqlerrm like 'access denied%' then ' refused (want refused); ' else ' ERROR ' || sqlerrm || '; ' end;
    end;
    execute 'reset role';
  end loop;

  perform set_config('request.jwt.claims', '', true);
  update profiles set company_id = pc_co, platoon_id = pc_pl where id = PC;
  update profiles set company_id = rcc_co, platoon_id = rcc_pl where id = RCC;
  update profiles set company_id = rpc_co, platoon_id = rpc_pl where id = RPC;
  raise exception 'TEST105 RESULT: %', r;
end
$test$;
