-- WP-21 / WP-29: when was each person's phone silent during the drill? READ-ONLY. Replace INC-XXXXXX.
-- By person, over all incidents: a phone heartbeats only its active incident, and a person may switch.
-- Contact = a heartbeat or an event the server received. Lists every stretch of 3 minutes or more after
-- a person's first contact, up to the close (or now). Not listed: the time before the first contact, and
-- anyone who sent no event at all in this incident. Airplane mode shows up too: compare with the paper.
with inc as (select id, opened_at, coalesce(closed_at, now()) ended from incidents where visual_id = 'INC-XXXXXX'),
people as (select distinct e.actor_id from events e join inc on inc.id = e.incident_id where e.actor_id is not null),
contact as (
  select h.actor_id, h.received_at at, 'heartbeat' kind from device_heartbeats h, inc
   where h.actor_id in (select actor_id from people) and h.received_at between inc.opened_at and inc.ended
  union all
  select e.actor_id, e.server_timestamp, 'event' from events e, inc
   where e.actor_id in (select actor_id from people) and e.server_timestamp between inc.opened_at and inc.ended
  union all
  select people.actor_id, inc.ended, 'end' from people, inc),
gaps as (select actor_id, at, kind, lag(at) over (partition by actor_id order by at) prev from contact)
select p.role::text, p.display_name, g.prev silent_from, g.at silent_to, g.kind ended_by,
       round(extract(epoch from g.at - g.prev) / 60, 1) minutes, g.at - g.prev > interval '10 minutes' would_alert
from gaps g join profiles p on p.id = g.actor_id
where g.at - g.prev >= interval '3 minutes'
order by g.prev;
