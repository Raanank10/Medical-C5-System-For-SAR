-- Local scenario test for database/110 (the evacuation point emptied: its medic no longer counts).
-- Runs on a THROWAWAY Postgres, never on the live project. It runs the 109 test first (stub schema,
-- 077, 109), then loads 110 and checks it. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_110_evac_point_medic_left.sql
-- Expected result: the last line reads N/N.
\ir sql_test_109_patient_transit.sql
alter table events add column server_timestamp timestamptz default now();
alter table patients alter column updated_at set default now();
\ir ../database/110_evac_point_medic_left.sql
create or replace function app.can_read_incident_patients(uuid) returns boolean language sql as $$ select $1 <> 'aaaaaaaa-0000-0000-0000-000000000002' $$;
truncate results;
set t.role = 'pc';
create function inc(k int) returns uuid language sql as $$ select ('bbbbbbbb-0000-0000-0000-0000000000'||lpad(k::text,2,'0'))::uuid $$;
-- k: incident; a patient with status, minutes since the status, arrival, medic, destination
create function pt(k int, st text, st_min int, arr int, med int, dest text default 'evac_point') returns void language sql as $$
  insert into patients(id, incident_id, current_triage, current_status, status_recorded_at, evac_point_arrived_at, evac_point_medic_at, transit_destination)
  values (gen_random_uuid(), inc(k), 'yellow', st, now()-make_interval(mins=>st_min), now()-make_interval(mins=>arr), now()-make_interval(mins=>med), dest) $$;
create function rq(k int, st text, sent int, upd int) returns void language sql as $$
  insert into medical_resource_requests(incident_id, request_kind, resource_type, urgency, status, assigned_to, requested_at, status_updated_at, origin_device_id, origin_client_request_id)
  values (inc(k), 'reinforcement', 'evac_point_medic', 'immediate', st, '00000000-0000-0000-0000-00000000000a', now()-make_interval(mins=>sent), now()-make_interval(mins=>upd), 'dev', gen_random_uuid()::text) $$;
create function rd(k int) returns text language sql as $$ select coalesce(status,'-')||'/'||coalesce(mins(updated_at)::text,'-')||'/'||coalesce(mins(medic_seen_at)::text,'-') from get_evac_point_medic(inc(k)) $$;
select chk('nothing yet', rd(1)='-/-/-');
select rq(2,'arrived',30,25); select chk('a medic waiting for the first patient stands', rd(2)='arrived/25/-');
select pt(2,'evacuating',20,15,15); select chk('a patient is there', rd(2)='arrived/25/15');
select pt(2,'handed_over',5,18,18); select chk('one left, one still there', rd(2)='arrived/25/15');
update patients set current_status='handed_over', status_recorded_at=now()-interval '3 minutes' where incident_id=inc(2) and current_status='evacuating';
select chk('the last one left', rd(2)='left/3/-');
select pt(2,'evacuating',1,null,null); select chk('the next one on the way: still left', rd(2)='left/3/-');
select rq(2,'assigned',1,1); select chk('a new medic sent counts', rd(2)='assigned/1/-');
select pt(3,'handed_over',5,18,18); select chk('nobody was ever sent', rd(3)='left/5/-');
select rq(4,'assigned',20,20); select pt(4,'handed_over',5,18,18); select chk('sent, took a patient without answering', rd(4)='left/5/-');
select rq(5,'assigned',10,10); select pt(5,'handed_over',5,18,18); select chk('sent for the next patient while the first was there', rd(5)='assigned/10/-');
select rq(6,'acknowledged',30,30); select pt(6,'handed_over',5,18,18); select chk('"already there" from before', rd(6)='left/5/-');
select rq(7,'acknowledged',2,2); select pt(7,'handed_over',5,18,18); select chk('"already there" said after it emptied', rd(7)='acknowledged/2/-');
select rq(8,'arrived',30,25); select pt(8,'handed_over',5,18,18,'ambulance'); select chk('an ambulance patient does not empty the point', rd(8)='arrived/25/-');
select rq(9,'arrived',30,25); select pt(9,'handed_over',5,null,null,null); select chk('a handover at the site does not either', rd(9)='arrived/25/-');
update patients set transit_destination='evac_point', transit_sent_at=now()-interval '20 minutes' where incident_id=inc(9); select chk('sent there and handed over without the arrival tap: emptied', rd(9)='left/5/-');
select pt(9,'evacuating',9,8,8); select chk('... not while someone else is there', rd(9)='arrived/25/8');
select rq(10,'arrived',30,25); select pt(10,'deceased',4,18,18); select chk('a death there: no living patient left', rd(10)='left/4/-');
select rq(11,'denied',30,25); select pt(11,'handed_over',5,18,18); select chk('an old refusal is not repeated', rd(11)='left/5/-');
-- after the reviews
select rq(12,'arrived',40,35); select pt(12,'handed_over',20,30,30); select rq(12,'denied',5,2); select chk('the next medic refused: said, not hidden by the one before', rd(12)='denied/2/-');
select pt(13,'handed_over',7,9,5); select chk('handover phone behind: never before the takeover', rd(13)='left/5/-');
select rq(14,'arrived',40,1); select pt(14,'handed_over',-30,30,30); select chk('handover phone ahead: a medic who came after the server got it counts', rd(14)='left/0/-');
update patients set updated_at=now()-interval '6 minutes' where incident_id=inc(14); select chk('... and the leave time is when the server got it', rd(14)='arrived/1/-');
select pt(15,'handed_over',20,30,30); select pt(15,'handed_over',3,10,10,'ambulance'); select chk('a medic at an ambulance is not at the point', rd(15)='left/20/-');
select rq(16,'arrived',40,35); select pt(16,'handed_over',8,30,30); select pt(16,'evacuating',12,1,null); select chk('the next one arrived and found nobody: the old medic does not come back', rd(16)='left/8/-');
update patients set evac_point_medic_at=now() where incident_id=inc(16) and current_status='evacuating'; select chk('a medic took them', rd(16)='left/8/0');
select rq(17,'arrived',40,35); insert into patients(id, incident_id, current_triage, current_status, status_recorded_at, evac_point_cleared_at) values ('20000000-0000-0000-0000-000000000017', inc(17), 'yellow', 'stabilizing', now()-interval '6 minutes', now()-interval '6 minutes');
select chk('on the site, never at the point: nothing emptied', rd(17)='arrived/35/-');
alter table events disable trigger all;
insert into events(incident_id, patient_id, type, payload_json, local_timestamp, server_timestamp) values (inc(17), '20000000-0000-0000-0000-000000000017', 'PATIENT_EVAC_POINT_ARRIVED', '{"place":"evac_point"}', now()-interval '20 minutes', now()-interval '20 minutes');
alter table events enable trigger all;
select chk('taken back to the site: the point emptied', rd(17)='left/6/-');
alter table events disable trigger all;
insert into events(incident_id, patient_id, type, payload_json, local_timestamp, server_timestamp) select inc(17), '20000000-0000-0000-0000-000000000017', 'PATIENT_STATUS_UPDATED', '{"status":"stabilizing"}', now()-make_interval(mins=>x), now()-make_interval(mins=>x) from unnest(array[15,6]) x;
alter table events enable trigger all;
select chk('a later on-site status does not move it', rd(17)='left/15/-');
select rq(18,'arrived',60,55); select pt(18,'handed_over',10,40,40); select pt(18,'evacuating',30,20,20); select pt(18,'handed_over',4,18,18); select chk('never empty since the first arrival', rd(18)='arrived/55/18' or rd(18)='arrived/55/20');
select rq(19,'arrived',60,55); select pt(19,'handed_over',10,40,40);
alter table events disable trigger all;
insert into events(id, incident_id, patient_id, type, local_timestamp, server_timestamp) select '30000000-0000-0000-0000-000000000019', inc(19), id, 'PATIENT_STATUS_UPDATED', now()-interval '50 minutes', now()-interval '50 minutes' from patients where incident_id=inc(19);
insert into events(incident_id, patient_id, type, local_timestamp, server_timestamp) select inc(19), id, 'PATIENT_STATUS_UPDATED', status_recorded_at, now()-interval '9 minutes' from patients where incident_id=inc(19);
alter table events enable trigger all;
update patients set status_set_by_event_id='30000000-0000-0000-0000-000000000019' where incident_id=inc(19);
select chk('the handover''s own event counts, not the send that status_set_by_event_id still names', rd(19)='left/10/-');
select chk('logistics and another incident denied', deniedm('logistics_officer', inc(1)) and deniedm('pc','aaaaaaaa-0000-0000-0000-000000000002'));
select chk('grants', not has_function_privilege('anon','public.get_evac_point_medic(uuid)','execute') and has_function_privilege('authenticated','public.get_evac_point_medic(uuid)','execute'));
select name as failed from results where not ok;
select count(*) filter (where ok) || '/' || count(*) as result from results;
