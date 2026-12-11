-- Local scenario test for database/103 (the sweep's age, WP-48): the PATIENT_AGE_RECORDED trigger.
-- Runs on a THROWAWAY Postgres (14+), never on the live project: it builds a minimal stub schema
-- (events, patients, app.can_write_clinical_event), loads database/103 and checks the scenarios.
-- get_rescue_patient_board() is loaded without body checks (check_function_bodies off) and is
-- tested live in a rolled-back transaction instead (scripts/rls_test_103_sweep_age.sql).
-- Synthetic data only.
--
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_103_sweep_age.sql
--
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

drop schema if exists public cascade; drop schema if exists app cascade; create schema public; create schema app;
create type user_role as enum ('medic','paramedic','physician','pc','cc','admin','rpc','rcc','chamal','logistics_officer');
create type event_type as enum ('PATIENT_CREATED','QUICK_PATIENT_CREATED','VITALS_RECORDED');
create table patients (id uuid primary key, incident_id uuid not null, is_pediatric boolean, pediatric_age_years integer,
  updated_at timestamptz, version integer default 1, current_triage text, current_status text);
create table events (id uuid primary key default gen_random_uuid(), incident_id uuid, patient_id uuid, actor_role user_role,
  type event_type, payload_json jsonb, local_timestamp timestamptz, device_id text, local_event_id text);
create function app.can_write_clinical_event(role_in user_role) returns boolean language sql immutable
  as $$ select role_in in ('medic','pc','paramedic') $$;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
set check_function_bodies = off;
begin;
\ir ../database/103_sweep_age_and_child_rescue_board.sql
commit;
set check_function_bodies = on;
\set ON_ERROR_STOP 0

-- incident A with patients P1..P4, incident B with patient P9
insert into patients(id, incident_id) values
  ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000a3','00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000a4','00000000-0000-4000-8000-00000000000a'),
  ('00000000-0000-4000-8000-0000000000b9','00000000-0000-4000-8000-00000000000b');

create or replace function age_ev(p_inc text, p_pat text, p_role user_role, p_group text, p_age int, p_at timestamptz) returns void language sql as $$
  insert into events(incident_id, patient_id, actor_role, type, payload_json, local_timestamp)
  values (('00000000-0000-4000-8000-00000000000' || p_inc)::uuid, ('00000000-0000-4000-8000-0000000000' || p_pat)::uuid, p_role,
          'PATIENT_AGE_RECORDED', jsonb_build_object('patient_age_group', p_group, 'patient_age', p_age, 'source', 'mstart_sweep'), p_at);
$$;
create or replace function ped(p_pat text) returns text language sql as $$
  select coalesce(is_pediatric::text,'null') || '/' || coalesce(pediatric_age_years::text,'null')
  from patients where id = ('00000000-0000-4000-8000-0000000000' || p_pat)::uuid;
$$;
create temp table results(name text, ok boolean, got text);
create or replace function chk(p_name text, p_got text, p_want text) returns void language sql as $$
  insert into results values (p_name, p_got is not distinct from p_want, p_got);
$$;

-- 1. a medic marks P1 a child, then an adult (later): the later one wins
select age_ev('a','a1','medic','pediatric',7, '2026-12-01 10:00+02');
select chk('medic child sets the flag', ped('a1'), 'true/7');
select age_ev('a','a1','medic','adult',null, '2026-12-01 10:05+02');
select chk('later adult corrects it', ped('a1'), 'false/null');

-- 2. a stale "ילד" recorded before the correction, arriving after it, is ignored
select age_ev('a','a1','paramedic','pediatric',7, '2026-12-01 10:02+02');
select chk('stale child arriving late is ignored', ped('a1'), 'false/null');

-- 3. infant band (age 1) and an age under 8 with group adult both count as pediatric (093's rule)
select age_ev('a','a2','pc','pediatric',1, '2026-12-01 10:00+02');
select chk('infant', ped('a2'), 'true/1');
select age_ev('a','a3','medic','adult',5, '2026-12-01 10:00+02');
select chk('age under 8 wins over group adult', ped('a3'), 'true/5');

-- 4. non-clinical roles cannot set it (a direct REST insert skipping sync-log)
select age_ev('a','a4','rpc','pediatric',7, '2026-12-01 10:00+02');
select chk('rpc cannot set it', ped('a4'), 'null/null');
select age_ev('a','a4','rcc','pediatric',7, '2026-12-01 10:00+02');
select age_ev('a','a4','cc','pediatric',7, '2026-12-01 10:00+02');
select age_ev('a','a4','chamal','pediatric',7, '2026-12-01 10:00+02');
select age_ev('a','a4','logistics_officer','pediatric',7, '2026-12-01 10:00+02');
select chk('rcc / cc / chamal / logistics cannot set it', ped('a4'), 'null/null');
select age_ev('a','a4','physician','pediatric',3, '2026-12-01 10:00+02');
select chk('physician can', ped('a4'), 'true/3');
select age_ev('a','a4','admin','adult',null, '2026-12-01 10:01+02');
select chk('admin can', ped('a4'), 'false/null');

-- 5. an event of incident A cannot change a patient of incident B
select age_ev('a','b9','medic','pediatric',7, '2026-12-01 10:00+02');
select chk('cross-incident patient untouched', ped('b9'), 'null/null');

-- 6. unknown group or no group: no change, no error
select age_ev('a','a2','medic','toddler',2, '2026-12-01 11:00+02');
select chk('unknown group ignored', ped('a2'), 'true/1');
insert into events(incident_id, patient_id, actor_role, type, payload_json, local_timestamp)
  values ('00000000-0000-4000-8000-00000000000a','00000000-0000-4000-8000-0000000000a2','medic','PATIENT_AGE_RECORDED','{}', now());
select chk('no group ignored', ped('a2'), 'true/1');

-- 6b. a phone with a fast clock (an hour ahead) cannot lock the age: its time counts as "now"
select age_ev('a','a3','medic','pediatric',4, now() + interval '1 hour');
select chk('future-dated event applied', ped('a3'), 'true/4');
select age_ev('a','a3','medic','adult',null, now() + interval '1 second');
select chk('a correction just after still wins', ped('a3'), 'false/null');

-- 7. the event itself is always stored (append-only log), even when the projection ignores it
select chk('every age event is in the log', (select count(*)::text from events where type = 'PATIENT_AGE_RECORDED'), '17');

-- 8. 093's create-event trigger is untouched by this file (no trigger of its name created here)
select chk('103 adds exactly one trigger', (select count(*)::text from pg_trigger where tgrelid = 'events'::regclass and not tgisinternal), '1');

-- 9. grants: nobody but the owner may call the trigger function directly
select chk('function not executable by authenticated', has_function_privilege('authenticated','public.project_patient_age_recorded()','execute')::text, 'false');

select name, case when ok then 'PASS' else 'FAIL got ' || coalesce(got,'null') end from results;
select (select count(*) from results where ok) || '/' || (select count(*) from results) as passed;
