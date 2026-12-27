-- Rolled-back test for database/112 (who gives a company to a site that has none) and database/113
-- (a merge of two companies' sites). Run after both, as rls_test_096_unit_handover.sql is run: it ends
-- with an error on purpose so nothing persists; the last line counts the failures (want 0).
-- Uses the synthetic accounts, looked up by role; their company is changed and rolled back with the rest.
do $test$
declare
  CC uuid := (select id from profiles where role = 'cc' and is_active order by created_at limit 1);
  CH uuid := (select id from profiles where role = 'chamal' and is_active order by created_at limit 1);
  PH uuid := (select id from profiles where role = 'physician' and is_active order by created_at limit 1);
  PCX uuid := (select id from profiles where role = 'pc' and is_active order by created_at limit 1);
  RCCA uuid := (select id from profiles where role = 'rcc' and is_active order by created_at limit 1);
  RPCA uuid := (select id from profiles where role = 'rpc' and is_active order by created_at limit 1);
  MA uuid := (select id from profiles where role = 'medic' and is_active order by created_at limit 1);
  CA uuid; CB uuid; CZ uuid; PA1 uuid; PA2 uuid;
  N1 uuid := gen_random_uuid(); N2 uuid := gen_random_uuid(); N3 uuid := gen_random_uuid();  -- no company: open, closed, open
  A1 uuid := gen_random_uuid(); B1 uuid := gen_random_uuid(); A2 uuid := gen_random_uuid(); T0 uuid := gen_random_uuid();
  R1 uuid := gen_random_uuid(); R2 uuid := gen_random_uuid(); I1 uuid := gen_random_uuid(); I2 uuid := gen_random_uuid(); I3 uuid := gen_random_uuid(); D1 uuid := gen_random_uuid();
  PT uuid := gen_random_uuid(); u uuid; s uuid; how text;
  t timestamptz := now() - interval '20 minutes';
  r text := ''; fails int := 0; n bigint; j jsonb; c record;
begin
  create temp table _c(label text, got text, want text); grant all on _c to authenticated;
  create function pg_temp.acc(p uuid) returns text language sql stable security definer
    as 'select case when app.can_access_incident(p) then ''full'' when app.can_view_incident(p) then ''read'' else ''none'' end';
  create function pg_temp.late(p uuid, at timestamptz) returns boolean language sql stable security definer
    as 'select app.can_write_incident_late(p, at)';
  insert into companies(name) values ('TEST112-A') returning id into CA;
  insert into companies(name) values ('TEST112-B') returning id into CB;
  insert into companies(name) values ('TEST112-Z') returning id into CZ;
  insert into platoons(company_id, name) values (CA, 'TEST112-A1') returning id into PA1;
  insert into platoons(company_id, name) values (CA, 'TEST112-A2') returning id into PA2;
  update profiles set company_id = CA, platoon_id = null where id in (PCX, RCCA, MA);
  update profiles set company_id = null, platoon_id = PA1 where id = RPCA;
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id) values
    (N1, 'TEST112-N1', t, t, 'N1', 'active', t, null, null), (N2, 'TEST112-N2', t, t, 'N2', 'active', t, null, null),
    (N3, 'TEST112-N3', t, t, 'N3', 'active', t, null, null), (T0, 'TEST112-T0', t, t, 'T0', 'active', t, null, null),
    (A1, 'TEST112-A1', t, t, 'A1', 'active', t, CA, PA1), (A2, 'TEST112-A2', t, t, 'A2', 'active', t, CA, PA1),
    (B1, 'TEST112-B1', t, t, 'B1', 'active', t, CB, null);
  perform set_config('app.incident_close_via_rpc', 'on', true);
  update incidents set status = 'closed', closed_at = now() where id = N2;
  perform set_config('app.incident_close_via_rpc', '', true);

  -- 112: refused for RCC and physician, by the RPC and by a direct update, open and closed.
  foreach u in array array[RCCA, PH] loop
    foreach s in array array[N1, N2] loop
      foreach how in array array['rpc', 'update'] loop
        perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
        execute 'set local role authenticated';
        begin
          if how = 'rpc' then perform public.set_incident_unit(s, CA, null);
          else update incidents set company_id = CA where id = s; end if;
        exception when insufficient_privilege then null; end;
        execute 'reset role';
        insert into _c values (format('112: %s cannot take a %s site with no company (%s)', case when u = RCCA then 'RCC' else 'physician' end, case when s = N1 then 'open' else 'closed' end, how),
          coalesce((select company_id::text from incidents where id = s), 'none'), 'none');
      end loop;
    end loop;
  end loop;
  -- 112: what must keep working.
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.set_incident_unit(N1, CA, null); execute 'reset role';
  insert into _c values ('112: the CC assigns an open one', (select (company_id = CA)::text from incidents where id = N1), 'true');
  perform set_config('request.jwt.claims', json_build_object('sub', CH, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.set_incident_unit(N2, CA, null); execute 'reset role';
  insert into _c values ('112: chamal assigns a closed one', (select (company_id = CA)::text from incidents where id = N2), 'true');
  perform set_config('request.jwt.claims', json_build_object('sub', RCCA, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.set_incident_unit(N1, CA, PA2); execute 'reset role';
  insert into _c values ('112: an RCC still picks the platoon in his company', (select (platoon_id = PA2)::text from incidents where id = N1), 'true');
  begin
    execute 'set local role authenticated'; perform public.set_incident_unit(B1, CA, null); execute 'reset role';
    insert into _c values ('112: an RCC cannot take another company''s site', 'allowed', 'refused');
  exception when insufficient_privilege then insert into _c values ('112: an RCC cannot take another company''s site', 'refused', 'refused'); end;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', PH, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.set_incident_unit(N1, CB, null); execute 'reset role';
  insert into _c values ('112: a physician still moves a site that has a company', (select (company_id = CB)::text from incidents where id = N1), 'true');
  perform set_config('request.jwt.claims', json_build_object('sub', RCCA, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  begin insert into incidents (visual_id, t_zero, location_name, status, company_id, opened_by) values ('TEST112-RCC', t, 'x', 'active', CB, RCCA);
    execute 'reset role'; insert into _c values ('112: an RCC opens only in his own company', 'allowed', 'refused');
  exception when insufficient_privilege then execute 'reset role'; insert into _c values ('112: an RCC opens only in his own company', 'refused', 'refused'); end;

  -- 112: an old draft with no company: a PC who is a member cannot give it his company by confirming it.
  perform set_config('request.jwt.claims', '{}', true);
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status) values (D1, 'TEST112-D1', t, t, 'D1', 'draft');
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (D1, PCX, 'pc', CC);
  perform set_config('request.jwt.claims', json_build_object('sub', PCX, 'role', 'authenticated')::text, true);
  begin execute 'set local role authenticated'; perform public.confirm_draft(D1); exception when insufficient_privilege then null; end;
  execute 'reset role';
  insert into _c values ('112: a PC cannot take a draft with no company', coalesce((select company_id::text from incidents where id = D1), 'none'), 'none');

  -- 113: company A's duplicate A1 goes into company B's B1; company Z had left A1.
  insert into incident_unit_links (incident_id, link_kind, company_id, to_company_id, started_at, read_only_since, reason) values (A1, 'former', CZ, CA, t, t, 'earlier');
  insert into patients (id, incident_id, visual_id, t_injury, created_by) values (PT, A1, 'T112-P1', t, MA);
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (A1, MA, 'medic', CC);
  foreach u in array array[PCX, RCCA, RPCA] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    insert into _c values ('113: before, no access to B''s site', pg_temp.acc(B1), 'none');
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; j := public.merge_incident(A1, B1, 'same building'); execute 'reset role';
  insert into _c values ('113: the merge names both companies', concat_ws(' ', j->'moved'->>'source_company_id' = CA::text, j->'moved'->>'target_company_id' = CB::text, j->'moved'->>'target_took_company'), 't t false');
  insert into _c values ('113: the site stays B''s', (select (company_id = CB)::text from incidents where id = B1), 'true');
  foreach u in array array[PCX, RCCA, RPCA] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    insert into _c values (format('113: %s of A reads the merged site', (select role from profiles where id = u)), pg_temp.acc(B1), 'read');
    insert into _c values ('113: his record from before the merge is accepted', pg_temp.late(B1, t)::text, 'true');
    insert into _c values ('113: one from after it is not', pg_temp.late(B1, now() + interval '1 minute')::text, 'false');
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', PCX, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; select count(*) into n from patients where id = PT; 
  begin update patients set visual_id = 'X' where id = PT; exception when others then null; end; execute 'reset role';
  insert into _c values ('113: A''s PC sees the moved casualty', n::text, '1');
  insert into _c values ('113: and cannot change it', (select visual_id from patients where id = PT), 'T112-P1');
  perform set_config('request.jwt.claims', json_build_object('sub', MA, 'role', 'authenticated')::text, true);
  insert into _c values ('113: A''s medic on the site keeps full access', pg_temp.acc(B1), 'full');
  insert into _c values ('113: and is not asked for a relief', (select (relief_pending_since is null)::text from incident_memberships where incident_id = B1 and profile_id = MA), 'true');
  insert into _c values ('113: a company that had left the duplicate keeps reading', (select count(*)::text from incident_unit_links where incident_id = B1 and company_id = CZ and ended_at is null and merged_from is null), '1');

  -- A second duplicate of A: one open link, and still no relief asked of A's medic.
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by) values (A2, MA, 'medic', CC);
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.merge_incident(A2, B1, 'same building'); perform public.merge_incident(A2, B1, 'repeat'); execute 'reset role';
  insert into _c values ('113: second merge, one link per merge, a repeat adds none', (select count(*)::text from incident_unit_links where incident_id = B1 and company_id = CA and ended_at is null), '2');
  insert into _c values ('113: second merge, no relief asked', (select (relief_pending_since is null and read_only_since is null)::text from incident_memberships where incident_id = B1 and profile_id = MA), 'true');
  begin execute 'set local role authenticated'; perform public.end_incident_unit_access(B1, CA); exception when others then insert into _c values ('113: ending A''s access', sqlerrm, 'ends'); end;
  execute 'reset role';
  perform set_config('request.jwt.claims', json_build_object('sub', PCX, 'role', 'authenticated')::text, true);
  insert into _c values ('113: the CC can end A''s access', pg_temp.acc(B1), 'none');
  perform set_config('request.jwt.claims', json_build_object('sub', MA, 'role', 'authenticated')::text, true);
  insert into _c values ('113: which leaves his medic working', pg_temp.acc(B1), 'full');

  -- A was already reinforcing the target, with another platoon on the duplicate; Z's access there had ended.
  perform set_config('request.jwt.claims', '{}', true);
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id) values
    (R1, 'TEST112-R1', t, t, 'R1', 'active', t, CA, PA1), (R2, 'TEST112-R2', t, t, 'R2', 'active', t, CB, null);
  insert into incident_unit_links (incident_id, link_kind, company_id, started_at, reason) values (R2, 'reinforcing', CA, t, 'help');
  insert into incident_unit_links (incident_id, link_kind, company_id, to_company_id, started_at, read_only_since, ended_at, end_reason, reason) values (R1, 'former', CZ, CA, t, t, t, 'access_ended', 'earlier');
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.merge_incident(R1, R2, 'same building'); execute 'reset role';
  foreach u in array array[PCX, RCCA, RPCA] loop
    perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
    insert into _c values (format('113: %s of a reinforcing company reads', (select role from profiles where id = u)), pg_temp.acc(R2), 'read');
    insert into _c values ('113: and late records are accepted', pg_temp.late(R2, t)::text, 'true');
  end loop;
  perform set_config('request.jwt.claims', '{}', true);
  update profiles set company_id = CZ where id = PCX;
  perform set_config('request.jwt.claims', json_build_object('sub', PCX, 'role', 'authenticated')::text, true);
  insert into _c values ('113: a company whose access had ended reads nothing', pg_temp.acc(R2), 'none');
  perform set_config('request.jwt.claims', json_build_object('sub', PCX, 'role', 'authenticated')::text, true);
  insert into _c values ('113: but its earlier records still come in', concat_ws(' ', pg_temp.acc(R2), pg_temp.late(R2, t - interval '1 minute')), 'none t');
  perform set_config('request.jwt.claims', '{}', true);
  update profiles set company_id = CB where id = PCX;
  perform set_config('request.jwt.claims', json_build_object('sub', PCX, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; select count(*) into n from public.list_incident_unit_notices(); execute 'reset role';
  insert into _c values ('113: B''s PC gets no "handed over to you" notice for a merge', n::text, '0');
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  select count(*) into n from jsonb_array_elements(public.get_incident_unit_links(R2)->'links') l where l->>'merged_from' = R1::text;
  begin perform public.release_incident_unit(R2, CA); insert into _c values ('113: the reinforcement can still be released', 'yes', 'yes');
  exception when others then insert into _c values ('113: the reinforcement can still be released', sqlerrm, 'yes'); end;
  begin perform public.end_incident_unit_access(R2, CA); exception when others then insert into _c values ('113: both links end', sqlerrm, 'end'); end;
  execute 'reset role';
  insert into _c values ('113: the panel can tell a merge', n::text, '1');
  insert into _c values ('113: no open link left for A', (select count(*)::text from incident_unit_links where incident_id = R2 and company_id = CA and ended_at is null), '0');

  -- The duplicate's company or platoon is no longer active: the merge still works.
  perform set_config('request.jwt.claims', '{}', true);
  insert into incidents (id, visual_id, t_zero, t_injury_default, location_name, status, opened_at, company_id, platoon_id) values
    (I1, 'TEST112-I1', t, t, 'I1', 'active', t, CZ, null), (I2, 'TEST112-I2', t, t, 'I2', 'active', t, CA, PA2),
    (I3, 'TEST112-I3', t, t, 'I3', 'active', t, null, null);
  update companies set is_active = false where id = CZ; update platoons set is_active = false where id = PA2;
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  perform public.merge_incident(I1, I3, 'x');
  insert into _c values ('113: an inactive company is not given', coalesce((select company_id::text from incidents where id = I3), 'none'), 'none');
  perform public.merge_incident(I2, I3, 'x');
  insert into _c values ('113: an inactive platoon is left out', (select (company_id = CA)::text || ' ' || coalesce(platoon_id::text, 'none') from incidents where id = I3), 'true none');
  execute 'reset role';

  -- A target with no company takes the duplicate's; a duplicate with none changes nothing.
  perform set_config('request.jwt.claims', json_build_object('sub', CC, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated'; perform public.merge_incident(B1, T0, 'x'); perform public.merge_incident(N3, T0, 'y'); execute 'reset role';
  insert into _c values ('113: a target with no company takes the duplicate''s', (select (company_id = CB)::text from incidents where id = T0), 'true');
  insert into _c values ('113: and no link for that company', (select count(*)::text from incident_unit_links where incident_id = T0 and company_id = CB and ended_at is null), '0');

  for c in select * from _c loop
    if c.got is distinct from c.want then fails := fails + 1; end if;
    r := r || E'\n' || case when c.got is distinct from c.want then 'FAIL ' else 'ok ' end || c.label || case when c.got is distinct from c.want then format(' (got %s, want %s)', c.got, c.want) else '' end;
  end loop;
  raise exception '112/113 test (rolled back)% %', r, E'\nfailures: ' || fails;
end $test$;
