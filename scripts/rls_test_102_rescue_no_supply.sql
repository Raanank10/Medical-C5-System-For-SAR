-- Rolled-back RLS test for database/102 (owner 2026-11-29): the rescue chain (rpc / rcc) reads no
-- supply data, through any of the five paths 102 closed; logistics and the medical roles keep theirs.
-- Same pattern as rls_test_074: it ends with an error on purpose so nothing persists; the error
-- text is the result. Every item should show the expected value. Uses the synthetic test accounts
-- of the live project, looked up by role; every unit, site, patient, event, supply request and
-- ledger row it needs is created inside the block and rolled back. No drill row is read or touched.
do $test$
declare
  PC   uuid := (select id from profiles where role = 'pc' and is_active order by created_at limit 1);
  RCC  uuid := (select id from profiles where role = 'rcc' and is_active order by created_at limit 1);
  RPC  uuid := (select id from profiles where role = 'rpc' and is_active order by created_at limit 1);
  LOGO uuid := (select id from profiles where role = 'logistics_officer' and is_active order by created_at limit 1);
  M1   uuid := (select id from profiles where role = 'medic' and is_active order by created_at limit 1);
  X uuid := gen_random_uuid();
  P uuid := gen_random_uuid();
  CA uuid; A1 uuid;
  pc_co uuid; pc_pl uuid; rcc_co uuid; rcc_pl uuid; rpc_pl uuid; rpc_co uuid; m1_pl uuid; m1_co uuid;
  r text := ''; n bigint;
begin
  if PC is null or RCC is null or RPC is null or LOGO is null or M1 is null then
    raise exception 'TEST102: a synthetic test account is missing (pc %, rcc %, rpc %, logistics %, medic %)', PC, RCC, RPC, LOGO, M1;
  end if;
  select company_id, platoon_id into pc_co, pc_pl from profiles where id = PC;
  select company_id, platoon_id into rcc_co, rcc_pl from profiles where id = RCC;
  select company_id, platoon_id into rpc_co, rpc_pl from profiles where id = RPC;
  select company_id, platoon_id into m1_co, m1_pl from profiles where id = M1;

  -- Fixtures as the SQL editor (auth.uid() null)
  insert into companies(name, kind) values ('TEST102-CO', 'rescue') returning id into CA;
  insert into platoons(company_id, name) values (CA, 'A1') returning id into A1;
  update profiles set company_id = CA, platoon_id = null where id in (PC, RCC);
  update profiles set platoon_id = A1, company_id = null where id in (RPC, M1);
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id)
    values (X, 'TEST102-X', now(), now(), 'TEST102 X', 'active', now(), CA, A1);
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (X, M1, 'medic', PC);
  insert into patients (id, incident_id, visual_id, t_injury, current_triage, current_status, access_status, pulse_present, breathing_present, created_by)
    values (P, X, 'T102-P', now(), 'red', 'identified', 'trapped', true, true, M1);
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
    (X, P,    M1, 'medic', 'PATIENT_LOCATION_UPDATED', '{"location":{"zone":"B2"}}', 'test102-dev', 'test102-1', now()),
    (X, null, M1, 'medic', 'SUPPLY_REQUEST_CREATED', '{}', 'test102-dev', 'test102-2', now());
  insert into supply_requests (incident_id, requester_id, items_json) values (X, M1, '[{"item":"tourniquets","quantity":2}]');
  insert into inventory_ledger_v12 (incident_id, actor_id, item_type, movement_type, quantity_delta, device_id, local_event_id, patient_id, stock_owner, stock_after, occurred_at)
    values (X, M1, 'tourniquets', 'treatment_consumed', -1, 'test102-dev', 'test102-3', P, 'medic_bag', 3, now());

  -- rpc of platoon A1 and rcc of company A: no supply data on any path; tactical reads unchanged.
  foreach n in array array[1, 2]::bigint[] loop
    perform set_config('request.jwt.claims', json_build_object('sub', case when n = 1 then RPC else RCC end, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    declare who text := case when n = 1 then 'rpc' else 'rcc' end; c bigint;
    begin
      select count(*) into c from incidents where id = X; r := r || who || ' sees site X=' || c || ' (want 1); ';
      select count(*) into c from events where incident_id = X and type = 'PATIENT_LOCATION_UPDATED'; r := r || who || ' location events=' || c || ' (want 1); ';
      select count(*) into c from events where incident_id = X and type::text like 'SUPPLY_REQUEST_%'; r := r || who || ' supply events=' || c || ' (want 0); ';
      select count(*) into c from supply_requests where incident_id = X; r := r || who || ' supply_requests=' || c || ' (want 0); ';
      select count(*) into c from get_supply_request_queue(X); r := r || who || ' queue=' || c || ' (want 0); ';
      select count(*) into c from inventory_ledger_v12 where incident_id = X; r := r || who || ' ledger v12=' || c || ' (want 0); ';
      select count(*) into c from inventory_ledger_v11_archived where incident_id = X or incident_id is null; r := r || who || ' ledger v11=' || c || ' (want 0); ';
      select count(*) into c from get_incident_stock_movements(X); r := r || who || ' stock movements=' || c || ' (want 0); ';
      select count(*) into c from get_rescue_patient_board(X); r := r || who || ' board=' || c || ' (want 1); ';
    end;
    execute 'reset role';
  end loop;

  -- logistics: unchanged (joins any open site; supply events, requests and stock movements, never the ledger table)
  perform set_config('request.jwt.claims', json_build_object('sub', LOGO, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform join_incident(X);
  select count(*) into n from events where incident_id = X and type::text like 'SUPPLY_REQUEST_%'; r := r || 'logistics supply events=' || n || ' (want 1); ';
  select count(*) into n from supply_requests where incident_id = X; r := r || 'logistics supply_requests=' || n || ' (want 1); ';
  select count(*) into n from get_supply_request_queue(X); r := r || 'logistics queue=' || n || ' (want 1); ';
  select count(*) into n from inventory_ledger_v12 where incident_id = X; r := r || 'logistics ledger v12=' || n || ' (want 0, unchanged); ';
  select count(*) into n from get_incident_stock_movements(X); r := r || 'logistics stock movements=' || n || ' (want 1); ';
  execute 'reset role';

  -- pc of company A: unchanged, reads everything
  perform set_config('request.jwt.claims', json_build_object('sub', PC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from events where incident_id = X and type::text like 'SUPPLY_REQUEST_%'; r := r || 'pc supply events=' || n || ' (want 1); ';
  select count(*) into n from supply_requests where incident_id = X; r := r || 'pc supply_requests=' || n || ' (want 1); ';
  select count(*) into n from get_supply_request_queue(X); r := r || 'pc queue=' || n || ' (want 1); ';
  select count(*) into n from inventory_ledger_v12 where incident_id = X; r := r || 'pc ledger v12=' || n || ' (want 1); ';
  select count(*) into n from get_incident_stock_movements(X); r := r || 'pc stock movements=' || n || ' (want 1); ';
  execute 'reset role';

  -- Back to the SQL editor's identity (no auth.uid()) before putting the units back: the unit guard
  -- refuses a pc changing units.
  perform set_config('request.jwt.claims', '', true);
  update profiles set company_id = pc_co, platoon_id = pc_pl where id = PC;
  update profiles set company_id = rcc_co, platoon_id = rcc_pl where id = RCC;
  update profiles set company_id = rpc_co, platoon_id = rpc_pl where id = RPC;
  update profiles set company_id = m1_co, platoon_id = m1_pl where id = M1;
  raise exception 'TEST102 RESULT: %', r;
end
$test$;
