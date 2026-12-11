-- Live verification of database/103 (WP-48), AFTER the owner approved and applied it.
-- Every block runs inside a transaction that is ROLLED BACK: nothing stays in the live project
-- (drill data is treated as real; CLAUDE.md). Fill the <...> placeholders with real drill ids from
-- read-only queries first. The trigger logic itself is tested locally by sql_test_103_sweep_age.sql.

-- 0. Objects (read-only)
select 'PATIENT_AGE_RECORDED' = any(enum_range(null::event_type)::text[]) as enum_value;
select pg_get_triggerdef(oid) from pg_trigger where tgname in ('trg_project_patient_age', 'trg_project_patient_age_recorded');
select column_name, data_type from information_schema.columns where table_name = 'patients' and column_name = 'age_recorded_at';
select proacl, prosecdef, proconfig, pg_get_userbyid(proowner) from pg_proc
 where oid in ('public.get_rescue_patient_board(uuid)'::regprocedure, 'public.project_patient_age_recorded()'::regprocedure);
-- Before applying, get_rescue_patient_board's md5 was 763bef006f57ab0dd3440ff62d617c14; it changes only by the two 103 edits.

-- 1. A medic's age event sets the flag; an rpc's does not; another incident's patient is untouched.
begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"<medic user uuid>","role":"authenticated"}';
insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
values ('<incident A>', '<patient P in A>', '<medic user uuid>', 'medic', 'PATIENT_AGE_RECORDED',
        '{"patient_age_group":"pediatric","patient_age_band":"child","patient_age":7,"source":"mstart_sweep"}', 'rls-test-103', 'rls-test-103-1', now());
reset role;
select is_pediatric, pediatric_age_years, age_recorded_at is not null as stamped from patients where id = '<patient P in A>'; -- expect true / 7 / true
rollback;

begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"<rpc user uuid>","role":"authenticated"}';
insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
values ('<incident A>', '<patient P in A>', '<rpc user uuid>', 'rpc', 'PATIENT_AGE_RECORDED',
        '{"patient_age_group":"pediatric","patient_age":7}', 'rls-test-103', 'rls-test-103-2', now());
reset role;
select is_pediatric from patients where id = '<patient P in A>'; -- expect unchanged
rollback;

begin;
set local role authenticated;
set local request.jwt.claims = '{"sub":"<medic user uuid>","role":"authenticated"}';
insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
values ('<incident A>', '<patient Q in incident B>', '<medic user uuid>', 'medic', 'PATIENT_AGE_RECORDED',
        '{"patient_age_group":"pediatric","patient_age":7}', 'rls-test-103', 'rls-test-103-3', now());
reset role;
select is_pediatric from patients where id = '<patient Q in incident B>'; -- expect unchanged
rollback;

-- 2. Rescue board (it returns evac_order, not the tier): two red casualties in incident A with no
--    tourniquet and AVPU A, P a child, R an adult with a normal counted rate (rr 16, tier 4).
--    P at rr 40 is normal for a child (tier 4 like R); P at "<15" (a range) is breathing at risk
--    (tier 2) and must come before R.
begin;
update patients set is_pediatric = true,  current_triage = 'red' where id = '<patient P in A>';
update patients set is_pediatric = false, current_triage = 'red' where id = '<patient R in A>';
insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp) values
  ('<incident A>', '<patient R in A>', '<medic user uuid>', 'medic', 'VITALS_RECORDED', '{"rr":16,"avpu":"A"}', 'rls-test-103', 'rls-test-103-4', now()),
  ('<incident A>', '<patient P in A>', '<medic user uuid>', 'medic', 'VITALS_RECORDED', '{"rr":40,"avpu":"A"}', 'rls-test-103', 'rls-test-103-5', now());
set local role authenticated;
set local request.jwt.claims = '{"sub":"<rpc user uuid>","role":"authenticated"}';
select id, evac_order from get_rescue_patient_board('<incident A>') where id in ('<patient P in A>', '<patient R in A>') order by evac_order; -- rr 40: P not ahead because of breathing
reset role;
insert into events (incident_id, patient_id, actor_id, actor_role, type, payload_json, device_id, local_event_id, local_timestamp)
values ('<incident A>', '<patient P in A>', '<medic user uuid>', 'medic', 'VITALS_RECORDED', '{"rr":null,"rr_range":"<15","avpu":"A"}', 'rls-test-103', 'rls-test-103-6', now() + interval '1 minute');
set local role authenticated;
set local request.jwt.claims = '{"sub":"<rpc user uuid>","role":"authenticated"}';
select id, evac_order from get_rescue_patient_board('<incident A>') where id in ('<patient P in A>', '<patient R in A>') order by evac_order; -- "<15": P before R
reset role;
rollback;
