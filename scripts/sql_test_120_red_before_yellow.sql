-- Local test for database/120 (every red before a stabilized yellow, owner 2026-12-30), old order beside new.
-- Runs on a THROWAWAY Postgres (14+), never on the live project: it DROPS the public and app schemas.
-- The guard stops it on any database that has the real schema. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_120_red_before_yellow.sql
-- Expected: "120 test passed".
\set ON_ERROR_STOP 1
do $guard$ begin
  if to_regclass('public.profiles') is not null or to_regclass('public.incidents') is not null then
    raise exception 'REFUSING: this database has the real schema (profiles/incidents). Use a throwaway Postgres.';
  end if;
end $guard$;
drop schema if exists public cascade; drop schema if exists app cascade; create schema public; create schema app;
create function app.current_user_role() returns text language sql stable as $$ select coalesce(current_setting('test.role', true), 'rcc') $$;
create function app.can_read_incident_patients(uuid) returns boolean language sql stable as $$ select true $$;
create function app.rescue_patient_was_trapped(uuid, text) returns boolean language sql stable as $$ select false $$;
create table patients (id uuid primary key default gen_random_uuid(), incident_id uuid, visual_id text, optional_name text, identifying_description text,
  location_json jsonb, access_status text, trap_status text, is_trapped boolean, updated_at timestamptz default now(), version integer default 1,
  evac_point_arrived_at timestamptz, current_triage text, current_status text, is_pediatric boolean default false);
create table tourniquets (incident_id uuid, patient_id uuid, applied_at timestamptz, is_active boolean);
create table events (incident_id uuid, patient_id uuid, type text, payload_json jsonb, local_timestamp timestamptz default now());
-- One casualty for every colour x status x breathing x AVPU x tourniquet x airway care.
insert into patients(incident_id, visual_id, current_triage, current_status)
  select '00000000-0000-4000-8000-00000000000a', concat_ws('/', t, s, rr, av, tq, aw), t, s
  from unnest(array['red','yellow','green','pending','black']) t, unnest(array['identified','stabilizing','observing','evacuating','deceased']) s,
       unnest(array['16','35']) rr, unnest(array['A','V','P']) av, unnest(array['none','20','100']) tq, unnest(array['no','airway']) aw;
insert into events(incident_id, patient_id, type, payload_json)
  select incident_id, id, 'VITALS_RECORDED', jsonb_build_object('rr', split_part(visual_id,'/',3)::int, 'avpu', split_part(visual_id,'/',4)) from patients;
insert into events(incident_id, patient_id, type, payload_json) select incident_id, id, 'AIRWAY_MANAGED', '{}' from patients where visual_id like '%/airway';
insert into tourniquets select incident_id, id, now() - make_interval(mins => split_part(visual_id,'/',5)::int), true from patients where split_part(visual_id,'/',5) <> 'none';

\ir ../database/104_rescue_board_adult_rr_below_10.sql
select md5(pg_get_functiondef('public.get_rescue_patient_board(uuid)'::regprocedure)) as md5_104_live_was_97d2c1c66aeca79ff1653d57342eff96;
create table fn_104 as select prosecdef, provolatile, proconfig, proowner, proacl::text acl, md5(pg_get_functiondef(oid)) m from pg_proc where oid = 'public.get_rescue_patient_board(uuid)'::regprocedure;
do $$ begin assert (select m from fn_104) = '97d2c1c66aeca79ff1653d57342eff96', '104 here is not the live text'; end $$;
create table old_board as select * from get_rescue_patient_board('00000000-0000-4000-8000-00000000000a');
\ir ../database/120_rescue_board_red_before_yellow.sql
do $$ begin
  assert (select (p.prosecdef, p.provolatile, p.proconfig, p.proowner, p.proacl::text) is not distinct from (f.prosecdef, f.provolatile, f.proconfig, f.proowner, f.acl)
          from pg_proc p, fn_104 f where p.oid = 'public.get_rescue_patient_board(uuid)'::regprocedure), '120 changed the owner, grants, SECURITY DEFINER or search_path';
end $$;
create table new_board as select * from get_rescue_patient_board('00000000-0000-4000-8000-00000000000a');
create view both_boards as
  select o.visual_id, p.current_triage t, p.current_status s, split_part(o.visual_id,'/',5) tq, o.evac_order o, n.evac_order n,
         p.current_status = 'deceased' or p.current_triage = 'black' as dead,
         p.current_triage = 'red' and p.current_status <> 'deceased' and split_part(o.visual_id,'/',5) = 'none'
           and split_part(o.visual_id,'/',3) = '16' and split_part(o.visual_id,'/',4) in ('A','V') and o.visual_id not like '%/airway' as plain_red
  from old_board o join new_board n using (id) join patients p using (id);
do $check$
declare n int;
begin
  if (select count(*) from new_board) <> 900 then raise exception 'rows'; end if;
  -- every red alive is before every yellow without a tourniquet; it was not before 120
  select count(*) into n from both_boards r, both_boards y where r.t='red' and not r.dead and y.t='yellow' and not y.dead and y.tq='none' and r.n > y.n;
  if n <> 0 then raise exception 'red after yellow: %', n; end if;
  select count(*) into n from both_boards r, both_boards y where r.t='red' and not r.dead and y.t='yellow' and not y.dead and y.tq='none' and r.o > y.o;
  if n = 0 then raise exception 'the old order did not have the fault: the test proves nothing'; end if;
  -- the relative order of any two casualties is unchanged unless one of them is such a red
  select count(*) into n from both_boards a, both_boards b where not a.plain_red and not b.plain_red and (a.o < b.o) <> (a.n < b.n);
  if n <> 0 then raise exception 'others moved: %', n; end if;
  -- the dead stay last, a tourniquet and a red at risk stay before the plain reds
  select count(*) into n from both_boards a, both_boards b where a.dead and not b.dead and a.n < b.n;
  if n <> 0 then raise exception 'dead before living: %', n; end if;
  select count(*) into n from both_boards a, both_boards b where a.plain_red and not b.dead and (b.tq <> 'none' or (b.t='red' and not b.plain_red)) and a.n < b.n;
  if n <> 0 then raise exception 'plain red too high: %', n; end if;
  -- nothing else on the board changed
  select count(*) into n from old_board o join new_board w using (id) where (to_jsonb(o) - 'evac_order') is distinct from (to_jsonb(w) - 'evac_order');
  if n <> 0 then raise exception 'another column changed: %', n; end if;
  perform set_config('test.role', 'medic', false);
  begin perform * from get_rescue_patient_board('00000000-0000-4000-8000-00000000000a'); raise exception 'a medic read the rescue board';
  exception when insufficient_privilege then null; end;
end $check$;
select '120 test passed' as result;
