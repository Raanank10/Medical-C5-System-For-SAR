-- Heartbeat history (owner 2026-11-23, prepares WP-29's drill measurement in WP-21). Apply after 110.
--
-- device_presence keeps only the newest heartbeat per (incident, actor, device): every 45-second
-- upsert from the phone (pushDevicePresence in index.html) overwrites the previous one, so after a
-- drill nobody can see how long a phone was silent along the way. WP-29 (server Dead Man's Switch,
-- parked as draft PR #156) was parked over the fear of false alarms from locked screens; to measure
-- that, the drills need the gaps.
--
-- What this adds:
-- * device_heartbeats: one row per heartbeat the server received. received_at is the server's time
--   (the one that counts for silence); device_time is what the phone sent (last_heartbeat_at, the
--   phone's clock), kept to see clock skew and late pushes. No location (current_location_json is
--   not copied), no patient.
-- * An AFTER INSERT / UPDATE trigger on device_presence writes the row. No client change, so every
--   phone version already in the field is recorded. An update that does not change
--   last_heartbeat_at (database/067's merge moving incident_id, a sync_status change on its own) is
--   not a heartbeat and is not recorded. A failure in the trigger is a warning only: a heartbeat is
--   never refused because its history could not be written. lock_timeout: the foreign key check locks
--   the incident row, which a merge or a close holds; the history gives up after 0.3 seconds (one
--   missing row) instead of deadlocking with the merge or holding the heartbeat back.
-- * RLS on, read by admin only, no write policy: the phones cannot write or change it directly; the
--   analysis reads it with the service key (analytics export_live_incident.py) and a later server
--   function would read it as security definer.
--
-- Known limits:
-- * A heartbeat the phone could not send (offline, or the screen locked and the page timer stopped)
--   leaves no row. That gap is the point: it is what the server saw.
-- * A signed-in phone sends a heartbeat for its active incident only. When the medic moves to another
--   incident, the rows continue there: for "was this medic reachable" read by actor_id across
--   incidents, not by incident. A medic who was relieved (read-only, database/096) can no longer
--   write presence, so those rows stop although the phone is fine: leave out the time after a relief.
-- * PC, CC, chamal, physician and admin may write device_presence for another person (database/020),
--   and any member can send extra heartbeats: the rows are a measurement, not evidence.
-- * A merged duplicate's rows stay under the duplicate's incident_id (067 moves device_presence,
--   not history).
-- * Volume: about 80 rows per phone per hour. Nothing deletes them yet: how long to keep them is an
--   open owner decision (docs/AUDIT_AND_RETENTION_POLICY.md, Class B); rows go with their incident (on delete cascade).
-- Tested on a local PostgreSQL 16 with stand-in tables: scripts/rls_test_111_heartbeat_history.sql.

create table if not exists device_heartbeats (
  id bigint generated always as identity primary key,
  incident_id uuid references incidents(id) on delete cascade,
  actor_id uuid not null references profiles(id),
  device_id text not null,
  received_at timestamptz not null default now(),
  device_time timestamptz,
  sync_status text
);

create index if not exists idx_device_heartbeats_actor_received on device_heartbeats (actor_id, received_at);
create index if not exists idx_device_heartbeats_incident_received on device_heartbeats (incident_id, received_at);

alter table device_heartbeats enable row level security;
do $$ begin
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'device_heartbeats' and policyname = 'device_heartbeats_read_admin') then
    create policy device_heartbeats_read_admin on device_heartbeats for select to authenticated
      using ((select app.current_user_role()) = 'admin');
  end if;
end $$;
-- Explicit, so the result does not depend on the project's default grants.
revoke all on device_heartbeats from public, anon, authenticated;
grant select on device_heartbeats to authenticated, service_role;
revoke all on sequence device_heartbeats_id_seq from public, anon, authenticated;

create or replace function app.record_device_heartbeat()
returns trigger
language plpgsql
security definer
set search_path = public
set lock_timeout = '300ms'
as $$
begin
  if tg_op = 'INSERT' or new.last_heartbeat_at is distinct from old.last_heartbeat_at then
    begin
      insert into public.device_heartbeats (incident_id, actor_id, device_id, device_time, sync_status)
      values (new.incident_id, new.actor_id, new.device_id, new.last_heartbeat_at, new.sync_status);
    exception when others then
      raise warning 'record_device_heartbeat: % / % not recorded: %', new.actor_id, new.device_id, sqlerrm;
    end;
  end if;
  return null;
end;
$$;
revoke all on function app.record_device_heartbeat() from public, anon, authenticated;

create or replace trigger trg_device_heartbeat_history
  after insert or update on device_presence
  for each row execute function app.record_device_heartbeat();
