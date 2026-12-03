import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { getUserStateStub } from "../src/user-state";
import { tenantObjectName } from "../src/tenant";
import type { TenantContext } from "../src/tenant";

// Two different companies whose users happen to share the exact same raw
// userId string - the one case tenantObjectName exists to rule out. If
// the Durable Object were ever named from userId alone, these two
// contexts would land on the same object and one company's draft/rate
// limit would leak into the other's.
function ctxFor(orgId: string, userId: string): TenantContext {
  return { orgId, userId, role: "member", tier: "shared" };
}

describe("UserState naming: company + user, never user alone", () => {
  it("tenantObjectName differs for the same userId in two different companies", () => {
    const nameInCompanyA = tenantObjectName(ctxFor("company-a", "shared-user-id"));
    const nameInCompanyB = tenantObjectName(ctxFor("company-b", "shared-user-id"));
    expect(nameInCompanyA).not.toBe(nameInCompanyB);
  });

  it("getUserStateStub resolves to two different Durable Object ids for the same userId in two different companies", () => {
    const ctxA = ctxFor("company-a", "shared-user-id");
    const ctxB = ctxFor("company-b", "shared-user-id");
    const idA = env.USER_STATE.idFromName(tenantObjectName(ctxA));
    const idB = env.USER_STATE.idFromName(tenantObjectName(ctxB));
    expect(idA.toString()).not.toBe(idB.toString());
  });

  it("a draft added under one company's context never appears under another company's context for the same userId", async () => {
    const ctxA = ctxFor("company-a", "shared-user-id");
    const ctxB = ctxFor("company-b", "shared-user-id");

    await getUserStateStub(ctxA).addToDraft({ customerName: "Company A's Customer" });

    const draftB = await getUserStateStub(ctxB).getDraft();
    expect(draftB.customerName).toBeNull();
    expect(draftB.items).toHaveLength(0);

    const draftA = await getUserStateStub(ctxA).getDraft();
    expect(draftA.customerName).toBe("Company A's Customer");

    await getUserStateStub(ctxA).clearDraft();
  });
});

describe("add_to_draft: a retried request adds its line only once", () => {
  it("the same request delivered twice appends one line, not two", async () => {
    const stub = getUserStateStub(ctxFor("company-a", "retry-user"));
    await stub.clearDraft();
    const key = `7:${JSON.stringify({ item: { productName: "Desk Lamp", quantity: 2 } })}`;
    await stub.addToDraft({ item: { productName: "Desk Lamp", quantity: 2 } }, key);
    const afterRetry = await stub.addToDraft({ item: { productName: "Desk Lamp", quantity: 2 } }, key);
    expect(afterRetry.items).toHaveLength(1);
    await stub.clearDraft();
  });

  it("a new request for the same item (new id) is still appended", async () => {
    const stub = getUserStateStub(ctxFor("company-a", "repeat-user"));
    await stub.clearDraft();
    const args = JSON.stringify({ item: { productName: "USB Cable", quantity: 1 } });
    await stub.addToDraft({ item: { productName: "USB Cable", quantity: 1 } }, `1:${args}`);
    const second = await stub.addToDraft({ item: { productName: "USB Cable", quantity: 1 } }, `2:${args}`);
    expect(second.items).toHaveLength(2);
    await stub.clearDraft();
  });
});
