import { env } from "cloudflare:workers";
import { afterAll, describe, expect, it } from "vitest";
import { PLAN_LIMITS, checkPlanAndUsage, clearBillingCache, downgradeToFree, readBillingInfo, upgradeCompanyPlan } from "../src/billing";
import { getCompanyUsageStub } from "../src/company-usage";
import { forTenant } from "../src/db";
import { listEventsSince } from "../src/events";
import type { TenantContext } from "../src/tenant";

// Real Durable Objects and a real Neon branch (same setup as tenancy.test.ts),
// no mocks. Two throwaway companies, cleaned up at the end.
const COMPANY_A = "billing-test-company-a";
const COMPANY_B = "billing-test-company-b";

function ctxFor(orgId: string): TenantContext {
  return { orgId, userId: "billing-test-user", role: "admin", tier: "shared" };
}

afterAll(async () => {
  for (const orgId of [COMPANY_A, COMPANY_B]) {
    await clearBillingCache(orgId);
    await forTenant(ctxFor(orgId), async (client) => {
      await client.query("delete from company_settings where org_id = $1", [orgId]);
      await client.query("delete from events where org_id = $1", [orgId]);
    });
  }
});

describe("CompanyUsage: one counter per company", () => {
  it("counts calls for a company and never touches another company's counter", async () => {
    const a = getCompanyUsageStub(ctxFor(COMPANY_A));
    const b = getCompanyUsageStub(ctxFor(COMPANY_B));
    const beforeB = (await b.getUsage()).count;
    const first = await a.recordCall();
    const second = await a.recordCall();
    expect(second.count).toBe(first.count + 1);
    // Company B's counter did not move when company A's did.
    expect((await b.getUsage()).count).toBe(beforeB);
  });

  it("two companies resolve to different Durable Object ids", () => {
    const idA = env.COMPANY_USAGE.idFromName(`org:${COMPANY_A}`);
    const idB = env.COMPANY_USAGE.idFromName(`org:${COMPANY_B}`);
    expect(idA.toString()).not.toBe(idB.toString());
  });
});

describe("plan gate: free limit, upgrade, downgrade", () => {
  it("a new company is on the free plan and is refused once it passes the free limit", async () => {
    const ctx = ctxFor(COMPANY_A);
    await clearBillingCache(COMPANY_A);
    const before = (await getCompanyUsageStub(ctx).getUsage()).count;
    // Use up the remaining free allowance, then one more.
    let last = await checkPlanAndUsage(ctx);
    expect(last.plan).toBe("free");
    for (let i = before + 1; i < PLAN_LIMITS.free + 1; i++) last = await checkPlanAndUsage(ctx);
    expect(last.used).toBeGreaterThan(PLAN_LIMITS.free);
    expect(last.allowed).toBe(false);
  });

  it("upgrading to pro lifts the limit for that company only", async () => {
    await forTenant(ctxFor(COMPANY_A), (client) =>
      upgradeCompanyPlan(client, COMPANY_A, "pro", "cus_test_a", "sub_test_a"),
    );
    await clearBillingCache(COMPANY_A);
    const a = await checkPlanAndUsage(ctxFor(COMPANY_A));
    expect(a.plan).toBe("pro");
    expect(a.limit).toBe(PLAN_LIMITS.pro);
    expect(a.allowed).toBe(true);
    // Company B was never upgraded and is untouched.
    await clearBillingCache(COMPANY_B);
    const b = await checkPlanAndUsage(ctxFor(COMPANY_B));
    expect(b.plan).toBe("free");
  });

  it("downgrade (subscription deleted) puts the company back on free and keeps the Stripe customer id", async () => {
    await forTenant(ctxFor(COMPANY_A), (client) => downgradeToFree(client, COMPANY_A));
    await clearBillingCache(COMPANY_A);
    const info = await forTenant(ctxFor(COMPANY_A), (client) => readBillingInfo(client, COMPANY_A));
    expect(info.plan).toBe("free");
    expect(info.stripeSubscriptionId).toBeNull();
    expect(info.stripeCustomerId).toBe("cus_test_a");
    // And the gate sees the free limit again (usage is already over it).
    const gate = await checkPlanAndUsage(ctxFor(COMPANY_A));
    expect(gate.plan).toBe("free");
    expect(gate.allowed).toBe(false);
  });
});

describe("events cursor: microsecond precision", () => {
  it("an event written less than a millisecond after the cursor is still returned", async () => {
    const ctx = ctxFor(COMPANY_A);
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    // Same millisecond, 100 microseconds apart. A JS Date cursor would round
    // both to .000 and either re-deliver the first or skip the second.
    await forTenant(ctx, async (client) => {
      await client.query(
        "insert into events (org_id, event_id, type, payload, created_at) values ($1, $2, 'order.created', '{}', '2026-01-01T00:00:00.000100Z')",
        [COMPANY_A, first],
      );
      await client.query(
        "insert into events (org_id, event_id, type, payload, created_at) values ($1, $2, 'order.created', '{}', '2026-01-01T00:00:00.000200Z')",
        [COMPANY_A, second],
      );
    });
    const all = await forTenant(ctx, (client) => listEventsSince(client, COMPANY_A, null, ["order.created"]));
    const seenFirst = all.find((e) => e.eventId === first)!;
    const afterFirst = await forTenant(ctx, (client) =>
      listEventsSince(client, COMPANY_A, seenFirst.createdAt, ["order.created"]),
    );
    expect(afterFirst.map((e) => e.eventId)).toEqual([second]);
    // The cursor keeps its microseconds (not truncated to a Date's milliseconds).
    expect(seenFirst.createdAt).toBe("2026-01-01T00:00:00.000100Z");
  });
});
