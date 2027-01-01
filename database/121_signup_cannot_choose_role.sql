-- Nobody chooses their own role at sign-up (found 2026-12-31, docs/THREAT_MODEL.md T4).
--
-- The hole: handle_new_user() (011 / 017) took the role from auth.users.raw_user_meta_data and made the
-- account active when that role was valid. An invite writes that field, but so does anyone who signs up:
-- POST /auth/v1/signup with data {"role":"admin"} and the public key from index.html. Public sign-up was
-- on, with no email confirmation, until the owner turned it off on 2027-01-01. One stranger had signed up
-- (2026-12-11) without a role, so that profile was inactive; no account that used the hole was found.
-- Turning sign-up off closes the door. With this file, a self sign-up gets no role and no patient or
-- incident access even if the door is opened again.
--
-- The rule now: a new account is always an inactive medic. Only an invitation gives it its role and makes
-- it active. Supabase Auth stamps auth.users.invited_at only in its two admin calls that invite (POST
-- /invite and generate_link type "invite"), which need the service-role key. Both create the account
-- and stamp it in ONE transaction (Auth source, internal/api/invite.go and mail.go, read 2027-01-01).
-- So the invite is honoured only for a profile created in that same transaction (created_at = now(), the
-- transaction's own time). Why not for an older one: its metadata, role included, may have been written by
-- whoever signed up, and a deactivated person must not come back through a new invite.
--
-- Unchanged: the admin screen (admin-users function) and scripts/invite_user.js work as before, and no
-- existing profile is touched. If Auth ever stops stamping in the same transaction, invited people arrive
-- inactive: it fails closed.
-- For the admin: never activate an account that nobody invited (invited_at is null). Whoever registered it
-- holds its password, whatever the address says. The users screen does not show the difference yet.
-- Known gap, not from this file: admin-users answers "ok" when a medic is invited at the address of an
-- unconfirmed, inactive account, and that person stays locked out. Needs a function deploy.
-- New: each new invite also leaves the rows of the 042 audit trigger ("reactivated", and "role_changed"
-- unless the role is medic), with no actor (the
-- screen calls that a direct database change), beside the "invited" row that names the admin.
--
-- Applied live 2027-01-01 (owner approved), after scripts/rls_test_121_signup_role.sql passed rolled back.
-- Rollback: run the handle_new_user() part of 017 again; the new trigger then changes nothing and can stay.
-- That reopens the hole, so public sign-up must be off.
-- No begin/commit: apply_migration runs it in its own transaction.

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  -- raw_user_meta_data is written by whoever signs up: only the display name is taken from it.
  insert into public.profiles (id, display_name, role, is_active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'display_name', new.email, 'Unnamed'),
    'medic'::public.user_role,
    false
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

create or replace function public.handle_user_invited()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_role text := new.raw_user_meta_data->>'role';
begin
  -- No role, or not a real one (the dashboard's invite button): the profile stays inactive, as since 011.
  if v_role is null or not (v_role = any (enum_range(null::public.user_role)::text[])) then
    return new;
  end if;
  update public.profiles p
     set role = v_role::public.user_role,
         is_active = true
   where p.id = new.id
     and p.is_active = false
     and p.created_at = now();
  return new;
end;
$$;

revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_user_invited() from public, anon, authenticated;

-- "create or replace": auth.users belongs to supabase_auth_admin, and postgres may add a trigger to it.
create or replace trigger on_auth_user_invited
after update of invited_at on auth.users
for each row
when (old.invited_at is null and new.invited_at is not null)
execute function public.handle_user_invited();
