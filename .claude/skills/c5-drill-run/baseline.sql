-- WP-21 drill counts. READ-ONLY. Run once before the drill and once after, with the drill's incident
-- number in place of INC-XXXXXX (before the drill it does not exist yet: every count is 0).
with inc as (select id, visual_id, status, opened_at from incidents where visual_id = 'INC-XXXXXX')
select jsonb_pretty(jsonb_build_object(
  'incident', (select to_jsonb(inc) from inc),
  'events_by_type_role', (select jsonb_object_agg(k, n) from (select e.type || ' / ' || e.actor_role k, count(*) n from events e join inc on inc.id = e.incident_id group by 1) x),
  'devices', (select count(distinct e.device_id) from events e join inc on inc.id = e.incident_id),
  'patients', (select jsonb_object_agg(k, n) from (select p.current_triage || ' / ' || p.current_status k, count(*) n from patients p join inc on inc.id = p.incident_id group by 1) x),
  'patients_arrived_evac_point', (select count(*) from patients p join inc on inc.id = p.incident_id where p.evac_point_arrived_at is not null),
  'tourniquets', (select jsonb_agg(jsonb_build_object('limb', t.limb, 'status', t.tourniquet_status, 'active', t.is_active, 'applied', t.applied_at, 'released', t.released_at)) from tourniquets t join inc on inc.id = t.incident_id),
  'handover_links', (select jsonb_agg(jsonb_build_object('created', h.created_at, 'expires', h.expires_at, 'consumed', h.consumed_at)) from patient_handover_tokens h join inc on inc.id = h.incident_id),
  'stock_movements', (select jsonb_object_agg(k, n) from (select l.movement_type || ' / ' || l.item_type k, sum(l.quantity_delta) n from inventory_ledger_v12 l join inc on inc.id = l.incident_id group by 1) x),
  'watchdog_alerts', (select jsonb_object_agg(k, n) from (select w.alert_type || case when w.resolved_at is null then ' / open' else ' / resolved' end k, count(*) n from watchdog_alerts w join inc on inc.id = w.incident_id group by 1) x),
  'late_events_over_2_min', (select count(*) from events e join inc on inc.id = e.incident_id where e.server_timestamp - e.local_timestamp > interval '2 minutes'),
  'clock_ahead_over_1_min', (select count(*) from events e join inc on inc.id = e.incident_id where e.local_timestamp - e.server_timestamp > interval '1 minute'),
  'rejections', (select jsonb_agg(jsonb_build_object('at', s.created_at, 'device', s.device_id, 'type', s.raw_payload->>'type', 'code', s.error_code, 'message', s.error_message, 'resolved', s.resolved_at is not null) order by s.created_at)
                 from sync_ingestion_errors s join inc on inc.id = s.incident_id)
)) as drill;
