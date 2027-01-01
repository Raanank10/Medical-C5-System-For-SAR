-- Live check of database/121, ROLLED BACK: the last statement always raises, so nothing is kept.
-- Ran 2027-01-01 with the text of 121 after "begin;", before 121 was applied. Synthetic addresses only.
-- Expected: an error that starts with "121 LIVE TEST PASSED (rolled back)".
begin;
do $t$
declare r text; v_id uuid; v_role text; v_active boolean; n int := 0; bad text := '';
begin
  foreach r in array enum_range(null::public.user_role)::text[] loop
    -- Self sign-up that asks for a role, then confirms.
    v_id := gen_random_uuid();
    insert into auth.users(id, email, raw_user_meta_data) values (v_id, 't121-self-'||r||'@test.invalid', jsonb_build_object('role', r));
    update auth.users set email_confirmed_at = now() where id = v_id;
    select role::text, is_active into v_role, v_active from public.profiles where id = v_id;
    if v_role is distinct from 'medic' or v_active is distinct from false then bad := bad||' self:'||r; end if; n := n + 1;
    -- An invite: insert, then the invited_at stamp, in one transaction.
    v_id := gen_random_uuid();
    insert into auth.users(id, email, raw_user_meta_data) values (v_id, 't121-inv-'||r||'@test.invalid', jsonb_build_object('role', r));
    update auth.users set invited_at = clock_timestamp() where id = v_id;
    select role::text, is_active into v_role, v_active from public.profiles where id = v_id;
    if v_role is distinct from r or v_active is distinct from true then bad := bad||' invite:'||r; end if; n := n + 1;
  end loop;
  -- A role planted by an earlier sign-up, invited later.
  v_id := gen_random_uuid();
  insert into auth.users(id, email, raw_user_meta_data) values (v_id, 't121-planted@test.invalid', '{"role":"admin"}');
  update public.profiles set created_at = now() - interval '1 day' where id = v_id;
  update auth.users set invited_at = clock_timestamp() where id = v_id;
  select role::text, is_active into v_role, v_active from public.profiles where id = v_id;
  if v_role is distinct from 'medic' or v_active is distinct from false then bad := bad||' planted'; end if; n := n + 1;
  -- An invite without a role (the dashboard's button).
  v_id := gen_random_uuid();
  insert into auth.users(id, email, raw_user_meta_data) values (v_id, 't121-norole@test.invalid', '{}');
  update auth.users set invited_at = clock_timestamp() where id = v_id;
  select is_active into v_active from public.profiles where id = v_id;
  if v_active is distinct from false then bad := bad||' norole'; end if; n := n + 1;
  if bad <> '' then raise exception '121 LIVE TEST FAILED (rolled back):%', bad; end if;
  raise exception '121 LIVE TEST PASSED (rolled back): % checks', n;
end $t$;
rollback;
