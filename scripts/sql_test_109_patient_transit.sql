-- Local scenario test for database/109 (WP-32 step 4, the trip clock).
-- Runs on a THROWAWAY Postgres (14+), never on the live project: it builds a minimal stub schema, loads
-- the real 077 arrival trigger and 109, stands in for the status and extraction triggers, and checks
-- the scenarios. The stub has no real authority tie-break or access check: those are checked live, rolled back. It DROPS the public and app schemas. Synthetic data only.
--
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_109_patient_transit.sql
--
-- Expected result: the last line reads N/N.
\set ON_ERROR_STOP 1
do $guard$ begin
  if to_regclass('public.incidents') is not null then
    raise exception 'REFUSING: this database has the real schema. Use a throwaway Postgres.';
  end if;
end $guard$;
drop schema if exists public cascade; drop schema if exists app cascade; create schema public; create schema app;
create type user_role as enum ('medic','paramedic','physician','pc','cc','admin','rpc','rcc','chamal','logistics_officer');
create type event_type as enum ('PATIENT_STATUS_UPDATED','PATIENT_EXTRACTED','PATIENT_EVAC_POINT_ARRIVED','MEDICAL_REINFORCEMENT_REQUESTED','MEDICAL_REINFORCEMENT_STATUS_UPDATED');
create table profiles (id uuid primary key, display_name text, role user_role, is_active boolean default true);
create table incident_memberships (incident_id uuid, profile_id uuid, read_only_since timestamptz);
create table patients (id uuid primary key, incident_id uuid not null, current_triage text, current_status text default 'identified',
  status_recorded_at timestamptz, status_set_by_event_id uuid, evac_point_arrived_at timestamptz, evac_point_arrived_role text,
  evac_point_cleared_at timestamptz, updated_at timestamptz, version integer default 1);
create table events (id uuid primary key default gen_random_uuid(), incident_id uuid, patient_id uuid, actor_id uuid, actor_role user_role,
  type event_type, payload_json jsonb default '{}', local_timestamp timestamptz, device_id text default 'dev');
-- As live (052 / 087 / 094), the columns 109 touches.
create table medical_resource_requests (id uuid primary key default gen_random_uuid(), incident_id uuid not null, request_kind text not null, resource_type text not null,
  quantity integer not null default 1, urgency text not null, status text not null, status_history jsonb not null default '[]',
  requested_by uuid, requested_by_name text, requested_by_role user_role, requested_at timestamptz not null, status_updated_by uuid, status_updated_by_name text,
  status_updated_by_role user_role, status_updated_at timestamptz not null, origin_device_id text not null, origin_client_request_id text not null,
  created_event_id uuid, last_event_id uuid, version integer not null default 1, unique (origin_device_id, origin_client_request_id));
create function app.current_user_role() returns user_role language sql as $$ select nullif(current_setting('t.role', true), '')::user_role $$;
create function app.can_read_incident_patients(uuid) returns boolean language sql as $$ select $1 = 'aaaaaaaa-0000-0000-0000-000000000001' $$;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
-- Stand-in for project_patient_state() / project_patient_extracted(): newest status wins; a payload
-- "refuse" is an extraction the server rule turns down.
create function stub_status() returns trigger language plpgsql as $$ begin
  if new.type = 'PATIENT_STATUS_UPDATED' then
    update patients set current_status = new.payload_json->>'status', status_recorded_at = new.local_timestamp, status_set_by_event_id = new.id
     where id = new.patient_id and (status_recorded_at is null or status_recorded_at <= new.local_timestamp or new.payload_json ? 'wins')
       and current_status not in ('handed_over','deceased');
  elsif new.type = 'PATIENT_EXTRACTED' and not new.payload_json ? 'refuse' then
    update patients set current_status = 'evacuating', status_recorded_at = new.local_timestamp, status_set_by_event_id = new.id,
      evac_point_arrived_at = null, evac_point_arrived_role = null
     where id = new.patient_id and current_status not in ('evacuating','handed_over','deceased');
  end if; return new; end $$;
create trigger trg_project_patient_state after insert on events for each row execute function stub_status();
\ir ../database/077_evac_point_arrival_projection.sql
\ir ../database/109_patient_transit.sql

insert into profiles values ('00000000-0000-0000-0000-00000000000a','חובש א','medic'),('00000000-0000-0000-0000-00000000000b','מ״מ ב','rpc'),
  ('00000000-0000-0000-0000-00000000000c','חובש ג','medic'),('00000000-0000-0000-0000-00000000000d','חוג״ד ד','pc'),('00000000-0000-0000-0000-00000000000e','חובש ה','medic');
-- ה is not in the incident
insert into incident_memberships values ('aaaaaaaa-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000a',null),('aaaaaaaa-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000c',null);
insert into patients(id, incident_id, current_triage) select ('10000000-0000-0000-0000-0000000000'||lpad(n::text,2,'0'))::uuid,
  'aaaaaaaa-0000-0000-0000-000000000001', case when n = 9 then 'black' else 'yellow' end from generate_series(1,18) n;
create function pid(n int) returns uuid language sql as $$ select ('10000000-0000-0000-0000-0000000000'||lpad(n::text,2,'0'))::uuid $$;
create function ev(n int, who text, r user_role, t event_type, min_ago int, pl jsonb, inc uuid default 'aaaaaaaa-0000-0000-0000-000000000001') returns void
  language sql as $$ insert into events(incident_id, patient_id, actor_id, actor_role, type, payload_json, local_timestamp)
  values (inc, pid(n), ('00000000-0000-0000-0000-00000000000'||who)::uuid, r, t, pl, now() - make_interval(mins => min_ago)) $$;
create table results (n serial, name text, ok boolean);
create function mins(t timestamptz) returns int language sql as $$ select round(extract(epoch from now() - t)/60)::int $$;
create function chk(nm text, ok boolean) returns void language sql as $$ insert into results(name, ok) values (nm, coalesce(ok, false)) $$;

-- 1 an old client's send (no ambulance) is a trip to the evacuation point; a medic's arrival = a medic is there
select ev(1,'a','medic','PATIENT_STATUS_UPDATED',30,'{"status":"evacuating","destination":"company_collection_point"}');
select chk('old client send: evac_point, sender, time', transit_destination='evac_point' and mins(transit_sent_at)=30 and transit_sent_by='00000000-0000-0000-0000-00000000000a') from patients where id=pid(1);
select ev(1,'a','medic','PATIENT_EVAC_POINT_ARRIVED',20,'{}');
select chk('medic arrival: a medic is there', mins(evac_point_medic_at)=20 and mins(evac_point_arrived_at)=20) from patients where id=pid(1);
-- 2 the rescue chain sends and arrives without a medic; a medic takes over later, the arrival time stays
select ev(2,'b','rpc','PATIENT_EXTRACTED',15,'{"next":"evac_point"}');
select ev(2,'b','rpc','PATIENT_EVAC_POINT_ARRIVED',10,'{"medic_present":false,"place":"evac_point"}');
select chk('rpc arrival, no medic', evac_point_medic_at is null and mins(evac_point_arrived_at)=10 and evac_point_arrived_role='rpc') from patients where id=pid(2);
select ev(2,'c','medic','PATIENT_EVAC_POINT_ARRIVED',4,'{"place":"evac_point"}');
select chk('medic takes over later', mins(evac_point_medic_at)=4 and mins(evac_point_arrived_at)=10) from patients where id=pid(2);
-- 3 rpc says a medic is there
select ev(3,'b','rpc','PATIENT_EXTRACTED',15,'{"next":"ambulance"}');
select chk('extraction to an ambulance', transit_destination='ambulance') from patients where id=pid(3);
select ev(3,'b','rpc','PATIENT_EVAC_POINT_ARRIVED',9,'{"medic_present":true,"place":"evac_point"}');
select chk('no ambulance there, brought to the point; medic present', transit_destination='evac_point' and mins(evac_point_medic_at)=9) from patients where id=pid(3);
-- 4 a refused extraction starts no trip
select ev(4,'b','rpc','PATIENT_EXTRACTED',15,'{"next":"ambulance","refuse":1}');
select chk('refused extraction: no trip', transit_sent_at is null and transit_destination is null) from patients where id=pid(4);
-- 5 two phones send the same patient: the clock keeps the first send and its sender
select ev(5,'a','medic','PATIENT_STATUS_UPDATED',12,'{"status":"evacuating"}');
select ev(5,'c','medic','PATIENT_STATUS_UPDATED',5,'{"status":"evacuating","destination":"ambulance"}');
select chk('second send: clock does not restart, newest destination', mins(transit_sent_at)=12 and transit_sent_by='00000000-0000-0000-0000-00000000000a' and transit_destination='ambulance') from patients where id=pid(5);
-- 6 back at the site, then a new trip
select ev(6,'a','medic','PATIENT_STATUS_UPDATED',40,'{"status":"evacuating"}');
select ev(6,'a','medic','PATIENT_EVAC_POINT_ARRIVED',35,'{}');
select ev(6,'a','medic','PATIENT_STATUS_UPDATED',30,'{"status":"stabilizing"}');
select chk('back at the site clears the trip', transit_sent_at is null and transit_destination is null and transit_sent_by is null and evac_point_medic_at is null) from patients where id=pid(6);
select ev(6,'b','rpc','PATIENT_EVAC_POINT_ARRIVED',33,'{"medic_present":true}');
select chk('a late arrival from the ended trip is ignored', evac_point_medic_at is null) from patients where id=pid(6);
select ev(6,'c','medic','PATIENT_STATUS_UPDATED',8,'{"status":"evacuating","destination":"ambulance"}');
select chk('new trip, new clock', mins(transit_sent_at)=8 and transit_sent_by='00000000-0000-0000-0000-00000000000c') from patients where id=pid(6);
-- 7 a phone clock in the future is capped at the server time
select ev(7,'a','medic','PATIENT_STATUS_UPDATED',-60,'{"status":"evacuating"}');
select chk('future phone clock capped', transit_sent_at <= now()) from patients where id=pid(7);
-- 8 an event of another incident does not touch the patient; a CC cannot mark a medic
select ev(8,'a','medic','PATIENT_EVAC_POINT_ARRIVED',5,'{}','aaaaaaaa-0000-0000-0000-000000000002');
select chk('other incident: untouched', evac_point_medic_at is null) from patients where id=pid(8);
select ev(8,'a','cc','PATIENT_EVAC_POINT_ARRIVED',5,'{"medic_present":true}');
select chk('cc cannot mark a medic', evac_point_medic_at is null) from patients where id=pid(8);
-- 9 black; 10 sent before 109 (no trip columns)
select ev(9,'a','medic','PATIENT_STATUS_UPDATED',30,'{"status":"evacuating"}');
update patients set current_status='evacuating', status_recorded_at=now()-interval '25 minutes' where id=pid(10);
-- 11 an arrival after a refused extraction does not count for the next trip
select ev(11,'b','rpc','PATIENT_EXTRACTED',20,'{"next":"evac_point","refuse":1}');
select ev(11,'b','rpc','PATIENT_EVAC_POINT_ARRIVED',15,'{"medic_present":true,"place":"evac_point"}');
select ev(11,'a','medic','PATIENT_STATUS_UPDATED',6,'{"status":"evacuating"}');
select chk('arrival before the send is not this trip', evac_point_arrived_at is null and evac_point_arrived_role is null and evac_point_medic_at is null and mins(transit_sent_at)=6) from patients where id=pid(11);
-- 12 the first send syncs last: clock and sender move back, the newest destination stays
select ev(12,'c','medic','PATIENT_STATUS_UPDATED',5,'{"status":"evacuating","destination":"ambulance"}');
select ev(12,'a','medic','PATIENT_STATUS_UPDATED',12,'{"status":"evacuating"}');
select chk('first send syncs last', mins(transit_sent_at)=12 and transit_sent_by='00000000-0000-0000-0000-00000000000a' and transit_destination='ambulance') from patients where id=pid(12);
-- 13 an arrival that syncs before its send is kept
select ev(13,'a','medic','PATIENT_EVAC_POINT_ARRIVED',5,'{}');
select ev(13,'a','medic','PATIENT_STATUS_UPDATED',12,'{"status":"evacuating"}');
select chk('arrival synced before its send is kept', mins(evac_point_arrived_at)=5 and mins(evac_point_medic_at)=5) from patients where id=pid(13);
-- 14 an earlier on-site status that wins by authority ends the trip
select ev(14,'a','medic','PATIENT_STATUS_UPDATED',20,'{"status":"evacuating"}');
select ev(14,'c','pc','PATIENT_STATUS_UPDATED',21,'{"status":"stabilizing","wins":1}');
select chk('on site by authority: no trip', transit_sent_at is null) from patients where id=pid(14);
-- 15 trip 1, back, trip 2, and "back" syncs last
select ev(15,'a','medic','PATIENT_STATUS_UPDATED',40,'{"status":"evacuating"}');
select ev(15,'a','medic','PATIENT_EVAC_POINT_ARRIVED',35,'{}');
select ev(15,'c','medic','PATIENT_STATUS_UPDATED',8,'{"status":"evacuating","destination":"ambulance"}');
select ev(15,'a','medic','PATIENT_STATUS_UPDATED',30,'{"status":"stabilizing"}');
select chk('back at the site synced last: the second trip has its own clock', mins(transit_sent_at)=8 and transit_sent_by='00000000-0000-0000-0000-00000000000c' and evac_point_arrived_at is null and evac_point_medic_at is null) from patients where id=pid(15);
-- 16 077 with the incident check
select ev(16,'b','rpc','PATIENT_EVAC_POINT_ARRIVED',5,'{}','aaaaaaaa-0000-0000-0000-000000000002');
select chk('arrival sent under another incident is ignored', evac_point_arrived_at is null) from patients where id=pid(16);
-- 17 the PC is asked too; a PC phone from before the question counts as before
select ev(17,'a','medic','PATIENT_STATUS_UPDATED',12,'{"status":"evacuating"}');
select ev(17,'d','pc','PATIENT_EVAC_POINT_ARRIVED',5,'{"medic_present":false,"place":"evac_point"}');
select chk('pc says no medic', evac_point_medic_at is null and evac_point_arrived_role='pc') from patients where id=pid(17);
select ev(18,'a','medic','PATIENT_STATUS_UPDATED',12,'{"status":"evacuating"}');
select ev(18,'d','pc','PATIENT_EVAC_POINT_ARRIVED',5,'{}');
select chk('old pc phone: medic counted', mins(evac_point_medic_at)=5) from patients where id=pid(18);
-- medic for the evacuation point
create function md(who text, r user_role, t event_type, min_ago int, pl jsonb, inc uuid default 'aaaaaaaa-0000-0000-0000-000000000001') returns void
  language sql as $$ insert into events(incident_id, actor_id, actor_role, type, payload_json, local_timestamp)
  values (inc, ('00000000-0000-0000-0000-00000000000'||who)::uuid, r, t, pl, now() - make_interval(mins => min_ago)) $$;
create function lastm() returns medical_resource_requests language sql as $$ select * from medical_resource_requests order by requested_at desc, id desc limit 1 $$;
create function answer(who text, st text, min_ago int, rid uuid default null, inc uuid default 'aaaaaaaa-0000-0000-0000-000000000001') returns void language sql as $$
  select md(who,'medic','MEDICAL_REINFORCEMENT_STATUS_UPDATED',min_ago,jsonb_build_object('status',st,'server_request_id',coalesce(rid,(lastm()).id),'resourceType','evac_point_medic'),inc) $$;
select md('a','medic','MEDICAL_REINFORCEMENT_REQUESTED',30,'{"id":"m0","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000c"}');
select md('b','pc','MEDICAL_REINFORCEMENT_REQUESTED',30,'{"id":"m0b","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000c"}');
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',30,'{"id":"m0c","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000e"}');
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',30,'{"id":"m0d","resourceType":"evac_point_medic","assignedTo":"junk"}');
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',30,'{"id":"m0e","resourceType":"paramedic"}');
select chk('a medic, an rpc claiming pc, a medic outside the incident, junk, another resource: nothing', not exists (select 1 from medical_resource_requests));
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',20,'{"id":"m1","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000a"}');
select chk('pc sends a medic', status='assigned' and assigned_to='00000000-0000-0000-0000-00000000000a' and mins(requested_at)=20) from lastm();
insert into events(incident_id, actor_id, actor_role, type, payload_json, local_timestamp) values ('aaaaaaaa-0000-0000-0000-000000000001','00000000-0000-0000-0000-00000000000d','pc','MEDICAL_REINFORCEMENT_REQUESTED','{"id":"m1","resourceType":"evac_point_medic"}',now());
select chk('the same request twice is one row', count(*)=1) from medical_resource_requests;
select answer('c','arrived',10); select chk('another medic cannot answer', status='assigned') from lastm();
select answer('a','arrived',10,null,'aaaaaaaa-0000-0000-0000-000000000002'); select chk('answer under another incident ignored', status='assigned') from lastm();
select answer('a','cancelled',10); select chk('only arrived / denied', status='assigned') from lastm();
select answer('a','denied',25); select chk('answer counts with a phone clock behind the pc', status='denied' and status_updated_at >= requested_at) from lastm();
select answer('a','arrived',5); select chk('the medic changes the answer', status='arrived') from lastm();
select answer('a','denied',9); select chk('an older answer synced late does not win', status='arrived') from lastm();
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',4,'{"id":"m2","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000c"}');
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',3,'{"id":"m3","resourceType":"evac_point_medic"}');
select chk('already there: no name', status='acknowledged' and assigned_to is null) from lastm();
select chk('the replaced one is closed, the answered one kept', (select status from medical_resource_requests where origin_client_request_id='m2')='cancelled' and (select status from medical_resource_requests where origin_client_request_id='m1')='arrived');
select answer('c','arrived',1,(select id from medical_resource_requests where origin_client_request_id='m2'));
select chk('a replaced medic cannot answer', (select status from medical_resource_requests where origin_client_request_id='m2')='cancelled');
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',50,'{"id":"m4","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000c"}');
select chk('an older send synced last does not win', origin_client_request_id='m3' and (select status from medical_resource_requests where origin_client_request_id='m4')='cancelled') from lastm();
-- a send from a phone whose clock is behind a refused one
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',10,'{"id":"n1","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000a"}','aaaaaaaa-0000-0000-0000-000000000003');
insert into incident_memberships values ('aaaaaaaa-0000-0000-0000-000000000003','00000000-0000-0000-0000-00000000000a',null),('aaaaaaaa-0000-0000-0000-000000000003','00000000-0000-0000-0000-00000000000c',null);
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',10,'{"id":"n2","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000a"}','aaaaaaaa-0000-0000-0000-000000000003');
select answer('a','denied',9,(select id from medical_resource_requests where origin_client_request_id='n2'),'aaaaaaaa-0000-0000-0000-000000000003');
select md('d','pc','MEDICAL_REINFORCEMENT_REQUESTED',12,'{"id":"n3","resourceType":"evac_point_medic","assignedTo":"00000000-0000-0000-0000-00000000000c"}','aaaaaaaa-0000-0000-0000-000000000003');
select chk('a slow clock does not lose to a refusal', (select status from medical_resource_requests where origin_client_request_id='n3')='assigned');
create or replace function app.can_read_incident_patients(uuid) returns boolean language sql as $$ select $1 in ('aaaaaaaa-0000-0000-0000-000000000001','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000004') $$;
set t.role = 'cc';
select chk('read: the standing send, not the refusal', (select medic_name='חובש ג' and status='assigned' from get_evac_point_medic('aaaaaaaa-0000-0000-0000-000000000003')));
select chk('read: nothing sent is one empty row', (select count(*)=1 and bool_and(id is null and medic_seen_at is null) from get_evac_point_medic('aaaaaaaa-0000-0000-0000-000000000004')));
-- read function
set t.role = 'rcc';
select chk('read: only open trips, no black', (select array_agg(id order by id) from get_patient_transit('aaaaaaaa-0000-0000-0000-000000000001')) = array[pid(1),pid(2),pid(3),pid(5),pid(6),pid(7),pid(10),pid(11),pid(12),pid(13),pid(15),pid(17),pid(18)]);
select chk('read: sender name and role', (select sent_by_name||'/'||sent_by_role from get_patient_transit('aaaaaaaa-0000-0000-0000-000000000001') where id=pid(2)) = 'מ״מ ב/rpc');
select chk('read: sent before 109 falls back', (select mins(sent_at)=25 and destination='evac_point' from get_patient_transit('aaaaaaaa-0000-0000-0000-000000000001') where id=pid(10)));
create function denied(r text, inc uuid) returns boolean language plpgsql as $$ begin perform set_config('t.role', r, true); perform * from get_patient_transit(inc); return false; exception when insufficient_privilege then return true; end $$;
select chk('read: the latest medic', (select count(*)=1 and bool_and(status='acknowledged' and medic_name is null and sent_by_name='חוג״ד ד' and mins(medic_seen_at) = 4) from get_evac_point_medic('aaaaaaaa-0000-0000-0000-000000000001')));
create function deniedm(r text, inc uuid) returns boolean language plpgsql as $$ begin perform set_config('t.role', r, true); perform * from get_evac_point_medic(inc); return false; exception when insufficient_privilege then return true; end $$;
select chk('evac medic: logistics, no role, other incident denied; medic allowed', deniedm('logistics_officer','aaaaaaaa-0000-0000-0000-000000000001') and deniedm('','aaaaaaaa-0000-0000-0000-000000000001') and deniedm('rcc','aaaaaaaa-0000-0000-0000-000000000002') and not deniedm('medic','aaaaaaaa-0000-0000-0000-000000000001'));
select chk('evac medic: grants', not has_function_privilege('anon','public.get_evac_point_medic(uuid)','execute') and not has_function_privilege('authenticated','app.project_evac_point_medic()','execute'));
select chk('logistics denied', denied('logistics_officer','aaaaaaaa-0000-0000-0000-000000000001'));
select chk('no role denied', denied('','aaaaaaaa-0000-0000-0000-000000000001'));
select chk('no access to the incident denied', denied('rcc','aaaaaaaa-0000-0000-0000-000000000002'));
select chk('medic allowed', not denied('medic','aaaaaaaa-0000-0000-0000-000000000001'));
select chk('not executable by anon', not has_function_privilege('anon','public.get_patient_transit(uuid)','execute') and not has_function_privilege('authenticated','app.project_patient_transit()','execute'));
select name as failed from results where not ok;
select count(*) filter (where ok) || '/' || count(*) as result from results;
