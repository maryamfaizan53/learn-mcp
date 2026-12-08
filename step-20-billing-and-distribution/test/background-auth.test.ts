import { describe, expect, it } from "vitest";
import { runImportRows, type ImportCsvRow, type ImportRowDeps, type RowResult } from "../src/imports";
import { runReport, type ReportRunDeps, type ReportSummary } from "../src/reports";
import { recheckEnvelope, type EnvelopeCheck, type MembershipLookup, type TenantEnvelope } from "../src/tenant";

// These tests need no database: the rule under test (re-check the
// person who started a background job before every write) lives in
// plain functions that take their lookups as arguments, so a removal
// or a demotion "partway through a run" is just a fake whose answer
// changes after N calls.

const ENVELOPE: TenantEnvelope = { orgId: "org-a", userId: "user-1", role: "admin", requestId: "req-1" };

const rows = (n: number): ImportCsvRow[] =>
  Array.from({ length: n }, (_, i) => ({
    rowNumber: i + 1,
    orderDate: "2026-01-01",
    customerName: `Customer ${i + 1}`,
    productName: "Widget",
    quantity: 1,
  }));

class RowError extends Error {}

function fakeDeps(overrides: Partial<ImportRowDeps> = {}) {
  const created: number[] = [];
  const recorded = new Map<number, RowResult>();
  const deps: ImportRowDeps = {
    authorize: async () => ({ ok: true, role: "admin" }),
    alreadyProcessed: async (n) => recorded.has(n),
    createRow: async (row) => {
      created.push(row.rowNumber);
      return { orderId: `order-${row.rowNumber}` };
    },
    record: async (n, result) => {
      recorded.set(n, result);
    },
    isRowError: (error): error is Error => error instanceof RowError,
    ...overrides,
  };
  return { deps, created, recorded };
}

describe("recheckEnvelope", () => {
  it("passes while the user is still a member with the same role", async () => {
    const lookup: MembershipLookup = async () => ({ role: "admin" });
    expect(await recheckEnvelope(lookup, ENVELOPE)).toEqual({ ok: true, role: "admin" });
  });

  it("fails once the user has been removed from the company", async () => {
    const lookup: MembershipLookup = async () => null;
    const result = await recheckEnvelope(lookup, ENVELOPE);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/no longer a member/);
  });

  it("fails once the user has been demoted", async () => {
    const lookup: MembershipLookup = async () => ({ role: "member" });
    const result = await recheckEnvelope(lookup, ENVELOPE);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toMatch(/changed from admin to member/);
  });

  it("looks the user up by the envelope's own user and company, nothing else", async () => {
    const seen: Array<[string, string]> = [];
    const lookup: MembershipLookup = async (userId, orgId) => {
      seen.push([userId, orgId]);
      return { role: "admin" };
    };
    await recheckEnvelope(lookup, ENVELOPE);
    expect(seen).toEqual([["user-1", "org-a"]]);
  });

  it("accepts a message from before envelopes carried a role, as long as the user is still a member", async () => {
    const lookup: MembershipLookup = async () => ({ role: "member" });
    const legacy: TenantEnvelope = { orgId: "org-a", userId: "user-1", requestId: "req-0" };
    expect(await recheckEnvelope(lookup, legacy)).toEqual({ ok: true, role: "member" });
  });
});

describe("runImportRows: removal or demotion partway through an import", () => {
  it("creates every row while the user stays a member", async () => {
    const { deps, created } = fakeDeps();
    const result = await runImportRows(rows(5), deps);
    expect(created).toEqual([1, 2, 3, 4, 5]);
    expect(result.stoppedBecause).toBeNull();
  });

  it("stops writing the moment the user is removed, and records the rest as failed", async () => {
    let calls = 0;
    const lookup: MembershipLookup = async () => (++calls <= 2 ? { role: "admin" } : null);
    const { deps, created, recorded } = fakeDeps({ authorize: () => recheckEnvelope(lookup, ENVELOPE) });

    const result = await runImportRows(rows(5), deps);

    expect(created).toEqual([1, 2]); // nothing written after the removal
    expect(result.stoppedBecause).toMatch(/no longer a member/);
    expect(recorded.get(1)).toEqual({ status: "done", orderId: "order-1" });
    expect(recorded.get(2)).toEqual({ status: "done", orderId: "order-2" });
    for (const n of [3, 4, 5]) {
      const r = recorded.get(n);
      expect(r?.status).toBe("failed");
      if (r?.status === "failed") expect(r.error).toMatch(/Stopped: .*no longer a member/);
    }
  });

  it("stops writing the moment the user is demoted", async () => {
    let calls = 0;
    const lookup: MembershipLookup = async () => (++calls <= 1 ? { role: "admin" } : { role: "member" });
    const { deps, created, recorded } = fakeDeps({ authorize: () => recheckEnvelope(lookup, ENVELOPE) });

    const result = await runImportRows(rows(3), deps);

    expect(created).toEqual([1]);
    expect(result.stoppedBecause).toMatch(/changed from admin to member/);
    expect(recorded.get(2)?.status).toBe("failed");
    expect(recorded.get(3)?.status).toBe("failed");
  });

  it("does not write anything at all if the user is already gone when the message arrives", async () => {
    const lookup: MembershipLookup = async () => null;
    const { deps, created, recorded } = fakeDeps({ authorize: () => recheckEnvelope(lookup, ENVELOPE) });
    await runImportRows(rows(3), deps);
    expect(created).toEqual([]);
    expect([...recorded.values()].every((r) => r.status === "failed")).toBe(true);
  });

  it("re-checks before every row, not once per batch", async () => {
    let checks = 0;
    const { deps } = fakeDeps({
      authorize: async () => {
        checks++;
        return { ok: true, role: "admin" };
      },
    });
    await runImportRows(rows(4), deps);
    expect(checks).toBe(4);
  });
});

describe("runImportRows: the existing behaviour still holds", () => {
  it("records a bad row as failed and carries on with the rest", async () => {
    const { deps, created, recorded } = fakeDeps({
      createRow: async (row) => {
        if (row.rowNumber === 2) throw new RowError("Unknown product");
        return { orderId: `order-${row.rowNumber}` };
      },
    });
    await runImportRows(rows(3), deps);
    expect(recorded.get(1)?.status).toBe("done");
    expect(recorded.get(2)).toEqual({ status: "failed", error: "Unknown product" });
    expect(recorded.get(3)?.status).toBe("done");
    expect(created).toEqual([]); // createRow here is the overridden one
  });

  it("skips a row that a redelivered message already recorded", async () => {
    const { deps, created, recorded } = fakeDeps();
    recorded.set(1, { status: "done", orderId: "order-1" });
    await runImportRows(rows(2), deps);
    expect(created).toEqual([2]);
  });

  it("rethrows a real failure so the queue retries the message", async () => {
    const { deps } = fakeDeps({
      createRow: async () => {
        throw new Error("connection terminated");
      },
    });
    await expect(runImportRows(rows(1), deps)).rejects.toThrow("connection terminated");
  });
});

describe("runReport: removal or demotion partway through a report", () => {
  const SUMMARY: ReportSummary = { year: 2026, orderCount: 0, monthly: [], topProducts: [], topCustomers: [] };

  function fakeRun(authorizeAnswers: EnvelopeCheck[], opts: { owns?: boolean } = {}) {
    const calls: string[] = [];
    const finalized: Array<{ approved: boolean; approvedBy: string | null }> = [];
    let n = 0;
    const deps: ReportRunDeps = {
      verifyOwnership: async () => opts.owns ?? true,
      recheck: async (label) => {
        calls.push(`recheck:${label}`);
        return authorizeAnswers[Math.min(n++, authorizeAnswers.length - 1)]!;
      },
      compute: async () => {
        calls.push("compute");
        return SUMMARY;
      },
      save: async () => {
        calls.push("save");
      },
      waitForApproval: async () => {
        calls.push("wait");
        return { approved: true, approvedBy: "admin-2" };
      },
      finalize: async (outcome) => {
        calls.push("finalize");
        finalized.push(outcome);
      },
      log: () => {},
    };
    return { deps, calls, finalized };
  }

  const OK: EnvelopeCheck = { ok: true, role: "admin" };
  const GONE: EnvelopeCheck = { ok: false, reason: "the user who started this is no longer a member of the company" };

  it("runs every step in order and publishes when the requester stays a member", async () => {
    const { deps, calls, finalized } = fakeRun([OK]);
    const result = await runReport(deps);
    expect(calls).toEqual([
      "recheck:before-compute",
      "compute",
      "recheck:before-save",
      "save",
      "wait",
      "recheck:before-finalize",
      "finalize",
    ]);
    expect(finalized).toEqual([{ approved: true, approvedBy: "admin-2" }]);
    expect(result.stoppedBecause).toBeNull();
  });

  it("computes and saves nothing if the requester was removed before the run started", async () => {
    const { deps, calls, finalized } = fakeRun([GONE]);
    const result = await runReport(deps);
    expect(calls).toEqual(["recheck:before-compute", "finalize"]);
    expect(finalized).toEqual([{ approved: false, approvedBy: null }]);
    expect(result.stoppedBecause).toMatch(/no longer a member/);
  });

  it("does not save the report if the requester is removed while it is being computed", async () => {
    const { deps, calls } = fakeRun([OK, GONE]);
    await runReport(deps);
    expect(calls).toEqual(["recheck:before-compute", "compute", "recheck:before-save", "finalize"]);
    expect(calls).not.toContain("save");
  });

  it("never publishes if the requester is removed or demoted during the approval wait", async () => {
    const demoted: EnvelopeCheck = { ok: false, reason: "the role of the user who started this changed from admin to member" };
    const { deps, calls, finalized } = fakeRun([OK, OK, demoted]);
    const result = await runReport(deps);
    expect(calls).toEqual([
      "recheck:before-compute",
      "compute",
      "recheck:before-save",
      "save",
      "wait",
      "recheck:before-finalize",
      "finalize",
    ]);
    // Even though an admin approved, the run is recorded as NOT approved.
    expect(finalized).toEqual([{ approved: false, approvedBy: null }]);
    expect(result.stoppedBecause).toMatch(/changed from admin to member/);
  });

  it("does nothing, and re-checks nothing, for a run that belongs to another company", async () => {
    const { deps, calls } = fakeRun([OK], { owns: false });
    const result = await runReport(deps);
    expect(calls).toEqual([]);
    expect(result.stoppedBecause).toMatch(/does not belong/);
  });
});
