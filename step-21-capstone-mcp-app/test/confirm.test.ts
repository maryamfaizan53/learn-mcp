import { describe, expect, it, vi } from "vitest";
import type { ServerContext } from "@modelcontextprotocol/server";
import { requireConfirmation, verifyConfirmRequestState } from "../src/confirm";
import { tenantStorage } from "../src/identity";
import type { TenantContext } from "../src/tenant";

function ctxFor(orgId: string, userId: string): TenantContext {
  return { orgId, userId, role: "admin", tier: "shared" };
}

// A minimal stand-in for ServerContext, enough to exercise the real
// codec exactly as the SDK calls it on a retry - requireConfirmation and
// mint() only ever read mcpReq.inputResponses/requestState, and the bind
// callback in src/confirm.ts ignores the ctx argument entirely in favor
// of getTenantContext(), so the rest of this shape is never read.
function fakeServerContext(
  inputResponses: Record<string, unknown> | undefined,
  state: unknown,
): ServerContext {
  return {
    mcpReq: {
      id: 1,
      method: "tools/call",
      inputResponses,
      requestState: () => state,
      signal: new AbortController().signal,
      send: async () => {},
      notify: async () => {},
    },
  } as unknown as ServerContext;
}

function mcpReqWithoutState() {
  return fakeServerContext(undefined, undefined) as Parameters<typeof requireConfirmation>[0];
}

function mcpReqWith(state: unknown, inputResponses: Record<string, unknown>) {
  return fakeServerContext(inputResponses, state) as Parameters<typeof requireConfirmation>[0];
}

describe("remove_member confirmation: sealed requestState", () => {
  it("a first call with no prior confirmation asks for one, instead of proceeding", async () => {
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const result = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "x@example.com" }, "Remove x?");
      expect(result).not.toBeNull();
      expect(result?.resultType).toBe("input_required");
      expect(result?.requestState).toBeTruthy();
    });
  });

  it("a confirmation minted for different arguments does not confirm this call", async () => {
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
      const state = first!.requestState!;

      // The same requestState string, decoded by the SDK's own verify
      // hook on the "retry" - but the retry is for a DIFFERENT email.
      const decoded = await verifyConfirmRequestState(state, {});
      const retryMcp = mcpReqWith(decoded, { confirm: { action: "accept", content: { confirmed: true } } });
      const second = await requireConfirmation(retryMcp, "remove_member", { email: "b@example.com" }, "Remove b?");
      expect(second).not.toBeNull(); // asked again, not proceeded
    });
  });

  it("a matching confirmation for the right tool, args and company lets the call through", async () => {
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
      const state = first!.requestState!;

      const decoded = await verifyConfirmRequestState(state, {});
      // The real wire shape of an accepted elicitation response, per
      // acceptedContent/inputResponse's own runtime (not a plain
      // { confirm: { confirmed: true } } - that's just the schema's
      // payload, nested one level deeper under action/content).
      const retryMcp = mcpReqWith(decoded, { confirm: { action: "accept", content: { confirmed: true } } });
      const second = await requireConfirmation(retryMcp, "remove_member", { email: "a@example.com" }, "Remove a?");
      expect(second).toBeNull(); // null means "proceed"
    });
  });

  it("a requestState minted in one company is refused when verified as another company's", async () => {
    let state = "";
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
      state = first!.requestState!;
    });

    await tenantStorage.run(ctxFor("company-b", "admin-1"), async () => {
      await expect(verifyConfirmRequestState(state, {})).rejects.toThrow();
    });
  });

  it("a requestState minted by one user is refused when verified as another user in the same company", async () => {
    let state = "";
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
      state = first!.requestState!;
    });

    await tenantStorage.run(ctxFor("company-a", "admin-2"), async () => {
      await expect(verifyConfirmRequestState(state, {})).rejects.toThrow();
    });
  });

  it("an expired requestState is refused", async () => {
    vi.useFakeTimers();
    try {
      let state = "";
      await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
        const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
        state = first!.requestState!;
      });

      vi.advanceTimersByTime(301_000); // past the 300s ttlSeconds in src/confirm.ts

      await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
        await expect(verifyConfirmRequestState(state, {})).rejects.toThrow();
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
