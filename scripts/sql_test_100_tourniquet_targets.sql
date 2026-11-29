-- Local scenario test for database/100 + 101 (tourniquet row targeting and release limits).
-- Runs on a THROWAWAY Postgres (16), never on the live project: it builds a minimal stub schema
-- (events, tourniquets, watchdog_alerts) in public, loads database/100 and 101, and checks the scenarios.
-- Synthetic data only.
--
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_100_tourniquet_targets.sql
--
-- The live check after applying is a rolled-back transaction per role (docs/RLS_AUDIT_v1.md).
-- Expected result: the last line reads N/N (every check passed).
--
-- It DROPS the public and app schemas. The guard below stops it on any database that has the real
-- schema (profiles or incidents); never point it at the live project.
\set ON_ERROR_STOP 1
do $guard$ begin
  if to_regclass('public.profiles') is not null or to_regclass('public.incidents') is not null then
    raise exception 'REFUSING: this database has the real schema (profiles/incidents). Use a throwaway Postgres.';
  end if;
end $guard$;

drop schema if exists public cascade; drop schema if exists app cascade; create schema public;
create type user_role as enum ('medic','paramedic','physician','pc','cc','admin','rpc','rcc','chamal','logistics_officer');
create table events (id uuid primary key default gen_random_uuid(), incident_id uuid, patient_id uuid, actor_id uuid, actor_role user_role, type text, payload_json jsonb, device_id text, local_event_id text, local_timestamp timestamptz, server_timestamp timestamptz default now(), unique(device_id, local_event_id));
create table tourniquets (id uuid primary key default gen_random_uuid(), incident_id uuid, patient_id uuid, limb text, applied_event_id uuid, applied_at timestamptz, reassessment_due_at timestamptz, clinical_context text, reassessment_interval_minutes int, next_reassessment_due_at timestamptz, is_active boolean, last_reassessed_event_id uuid, last_reassessment_event_id uuid, last_reassessed_at timestamptz, tourniquet_status text, released_event_id uuid, released_by_event_id uuid, released_at timestamptz, updated_at timestamptz, time_source text, unique(patient_id, limb, applied_at));
create table watchdog_alerts (id uuid primary key default gen_random_uuid(), incident_id uuid not null, patient_id uuid, actor_id uuid, alert_type text not null, severity text not null check (severity in ('info','warning','critical')), message text not null, triggered_at timestamptz not null default now(), resolved_at timestamptz, payload_json jsonb not null default '{}', dedupe_key text, resolved_by_event_id uuid);
create function silence_resolved_watchdogs_for_event(uuid) returns void language sql as 'select';
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
\ir ../database/100_tourniquet_row_targeting_and_release_limits.sql
\ir ../database/101_tourniquet_limits_named_releases_only.sql
create trigger trg_project_tourniquet_events after insert on events for each row execute function project_tourniquet_events();
create trigger trg_project_tourniquet_followups after insert on events for each row execute function project_tourniquet_followups();
\set ON_ERROR_STOP 0
create or replace function ev(p_pat uuid, p_role user_role, p_type text, p_payload jsonb, p_dev text, p_leid text, p_local timestamptz) returns text language plpgsql as $$
begin
  insert into events(incident_id, patient_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
  values ('00000000-0000-4000-8000-000000000001', p_pat, p_role, p_type, p_payload, p_dev, p_leid, p_local);
  return 'logged';
exception when others then return 'ERROR ' || sqlstate || ' ' || sqlerrm;
end $$;
create or replace function act(p_leid text) returns text language sql as $$ select coalesce((select t.is_active::text from tourniquets t join events e on e.id=t.applied_event_id where e.local_event_id=p_leid),'missing') $$;
create or replace function flag(p_leid text) returns text language sql as $$ select coalesce((select string_agg(w.payload_json->>'refusal', ',') from watchdog_alerts w join events e on e.id=(w.payload_json->>'event_id')::uuid where e.local_event_id=p_leid and w.resolved_at is null),'none') $$;
create temp table r(n serial, label text, got text, want text);
create or replace function chk(l text, g text, w text) returns void language sql as $$ insert into r(label,got,want) values (l,g,w) $$;
-- P1: A1 (phone A) and B1 (phone B) on the right leg
select ev('10000000-0000-4000-8000-000000000001','medic','TOURNIQUET_APPLIED','{"limb":"right_leg","application_time":"2026-11-29T10:00:00Z"}','A','a1','2026-11-29T10:00:00Z');
select ev('10000000-0000-4000-8000-000000000001','medic','TOURNIQUET_APPLIED','{"limb":"right_leg","application_time":"2026-11-29T10:05:00Z"}','B','b1','2026-11-29T10:05:00Z');
select chk('keyed check on B1', ev('10000000-0000-4000-8000-000000000001','medic','TOURNIQUET_REASSESSMENT','{"limb":"right_leg","tourniquet_status":"bleeding_continues","tourniquet_applied_local_event_id":"b1","tourniquet_applied_device_id":"B"}','B','b2','2026-11-29T10:10:00Z'),'logged');
select chk('A1 untouched by B1 check', (select coalesce(t.tourniquet_status,'null') from tourniquets t join events e on e.id=t.applied_event_id where e.local_event_id='a1'),'null');
select chk('keyed conversion of B1 (medic 60 min)', ev('10000000-0000-4000-8000-000000000001','medic','TOURNIQUET_RELEASED','{"limb":"right_leg","reason":"converted_direct_pressure","tourniquet_applied_local_event_id":"b1","tourniquet_applied_device_id":"B"}','B','b3','2026-11-29T11:05:00Z'),'logged');
select chk('A1 still active', act('a1'),'true');
select chk('B1 released', act('b1'),'false');
select chk('resend of the accepted conversion -> duplicate (23505), not a refusal', split_part(ev('10000000-0000-4000-8000-000000000001','medic','TOURNIQUET_RELEASED','{"limb":"right_leg","reason":"converted_direct_pressure","tourniquet_applied_local_event_id":"b1","tourniquet_applied_device_id":"B"}','B','b3','2026-11-29T11:05:00Z'),' ',2),'23505');
select chk('medic converts A1 at 130 min: logged', ev('10000000-0000-4000-8000-000000000001','medic','TOURNIQUET_RELEASED',jsonb_build_object('limb','right_leg','reason','converted_direct_pressure','tourniquet_row_id',(select t.id from tourniquets t join events e on e.id=t.applied_event_id where e.local_event_id='a1')),'C','c1','2026-11-29T12:10:00Z'),'logged');
select chk('...A1 stays active', act('a1'),'true');
select chk('...flag returned for that event', flag('c1'),'TOURNIQUET_CONVERSION_PAST_LIMIT');
select chk('cc converts A1: flagged, stays active', ev('10000000-0000-4000-8000-000000000001','cc','TOURNIQUET_RELEASED','{"limb":"right_leg","reason":"converted_direct_pressure","tourniquet_applied_local_event_id":"a1"}','C','c2','2026-11-29T10:30:00Z') || '/' || act('a1') || '/' || flag('c2'),'logged/true/TOURNIQUET_RELEASE_ROLE');
select chk('paramedic converts A1 at 5 h: released', ev('10000000-0000-4000-8000-000000000001','paramedic','TOURNIQUET_RELEASED','{"limb":"right_leg","reason":"converted_direct_pressure","tourniquet_applied_local_event_id":"a1"}','C','c3','2026-11-29T15:00:00Z') || '/' || act('a1'),'logged/false');
select chk('...and that resolves the earlier refusal flags for A1', flag('c1') || '/' || flag('c2'),'none/none');
-- P2: legacy (no key) release, judged per row
select ev('20000000-0000-4000-8000-000000000002','medic','TOURNIQUET_APPLIED','{"limb":"left_arm","application_time":"2026-11-29T08:00:00Z"}','A','p2a','2026-11-29T08:00:00Z');
select ev('20000000-0000-4000-8000-000000000002','medic','TOURNIQUET_APPLIED','{"limb":"left_arm","application_time":"2026-11-29T09:30:00Z"}','A','p2b','2026-11-29T09:30:00Z');
-- 101: an unnamed (by-limb) release is one event for several actions; not judged per row.
select chk('legacy conversion by medic at 10:15 (rows 2h15 and 45m): both released, no flag (101)', ev('20000000-0000-4000-8000-000000000002','medic','TOURNIQUET_RELEASED','{"limb":"left_arm","reason":"converted_direct_pressure"}','A','p2c','2026-11-29T10:15:00Z') || '/' || act('p2a') || '/' || act('p2b') || '/' || flag('p2c'),'logged/false/false/none');
select chk('legacy conversion by physician at 11:00 releases the remaining row', ev('20000000-0000-4000-8000-000000000002','physician','TOURNIQUET_RELEASED','{"limb":"left_arm","reason":"converted_direct_pressure"}','A','p2d','2026-11-29T11:00:00Z') || '/' || act('p2a'),'logged/false');
-- P3: unknown time, unmatched key, malformed key
select ev('30000000-0000-4000-8000-000000000003','medic','TOURNIQUET_APPLIED','{"limb":"left_leg","application_time":"2026-11-29T10:00:00Z"}','A','p3a','2026-11-29T10:00:00Z');
update tourniquets set time_source='unknown' where patient_id='30000000-0000-4000-8000-000000000003';
select chk('convert with time unknown: flagged, stays active', ev('30000000-0000-4000-8000-000000000003','physician','TOURNIQUET_RELEASED','{"limb":"left_leg","reason":"converted_direct_pressure","tourniquet_applied_local_event_id":"p3a"}','A','p3b','2026-11-29T10:20:00Z') || '/' || act('p3a') || '/' || flag('p3b'),'logged/true/TOURNIQUET_TIME_UNKNOWN');
select chk('key matching nothing: logged, nothing released, no flag', ev('30000000-0000-4000-8000-000000000003','physician','TOURNIQUET_RELEASED','{"limb":"left_leg","reason":"entry_cancelled","tourniquet_applied_local_event_id":"nope"}','A','p3c','2026-11-29T10:01:00Z') || '/' || act('p3a') || '/' || flag('p3c'),'logged/true/none');
select chk('malformed row id: acts on nothing (no by-limb fallback)', ev('30000000-0000-4000-8000-000000000003','physician','TOURNIQUET_RELEASED','{"limb":"left_leg","reason":"entry_cancelled","tourniquet_row_id":"not-a-uuid"}','A','p3d','2026-11-29T10:01:00Z') || '/' || act('p3a'),'logged/true');
-- P4: typo-cancel windows, by the cancelling phone's clock
select ev('40000000-0000-4000-8000-000000000004','medic','TOURNIQUET_APPLIED','{"limb":"right_arm","application_time":"2026-11-29T09:00:00Z"}','A','p4a','2026-11-29T10:00:00Z');
select chk('same phone cancels 5 min after recording (body time 1 h earlier)', ev('40000000-0000-4000-8000-000000000004','medic','TOURNIQUET_RELEASED','{"limb":"right_arm","reason":"entry_cancelled","tourniquet_applied_local_event_id":"p4a"}','A','p4b','2026-11-29T10:05:00Z') || '/' || act('p4a'),'logged/false');
select ev('40000000-0000-4000-8000-000000000004','medic','TOURNIQUET_APPLIED','{"limb":"left_leg","application_time":"2026-11-29T10:00:00Z"}','A','p4c','2026-11-29T10:00:00Z');
select chk('same phone cancels at 15 min: flagged, stays active', ev('40000000-0000-4000-8000-000000000004','medic','TOURNIQUET_RELEASED','{"limb":"left_leg","reason":"entry_cancelled","tourniquet_applied_local_event_id":"p4c"}','A','p4d','2026-11-29T10:15:00Z') || '/' || act('p4c') || '/' || flag('p4d'),'logged/true/TOURNIQUET_CANCEL_WINDOW_PASSED');
select chk('other phone, offline: tapped at minute 8, synced now (much later): allowed', ev('40000000-0000-4000-8000-000000000004','paramedic','TOURNIQUET_RELEASED','{"limb":"left_leg","reason":"entry_cancelled","tourniquet_applied_local_event_id":"p4c"}','B','p4e','2026-11-29T10:08:00Z') || '/' || act('p4c'),'logged/false');
select chk('...and the earlier refusal flag for that tourniquet is resolved', flag('p4d'),'none');
select ev('40000000-0000-4000-8000-000000000004','medic','TOURNIQUET_APPLIED','{"limb":"left_arm","application_time":"2026-11-29T10:00:00Z"}','A','p4f','2026-11-29T10:00:00Z');
select chk('other phone tapped at minute 20: flagged', ev('40000000-0000-4000-8000-000000000004','paramedic','TOURNIQUET_RELEASED','{"limb":"left_arm","reason":"entry_cancelled","tourniquet_applied_local_event_id":"p4f"}','B','p4g','2026-11-29T10:20:00Z') || '/' || act('p4f') || '/' || flag('p4g'),'logged/true/TOURNIQUET_CANCEL_WINDOW_PASSED');
select chk('rpc typo-cancel at minute 2: flagged (not a clinical role)', ev('40000000-0000-4000-8000-000000000004','rpc','TOURNIQUET_RELEASED','{"limb":"left_arm","reason":"entry_cancelled"}','R','p4h','2026-11-29T10:02:00Z') || '/' || act('p4f') || '/' || flag('p4h'),'logged/true/TOURNIQUET_RELEASE_ROLE');
select chk('handover resolves open refusal flags', ev('40000000-0000-4000-8000-000000000004','medic','PATIENT_HANDED_OVER','{}','A','p4i','2026-11-29T10:30:00Z') || '/' || flag('p4g') || '/' || flag('p4h') || '/' || act('p4f'),'logged/none/none/false');
-- P5: limb correction
select ev('50000000-0000-4000-8000-000000000005','medic','TOURNIQUET_APPLIED','{"limb":"unknown","application_time":"2026-11-29T10:00:00Z"}','A','p5a','2026-11-29T10:00:00Z');
select ev('50000000-0000-4000-8000-000000000005','medic','TOURNIQUET_APPLIED','{"limb":"unknown","application_time":"2026-11-29T10:02:00Z"}','B','p5b','2026-11-29T10:02:00Z');
select ev('50000000-0000-4000-8000-000000000005','medic','TOURNIQUET_LIMB_RECORDED','{"limb":"left_leg","previous_limb":"unknown","tourniquet_applied_local_event_id":"p5b","tourniquet_applied_device_id":"B"}','B','p5c','2026-11-29T10:03:00Z');
select chk('keyed limb fix moves only p5b', (select string_agg(t.limb, ',' order by e.local_event_id) from tourniquets t join events e on e.id=t.applied_event_id where t.patient_id='50000000-0000-4000-8000-000000000005'),'unknown,left_leg');
select ev('50000000-0000-4000-8000-000000000005','medic','TOURNIQUET_LIMB_RECORDED','{"limb":"right_arm","previous_limb":"unknown","application_time":"2026-11-29T10:00:00Z"}','A','p5d','2026-11-29T10:04:00Z');
select chk('legacy limb fix still works', (select string_agg(t.limb, ',' order by e.local_event_id) from tourniquets t join events e on e.id=t.applied_event_id where t.patient_id='50000000-0000-4000-8000-000000000005'),'right_arm,left_leg');
select chk('every judged release is still in the event log', (select count(*)::text from events where local_event_id in ('c1','c2','p2c','p3b','p4d','p4g','p4h')),'7');
-- P6 (101): today's client flows, no row names
create or replace function ap(p_pat text, p_limb text, p_leid text, p_at timestamptz, p_dev text default 'A') returns text language sql as $$
  select ev(p_pat::uuid,'medic','TOURNIQUET_APPLIED',jsonb_build_object('limb',p_limb,'application_time',p_at),p_dev,p_leid,p_at) $$;
select ap('60000000-0000-4000-8000-000000000006','right_leg','p6a','2026-11-29T08:00:00Z');
select ap('60000000-0000-4000-8000-000000000006','right_leg','p6b','2026-11-29T08:20:00Z');
select chk('TQ1 converted at 110 min (nothing sent), TQ2 at 130: one by-limb release frees both', ev('60000000-0000-4000-8000-000000000006','medic','TOURNIQUET_RELEASED','{"limb":"right_leg","reason":"converted_direct_pressure"}','A','p6c','2026-11-29T10:10:00Z') || '/' || act('p6a') || '/' || act('p6b') || '/' || flag('p6c'),'logged/false/false/none');
select ap('60000000-0000-4000-8000-000000000006','left_arm','p6d','2026-11-29T08:00:00Z');
select chk('unnamed typo-cancel after 30 min: released, as the phone shows', ev('60000000-0000-4000-8000-000000000006','medic','TOURNIQUET_RELEASED','{"limb":"left_arm","reason":"entry_cancelled"}','A','p6e','2026-11-29T08:30:00Z') || '/' || act('p6d'),'logged/false');
select ap('60000000-0000-4000-8000-000000000006','left_leg','p6f','2026-11-29T08:00:00Z');
select chk('unnamed release by cc: still refused on role', ev('60000000-0000-4000-8000-000000000006','cc','TOURNIQUET_RELEASED','{"limb":"left_leg","reason":"converted_direct_pressure"}','C','p6g','2026-11-29T08:30:00Z') || '/' || act('p6f') || '/' || flag('p6g'),'logged/true/TOURNIQUET_RELEASE_ROLE');
-- P7: limits at the boundary, named releases (one patient per tourniquet)
create or replace function bnd(p_n int, p_role user_role, p_reason text, p_gap interval) returns text language plpgsql as $$
declare v_pat uuid := ('70000000-0000-4000-8000-' || lpad(p_n::text, 12, '0'))::uuid; v_at timestamptz := '2026-11-29T08:00:00Z';
begin
  perform ap(v_pat::text, 'right_arm', 'bd' || p_n, v_at);
  return ev(v_pat, p_role, 'TOURNIQUET_RELEASED', jsonb_build_object('limb','right_arm','reason',p_reason,'tourniquet_applied_local_event_id','bd' || p_n,'tourniquet_applied_device_id','A'), 'X', 'bdx' || p_n, v_at + p_gap)
         || '/' || act('bd' || p_n) || '/' || flag('bdx' || p_n);
end $$;
select chk('medic at exactly 120:00: allowed', bnd(1,'medic','converted_direct_pressure','120 minutes'),'logged/false/none');
select chk('medic at 120:01: refused', bnd(2,'medic','converted_direct_pressure','120 minutes 1 second'),'logged/true/TOURNIQUET_CONVERSION_PAST_LIMIT');
select chk('pc at 120:01: refused', bnd(3,'pc','converted_direct_pressure','120 minutes 1 second'),'logged/true/TOURNIQUET_CONVERSION_PAST_LIMIT');
select chk('admin at exactly 6:00: allowed', bnd(4,'admin','converted_direct_pressure','6 hours'),'logged/false/none');
select chk('physician at 6:00:01: refused', bnd(5,'physician','converted_direct_pressure','6 hours 1 second'),'logged/true/TOURNIQUET_CONVERSION_PAST_LIMIT');
select chk('paramedic at 6:00:01: refused', bnd(6,'paramedic','converted_direct_pressure','6 hours 1 second'),'logged/true/TOURNIQUET_CONVERSION_PAST_LIMIT');
select chk('typo-cancel at exactly 10:00: allowed', bnd(7,'medic','entry_cancelled','10 minutes'),'logged/false/none');
select chk('typo-cancel at 10:01: refused', bnd(8,'medic','entry_cancelled','10 minutes 1 second'),'logged/true/TOURNIQUET_CANCEL_WINDOW_PASSED');
select chk('typo-cancel from a clock 4 min behind: allowed', bnd(9,'paramedic','entry_cancelled','-4 minutes'),'logged/false/none');
select chk('typo-cancel from a clock 6 min behind: refused (101)', bnd(10,'paramedic','entry_cancelled','-6 minutes'),'logged/true/TOURNIQUET_CLOCK_BEHIND');
select chk('conversion from a clock 6 min behind the application: refused (101)', bnd(11,'physician','converted_direct_pressure','-6 minutes'),'logged/true/TOURNIQUET_CLOCK_BEHIND');
select chk('typo-cancel from a clock exactly 5 min behind: allowed', bnd(12,'paramedic','entry_cancelled','-5 minutes'),'logged/false/none');
select chk('paramedic at exactly 6:00: allowed', bnd(13,'paramedic','converted_direct_pressure','6 hours'),'logged/false/none');
select ap('70000000-0000-4000-8000-000000000099','left_leg','bd99','2026-11-29T08:00:00Z');
select chk('release named by tourniquet_row_id is judged too (medic at 130 min)', ev('70000000-0000-4000-8000-000000000099'::uuid,'medic','TOURNIQUET_RELEASED',jsonb_build_object('limb','left_leg','reason','converted_direct_pressure','tourniquet_row_id',(select t.id from tourniquets t join events e on e.id=t.applied_event_id where e.local_event_id='bd99')),'X','bdx99','2026-11-29T10:10:00Z') || '/' || act('bd99') || '/' || flag('bdx99'),'logged/true/TOURNIQUET_CONVERSION_PAST_LIMIT');
select chk('new functions: execute revoked from anon/authenticated', (select count(*)::text from pg_proc p where p.pronamespace='app'::regnamespace and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))),'0');
select n, case when got = want then 'PASS' else 'FAIL' end res, label, case when got = want then '' else 'got ' || got || ' want ' || want end from r order by n;
select count(*) filter (where got = want) || '/' || count(*) passed from r;
