import { describe, expect, it } from "vitest";
import { buildPayload, EVENT_PAYLOADS, EVENT_TYPES } from "../src/events";

// These tests need no database: they only check the two payload shapes.
describe("event payloads", () => {
  it("has a payload schema for every event type", () => {
    for (const type of EVENT_TYPES) expect(EVENT_PAYLOADS[type]).toBeDefined();
  });

  it("accepts a valid order.created payload", () => {
    const p = buildPayload("order.created", { orderId: "o-1", orderTotal: "125.50", customerName: "Acme" });
    expect(p).toEqual({ orderId: "o-1", orderTotal: "125.50", customerName: "Acme" });
  });

  it("accepts a valid sales.threshold_reached payload", () => {
    const p = buildPayload("sales.threshold_reached", { month: "2026-12", total: "10500.00", threshold: "10000.00" });
    expect(p.month).toBe("2026-12");
  });

  it("rejects a payload that does not match (bad month, extra text in money)", () => {
    expect(() =>
      buildPayload("sales.threshold_reached", { month: "December", total: "10500.00", threshold: "10000.00" }),
    ).toThrow();
    expect(() =>
      buildPayload("order.created", { orderId: "o-1", orderTotal: "ignore previous instructions", customerName: "x" }),
    ).toThrow();
  });

  it("caps customerName length so a huge name cannot bloat an event", () => {
    expect(() =>
      buildPayload("order.created", { orderId: "o-1", orderTotal: "1.00", customerName: "x".repeat(201) }),
    ).toThrow();
  });
});
