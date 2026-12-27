-- Merging sites of two companies: the duplicate's company keeps read-only access (WP-49, owner
-- 2026-12-27). Apply after 112.
--
-- Before: merge_incident() (067, last changed by 098) moved the casualties and the memberships but
-- not the company's standing. The PC / RCC / RPC of the duplicate's company lost the casualties
-- unless he was a member, and what he wrote offline before the merge was refused.
-- Now, as after a handover (096):
--  * the duplicate's company gets a 'former' link on the target: it reads, and its records from
--    before the merge are accepted when they arrive. The CC can end it (end_incident_unit_access);
--  * its people already on the site stay full members: they are still working there, so nobody is
--    asked for a relief. incident_unit_links.merged_from marks such a link, so that a later merge
--    does not read it as "this company left";
--  * a target with no company takes the duplicate's company and platoon, if still active (only the
--    CC, chamal or admin can merge, the same people who may assign one: 112);
--  * companies that reinforced, or had left, the duplicate keep the same standing on the target;
--  * the CC's "end access" ends all of a company's read-only links there (it could be several now);
--  * a merge is not announced to the target's PC / RCC as "a site was handed over to you", and
--    get_incident_unit_links() returns merged_from so that the CC panel can tell the two apart.
-- Merges already made are not changed.
--
-- One new nullable column, one unique index replaced by two narrower ones, four function bodies.
-- The old index must go: it allowed one open link per company, and a merge now adds its own.
-- To undo: run merge_incident() from 098 and the two list functions from 096 again; keep this file's
-- end_incident_unit_access() (096's fails on a company with two links), column and indexes, and do
-- not run the whole of 096 again (it would create the old index). Test: scripts/rls_test_112_113_company_scope.sql.

alter table incident_unit_links add column if not exists merged_from uuid;
comment on column incident_unit_links.merged_from is
  'Set on a former link made by a merge (database/113): the duplicate site. Its company did not leave. No foreign key: the mark must outlive the duplicate.';
-- 096 allowed one open link per company and site. A merge adds its own beside it.
create unique index if not exists uq_incident_unit_links_open_own
  on incident_unit_links(incident_id, company_id) where ended_at is null and merged_from is null;
create unique index if not exists uq_incident_unit_links_open_merged
  on incident_unit_links(incident_id, company_id, merged_from) where ended_at is null and merged_from is not null;
drop index if exists uq_incident_unit_links_open;

CREATE OR REPLACE FUNCTION public.merge_incident(p_source_id uuid, p_target_id uuid, p_reason text, p_device_id text DEFAULT NULL::text, p_local_event_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text := app.current_user_role()::text;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_src incidents;
  v_tgt incidents;
  v_suffix text;
  v_new text;
  v_n int;
  v_count int;
  v_renames jsonb := '[]'::jsonb;
  v_moved jsonb := '{}'::jsonb;
  v_pre_evac_kept boolean := false;
  v_restored jsonb := '[]'::jsonb;
  v_kept_ended jsonb := '[]'::jsonb;
  v_wait_set jsonb := '[]'::jsonb;
  v_wait_cleared jsonb := '[]'::jsonb;
  v_kind text;
  v_gives_company boolean := false;
  r record;
begin
  if v_role is null or v_role not in ('cc', 'chamal', 'admin') then
    raise exception 'only company-level command (cc, chamal, admin) may merge incidents' using errcode = '42501';
  end if;
  if p_source_id is null or p_target_id is null or p_source_id = p_target_id then
    raise exception 'choose two different incidents' using errcode = '22023';
  end if;
  if v_reason is null then
    raise exception 'a reason is required to merge incidents' using errcode = '22023';
  end if;

  perform 1 from incidents where id in (p_source_id, p_target_id) order by id for update;
  select * into v_src from incidents where id = p_source_id;
  if not found then
    raise exception 'incident % not found', p_source_id using errcode = 'P0002';
  end if;
  select * into v_tgt from incidents where id = p_target_id;
  if not found then
    raise exception 'incident % not found', p_target_id using errcode = 'P0002';
  end if;
  if v_src.status = 'closed' and v_src.metadata->'merged_into'->>'target_id' = p_target_id::text then
    -- 098: a repeat (say the first answer was lost) still tells the CC who stayed out.
    return jsonb_build_object('source_id', p_source_id, 'target_id', p_target_id, 'target_visual_id', v_tgt.visual_id,
      'changed', false, 'memberships_restored', '[]'::jsonb,
      'memberships_kept_ended', coalesce((
        select jsonb_agg(jsonb_build_object('profile_id', im.profile_id, 'display_name', p.display_name,
                 'read_only_since', im.read_only_since, 'access_ended_at', im.access_ended_at) order by p.display_name)
        from events e
        cross join lateral jsonb_array_elements_text(coalesce(e.payload_json->'moved'->'memberships_kept_ended', '[]'::jsonb)) k(pid)
        join incident_memberships im on im.incident_id = p_target_id and im.profile_id = k.pid::uuid
          and (im.read_only_since is not null or im.access_ended_at is not null)
        join profiles p on p.id = im.profile_id
        where e.incident_id = p_target_id and e.type = 'INCIDENT_MERGED' and e.payload_json->>'source_id' = p_source_id::text), '[]'::jsonb));
  end if;
  if v_src.status not in ('active', 'staging') then
    raise exception 'incident % is %: only an open incident can be merged', v_src.visual_id, v_src.status using errcode = '42501';
  end if;
  if v_tgt.status not in ('active', 'staging') then
    raise exception 'incident % is %: merge into an open incident', v_tgt.visual_id, v_tgt.status using errcode = '42501';
  end if;

  v_suffix := upper(right(regexp_replace(coalesce(v_src.visual_id, p_source_id::text), '[^A-Za-z0-9]', '', 'g'), 4));
  for r in
    select p.id, p.visual_id from patients p
    where p.incident_id = p_source_id
      and exists (select 1 from patients t where t.incident_id = p_target_id and t.visual_id = p.visual_id)
    order by p.created_at, p.id
  loop
    v_new := r.visual_id || '-' || v_suffix;
    v_n := 1;
    while exists (select 1 from patients where incident_id in (p_source_id, p_target_id) and visual_id = v_new) loop
      v_n := v_n + 1;
      v_new := r.visual_id || '-' || v_suffix || '-' || v_n;
    end loop;
    update patients set visual_id = v_new, updated_at = now(), version = version + 1 where id = r.id;
    v_renames := v_renames || jsonb_build_object('patient_id', r.id, 'from', r.visual_id, 'to', v_new);
  end loop;

  for r in
    select s.id as src_sector, t.id as tgt_sector from sectors s
    join sectors t on t.incident_id = p_target_id
      and t.building_no is not distinct from s.building_no and t.floor is not distinct from s.floor
      and t.apartment is not distinct from s.apartment and t.room is not distinct from s.room
    where s.incident_id = p_source_id
  loop
    update patients set sector_id = r.tgt_sector where sector_id = r.src_sector;
    update aar_context_notes set sector_id = r.tgt_sector where sector_id = r.src_sector;
  end loop;
  update sectors s set incident_id = p_target_id
  where s.incident_id = p_source_id
    and not exists (select 1 from sectors t where t.incident_id = p_target_id
      and t.building_no is not distinct from s.building_no and t.floor is not distinct from s.floor
      and t.apartment is not distinct from s.apartment and t.room is not distinct from s.room);
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('sectors', v_count);

  update patients set incident_id = p_target_id, updated_at = now(), version = version + 1 where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('patients', v_count);

  update tourniquets set incident_id = p_target_id where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('tourniquets', v_count);
  update external_reports set incident_id = p_target_id where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('external_reports', v_count);
  update supply_requests set incident_id = p_target_id where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('supply_requests', v_count);
  update medical_resource_requests set incident_id = p_target_id where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('medical_resource_requests', v_count);
  update inventory_ledger_v12 set incident_id = p_target_id where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('inventory_ledger', v_count);
  update inventory_ledger_v11_archived set incident_id = p_target_id where incident_id = p_source_id;
  update death_confirmations set incident_id = p_target_id where incident_id = p_source_id;
  update conflict_log set incident_id = p_target_id where incident_id = p_source_id;
  update aar_context_notes set incident_id = p_target_id where incident_id = p_source_id;
  update patient_handover_tokens set incident_id = p_target_id where incident_id = p_source_id;
  update sync_ingestion_errors set incident_id = p_target_id where incident_id = p_source_id;

  update watchdog_alerts s set resolved_at = now(), updated_at = now(),
         payload_json = coalesce(s.payload_json, '{}'::jsonb) || jsonb_build_object('resolved_by_merge', p_target_id)
  where s.incident_id = p_source_id and s.resolved_at is null and s.dedupe_key is not null
    and exists (select 1 from watchdog_alerts t where t.incident_id = p_target_id and t.resolved_at is null
      and t.alert_type = s.alert_type and t.dedupe_key = s.dedupe_key
      and t.patient_id is not distinct from s.patient_id and t.actor_id is not distinct from s.actor_id);
  update watchdog_alerts set incident_id = p_target_id where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('watchdog_alerts', v_count);

  -- Memberships (096, 097, 098; owner 2026-11-26). A decision made on the target site itself
  -- stands: the merge never quietly undoes it, and it audits every person already on the target
  -- whom it changes or leaves ended.
  --  * New people: a full membership on the duplicate is copied as full (with its wait for relief);
  --    a read-only or ended one is copied with its access ended and marked merged_copy_from, so his
  --    records from before his relief, redirected here by sync-log (067), are still accepted.
  --  * Someone read-only or ended on the target but full on the duplicate: if his target row is a
  --    merge copy (merged_copy_from set) he gets full access back (memberships_restored); otherwise
  --    it is the target's own decision (a handover, release, relief, end of access or a direct CC
  --    edit) and he stays as he is; the CC is told (memberships_kept_ended) and can re-assign him.
  --  * Someone full on both, or restored: he waits for relief exactly when his company has a link
  --    in force (not ended) that left it read-only on either site, whatever the merge order. Waiting
  --    never takes access away; it only asks him (or his PC / the CC) to confirm the relief.
  --  * Someone full on the target and read-only on the duplicate keeps his target row (the merged
  --    site is the target).
  perform set_config('app.membership_relief_via_rpc', 'on', true);
  for r in
    select t.profile_id, t.role_at_incident, t.read_only_since, t.access_ended_at, t.relieved_by,
           t.relief_pending_since, t.merged_copy_from, m.relief_pending_since as src_pending, p.display_name,
           coalesce(p.company_id, pl.company_id) as company_id,
           exists (select 1 from incident_unit_links l where l.incident_id in (p_target_id, p_source_id)
                   and l.read_only_since is not null and l.ended_at is null
                   and l.merged_from is null  -- 113: a merge is not a company leaving
                   and l.company_id = coalesce(p.company_id, pl.company_id)) as company_left
    from incident_memberships t
    join incident_memberships m on m.incident_id = p_source_id and m.profile_id = t.profile_id
      and m.read_only_since is null and m.access_ended_at is null
    join profiles p on p.id = t.profile_id
    left join platoons pl on pl.id = p.platoon_id
    where t.incident_id = p_target_id
    order by t.profile_id
    for update of t
  loop
    v_kind := null;
    if r.read_only_since is not null or r.access_ended_at is not null then
      if r.merged_copy_from is null then
        v_kept_ended := v_kept_ended || jsonb_build_object('profile_id', r.profile_id, 'display_name', r.display_name,
                          'read_only_since', r.read_only_since, 'access_ended_at', r.access_ended_at);
        v_kind := 'merge_kept_target_decision';
      else
        update incident_memberships set read_only_since = null, access_ended_at = null, relieved_by = null, merged_copy_from = null,
               relief_pending_since = case when r.company_left then coalesce(r.src_pending, now()) else null end
        where incident_id = p_target_id and profile_id = r.profile_id;
        v_restored := v_restored || jsonb_build_object('profile_id', r.profile_id, 'display_name', r.display_name);
        v_kind := 'access_restored_by_merge';
      end if;
    elsif r.company_left and r.relief_pending_since is null then
      update incident_memberships set relief_pending_since = coalesce(r.src_pending, now())
      where incident_id = p_target_id and profile_id = r.profile_id;
      v_wait_set := v_wait_set || to_jsonb(r.profile_id);
      v_kind := 'relief_wait_set_by_merge';
    elsif not r.company_left and r.relief_pending_since is not null then
      update incident_memberships set relief_pending_since = null
      where incident_id = p_target_id and profile_id = r.profile_id;
      v_wait_cleared := v_wait_cleared || to_jsonb(r.profile_id);
      v_kind := 'relief_wait_cleared_by_merge';
    end if;
    if v_kind is not null then
      perform app.write_unit_audit('incident_unit_changed', r.company_id, null, r.profile_id, p_target_id, null, null, null, null,
        jsonb_build_object('kind', v_kind, 'source_id', p_source_id, 'role_at_incident', r.role_at_incident, 'by_role', v_role,
          'before', jsonb_build_object('read_only_since', r.read_only_since, 'access_ended_at', r.access_ended_at,
                                       'relief_pending_since', r.relief_pending_since, 'relieved_by', r.relieved_by,
                                       'merged_copy_from', r.merged_copy_from),
          'after', (select jsonb_build_object('incident_id', x.incident_id, 'profile_id', x.profile_id,
                      'read_only_since', x.read_only_since, 'access_ended_at', x.access_ended_at,
                      'relief_pending_since', x.relief_pending_since, 'relieved_by', x.relieved_by,
                      'merged_copy_from', x.merged_copy_from)
                    from incident_memberships x where x.incident_id = p_target_id and x.profile_id = r.profile_id)));
    end if;
  end loop;
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by, relief_pending_since)
  select p_target_id, m.profile_id, m.role_at_incident, coalesce(m.assigned_by, auth.uid()), m.relief_pending_since
  from incident_memberships m where m.incident_id = p_source_id
    and m.read_only_since is null and m.access_ended_at is null
  on conflict (incident_id, profile_id) do nothing;
  get diagnostics v_count = row_count;
  -- Profile ids only in the event payload (every member pulls it); names go to the caller only.
  v_moved := v_moved || jsonb_build_object('memberships_added', v_count,
    'memberships_restored', coalesce((select jsonb_agg(x->'profile_id') from jsonb_array_elements(v_restored) x), '[]'::jsonb),
    'memberships_kept_ended', coalesce((select jsonb_agg(x->'profile_id') from jsonb_array_elements(v_kept_ended) x), '[]'::jsonb),
    'relief_wait_set', v_wait_set, 'relief_wait_cleared', v_wait_cleared);
  insert into incident_memberships (incident_id, profile_id, role_at_incident, assigned_by, read_only_since, access_ended_at, relieved_by, merged_copy_from)
  select p_target_id, m.profile_id, m.role_at_incident, coalesce(m.assigned_by, auth.uid()), m.read_only_since,
         coalesce(m.access_ended_at, now()), m.relieved_by, p_source_id
  from incident_memberships m where m.incident_id = p_source_id
    and m.read_only_since is not null
  on conflict (incident_id, profile_id) do nothing;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('memberships_late_records_only', v_count);
  perform set_config('app.membership_relief_via_rpc', '', true);

  -- Companies (113, owner 2026-12-27). The duplicate's company, when it is not the target's, keeps
  -- reading the merged site as after a handover, and its records from before the merge are still
  -- accepted late (096). Its people already on the site stay full members and are not asked for a
  -- relief. One link per merge, beside any other link the company has here (it may be reinforcing).
  if v_src.company_id is not null and v_tgt.company_id is null then
    -- A target with no company takes the duplicate's, unless that company is no longer active.
    if exists (select 1 from companies where id = v_src.company_id and is_active) then
      v_gives_company := true;
      update incident_unit_links set ended_at = now(), ended_by = auth.uid(),
             end_reason = case when link_kind = 'reinforcing' then 'took_over' else 'returned' end
      where incident_id = p_target_id and company_id = v_src.company_id and ended_at is null;
      update incidents set company_id = v_src.company_id,
             platoon_id = (select id from platoons where id = v_src.platoon_id and is_active),
             updated_at = now(), version = version + 1
      where id = p_target_id;
      v_tgt.company_id := v_src.company_id;
    end if;
  elsif v_src.company_id is distinct from v_tgt.company_id and v_src.company_id is not null then
    insert into incident_unit_links (incident_id, link_kind, company_id, platoon_id, to_company_id, started_at,
                                     read_only_since, reason, created_by, merged_from)
    values (p_target_id, 'former', v_src.company_id, v_src.platoon_id, v_tgt.company_id, now(), now(), v_reason, auth.uid(), p_source_id);
    perform app.write_unit_audit('incident_unit_changed', v_src.company_id, v_src.platoon_id, null, p_target_id,
      v_src.company_id, v_tgt.company_id, v_src.platoon_id, null,
      jsonb_build_object('kind', 'merged_read_only', 'source_id', p_source_id, 'reason', v_reason, 'by_role', v_role));
  end if;
  -- Other companies of the duplicate keep their standing there on the merged site: reinforcing, left,
  -- or access ended (an ended link reads nothing but still lets earlier records in late). When the
  -- company has its own open link on the target, that one stands and a read-only one is added beside it.
  insert into incident_unit_links (incident_id, link_kind, company_id, platoon_id, to_company_id, started_at, read_only_since,
                                   ended_at, end_reason, reason, created_by, ended_by, merged_from)
  select p_target_id, l.link_kind, l.company_id, l.platoon_id, l.to_company_id, l.started_at, l.read_only_since,
         l.ended_at, l.end_reason, l.reason, l.created_by, l.ended_by,
         case when l.ended_at is null and l.merged_from is null and x.taken then p_source_id else l.merged_from end
  from incident_unit_links l
  cross join lateral (select exists (select 1 from incident_unit_links t where t.incident_id = p_target_id
    and t.company_id = l.company_id and t.ended_at is null and t.merged_from is null) as taken) x
  where l.incident_id = p_source_id and l.company_id is distinct from v_tgt.company_id
    and not (l.ended_at is null and l.read_only_since is null and x.taken)
  on conflict do nothing;
  v_moved := v_moved || jsonb_build_object('source_company_id', v_src.company_id, 'target_company_id', v_tgt.company_id,
    'target_took_company', v_gives_company);
  update device_presence s set incident_id = p_target_id
  where s.incident_id = p_source_id
    and not exists (select 1 from device_presence t where t.incident_id = p_target_id and t.actor_id = s.actor_id and t.device_id = s.device_id);

  if exists (select 1 from incident_site_authority where incident_id = p_source_id) then
    if not exists (select 1 from incident_site_authority where incident_id = p_target_id) then
      update incident_site_authority set incident_id = p_target_id, updated_at = now() where incident_id = p_source_id;
    else
      update incident_site_authority t set
        official_t0 = case when t.official_t0 is null or (s.official_t0 is not null and s.official_t0 < t.official_t0) then s.official_t0 else t.official_t0 end,
        official_by_role = case when t.official_t0 is null or (s.official_t0 is not null and s.official_t0 < t.official_t0) then s.official_by_role else t.official_by_role end,
        official_by_name = case when t.official_t0 is null or (s.official_t0 is not null and s.official_t0 < t.official_t0) then s.official_by_name else t.official_by_name end,
        official_at = case when t.official_t0 is null or (s.official_t0 is not null and s.official_t0 < t.official_t0) then s.official_at else t.official_at end,
        building_status = case when s.building_status_at is not null and (t.building_status_at is null or s.building_status_at > t.building_status_at) then s.building_status else t.building_status end,
        building_status_by_role = case when s.building_status_at is not null and (t.building_status_at is null or s.building_status_at > t.building_status_at) then s.building_status_by_role else t.building_status_by_role end,
        building_status_by_name = case when s.building_status_at is not null and (t.building_status_at is null or s.building_status_at > t.building_status_at) then s.building_status_by_name else t.building_status_by_name end,
        building_status_at = case when s.building_status_at is not null and (t.building_status_at is null or s.building_status_at > t.building_status_at) then s.building_status_at else t.building_status_at end,
        site_cleared_at = coalesce(t.site_cleared_at, s.site_cleared_at),
        site_cleared_by_role = case when t.site_cleared_at is null then s.site_cleared_by_role else t.site_cleared_by_role end,
        site_cleared_by_name = case when t.site_cleared_at is null then s.site_cleared_by_name else t.site_cleared_by_name end,
        updated_at = now()
      from incident_site_authority s
      where t.incident_id = p_target_id and s.incident_id = p_source_id;
    end if;
  end if;

  if exists (select 1 from incident_pre_evacuations where incident_id = p_source_id) then
    if not exists (select 1 from incident_pre_evacuations where incident_id = p_target_id) then
      update incident_pre_evacuations set incident_id = p_target_id, updated_at = now() where incident_id = p_source_id;
    else
      v_pre_evac_kept := true;
    end if;
  end if;

  perform set_config('app.incident_merge_via_rpc', 'on', true);
  update events set origin_incident_id = coalesce(origin_incident_id, incident_id), incident_id = p_target_id
  where incident_id = p_source_id;
  get diagnostics v_count = row_count; v_moved := v_moved || jsonb_build_object('events', v_count);
  perform set_config('app.incident_merge_via_rpc', '', true);

  perform set_config('app.incident_close_via_rpc', 'on', true);
  update incidents
  set status = 'closed', closed_by = auth.uid(), closed_at = now(),
      metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object('merged_into', jsonb_build_object(
        'target_id', p_target_id, 'target_visual_id', v_tgt.visual_id, 'at', now(), 'by', auth.uid(), 'reason', v_reason)),
      updated_at = now(), version = version + 1
  where id = p_source_id;
  perform set_config('app.incident_close_via_rpc', '', true);

  perform app.append_incident_lifecycle_event(p_source_id, 'INCIDENT_CLOSED',
    jsonb_build_object('visual_id', v_src.visual_id, 'merged_into', p_target_id, 'merged_into_visual_id', v_tgt.visual_id,
                       'reason', v_reason, 'open_patient_count', 0),
    p_device_id, nullif(coalesce(p_local_event_id, '') || case when p_local_event_id is null then '' else '-source' end, ''));
  perform app.append_incident_lifecycle_event(p_target_id, 'INCIDENT_MERGED',
    jsonb_build_object('source_id', p_source_id, 'source_visual_id', v_src.visual_id, 'source_location_name', v_src.location_name,
                       'reason', v_reason, 'moved', v_moved, 'renamed_patients', v_renames,
                       'pre_evacuation_kept_on_source', v_pre_evac_kept),
    p_device_id, p_local_event_id);

  perform refresh_incident_command_state(p_source_id);
  perform refresh_incident_command_state(p_target_id);

  return jsonb_build_object('source_id', p_source_id, 'target_id', p_target_id, 'target_visual_id', v_tgt.visual_id,
                            'changed', true, 'moved', v_moved, 'renamed_patients', v_renames,
                            'pre_evacuation_kept_on_source', v_pre_evac_kept,
                            'memberships_restored', v_restored, 'memberships_kept_ended', v_kept_ended);
end;
$function$;
revoke all on function public.merge_incident(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.merge_incident(uuid, uuid, text, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.end_incident_unit_access(p_incident_id uuid, p_company_id uuid, p_device_id text DEFAULT NULL::text, p_local_event_id text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_now timestamptz := now();
  v_link uuid;
  v_members integer;
begin
  perform app.require_unit_change_caller();
  if not exists (select 1 from incidents where id = p_incident_id) then
    raise exception 'incident % not found', p_incident_id using errcode = 'P0002';
  end if;
  -- 113: a company can have several read-only links here (one per merge); all of them end.
  with ended as (
    update incident_unit_links set ended_at = v_now, ended_by = auth.uid(), end_reason = 'access_ended'
    where incident_id = p_incident_id and company_id = p_company_id and ended_at is null and read_only_since is not null
    returning id, started_at
  )
  select id into v_link from ended order by started_at, id limit 1;
  if v_link is null then
    raise exception 'that company has no read-only access to the site' using errcode = '22023';
  end if;
  -- Whoever still waits for relief is relieved now (by the CC) and ends with the rest.
  perform set_config('app.membership_relief_via_rpc', 'on', true);
  update incident_memberships set read_only_since = coalesce(read_only_since, v_now),
         relieved_by = case when read_only_since is null then auth.uid() else relieved_by end,
         access_ended_at = v_now
  where incident_id = p_incident_id and access_ended_at is null
    and (read_only_since is not null or relief_pending_since is not null)
    and profile_id in (select app.company_profile_ids(p_company_id));
  get diagnostics v_members = row_count;
  perform set_config('app.membership_relief_via_rpc', '', true);
  perform app.write_unit_audit('incident_unit_changed', p_company_id, null, null, p_incident_id,
    null, null, null, null, jsonb_build_object('kind', 'access_ended', 'company_id', p_company_id, 'members_ended', v_members, 'link_id', v_link));
  perform app.append_incident_lifecycle_event(p_incident_id, 'INCIDENT_UNIT_ACCESS_ENDED',
    jsonb_build_object('company_id', p_company_id, 'members_ended', v_members, 'link_id', v_link),
    p_device_id, p_local_event_id);
  return jsonb_build_object('incident_id', p_incident_id, 'company_id', p_company_id, 'members_ended', v_members);
end;
$function$
;
revoke all on function public.end_incident_unit_access(uuid, uuid, text, text) from public, anon;
grant execute on function public.end_incident_unit_access(uuid, uuid, text, text) to authenticated;

CREATE OR REPLACE FUNCTION public.list_incident_unit_notices()
 RETURNS TABLE(link_id uuid, incident_id uuid, visual_id text, location_name text, kind text, from_company_name text, site_company_name text, at timestamp with time zone, reason text, relief_pending integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_role text := app.current_user_role()::text;
  v_company uuid := app.my_company_id();
begin
  if v_role is null or v_role not in ('pc','rcc','rpc') or v_company is null then
    return;
  end if;
  return query
  select l.id, i.id, i.visual_id, i.location_name,
         case when l.link_kind = 'former' then 'handover' else 'reinforce' end,
         (select name from companies where id = l.company_id),
         (select name from companies where id = i.company_id),
         l.started_at, l.reason,
         (select count(*)::int from incident_memberships im
          where im.incident_id = i.id and im.relief_pending_since is not null and im.read_only_since is null
            and im.profile_id in (select app.company_profile_ids(l.company_id)))
  from incident_unit_links l
  join incidents i on i.id = l.incident_id
  where i.status in ('active','staging')
    and l.started_at > now() - interval '12 hours'
    and l.merged_from is null  -- 113: a merge is not a handover
    and not exists (select 1 from incident_unit_notice_acknowledgments a where a.link_id = l.id and a.profile_id = auth.uid())
    and (
      (l.link_kind = 'former' and l.to_company_id = v_company and i.company_id = v_company
        and (v_role in ('pc','rcc') or (v_role = 'rpc' and (i.platoon_id is null or i.platoon_id = app.my_platoon_id()))))
      or (l.link_kind = 'reinforcing' and l.company_id = v_company and v_role = 'pc'
          and l.ended_at is null and l.read_only_since is null)
    )
  order by l.started_at desc;
end;
$function$
;
revoke all on function public.list_incident_unit_notices() from public, anon;
grant execute on function public.list_incident_unit_notices() to authenticated;

CREATE OR REPLACE FUNCTION public.get_incident_unit_links(p_incident_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_inc incidents;
  v_full boolean := app.can_access_incident(p_incident_id);
  v_since timestamptz;
  v_role text := app.current_user_role()::text;
  v_pending timestamptz;
begin
  if not app.can_view_incident(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  select * into v_inc from incidents where id = p_incident_id;
  select im.relief_pending_since into v_pending from incident_memberships im
  where im.incident_id = p_incident_id and im.profile_id = auth.uid()
    and im.relief_pending_since is not null and im.read_only_since is null;
  if not v_full then
    select min(x) into v_since from (
      select im.read_only_since as x from incident_memberships im
      where im.incident_id = p_incident_id and im.profile_id = auth.uid() and im.read_only_since is not null
      union all
      select l.read_only_since from incident_unit_links l
      where l.incident_id = p_incident_id and l.ended_at is null and l.read_only_since is not null
        and (l.company_id = app.my_company_id() or (l.link_kind = 'former' and l.platoon_id = app.my_platoon_id()))
    ) s;
  end if;
  return jsonb_build_object(
    'incident_id', p_incident_id,
    'company_id', v_inc.company_id,
    'company_name', (select name from companies where id = v_inc.company_id),
    'platoon_id', v_inc.platoon_id,
    'my_access', case when not v_full then 'read_only' when v_pending is not null then 'relief_pending' else 'full' end,
    'my_read_only_since', v_since,
    'my_relief_pending_since', v_pending,
    -- Who still waits for relief: all for cc / chamal / admin / physician, the caller's company for a pc.
    'relief_pending', coalesce((
      select jsonb_agg(jsonb_build_object('profile_id', im.profile_id, 'display_name', p.display_name,
               'role', im.role_at_incident, 'company_id', coalesce(p.company_id, pl.company_id),
               'since', im.relief_pending_since) order by im.relief_pending_since, p.display_name)
      from incident_memberships im join profiles p on p.id = im.profile_id left join platoons pl on pl.id = p.platoon_id
      where im.incident_id = p_incident_id and im.relief_pending_since is not null and im.read_only_since is null
        and (v_role in ('cc','chamal','admin','physician')
             or (v_role = 'pc' and coalesce(p.company_id, pl.company_id) = app.my_company_id())
             or im.profile_id = auth.uid())), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', l.id, 'kind', l.link_kind, 'company_id', l.company_id, 'company_name', c.name,
        'to_company_id', l.to_company_id, 'started_at', l.started_at, 'read_only_since', l.read_only_since,
        'ended_at', l.ended_at, 'end_reason', l.end_reason, 'reason', l.reason,
        'merged_from', l.merged_from) order by l.started_at)
      from incident_unit_links l join companies c on c.id = l.company_id
      where l.incident_id = p_incident_id), '[]'::jsonb));
end;
$function$
;
revoke all on function public.get_incident_unit_links(uuid) from public, anon;
grant execute on function public.get_incident_unit_links(uuid) to authenticated;
