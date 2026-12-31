-- Local scenario test for database/119 (each casualty's own times in the stored report). THROWAWAY
-- Postgres 16 only, never the live project: it drops the public and app schemas. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_119_casualty_timeline.sql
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
create table incidents (id int primary key, opened_at timestamptz, t_zero timestamptz, closed_at timestamptz, incident_types text[]);
-- 114 / 119 take uuid ids; the stand-in keeps them readable.
alter table incidents alter column id type uuid using lpad(id::text, 32, '0')::uuid;
create table patients (id uuid primary key default gen_random_uuid(), incident_id uuid, visual_id text, current_status text default 'handed_over', current_triage text default 'red',
  access_status text, created_at timestamptz, handed_over_at timestamptz, evac_point_arrived_at timestamptz, transit_destination text);
create table events (id uuid primary key default gen_random_uuid(), patient_id uuid, type text, payload_json jsonb default '{}', local_timestamp timestamptz, server_timestamp timestamptz default now());
create table tourniquets (id uuid primary key default gen_random_uuid(), patient_id uuid, incident_id uuid, applied_at timestamptz, released_at timestamptz, released_event_id uuid,
  time_source text not null default 'phone', is_active boolean default true);
create function app.build_incident_aar_ext(uuid) returns jsonb language sql as $$ select '{"kind":"incident_aar_statistics","tourniquets":{"max_minutes":1805}}'::jsonb $$;
create function app.rescue_patient_was_trapped(uuid, text) returns boolean language sql as $$ select false $$;
\ir ../database/114_report_evac_point_waiting.sql
\ir ../database/119_report_casualty_timeline.sql
create table r (n serial, label text, got text, want text);
create function chk(l text, g text, w text) returns void language sql as $$ insert into r(label,got,want) values (l, coalesce(g,'null'), w) $$;
create function t(m numeric) returns timestamptz language sql as $$ select '2026-12-24T10:00Z'::timestamptz + m * interval '1 minute' $$;
create function i(n int) returns uuid language sql as $$ select lpad(n::text, 32, '0')::uuid $$;
create function ev(p text, ty text, m numeric, pl jsonb default '{}') returns uuid language sql as $$
  insert into events (patient_id, type, local_timestamp, payload_json) select id, ty, t(m), pl from patients where visual_id = p returning id $$;
create function tq(p text, a numeric, rel numeric default null, src text default 'phone', re uuid default null) returns void language sql as $$
  insert into tourniquets (patient_id, incident_id, applied_at, released_at, time_source, released_event_id) select id, incident_id, t(a), t(rel), src, re from patients where visual_id = p $$;

insert into incidents values (i(1), t(0), t(-5), t(200), '{building_collapse}'), (i(2), t(0), null, t(100), null), (i(3), null, null, null, null);
insert into patients (incident_id, visual_id, created_at, handed_over_at, evac_point_arrived_at, transit_destination, current_status) values
 (i(1), 'P-01', t(5),  t(40),  t(25), null, 'handed_over'),
 (i(1), 'P-02', t(70), t(50),  null, null, 'handed_over'),          -- offline: registered 5, received 70, after its handover
 (i(1), 'P-03', t(8),  null,   t(30), 'ambulance', 'evacuating'),
 (i(1), 'P-04', t(9),  null,   null, null, 'identified'),           -- no registration event, no real vitals
 (i(1), 'P-05', t(10), t(60),  null, null, 'handed_over'),
 (i(1), 'P-06', t(12), t(60),  now() + interval '3 hours', null, 'handed_over'),
 (i(2), 'Q-01', t(1),  null,   null, null, 'identified');
select ev('P-01','QUICK_PATIENT_CREATED',5); select ev('P-01','PATIENT_CREATED',7);
select ev('P-01','VITALS_RECORDED',9,'{"pulse":null,"rr":"","spo2":null}'); select ev('P-01','VITALS_RECORDED',12.5,'{"pulse":110}'); select ev('P-01','VITALS_RECORDED',20,'{"pulse":100,"rr":20}');
select ev('P-02','PATIENT_CREATED',5); select ev('P-02','VITALS_RECORDED',6,'{"rr":0}');
select ev('P-03','FIRST_RESPONDER_REPORT',8); select ev('P-04','VITALS_RECORDED',15,'{"patient_id":"x"}');
select ev('P-05','PATIENT_CREATED',10); select ev('P-06','PATIENT_CREATED',12); select ev('Q-01','PATIENT_CREATED',1);
insert into events (patient_id, type, local_timestamp, payload_json) select id, 'VITALS_RECORDED', now() + interval '2 hours', '{"pulse":80}' from patients where visual_id = 'P-06';
insert into patients (incident_id, visual_id, created_at, handed_over_at, evac_point_arrived_at, transit_destination, current_status, current_triage) values
 (i(1), 'P-07', t(14), null, null, null, 'deceased', 'black'),
 (i(1), 'P-08', t(15), null, t(30), null, 'observing', 'yellow'),                      -- back on site, old arrival left on the record
 (i(1), 'P-09', t(16), now() + interval '2 hours', null, null, 'handed_over', 'red'),  -- handover on a fast clock
 (i(1), 'P-10', t(17), t(44), null, 'ambulance', 'handed_over', 'green'),              -- ambulance, no arrival tap
 (i(1), 'P-11', t(-12), t(20), null, null, 'handed_over', 'green');                    -- merged from an earlier incident
select ev(v, 'PATIENT_CREATED', m) from (values ('P-07',14),('P-08',15),('P-09',16),('P-10',17),('P-11',-12)) x(v,m);
select ev('P-08','VITALS_RECORDED',18,'{"pulse":null,"rr":null,"rr_range":"10-30"}');
select ev('P-10','VITALS_RECORDED',19,'{"spo2":null,"spo2_unavailable":true}');
-- a phone two hours fast, received at once, in an incident closed much later
insert into events (patient_id, type, local_timestamp, server_timestamp, payload_json) select id, 'VITALS_RECORDED', t(139), t(19), '{"pulse":80}' from patients where visual_id = 'P-11';
select tq('P-07', 15);                                  -- died: never counted to the close
select tq('P-08', 20); update tourniquets set is_active = false where patient_id = (select id from patients where visual_id = 'P-08'); -- off, nobody knows when
select tq('P-09', 20);
select tq('P-10', 20, 21); update tourniquets set released_at = now() + interval '1 hour' where patient_id = (select id from patients where visual_id = 'P-10'); -- release on a fast clock
select tq('P-11', -10);
select tq('P-01', 10);              -- handed over at 40: 30 minutes, not 190
select tq('P-02', 6, 26);           -- released: 20
select tq('P-03', 60);              -- still on at the close: 140, over
select tq('P-04', 9, null, 'unknown');
select tq('P-05', 65);              -- applied after the handover on another clock: no minutes
select tq('P-06', 13, 14, 'phone', ev('P-06','TOURNIQUET_RELEASED',14,'{"reason":"entry_cancelled"}')); -- a mistake
select tq('P-06', 15, 61);          -- released after the handover: stops at the handover, 45

create temp table a as select app.build_incident_aar(i(1)) j; create temp table l as select x->>'visual_id' v, x from a, jsonb_array_elements(j->'timeline'->'rows') x;
select chk('eleven rows', (select count(*)::text from l), '11');
select chk('P-01 registered, first event', (select x->>'registered_min' from l where v='P-01'), '5.0');
select chk('P-01 first vitals skips an empty reading', (select x->>'first_vitals_min' from l where v='P-01'), '12.5');
select chk('P-01 arrival', (select (x->>'evac_arrived_min')||' '||(x->>'evac_place') from l where v='P-01'), '25.0 evac_point');
select chk('P-01 tourniquet stops at handover', (select (x->'tourniquets'->0->>'end')||' '||(x->'tourniquets'->0->>'minutes') from l where v='P-01'), 'handover 30.0');
select chk('P-02 offline registration is the phone time', (select (x->>'registered_min')||' '||(x->>'registered_source') from l where v='P-02'), '5.0 phone');
select chk('P-02 a counted 0 is a reading', (select x->>'first_vitals_min' from l where v='P-02'), '6.0');
select chk('P-02 released', (select (x->'tourniquets'->0->>'end')||' '||(x->'tourniquets'->0->>'minutes') from l where v='P-02'), 'released 20.0');
select chk('P-03 ambulance', (select (x->>'evac_place')||' '||coalesce(x->>'handed_over_min','none') from l where v='P-03'), 'ambulance none');
select chk('P-03 on at close', (select (x->'tourniquets'->0->>'end')||' '||(x->'tourniquets'->0->>'minutes') from l where v='P-03'), 'close 140.0');
select chk('P-04 server time, marked', (select (x->>'registered_min')||' '||(x->>'registered_source') from l where v='P-04'), '9.0 server');
select chk('P-04 no reading, no vitals time', (select x->>'first_vitals_min' from l where v='P-04'), 'null');
select chk('P-04 unknown tourniquet time', (select (x->'tourniquets'->0->>'applied_min') from l where v='P-04'), 'null');
select chk('P-05 clocks disagree: no minutes', (select x->'tourniquets'->0->>'minutes' from l where v='P-05'), 'null');
select chk('P-06 future times left out', (select coalesce(x->>'first_vitals_min','-')||coalesce(x->>'evac_arrived_min','-')||coalesce(x->>'evac_place','-') from l where v='P-06'), '---');
select chk('P-06 mistake left out, handover first', (select jsonb_array_length(x->'tourniquets')||' '||(x->'tourniquets'->0->>'minutes')||' '||(x->'tourniquets'->0->>'end') from l where v='P-06'), '1 45.0 handover');
select chk(v||' tourniquet with no usable end', (x->'tourniquets'->0->>'end')||coalesce(x->'tourniquets'->0->>'minutes','-')||coalesce(x->'tourniquets'->0->>'end_min','-'), 'unknown--') from l where v in ('P-07','P-08','P-09','P-10');
select chk('P-08 a range is a reading', (select x->>'first_vitals_min' from l where v='P-08'), '18.0');
select chk('P-08 back on site: no arrival', (select coalesce(x->>'evac_arrived_min','-')||coalesce(x->>'evac_place','-') from l where v='P-08'), '--');
select chk('P-10 spo2 not available is no reading; ambulance with no arrival', (select coalesce(x->>'first_vitals_min','-')||' '||coalesce(x->>'evac_arrived_min','-')||' '||(x->>'evac_place') from l where v='P-10'), '- - ambulance');
select chk('P-11 before the opening, fast phone left out', (select (x->>'registered_min')||' '||coalesce(x->>'first_vitals_min','-')||' '||(x->'tourniquets'->0->>'applied_min')||' '||(x->'tourniquets'->0->>'minutes') from l where v='P-11'), '-12.0 - -10.0 30.0');
select chk('tourniquet totals', (select j->'timeline'->>'tourniquet_times' from a), (jsonb_build_object('total',11,'with_time',5,'longest_minutes',140.0,'over_120_minutes',1,'still_on_at_close',2,'without_minutes',6))::text);
select chk('old keys unchanged', (select (j->'tourniquets'->>'max_minutes')||' '||(j ? 'evac_point')||' '||(j ? 'rescue')||' '||(j->'incident'->>'incident_types') from a), '1805 true true ["building_collapse"]');
select chk('no names or ids', (select (j->>'timeline' ~ '[0-9a-f]{8}-[0-9a-f]{4}')::text from a), 'false');
select chk('other incident apart', (select app.build_incident_aar(i(2))->'timeline'->'rows'->0->>'visual_id'), 'Q-01');
select chk('no opening time: null', (select app.build_incident_aar(i(3))->>'timeline'), 'null');
select chk('not callable', has_function_privilege('authenticated','app.build_incident_aar_timeline(uuid)','execute')::text||has_function_privilege('anon','app.build_incident_aar(uuid)','execute')::text, 'falsefalse');
alter table events rename column local_timestamp to broken;
select chk('a failure costs only this part', (select (j->>'timeline' is null)::text||' '||(j ? 'evac_point') from (select app.build_incident_aar(i(1)) j) z), 'true true');
select label, got, want from r where got is distinct from want;
select count(*) filter (where got = want) || '/' || count(*) from r;
