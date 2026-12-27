-- Rolled-back test for database/116 (RPC / RCC see who is marked dead, V2.99.120). It ends with an
-- error on purpose so nothing persists; the error text is the result. Uses the live project's
-- synthetic accounts, looked up by role; everything else is created inside and rolled back.
-- Run live 2026-12-27 right after 116 was applied: every item as wanted.
do $test$
declare
  RCC uuid := (select id from profiles where role = 'rcc' and is_active order by created_at limit 1);
  RPC uuid := (select id from profiles where role = 'rpc' and is_active order by created_at limit 1);
  PC  uuid := (select id from profiles where role = 'pc' and is_active order by created_at limit 1);
  M1  uuid := (select id from profiles where role = 'medic' and is_active order by created_at limit 1);
  LO  uuid := (select id from profiles where role = 'logistics_officer' and is_active order by created_at limit 1);
  X uuid := gen_random_uuid(); Z uuid := gen_random_uuid();
  P_DEAD uuid := gen_random_uuid(); P_LIVE uuid := gen_random_uuid(); P_NEW uuid := gen_random_uuid(); P_FAR uuid := gen_random_uuid();
  CA uuid; CB uuid; A1 uuid; B1 uuid; u uuid; s text; n int; r text := '';
begin
  insert into companies(name, kind) values ('TEST116-A', 'rescue') returning id into CA;
  insert into companies(name, kind) values ('TEST116-B', 'rescue') returning id into CB;
  insert into platoons(company_id, name) values (CA, 'A1') returning id into A1;
  insert into platoons(company_id, name) values (CB, 'B1') returning id into B1;
  update profiles set company_id = CA, platoon_id = null where id in (RCC, PC);
  update profiles set platoon_id = A1, company_id = null where id in (M1, RPC);
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id) values
    (X, 'TEST116-X', now() - interval '90 minutes', now(), 'TEST116 X', 'active', now() - interval '90 minutes', CA, A1),
    (Z, 'TEST116-Z', now() - interval '90 minutes', now(), 'TEST116 Z', 'active', now() - interval '90 minutes', CB, B1);
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (X, M1, 'medic', PC);
  insert into patients (id, incident_id, visual_id, t_injury, current_triage, current_status, access_status, created_by) values
    (P_DEAD, X, 'T116-DEAD', now(), 'red', 'identified', 'trapped', M1),
    (P_LIVE, X, 'T116-LIVE', now(), 'green', 'identified', 'trapped', M1),
    (P_NEW,  X, 'T116-NEW',  now(), 'pending', 'identified', 'trapped', M1),
    (P_FAR,  Z, 'T116-FAR',  now(), 'black', 'deceased', 'trapped', M1);
  perform set_config('request.jwt.claims', json_build_object('sub', RCC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from get_rescue_suspected_dead(X); r := r || 'before the mark=' || n || ' (want 0); ';
  execute 'reset role';
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
    values (X, P_DEAD, M1, 'medic', 'PATIENT_TRIAGED_EXPECTANT', '{}', 'test116-dev', 't116-1', now() - interval '8 minutes');
  foreach u in array array[RCC, RPC] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select string_agg(case d.id when P_DEAD then 'DEAD' else 'OTHER' end, ',') into s from get_rescue_suspected_dead(X) d;
    r := r || case u when RCC then 'rcc' else 'rpc' end || ' sees ' || coalesce(s, '-') || ' (want DEAD); ';
    begin perform * from get_rescue_suspected_dead(Z); r := r || 'FAIL other company read; ';
    exception when insufficient_privilege then r := r || 'other company refused ok; '; end;
    select count(*) into n from patients where incident_id = X; r := r || 'patients rows=' || n || ' (want 0); ';
    execute 'reset role';
  end loop;
  foreach u in array array[M1, PC, LO] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    begin perform * from get_rescue_suspected_dead(X); r := r || 'FAIL non-rescue role read; ';
    exception when insufficient_privilege then r := r || 'non-rescue refused ok; '; end;
    execute 'reset role';
  end loop;
  -- 90 minutes trapped: the rescue chain frees the dead without a medic, not the living.
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
    (X, P_DEAD, RCC, 'rcc', 'PATIENT_EXTRACTED', '{}', 'test116-dev', 't116-2', now()),
    (X, P_LIVE, RCC, 'rcc', 'PATIENT_EXTRACTED', '{}', 'test116-dev', 't116-3', now()),
    (X, P_NEW,  RCC, 'rcc', 'PATIENT_EXTRACTED', '{}', 'test116-dev', 't116-4', now());
  select string_agg(visual_id || ':' || access_status || '/' || current_status, ' ' order by visual_id) into s from patients where incident_id = X;
  r := r || 'extracted -> ' || s || ' (want DEAD free/deceased, LIVE and NEW trapped/identified); ';
  -- A corrected triage takes the mark away.
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
    values (X, P_DEAD, M1, 'medic', 'PATIENT_TRIAGE_UPDATED', '{"triage":"yellow"}', 'test116-dev', 't116-5', now());
  perform set_config('request.jwt.claims', json_build_object('sub', RCC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from get_rescue_suspected_dead(X); r := r || 'after a correction=' || n || ' (want 0); ';
  execute 'reset role';
  raise exception 'ROLLED BACK. %', r;
end;
$test$;
