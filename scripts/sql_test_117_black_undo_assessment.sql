-- Local scenario test for database/117 (a black undone asks for a full assessment again) with the real
-- 041 / 047-style projection order. THROWAWAY Postgres 16 only, never the live project: it drops the
-- public and app schemas and builds stand-in tables. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_117_black_undo_assessment.sql
-- project_patient_state() is loaded from database/041 (live: 041 + 047 + 088, the triage branches are the
-- same except that 047 lets an admin undo a confirmed death too). The last line reads N/N when all passed.
\set ON_ERROR_STOP 1
do $guard$ begin
  if to_regclass('public.profiles') is not null or to_regclass('public.aar_reports') is not null then
    raise exception 'REFUSING: this database has the real schema. Use a throwaway Postgres.';
  end if;
end $guard$;
drop schema if exists public cascade; drop schema if exists app cascade; create schema public; create schema app;
do $$ begin create role anon; exception when others then null; end $$;
do $$ begin create role authenticated; exception when others then null; end $$;
create type triage_level as enum ('red','yellow','green','black','pending');
create type patient_status as enum ('unknown','identified','treating','stabilizing','observing','evacuating','handed_over','closed','self_evacuated','deceased');
create type access_status as enum ('free','trapped','partial','blocked');
create type user_role as enum ('medic','paramedic','physician','pc','cc','rpc','rcc','admin');
create table patients (id uuid primary key, incident_id uuid, current_triage triage_level, algorithm_triage triage_level, current_status patient_status,
  access_status access_status, access_recorded_at timestamptz, location_json jsonb, location_recorded_at timestamptz, injury_zones jsonb, t_injury timestamptz,
  triage_recorded_at timestamptz, triage_set_by_role user_role, triage_set_by_event_id uuid, status_recorded_at timestamptz, status_set_by_role user_role,
  status_set_by_event_id uuid, last_vitals_at timestamptz, last_seen_at timestamptz, needs_full_assessment boolean not null default false,
  pulse_present boolean, breathing_present boolean, tourniquet_used boolean, handed_over_at timestamptz, handed_over_to text, handover_token_used_at timestamptz,
  physician_death_confirmed_at timestamptz, physician_death_confirmed_by uuid, updated_at timestamptz default now(), version int not null default 1);
create table events (id uuid primary key default gen_random_uuid(), n serial, incident_id uuid, patient_id uuid, actor_id uuid, actor_role user_role,
  type text, payload_json jsonb not null default '{}', local_timestamp timestamptz, server_timestamp timestamptz default now());
create table watchdog_alerts (incident_id uuid, patient_id uuid, resolved_at timestamptz, resolved_by_event_id uuid, suppressed_before_dashboard boolean, updated_at timestamptz, version int, alert_type text);
create type app.field_authority_decision as (new_wins boolean, is_collision boolean, authority_decided boolean, incumbent_role user_role, incumbent_recorded_at timestamptz);
create function app.role_authority_rank(user_role) returns int language sql immutable as $$
  select case $1 when 'physician' then 5 when 'paramedic' then 4 when 'cc' then 3 when 'pc' then 2 when 'medic' then 1 else 0 end $$;
-- The live function's rule (read 2026-12-28): inside 5 minutes the higher role wins, outside the later time.
create function app.resolve_field_authority(i_at timestamptz, i_role user_role, i_val text, n_at timestamptz, n_role user_role, n_val text) returns app.field_authority_decision
language plpgsql immutable as $$ declare d app.field_authority_decision; nr int := app.role_authority_rank(n_role); ir int := coalesce(app.role_authority_rank(i_role),-1); begin
  d.incumbent_role := i_role; d.incumbent_recorded_at := i_at; d.is_collision := false; d.authority_decided := false; d.new_wins := true;
  if i_at is null then return d; end if;
  if n_val is not distinct from i_val then d.new_wins := n_at >= i_at; return d; end if;
  d.is_collision := abs(extract(epoch from (n_at - i_at))) <= 300;
  if d.is_collision then d.authority_decided := nr <> ir; d.new_wins := nr > ir or (nr = ir and n_at >= i_at); else d.new_wins := n_at >= i_at; end if;
  return d; end $$;
create function app.log_field_authority_conflict(uuid,uuid,uuid,uuid,text,user_role,user_role,text,text,uuid,uuid,boolean) returns void language sql as $$ select $$;
\ir ../database/041_expectant_follows_triage_authority.sql
create trigger trg_project_patient_state after insert on events for each row execute function project_patient_state();
\ir ../database/073_full_assessment_all_vitals.sql

create table r (n serial, label text, got text, want text);
create function chk(l text, g text, w text) returns void language sql as $$ insert into r(label,got,want) values (l, coalesce(g,'null'), w) $$;
create function pid(i int) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid $$;
create function pt(i int) returns void language sql as $$ insert into patients (id, current_triage, current_status, access_status) values (pid(i), 'red', 'identified', 'free') $$;
create function ev(i int, role user_role, ty text, at_min numeric, pay jsonb default '{}') returns void language sql as $$
  insert into events (patient_id, actor_role, type, payload_json, local_timestamp) values (pid(i), role, ty, pay, '2026-12-28T10:00Z'::timestamptz + at_min * interval '1 minute') $$;
create function st(i int) returns text language sql as $$ select current_triage||'/'||current_status||'/'||needs_full_assessment from patients where id = pid(i) $$;
create function full_v() returns jsonb language sql immutable as $$ select '{"pulse":90,"rr":18,"spo2":97,"avpu":"A","bp_estimate":"120"}'::jsonb $$;

-- Without 117: the gap.
select pt(1), ev(1,'medic','VITALS_RECORDED',0,full_v()), ev(1,'medic','PATIENT_TRIAGED_EXPECTANT',10), ev(1,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"red"}');
select chk('before 117: the undo leaves "assessed"', st(1), 'red/identified/false');

\ir ../database/117_black_undo_restores_assessment.sql
\ir ../database/117_black_undo_restores_assessment.sql

select pt(2), ev(2,'medic','VITALS_RECORDED',0,full_v()), ev(2,'medic','PATIENT_TRIAGED_EXPECTANT',10);
select chk('black clears the flag, as before', st(2), 'black/deceased/false');
select version into temp v2 from patients where id = pid(2);
select ev(2,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"yellow"}');
select chk('undo: assessment asked again although vitals were full before the black', st(2), 'yellow/identified/true');
select chk('undo: same two versions as without 117', (select (p.version - v2.version)::text from patients p, v2 where p.id = pid(2)), '2');
select ev(2,'medic','VITALS_RECORDED',25,'{"pulse":80}');
select chk('vitals after the undo: 073 decides (all five were counted at least once)', st(2), 'yellow/identified/false');

select pt(3), ev(3,'medic','PATIENT_TRIAGED_EXPECTANT',10), ev(3,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"red"}'), ev(3,'medic','VITALS_RECORDED',25,'{"pulse":80}');
select chk('never fully measured: one vital after the undo is not enough', st(3), 'red/identified/true');

select pt(4), ev(4,'medic','PATIENT_TRIAGED_EXPECTANT',10), ev(4,'medic','VITALS_RECORDED',21,full_v()), ev(4,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"red"}');
select chk('full vitals taken after the undo, synced before it', st(4), 'red/identified/false');

select pt(10), ev(10,'medic','VITALS_RECORDED',0,full_v()), ev(10,'medic','PATIENT_TRIAGED_EXPECTANT',10), ev(10,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"red"}'), ev(10,'medic','VITALS_RECORDED',5,'{"pulse":80}');
select chk('KNOWN LIMIT (073): old vitals synced after the undo clear it', st(10), 'red/identified/false');

select pt(5), ev(5,'paramedic','PATIENT_TRIAGED_EXPECTANT',10), ev(5,'pc','PATIENT_TRIAGE_UPDATED',12,'{"triage":"red"}');
select chk('refused undo (a lower role inside 5 minutes): nothing changes', st(5), 'black/deceased/false');

select pt(6), ev(6,'medic','PATIENT_TRIAGED_EXPECTANT',10);
update patients set physician_death_confirmed_at = now() where id = pid(6);
select ev(6,'pc','PATIENT_TRIAGE_UPDATED',30,'{"triage":"red"}');
select chk('refused undo (physician confirmed)', st(6), 'black/deceased/false');
select ev(6,'physician','PATIENT_TRIAGE_UPDATED',40,'{"triage":"red"}');
select chk('a physician undoes it', st(6), 'red/identified/true');

select pt(7), ev(7,'medic','VITALS_RECORDED',0,full_v()), ev(7,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"yellow"}');
select chk('an ordinary change of colour asks for nothing', st(7), 'yellow/identified/false');

select pt(8); update patients set current_triage = 'black', current_status = 'handed_over' where id = pid(8);
select ev(8,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"yellow"}');
select chk('handed over: stays as the handover set it', st(8), 'yellow/handed_over/false');

-- A failing check must not lose the record, and asks for the assessment.
select pt(9), ev(9,'medic','PATIENT_TRIAGED_EXPECTANT',10), ev(9,'medic','VITALS_RECORDED',21,full_v());
alter function app.vitals_set_complete(uuid) rename to vitals_set_complete_off;
select ev(9,'pc','PATIENT_TRIAGE_UPDATED',20,'{"triage":"red"}');
select chk('the vitals check fails: the undo is kept and assessment asked', st(9), 'red/identified/true');
alter function app.vitals_set_complete_off(uuid) rename to vitals_set_complete;

select chk('not callable by app roles', has_function_privilege('authenticated','app.black_undo_restores_assessment()','execute')::text||has_function_privilege('anon','app.black_undo_restores_assessment()','execute')::text, 'falsefalse');

select n, case when got = want then 'ok' else 'FAIL' end as result, label, got, want from r order by n;
select count(*) filter (where got = want)||'/'||count(*) as passed from r;
