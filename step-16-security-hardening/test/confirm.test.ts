import { describe, expect, it, vi } from "vitest";
import type { InputRequiredResult, ServerContext } from "@modelcontextprotocol/server";
import { requireConfirmation, verifyConfirmRequestState } from "../src/confirm";
import { tenantStorage } from "../src/identity";
import type { TenantContext } from "../src/tenant";

// requireConfirmation can also return a plain CallToolResult (the
// no-elicitation fallback - see src/confirm.ts), which these fakes never
// trigger (they always exercise the sealed-requestState path). Narrows
// the type for the tests below rather than asserting with `!`.
function expectInputRequired(result: Awaited<ReturnType<typeof requireConfirmation>>): InputRequiredResult {
  if (!result || !("resultType" in result)) {
    throw new Error("Expected an input_required result, got a plain CallToolResult or null.");
  }
  return result;
}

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
      const result = expectInputRequired(
        await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "x@example.com" }, "Remove x?"),
      );
      expect(result.resultType).toBe("input_required");
      expect(result.requestState).toBeTruthy();
    });
  });

  it("a confirmation minted for different arguments does not confirm this call", async () => {
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
      const state = expectInputRequired(first).requestState!;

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
      const state = expectInputRequired(first).requestState!;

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
      state = expectInputRequired(first).requestState!;
    });

    await tenantStorage.run(ctxFor("company-b", "admin-1"), async () => {
      await expect(verifyConfirmRequestState(state, {})).rejects.toThrow();
    });
  });

  it("a requestState minted by one user is refused when verified as another user in the same company", async () => {
    let state = "";
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const first = await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com" }, "Remove a?");
      state = expectInputRequired(first).requestState!;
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
        state = expectInputRequired(first).requestState!;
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

describe("remove_member confirmation: plain two-call fallback (no elicitation)", () => {
  it("confirmed: true on the call itself proceeds immediately, without minting a requestState", async () => {
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const result = await requireConfirmation(
        mcpReqWithoutState(),
        "remove_member",
        { email: "a@example.com", confirmed: true },
        "Remove a?",
      );
      expect(result).toBeNull(); // null means "proceed", same as an accepted elicitation
    });
  });

  it("confirmed: false (or omitted) still asks for confirmation, exactly like before", async () => {
    await tenantStorage.run(ctxFor("company-a", "admin-1"), async () => {
      const result = expectInputRequired(
        await requireConfirmation(mcpReqWithoutState(), "remove_member", { email: "a@example.com", confirmed: false }, "Remove a?"),
      );
      expect(result.resultType).toBe("input_required");
    });
  });
});
