-- 101: the server judges only a release that names its tourniquet (fix to database/100, found by
-- the clinical review of #173, 2026-11-29).
--
-- Why. Every phone today sends a release without a row name, once per limb, only when the last
-- active tourniquet on that limb goes (index.html cancelLastTourniquetEntry / conversion: "only
-- release it when no other active tourniquet is on that limb"). The one event therefore stands for
-- several actions made at different times and for different reasons. database/100 judged every
-- row on the limb against that one event's time and reason, so:
--   - TQ1 converted at 110 min (allowed, nothing sent), TQ2 converted at 130 min: the release is
--     judged at 130 min for TQ1 too, refused, and TQ1 stays active and alarming though converted
--     in time;
--   - a typo-cancel after 10 minutes: the phone allows it and drops the tourniquet, the server
--     keeps it active, and no phone can clear it (other phones see it as a server tourniquet with
--     no release path) until the handover.
-- Neither phantom tourniquet is shown as refused anywhere yet. A release without a name cannot be
-- judged per tourniquet, so the server goes back to the pre-100 rule for it: release every active
-- row on that limb. Only the sender's role is still checked (clinical roles only).
--
-- What changes: app.tourniquet_release_refusal() only.
--   - no row name in the payload (no tourniquet_row_id, no tourniquet_applied_local_event_id)
--       -> role check only; time limits and the 10-minute window are not judged.
--   - a named release (the V2.99.99 client) -> as in 100, plus: a clock more than 5 minutes behind
--     the time it is compared with (the tourniquet's application, or its recording for a cancel)
--     is refused as TOURNIQUET_CLOCK_BEHIND, instead of passing as a short elapsed time.
-- Projection, targeting, alerts, grants: unchanged.

create or replace function app.tourniquet_release_refusal(p_tourniquet uuid, p_event public.events)
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_reason text := coalesce(p_event.payload_json->>'reason', '');
  v_role text := p_event.actor_role::text;
  v_named boolean := coalesce(p_event.payload_json->>'tourniquet_row_id', '') <> ''
                     or coalesce(p_event.payload_json->>'tourniquet_applied_local_event_id', '') <> '';
  v_limit interval;
  v_tq record;
  v_recorded_at timestamptz;
begin
  if v_role is null or v_role not in ('medic','pc','paramedic','physician','admin') then
    return 'TOURNIQUET_RELEASE_ROLE';
  end if;
  if not v_named then
    return null; -- one by-limb event for several actions: not judged per tourniquet (see header)
  end if;
  select t.applied_at, t.time_source, t.applied_event_id into v_tq from tourniquets t where t.id = p_tourniquet;
  if not found then
    return null;
  end if;

  if v_reason = 'entry_cancelled' then
    -- When the tourniquet was recorded: the TOURNIQUET_APPLIED event's own tap time.
    select e.local_timestamp into v_recorded_at from events e where e.id = v_tq.applied_event_id;
    v_recorded_at := coalesce(v_recorded_at, v_tq.applied_at);
    if v_recorded_at is null then
      return 'TOURNIQUET_CANCEL_WINDOW_PASSED';
    end if;
    if p_event.local_timestamp < v_recorded_at - interval '5 minutes' then
      return 'TOURNIQUET_CLOCK_BEHIND';
    end if;
    if p_event.local_timestamp - v_recorded_at > interval '10 minutes' then
      return 'TOURNIQUET_CANCEL_WINDOW_PASSED';
    end if;
    return null;
  end if;

  v_limit := case v_role when 'medic' then interval '120 minutes' when 'pc' then interval '120 minutes'
                         else interval '6 hours' end;
  if coalesce(v_tq.time_source, '') = 'unknown' or v_tq.applied_at is null then
    return 'TOURNIQUET_TIME_UNKNOWN';
  end if;
  if p_event.local_timestamp < v_tq.applied_at - interval '5 minutes' then
    return 'TOURNIQUET_CLOCK_BEHIND';
  end if;
  if p_event.local_timestamp - v_tq.applied_at > v_limit then
    return 'TOURNIQUET_CONVERSION_PAST_LIMIT';
  end if;
  return null;
end;
$$;
revoke execute on function app.tourniquet_release_refusal(uuid, public.events) from public, anon, authenticated;
