-- Only the CC, chamal or admin give a company to a site that has none (WP-49, owner 2026-12-27).
-- Apply after 111 (heartbeat history, PR 159; it does not depend on it).
--
-- Before: an RCC could take any site with no company for his own company (set_incident_unit, or a
-- direct update), open or closed, and so read that site's casualties and report. A physician could
-- assign one too.
-- Now: refused for both, on open and closed sites. Unchanged: an RCC changes the platoon inside his
-- own company; whoever opens a site opens it in his own company; the CC, chamal and admin assign
-- any site; a physician still changes the unit of a site that already has a company (database/053).
-- An old draft with no company (none exist live, and 064 makes no new ones) is no exception: a PC's
-- confirm_draft() would give it his company, so the CC, chamal or admin confirm it.
-- The guard is the trigger on incidents, so it also covers a direct update that skips the RPC.
--
-- One function body is replaced; no table, policy or grant changes. To undo: run
-- app.guard_incident_unit() from database/053 again.
-- Test: scripts/rls_test_112_113_company_scope.sql.

CREATE OR REPLACE FUNCTION app.guard_incident_unit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_old_company uuid := case when tg_op = 'UPDATE' then old.company_id end;
  v_old_platoon uuid := case when tg_op = 'UPDATE' then old.platoon_id end;
  v_mine uuid;
  v_platoon_company uuid;
begin
  if new.platoon_id is not null then
    select company_id into v_platoon_company from platoons where id = new.platoon_id;
    -- A company that contradicts the platoon is refused, not silently replaced (found by the
    -- local test: a pc's direct "move to company B" on a platoon site was a quiet no-op).
    if new.company_id is not null and new.company_id is distinct from v_platoon_company
       and (tg_op = 'INSERT' or new.company_id is distinct from old.company_id) then
      raise exception 'platoon % is not in company %', new.platoon_id, new.company_id using errcode = '22023';
    end if;
    new.company_id := v_platoon_company;
  end if;
  if new.company_id is not distinct from v_old_company and new.platoon_id is not distinct from v_old_platoon then
    return new;
  end if;
  -- 112: a site with no company is given one by the CC, chamal or admin only (closed sites too).
  if tg_op = 'UPDATE' and v_old_company is null and auth.uid() is not null
     and coalesce(app.current_user_role()::text, '') not in ('cc', 'chamal', 'admin') then
    raise exception 'only the CC, chamal or admin may assign a company to a site that has none' using errcode = '42501';
  end if;
  if auth.uid() is not null
     and not app.is_unit_manager()
     and coalesce(current_setting('app.incident_unit_via_rpc', true), '') <> 'on' then
    v_mine := app.my_company_id();
    if not (
      (tg_op = 'INSERT'
        and (new.company_id is null or new.company_id = v_mine)
        and (new.platoon_id is null or new.platoon_id = app.my_platoon_id()))
      or (app.current_user_role() = 'rcc' and v_mine is not null
          and new.company_id = v_mine and v_old_company = v_mine)
    ) then
      raise exception 'only company-level command may change which unit works a site' using errcode = '42501';
    end if;
  end if;
  if new.company_id is not null and not exists (select 1 from companies where id = new.company_id and is_active) then
    raise exception 'company % does not exist or is inactive', new.company_id using errcode = '22023';
  end if;
  if new.platoon_id is not null and not exists (select 1 from platoons where id = new.platoon_id and is_active) then
    raise exception 'platoon % does not exist or is inactive', new.platoon_id using errcode = '22023';
  end if;
  perform app.write_unit_audit('incident_unit_changed', coalesce(new.company_id, v_old_company),
    coalesce(new.platoon_id, v_old_platoon), null, new.id,
    v_old_company, new.company_id, v_old_platoon, new.platoon_id, jsonb_build_object('visual_id', new.visual_id));
  return new;
end;
$function$;
revoke all on function app.guard_incident_unit() from public, anon, authenticated;
