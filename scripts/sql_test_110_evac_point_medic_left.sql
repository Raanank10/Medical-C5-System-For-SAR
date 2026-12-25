-- Local scenario test for database/110 (the evacuation point emptied: its medic no longer counts).
-- Runs on a THROWAWAY Postgres, never on the live project. It runs the 109 test first (stub schema,
-- 077, 109), then loads 110 and checks it. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_110_evac_point_medic_left.sql
-- Expected result: the last line reads N/N.
\ir sql_test_109_patient_transit.sql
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
select rq(8,'arrived',30,25); select pt(8,'handed_over',5,18,18,'ambulance'); select chk('an ambulance patient does not empty the point', rd(8)='arrived/25/18');
select rq(9,'arrived',30,25); select pt(9,'handed_over',5,null,null); select chk('a handover at the site does not either', rd(9)='arrived/25/-');
select rq(10,'arrived',30,25); select pt(10,'deceased',4,18,18); select chk('a death there: no living patient left', rd(10)='left/4/-');
select rq(11,'denied',30,25); select pt(11,'handed_over',5,18,18); select chk('an old refusal is not repeated', rd(11)='left/5/-');
select chk('logistics and another incident denied', deniedm('logistics_officer', inc(1)) and deniedm('pc','aaaaaaaa-0000-0000-0000-000000000002'));
select chk('grants', not has_function_privilege('anon','public.get_evac_point_medic(uuid)','execute') and has_function_privilege('authenticated','public.get_evac_point_medic(uuid)','execute'));
select name as failed from results where not ok;
select count(*) filter (where ok) || '/' || count(*) as result from results;
