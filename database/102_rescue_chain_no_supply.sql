-- 102: the rescue chain (rpc / rcc) reads no supply data (owner 2026-11-29).
--
-- Owner approved 2026-12-10 in the conversation; applied live 2026-12-10 with apply_migration as
-- 102_rescue_chain_no_supply. Base re-read live the same day: unchanged since 2026-11-29 (md5 of each
-- policy and function body compared). 099 is held by draft #170, 100-101 by #173.
--
-- Why. Owner 2026-11-29: supply is not information the RPC / RCC can act on, and it names
-- clinical items (a tourniquet resupply, a tourniquet used on a patient). The screen stopped
-- showing supply requests in V2.99.99 (WP-44, #171); this closes the server side, where the
-- rescue chain could still read supply through five paths (read live 2026-11-29):
--   1. events_read_authenticated: the rpc / rcc allowlist names SUPPLY_REQUEST_CREATED /
--      _DISPATCHED / _IN_TRANSIT / _RECEIVED (kept by database/074, last rebuilt by 096).
--   2. supply_requests_read_authenticated: app.can_read_incident_patients(incident_id) only, no role.
--   3. get_supply_request_queue(): SECURITY DEFINER, the same check only.
--   4. inventory_ledger_v12_read: every role but logistics_officer, and each row carries
--      patient_id + item_type + movement_type (e.g. a tourniquet used on a patient) - the
--      database/074 boundary itself. inventory_ledger_v11_archived the same, with related_patient_id.
--   5. get_incident_stock_movements(): SECURITY DEFINER, the ledger (without patient_id) for anyone
--      who passes app.can_read_incident_patients.
-- Checked and not a path: views over these tables are all security_invoker (covered by the
-- policies); merge_incident() is limited to cc / chamal / admin; each table has one SELECT policy.
--
-- What stays. A role's own events (actor_id = auth.uid()) and the late-write read-back branch
-- (096) are unchanged; rpc / rcc never write supply events (not in sync-log's
-- ROLE_ALLOWED_EVENT_TYPES for them). logistics_officer's branch is unchanged. inventory_items
-- (the item catalogue, no incident data) stays readable by everyone.
--
-- Client. index.html already tolerates every one of these coming back empty or refused:
-- pullSupplyRequestQueue returns on error, pullAllIncidentAlertData's query() returns null,
-- pullIncidentInventory keeps the old rows. Nothing in the rescue screens reads them since #171.


-- 1. events: the rpc / rcc allowlist without the four SUPPLY_REQUEST_* types. Built from the live
--    expression of 2026-11-29 (identical to database/096); only that list changes.
alter policy events_read_authenticated on events using (
  (
    app.can_read_incident_patients(incident_id)
    and (
      ((select app.current_user_role()) <> all (array['rpc','rcc','logistics_officer']::user_role[]))
      or (actor_id = (select auth.uid()))
      or (((select app.current_user_role()) = any (array['rpc','rcc']::user_role[]))
          and (type = any (array['INCIDENT_DRAFT_CREATED','INCIDENT_OPENED','INCIDENT_CONFIRMED','INCIDENT_DRAFT_MERGED',
            'INCIDENT_DRAFT_REJECTED','INCIDENT_CLOSED','INCIDENT_REOPENED','INCIDENT_CLOSE_TOGGLED',
            'OFFICIAL_INCIDENT_OPENED_BY_RESCUE','BUILDING_STATUS_UPDATED','SITE_CLEAR_CONFIRMED',
            'MEDIC_SITE_CLOSE_REQUESTED','PATIENT_IDENTIFIED','PATIENT_LOCATION_UPDATED','PATIENT_ACCESS_UPDATED']::event_type[])))
      or (((select app.current_user_role()) = 'logistics_officer'::user_role)
          and (type = any (array['INCIDENT_DRAFT_CREATED','INCIDENT_OPENED','INCIDENT_CONFIRMED','INCIDENT_DRAFT_MERGED',
            'INCIDENT_DRAFT_REJECTED','INCIDENT_CLOSED','INCIDENT_REOPENED','INCIDENT_CLOSE_TOGGLED',
            'SUPPLY_REQUEST_CREATED','SUPPLY_REQUEST_DISPATCHED','SUPPLY_REQUEST_IN_TRANSIT','SUPPLY_REQUEST_RECEIVED',
            'INVENTORY_INITIALIZED','INVENTORY_TRANSFER_OUT','INVENTORY_TRANSFER_IN','PLATOON_STOCK_INITIALIZED',
            'PLATOON_STOCK_REFILLED','DIRECT_LOGO_TO_MEDIC_REFILL']::event_type[])))
    )
  )
  or (
    (actor_id = (select auth.uid()))
    and app.can_write_incident_late(incident_id, local_timestamp)
    and not exists (select 1 from incidents i where i.id = events.incident_id and i.status = 'closed'::incident_status)
  )
);

-- 2. supply_requests: no rows for rpc / rcc.
alter policy supply_requests_read_authenticated on supply_requests using (
  app.can_read_incident_patients(incident_id)
  and ((select app.current_user_role()) <> all (array['rpc','rcc']::user_role[]))
);

-- 3. get_supply_request_queue(): an empty queue for rpc / rcc (not an error, so an older phone
--    that still calls it logs nothing). Same signature, SECURITY DEFINER and search_path as live;
--    create or replace keeps the existing grants.
create or replace function public.get_supply_request_queue(p_incident_id uuid)
returns setof supply_requests
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident % (closed incidents: report only)', p_incident_id using errcode = '42501';
  end if;
  if app.current_user_role() = any (array['rpc','rcc']::user_role[]) then
    return;
  end if;
  return query select * from supply_requests where incident_id = p_incident_id order by requested_at desc;
end;
$function$;

-- 4. Ledgers: no rows for rpc / rcc (each row can name a patient and the item used on them).
alter policy inventory_ledger_v12_read on inventory_ledger_v12 using (
  ((incident_id is null) or app.can_read_incident_patients(incident_id))
  and coalesce(((app.current_user_role())::text <> all (array['logistics_officer','rpc','rcc'])), false)
);
alter policy inventory_read_authenticated on inventory_ledger_v11_archived using (
  ((incident_id is null) or app.can_read_incident_patients(incident_id))
  and ((select app.current_user_role()) <> all (array['rpc','rcc']::user_role[]))
);

-- 5. get_incident_stock_movements(): the ledger without patient_id, SECURITY DEFINER, so the policy
--    in 4 does not reach it. Empty for rpc / rcc; everyone else (logistics_officer included, who
--    reads bags through it) unchanged. Same definition as live 2026-11-29 plus the role check;
--    create or replace keeps the existing grants (authenticated, service_role).
create or replace function public.get_incident_stock_movements(p_incident_id uuid)
returns table(item_type text, movement_type text, quantity_delta integer, stock_owner text, stock_after integer,
              actor_id uuid, device_id text, local_event_id text, occurred_at timestamp with time zone,
              created_at timestamp with time zone, stock_seq text)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
begin
  if not app.can_read_incident_patients(p_incident_id) then
    raise exception 'access denied to incident %', p_incident_id using errcode = '42501';
  end if;
  if app.current_user_role() = any (array['rpc','rcc']::user_role[]) then
    return;
  end if;
  return query
  select l.item_type, l.movement_type::text, l.quantity_delta, l.stock_owner,
         l.stock_after, l.actor_id, l.device_id, l.local_event_id,
         l.occurred_at, l.created_at, l.payload_json->>'stock_seq'
  from inventory_ledger_v12 l
  where l.incident_id = p_incident_id
  order by l.occurred_at desc nulls last
  limit 2000;
end;
$function$;

