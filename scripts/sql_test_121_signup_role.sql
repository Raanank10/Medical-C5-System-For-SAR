-- Local test for database/121 (nobody chooses their own role at sign-up), the old function beside the new.
-- Runs on a THROWAWAY Postgres (14+), never on the live project: it DROPS the public, app and auth schemas.
-- The guard stops it on any database that has the real schema. Synthetic data only.
--   psql -d <throwaway db> -v ON_ERROR_STOP=1 -f scripts/sql_test_121_signup_role.sql
-- Expected: "121 test passed".
-- Each statement outside begin/commit is its own transaction, as each Auth request is: 121 depends on that.
\set ON_ERROR_STOP 1
do $guard$ begin
  if to_regclass('public.profiles') is not null or to_regclass('auth.users') is not null then
    raise exception 'REFUSING: this database has the real schema (profiles / auth.users). Use a throwaway Postgres.';
  end if;
end $guard$;
drop schema if exists public cascade; drop schema if exists app cascade; drop schema if exists auth cascade;
create schema public; create schema app; create schema auth;
do $$ declare r text; begin
  foreach r in array array['anon','authenticated','service_role','t121_auth_admin','t121_migrator'] loop
    if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if;
  end loop;
end $$;
create type user_role as enum ('medic','pc','cc','logistics_officer','chamal','admin','rpc','rcc','physician','paramedic');
create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
create function app.current_user_role() returns user_role language sql stable as $$ select null::user_role $$;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}',
  invited_at timestamptz, confirmation_sent_at timestamptz, email_confirmed_at timestamptz, updated_at timestamptz default now());
create table profiles (id uuid primary key, display_name text not null, role user_role not null default 'medic',
  is_active boolean not null default true, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
create table admin_user_audit (id uuid primary key default gen_random_uuid(), created_at timestamptz default now(), actor_id uuid,
  actor_role user_role, target_user_id uuid, target_email text, action text not null, old_role user_role, new_role user_role);
-- Same as 042's audit trigger.
create function app.log_profile_access_change() returns trigger language plpgsql security definer set search_path = public as $$
declare v_email text := (select u.email from auth.users u where u.id = new.id);
begin
  if new.role is distinct from old.role then
    insert into admin_user_audit (actor_id, target_user_id, target_email, action, old_role, new_role) values (auth.uid(), new.id, v_email, 'role_changed', old.role, new.role);
  end if;
  if new.is_active is distinct from old.is_active then
    insert into admin_user_audit (actor_id, target_user_id, target_email, action, old_role, new_role)
    values (auth.uid(), new.id, v_email, case when new.is_active then 'reactivated' else 'deactivated' end, old.role, new.role);
  end if;
  return new;
end $$;
create trigger trg_profiles_access_audit after update of role, is_active on profiles for each row execute function app.log_profile_access_change();
create function result(p_email text) returns text language sql stable as $$
  select p.role::text || '/' || case when p.is_active then 'active' else 'inactive' end from auth.users u join profiles p on p.id = u.id where u.email = p_email $$;

-- Live roles: Auth owns auth.users; the migration role owns public and only has TRIGGER on auth.users.
grant usage on schema auth, public to t121_migrator; grant create on schema public to t121_migrator;
alter table profiles owner to t121_migrator;
grant usage on schema auth, public to t121_auth_admin;
alter table auth.users owner to t121_auth_admin;
grant select, trigger on auth.users to t121_migrator;

-- 1. The hole, with the function that is live before 121 (017).
set role t121_migrator;
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path to 'public' as $$
declare
  requested_role text := new.raw_user_meta_data->>'role';
  role_is_valid boolean := requested_role is not null and requested_role = any (enum_range(null::public.user_role)::text[]);
  resolved_role public.user_role := case when role_is_valid then requested_role::public.user_role else 'medic'::public.user_role end;
begin
  insert into public.profiles (id, display_name, role, is_active)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', new.email, 'Unnamed'), resolved_role, role_is_valid)
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
reset role;
set role t121_auth_admin;
insert into auth.users(email, raw_user_meta_data) values ('old-hole@test.invalid', '{"role":"admin"}'), ('old-medic@test.invalid', '{"role":"medic"}');
reset role;
do $$ begin assert result('old-hole@test.invalid') = 'admin/active', 'the old function should show the hole'; end $$;
create table before_121 as select * from profiles;

-- 2. Apply 121 as the migration role, twice (it may be run again).
set role t121_migrator;
\ir ../database/121_signup_cannot_choose_role.sql
\ir ../database/121_signup_cannot_choose_role.sql
reset role;
do $$ begin
  assert not exists ((select * from before_121 except select * from profiles) union all (select * from profiles except select * from before_121)), '121 changed an existing profile';
  assert not has_function_privilege('anon','public.handle_user_invited()','execute') and not has_function_privilege('authenticated','public.handle_user_invited()','execute')
     and not has_function_privilege('anon','public.handle_new_user()','execute') and not has_function_privilege('authenticated','public.handle_new_user()','execute'), 'a client role may run a trigger function';
  assert (select bool_and(prosecdef and proconfig is not null) from pg_proc where proname in ('handle_new_user','handle_user_invited')), 'SECURITY DEFINER or search_path missing';
end $$;
set role t121_auth_admin;

-- 3. Self sign-up, every role: always an inactive medic, also after it confirms and edits its own metadata.
insert into auth.users(email, raw_user_meta_data) select 'self-' || r || '@test.invalid', jsonb_build_object('role', r, 'display_name', 'Self ' || r) from unnest(enum_range(null::user_role)) r;
insert into auth.users(email, raw_user_meta_data) values ('self-none@test.invalid', '{}'), ('self-null@test.invalid', null);
update auth.users set email_confirmed_at = now(), raw_user_meta_data = raw_user_meta_data || '{"role":"admin","invited_at":"2026-01-01"}' where email like 'self-%';

-- 4. An invite, as Auth does it: insert and the invited_at stamp in one transaction. Every role.
begin;
insert into auth.users(email, raw_user_meta_data) select 'inv-' || r || '@test.invalid', jsonb_build_object('role', r, 'display_name', 'Inv ' || r) from unnest(enum_range(null::user_role)) r;
select pg_sleep(0.05);
update auth.users set invited_at = clock_timestamp(), confirmation_sent_at = clock_timestamp() where email like 'inv-%';
commit;
-- No role (the dashboard's button), and a role that does not exist.
begin;
insert into auth.users(email, raw_user_meta_data) values ('dash@test.invalid', '{}'), ('bad@test.invalid', '{"role":"superuser"}'), ('nullmeta@test.invalid', null);
update auth.users set invited_at = clock_timestamp() where email in ('dash@test.invalid','bad@test.invalid','nullmeta@test.invalid');
commit;

-- 5. Someone signed up asking for admin, and an admin later invites the same address: still inactive.
insert into auth.users(email, raw_user_meta_data) values ('planted@test.invalid', '{"role":"admin"}');
update auth.users set invited_at = clock_timestamp() where email = 'planted@test.invalid';
reset role;

-- 6. A deactivated person gets a new invite: stays deactivated. An active one: nothing changes.
update profiles set is_active = false where id = (select id from auth.users where email = 'inv-pc@test.invalid');
update auth.users set invited_at = null where email in ('inv-pc@test.invalid');
set role t121_auth_admin;
update auth.users set invited_at = clock_timestamp() where email in ('inv-pc@test.invalid','inv-cc@test.invalid');
reset role;

do $$ declare r text; begin
  foreach r in array enum_range(null::user_role)::text[] loop
    assert result('self-' || r || '@test.invalid') = 'medic/inactive', 'self sign-up got ' || result('self-' || r || '@test.invalid') || ' for ' || r;
    if r <> 'pc' then assert result('inv-' || r || '@test.invalid') = r || '/active', 'invite got ' || result('inv-' || r || '@test.invalid') || ' for ' || r; end if;
  end loop;
  assert result('self-none@test.invalid') = 'medic/inactive' and result('self-null@test.invalid') = 'medic/inactive', 'self sign-up without a role';
  assert result('dash@test.invalid') = 'medic/inactive' and result('bad@test.invalid') = 'medic/inactive' and result('nullmeta@test.invalid') = 'medic/inactive', 'an invite with no real role must stay inactive';
  assert result('planted@test.invalid') = 'medic/inactive', 'a planted role was activated by a later invite';
  assert result('inv-pc@test.invalid') = 'pc/inactive', 'a new invite reactivated a deactivated person';
  assert result('inv-cc@test.invalid') = 'cc/active', 'a new invite changed an active person';
  assert (select display_name from profiles p join auth.users u using (id) where u.email = 'inv-rcc@test.invalid') = 'Inv rcc', 'display name lost';
  assert (select count(*) from admin_user_audit where action = 'reactivated') = 10, 'one activation row per invited person';
  assert (select count(*) from admin_user_audit where action = 'role_changed') = 9, 'one role row per invited person who is not a medic';
end $$;
select '121 test passed' as result;
