import type { Client } from "pg";
import { readCompanySettings } from "./company";
import { buildPayload, claimThresholdMonth, getMonthlyTotal, type EventMessage, type EventType } from "./events";
import type { CreatedOrder } from "./orders";
import type { TenantEnvelope } from "./tenant";

// The transactional outbox (migration 0013_event_outbox.sql).
//
// Two halves:
//   1. WRITE, inside the same transaction as the change that caused the
//      event (recordOrderEvents). If that transaction rolls back, so do
//      the events.
//   2. PUBLISH, after the commit (publishPending). It sends outbox rows to
//      the queue and marks them sent. A failed send leaves the rows in
//      place, and the next call retries them.

async function addToOutbox(
  client: Client,
  envelope: TenantEnvelope,
  type: EventType,
  payload: Record<string, unknown>,
): Promise<void> {
  await client.query(
    "insert into event_outbox (org_id, event_id, type, payload, envelope) values ($1, $2, $3, $4, $5)",
    [envelope.orgId, crypto.randomUUID(), type, JSON.stringify(payload), JSON.stringify(envelope)],
  );
}

// Call this inside forTenant(), in the same callback that created the order.
// It always writes order.created. It writes sales.threshold_reached only when
// this order takes the month's total to the company's threshold AND no earlier
// order has already claimed that month. The claim is part of this transaction
// too, so an order that rolls back cannot use up the month's one threshold event.
export async function recordOrderEvents(
  client: Client,
  envelope: TenantEnvelope,
  order: CreatedOrder,
): Promise<void> {
  await addToOutbox(
    client,
    envelope,
    "order.created",
    buildPayload("order.created", {
      orderId: order.orderId,
      orderTotal: order.orderTotal,
      customerName: order.customerName.slice(0, 200),
    }),
  );

  const settings = await readCompanySettings(client, envelope.orgId);
  const threshold = Number(settings.salesThreshold ?? "0");
  if (!(threshold > 0)) return;

  const month = order.orderDate.slice(0, 7);
  // Our own insert is visible to this query (same transaction), so the total includes this order.
  const monthlyTotal = await getMonthlyTotal(client, envelope.orgId, month);
  if (monthlyTotal < threshold) return;

  // Only the first order to claim the month gets true. A second order that
  // arrives at the same moment waits for the first transaction to finish.
  if (!(await claimThresholdMonth(client, envelope.orgId, month))) return;
  await addToOutbox(
    client,
    envelope,
    "sales.threshold_reached",
    buildPayload("sales.threshold_reached", {
      month,
      total: monthlyTotal.toFixed(2),
      threshold: threshold.toFixed(2),
    }),
  );
}

export async function readUnpublished(client: Client, orgId: string, limit: number): Promise<EventMessage[]> {
  const result = await client.query<{
    event_id: string;
    type: EventType;
    payload: Record<string, unknown>;
    envelope: TenantEnvelope;
  }>(
    "select event_id, type, payload, envelope from event_outbox where org_id = $1 and published_at is null order by created_at limit $2",
    [orgId, limit],
  );
  return result.rows.map((row) => ({
    envelope: row.envelope,
    eventId: row.event_id,
    type: row.type,
    payload: row.payload,
  }));
}

export async function markPublished(client: Client, orgId: string, eventIds: string[]): Promise<void> {
  if (eventIds.length === 0) return;
  await client.query(
    "update event_outbox set published_at = now() where org_id = $1 and event_id = any($2::uuid[])",
    [orgId, eventIds],
  );
}

// The publishing half, with its three steps passed in so it can be tested
// without a database or a queue. Order matters: send first, mark second. If
// the send throws, nothing is marked, so nothing is lost. If marking throws
// after a good send, the rows go out again next time, and the events table
// ignores the copy (same event_id).
export async function publishPending(deps: {
  read: () => Promise<EventMessage[]>;
  send: (messages: EventMessage[]) => Promise<void>;
  mark: (eventIds: string[]) => Promise<void>;
}): Promise<number> {
  const messages = await deps.read();
  if (messages.length === 0) return 0;
  await deps.send(messages);
  await deps.mark(messages.map((m) => m.eventId));
  return messages.length;
}
