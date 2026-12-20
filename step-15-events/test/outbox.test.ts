import type { Client } from "pg";
import { describe, expect, it, vi } from "vitest";
import { publishPending, recordOrderEvents } from "../src/outbox";
import type { EventMessage } from "../src/events";
import type { CreatedOrder } from "../src/orders";
import type { TenantEnvelope } from "../src/tenant";

// No database needed: a fake client answers each query by its SQL text and
// remembers every insert into event_outbox, in order.
const envelope: TenantEnvelope = { orgId: "org-a", userId: "u1", role: "admin", requestId: "r1" };
const order: CreatedOrder = {
  orderId: "o-1",
  orderDate: "2026-12-10",
  customerName: "Acme",
  items: [],
  orderTotal: "60.00",
};

function fakeClient(opts: { threshold: string; monthTotal: string; claimWins: boolean }) {
  const outbox: { type: string; payload: Record<string, unknown>; envelope: TenantEnvelope }[] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes("from company_settings")) {
      return { rows: [{ currency: "USD", fiscal_year_start: "2026-01-01", sales_threshold: opts.threshold }] };
    }
    if (sql.includes("sum(oi.quantity")) return { rows: [{ total: opts.monthTotal }] };
    if (sql.includes("insert into threshold_notifications")) return { rows: opts.claimWins ? [{ month: params[1] }] : [] };
    if (sql.includes("insert into event_outbox")) {
      outbox.push({
        type: params[2] as string,
        payload: JSON.parse(params[3] as string),
        envelope: JSON.parse(params[4] as string),
      });
      return { rows: [] };
    }
    throw new Error(`unexpected query: ${sql}`);
  });
  return { client: { query } as unknown as Client, outbox };
}

describe("recordOrderEvents (runs inside the order's transaction)", () => {
  it("always writes order.created, and carries the tenant envelope", async () => {
    const { client, outbox } = fakeClient({ threshold: "0.00", monthTotal: "0", claimWins: true });
    await recordOrderEvents(client, envelope, order);
    expect(outbox.map((e) => e.type)).toEqual(["order.created"]);
    expect(outbox[0]!.envelope).toEqual(envelope);
    expect(outbox[0]!.payload).toEqual({ orderId: "o-1", orderTotal: "60.00", customerName: "Acme" });
  });

  it("adds sales.threshold_reached when the month crosses the threshold", async () => {
    const { client, outbox } = fakeClient({ threshold: "100.00", monthTotal: "110", claimWins: true });
    await recordOrderEvents(client, envelope, order);
    expect(outbox.map((e) => e.type)).toEqual(["order.created", "sales.threshold_reached"]);
    expect(outbox[1]!.payload).toEqual({ month: "2026-12", total: "110.00", threshold: "100.00" });
  });

  it("does not repeat the threshold event when the month was already claimed", async () => {
    const { client, outbox } = fakeClient({ threshold: "100.00", monthTotal: "250", claimWins: false });
    await recordOrderEvents(client, envelope, order);
    expect(outbox.map((e) => e.type)).toEqual(["order.created"]);
  });

  it("does not fire below the threshold", async () => {
    const { client, outbox } = fakeClient({ threshold: "100.00", monthTotal: "99.99", claimWins: true });
    await recordOrderEvents(client, envelope, order);
    expect(outbox.map((e) => e.type)).toEqual(["order.created"]);
  });
});

const message = (id: string): EventMessage => ({ envelope, eventId: id, type: "order.created", payload: {} });

describe("publishPending (after the commit)", () => {
  it("sends first, then marks exactly the sent events as published", async () => {
    const calls: string[] = [];
    const n = await publishPending({
      read: async () => [message("e1"), message("e2")],
      send: async () => void calls.push("send"),
      mark: async (ids) => void calls.push(`mark:${ids.join(",")}`),
    });
    expect(n).toBe(2);
    expect(calls).toEqual(["send", "mark:e1,e2"]);
  });

  it("a failed send marks nothing, so the events are still in the outbox to retry", async () => {
    const mark = vi.fn();
    await expect(
      publishPending({
        read: async () => [message("e1")],
        send: async () => {
          throw new Error("queue down");
        },
        mark,
      }),
    ).rejects.toThrow("queue down");
    expect(mark).not.toHaveBeenCalled();
  });

  it("does nothing when the outbox is empty", async () => {
    const send = vi.fn();
    expect(await publishPending({ read: async () => [], send, mark: vi.fn() })).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
});
