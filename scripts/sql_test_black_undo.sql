-- Rolled-back test of the server side of the black undo (V2.99.121; database/041, no change).
-- It ends with an error on purpose so nothing persists; the error text is the result.
-- Run live 2026-12-27: as wanted.
do $test$
declare
  PC uuid := (select id from profiles where role='pc' and is_active order by created_at limit 1);
  M1 uuid := (select id from profiles where role='medic' and is_active order by created_at limit 1);
  X uuid := gen_random_uuid(); P uuid := gen_random_uuid(); Q uuid := gen_random_uuid(); CA uuid; A1 uuid; s text; r text := '';
begin
  insert into companies(name, kind) values ('TEST-UNDO','rescue') returning id into CA;
  insert into platoons(company_id, name) values (CA,'A1') returning id into A1;
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id) values (X,'TEST-UNDO',now(),now(),'TEST','active',now(),CA,A1);
  insert into patients (id, incident_id, visual_id, t_injury, current_triage, current_status, access_status, created_by) values
   (P,X,'TU-1',now(),'red','stabilizing','trapped',M1),(Q,X,'TU-2',now(),'red','identified','trapped',M1);
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
   (X,P,M1,'medic','PATIENT_TRIAGED_EXPECTANT','{"current_triage":"black"}','tu','1',now()-interval '2 minutes');
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
   (X,P,PC,'pc','PATIENT_TRIAGE_UPDATED','{"triage":"red","previous_triage":"black","black_reversed":true,"reason":"signs_of_life"}','tu','2',now());
  select current_triage||'/'||current_status||'/'||access_status into s from patients where id=P; r := r||'pc undoes a medic''s black after 2 min: '||s||' (want red/stabilizing/trapped); ';
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
   (X,Q,M1,'paramedic','PATIENT_TRIAGED_EXPECTANT','{"current_triage":"black"}','tu','3',now()-interval '2 minutes');
  select version::text into s from patients where id=Q; r := r||'v before='||s;
  insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
   (X,Q,PC,'pc','PATIENT_TRIAGE_UPDATED','{"triage":"red","black_reversed":true}','tu','4',now());
  select current_triage||'/'||current_status||' v='||version into s from patients where id=Q; r := r||' pc within 5 min of a paramedic: '||s||' (want black/deceased, same v)';
  raise exception 'ROLLED BACK. %', r;
end $test$;
