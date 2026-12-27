-- Local scenario test for database/114 (waiting at the נאפ״ל in the stored report) and 115 (newest
-- link / unlink of an external report wins). THROWAWAY Postgres 16 only, never the live project: it
-- drops the public and app schemas and builds stand-in tables. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_114_115.sql
-- The last line reads N/N when every check passed.
\set ON_ERROR_STOP 1
do $guard$ begin
  if to_regclass('public.profiles') is not null or to_regclass('public.aar_reports') is not null then
    raise exception 'REFUSING: this database has the real schema. Use a throwaway Postgres.';
  end if;
end $guard$;
drop schema if exists public cascade; drop schema if exists app cascade; create schema public; create schema app;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
create type external_source as enum ('mda','united_hatzalah','yedidim','police','idf','civilian','other');
create table incidents (id uuid primary key, closed_at timestamptz, incident_types text[]);
create table patients (id uuid primary key, incident_id uuid, current_status text, current_triage text, access_status text,
  handed_over_at timestamptz, evac_point_arrived_at timestamptz, transit_destination text, evacuation_destination text, mda_classification text,
  evacuation_updated_at timestamptz, updated_at timestamptz, version int default 1);
create table events (id uuid primary key default gen_random_uuid(), incident_id uuid, patient_id uuid, actor_id uuid, actor_role text,
  type text, payload_json jsonb, local_timestamp timestamptz, server_timestamp timestamptz default now());
create table external_reports (id uuid primary key default gen_random_uuid(), incident_id uuid, source external_source, external_reference text,
  reported_red int, reported_yellow int, reported_green int, reported_black int, evacuation_destination text, notes text,
  created_by uuid, source_event_id uuid, created_at timestamptz default now());
create unique index on external_reports(source_event_id) where source_event_id is not null;
create table external_patient_links (id uuid primary key default gen_random_uuid(), external_report_id uuid, patient_id uuid, match_score numeric,
  match_reason jsonb, linked_by uuid, unique (external_report_id, patient_id));
create table conflict_log (id uuid primary key default gen_random_uuid(), incident_id uuid not null, event_id uuid, patient_id uuid, actor_id uuid,
  conflict_type text not null, severity text not null check (severity in ('low','medium','high','critical')), algorithm_value text, human_value text,
  reason text, description text not null, payload_json jsonb not null default '{}');
create function app.build_incident_aar_ext(uuid) returns jsonb language sql as $$ select '{"kind":"incident_aar_statistics"}'::jsonb $$;
create function app.rescue_patient_was_trapped(uuid, text) returns boolean language sql as $$ select false $$;
\ir ../database/114_report_evac_point_waiting.sql
\ir ../database/115_external_report_link_newest_wins.sql
create trigger t after insert on events for each row execute function project_evacuation_tracking();
create table r (n serial, label text, got text, want text);
create function chk(l text, g text, w text) returns void language sql as $$ insert into r(label,got,want) values (l, coalesce(g,'null'), w) $$;

-- 114
insert into incidents values ('10000000-0000-4000-8000-000000000001', '2026-12-24T12:00:00Z', '{building_collapse}'), ('10000000-0000-4000-8000-000000000002', null, null);
insert into patients (id, incident_id, current_status, current_triage, evac_point_arrived_at, handed_over_at)
select gen_random_uuid(), '10000000-0000-4000-8000-000000000001', s, t, a::timestamptz, h::timestamptz from (values
 ('handed_over','red','2026-12-24T10:00Z','2026-12-24T10:10Z'),   -- 10
 ('handed_over','yellow','2026-12-24T10:00Z','2026-12-24T10:20Z'),-- 20
 ('handed_over','green','2026-12-24T10:00Z','2026-12-24T10:45Z'), -- 45, over 30
 ('handed_over','green','2026-12-24T10:00Z','2026-12-24T10:30Z'), -- exactly 30: not over
 ('evacuating','yellow','2026-12-24T11:00Z',null),                -- waiting 60 at the close, over 30
 ('evacuating','green','2026-12-24T11:50Z',null),                 -- waiting 10
 ('self_evacuated','green','2026-12-24T11:00Z',null),             -- left, time unknown
 ('handed_over','green','2026-12-24T11:00Z','2026-12-24T10:58Z'), -- clocks disagree: no duration
 ('evacuating','black','2026-12-24T10:00Z',null),                 -- black: counted apart
 ('deceased','red','2026-12-24T10:00Z',null),
 ('handed_over','red',null,'2026-12-24T10:10Z')) v(s,t,a,h);      -- never at the evacuation point
insert into patients (id, incident_id, current_status, current_triage, evac_point_arrived_at, handed_over_at, transit_destination)
select gen_random_uuid(), '10000000-0000-4000-8000-000000000001', st, t, '2026-12-24T10:00Z', h::timestamptz, 'ambulance' from (values
 ('handed_over','red','2026-12-24T11:30Z'), ('evacuating','yellow',null), ('evacuating','black',null)) v(st,t,h);  -- at an ambulance: one count, no waiting
insert into patients (id, incident_id, current_status, current_triage, evac_point_arrived_at, handed_over_at, transit_destination) values
 (gen_random_uuid(), '10000000-0000-4000-8000-000000000001','handed_over','red',null,'2026-12-24T11:00Z','ambulance'),  -- MIST at the ambulance, no arrival tap
 (gen_random_uuid(), '10000000-0000-4000-8000-000000000001','evacuating','red',null,null,'ambulance'),                  -- still on the way: not counted
 (gen_random_uuid(), '10000000-0000-4000-8000-000000000001','observing','red','2026-12-24T11:00Z',null,null);          -- send refused, still on site: not counted
select chk('report numbers', (app.build_incident_aar('10000000-0000-4000-8000-000000000001')->'evac_point')::text,
 jsonb_build_object('arrived',8,'left_with_time',4,'median_minutes',25.0,'longest_minutes',45,'over_30_minutes',2,'waiting_at_close',2,'longest_waiting_at_close_minutes',60,'left_time_unknown',2,'black_arrived',2,'ambulance_arrived',4)::text);
select chk('rescue part: at the evacuation point at the close, not at an ambulance', app.build_incident_aar('10000000-0000-4000-8000-000000000001')->'rescue'->>'at_evac_point_at_close', '3');
select chk('empty incident: zeros and nulls, no error', (app.build_incident_aar('10000000-0000-4000-8000-000000000002')->'evac_point')::text,
 jsonb_build_object('arrived',0,'left_with_time',0,'median_minutes',null,'longest_minutes',null,'over_30_minutes',0,'waiting_at_close',0,'longest_waiting_at_close_minutes',null,'left_time_unknown',0,'black_arrived',0,'ambulance_arrived',0)::text);
select chk('092 parts kept', (select string_agg(k, ',' order by k) from jsonb_object_keys(app.build_incident_aar('10000000-0000-4000-8000-000000000001')) k), 'evac_point,incident,kind,rescue');

-- 115
insert into external_reports (id, incident_id, source, external_reference) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','mda','ref-1'), ('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001','mda','ref-2');
create function pt(n int) returns uuid language sql as $$ select ('30000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid $$;
insert into patients (id, incident_id, current_status) select pt(g), '10000000-0000-4000-8000-000000000001', 'observing' from generate_series(1,9) g;
create function lk(p int, act text, at text, rep text default 'id1', rol text default 'pc') returns text language plpgsql as $$
begin
  insert into events (incident_id, patient_id, actor_role, type, payload_json, local_timestamp) values ('10000000-0000-4000-8000-000000000001', pt(p), rol, 'EXTERNAL_REPORT_LINKED',
    case rep when 'id1' then '{"external_report_id":"20000000-0000-4000-8000-000000000001","external_reference":"ref-1"}' when 'ref1' then '{"external_reference":"ref-1"}'
             else '{"external_report_id":"20000000-0000-4000-8000-000000000002"}' end::jsonb || case when act = 'unlink' then '{"action":"unlink"}'::jsonb else '{}' end, at::timestamptz);
  return (select count(*) from external_patient_links where patient_id = pt(p) and external_report_id = '20000000-0000-4000-8000-000000000001')::text;
end $$;
create function ign(p int) returns text language sql as $$ select count(*)::text from conflict_log where patient_id = pt(p) and conflict_type = 'EXTERNAL_REPORT_LINK_OUT_OF_DATE' and severity = 'low' $$;
select chk('link, unlink, relink in order', lk(1,'link','2026-12-20T10:00Z')||lk(1,'unlink','2026-12-20T10:05Z')||lk(1,'link','2026-12-20T10:10Z')||ign(1), '1010');
select chk('the bug: offline link before the unlink arrives after it, ignored and logged', lk(2,'link','2026-12-20T10:00Z')||lk(2,'unlink','2026-12-20T10:05Z')||lk(2,'link','2026-12-20T10:03Z')||ign(2), '1001');
select chk('the mirror: old unlink does not remove a newer link', lk(3,'link','2026-12-20T10:05Z')||lk(3,'unlink','2026-12-20T10:01Z')||ign(3), '111');
select chk('named once by reference, once by id: same pair', lk(4,'unlink','2026-12-20T10:05Z','id1')||lk(4,'link','2026-12-20T10:03Z','ref1')||ign(4), '001');
select chk('...and the other way round', lk(5,'unlink','2026-12-20T10:05Z','ref1')||lk(5,'link','2026-12-20T10:03Z','id1')||ign(5), '001');
select chk('another report on the same patient does not count', lk(6,'unlink','2026-12-20T10:05Z','id2')||lk(6,'link','2026-12-20T10:03Z','id1')||ign(6), '010');
select chk('a medic''s event does not count or act', lk(7,'unlink','2026-12-20T10:05Z','id1','medic')||lk(7,'link','2026-12-20T10:03Z')||ign(7), '010');
select lk(8,'unlink',(now()+interval '2 days')::text) \gset ahead_
select chk('a clock two days ahead does not block later decisions', :'ahead_lk'||lk(8,'link',now()::text)||ign(8), '010');
select chk('equal phone times: the later arrival acts', lk(9,'link','2026-12-20T10:00Z')||lk(9,'unlink','2026-12-20T10:00Z')||ign(9), '100');
select chk('every event is kept', (select count(*)::text from events), '20');
select chk('no execute for clients', (select count(*)::text from pg_proc p where p.proname in ('build_incident_aar','build_incident_aar_evac_point','project_evacuation_tracking')
  and (has_function_privilege('authenticated',p.oid,'execute') or has_function_privilege('anon',p.oid,'execute'))), '0');
select n, case when got = want then 'PASS' else 'FAIL' end res, label, case when got = want then '' else 'got ' || got || ' want ' || want end from r order by n;
select count(*) filter (where got = want) || '/' || count(*) passed from r;
