-- Transactional outbox for domain events (step 15).
--
-- create_order writes its event(s) HERE, inside the same database
-- transaction as the order itself. That gives three guarantees:
--   - a rolled-back order leaves no outbox row, so it never sends an event;
--   - a committed order always has its outbox row, so a failed queue send
--     after the commit cannot lose the event;
--   - a separate publisher reads rows where published_at is null, sends
--     them to the EVENTS queue, then sets published_at.
-- Sending is at least once: if the send worked but marking it failed, the
-- row is sent again, and the events table's primary key ignores the copy.
create table event_outbox (
  org_id text not null,
  event_id uuid not null,
  type text not null check (type in ('order.created', 'sales.threshold_reached')),
  payload jsonb not null,
  -- The step 7 tenant envelope (orgId, userId, role, requestId) of the
  -- request that caused the event, carried onto the queue message.
  envelope jsonb not null,
  created_at timestamptz not null default now(),
  published_at timestamptz,
  primary key (org_id, event_id)
);

alter table event_outbox enable row level security;
alter table event_outbox force row level security;
create policy tenant_isolation on event_outbox
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- The publisher only ever asks "what is still waiting?", so index just those rows.
create index event_outbox_unpublished on event_outbox (org_id, created_at) where published_at is null;
