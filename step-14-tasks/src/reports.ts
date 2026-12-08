import { WorkflowEntrypoint } from "cloudflare:workers";
import type { WorkflowEvent, WorkflowStep } from "cloudflare:workers";
import type { Client } from "pg";
import { forTenant, withSharedClient } from "./db";
import {
  d1MembershipLookup,
  recheckEnvelope,
  resolveTier,
  type EnvelopeCheck,
  type TenantContext,
  type TenantEnvelope,
} from "./tenant";

declare global {
  namespace Cloudflare {
    interface Env {
      GENERATE_SALES_REPORT: Workflow<GenerateSalesReportParams>;
    }
  }
}

export interface GenerateSalesReportParams {
  envelope: TenantEnvelope;
  year: number;
}

// A page of order_items at a time, not the whole year in one query -
// this is the "reads a year of Neon sales data in pages" this step's
// README asks for. The page boundary can split one order's line items
// across two pages (an order with many lines could have its last line
// land at the end of a page); that only affects which page an order's
// totals are folded into, never double-counts a line or drops one,
// since the cursor (last order_id seen) only ever moves forward.
const REPORT_PAGE_SIZE = 500;
const TOP_N = 10;

export interface ReportTotal {
  label: string;
  total: string;
}

export interface ReportSummary {
  year: number;
  orderCount: number;
  monthly: ReportTotal[];
  topProducts: ReportTotal[];
  topCustomers: ReportTotal[];
}

// Read-only, so safe to run twice if the Workflow step that calls it
// retries - re-reading and re-aggregating the same rows always gives
// the same answer. Only the step that writes the result (saveReport,
// below) needs to worry about not writing twice.
export async function computeYearlyReport(client: Client, orgId: string, year: number): Promise<ReportSummary> {
  const orderCountResult = await client.query<{ count: string }>(
    "select count(*) from orders where org_id = $1 and extract(year from order_date) = $2",
    [orgId, year],
  );
  const orderCount = Number(orderCountResult.rows[0]!.count);

  const monthlyTotals = new Map<string, number>();
  const productTotals = new Map<string, number>();
  const customerTotals = new Map<string, number>();

  interface OrderLineRow {
    order_id: string;
    order_month: string;
    customer_name: string;
    product_name: string;
    quantity: number;
    unit_price: string;
  }

  let afterOrderId: string | null = null;
  for (;;) {
    const page: { rows: OrderLineRow[] } = await client.query<OrderLineRow>(
      `select o.order_id, to_char(o.order_date, 'YYYY-MM') as order_month, c.name as customer_name,
              p.name as product_name, oi.quantity, oi.unit_price
       from orders o
       join customers c on c.org_id = o.org_id and c.customer_id = o.customer_id
       join order_items oi on oi.org_id = o.org_id and oi.order_id = o.order_id
       join products p on p.org_id = oi.org_id and p.product_id = oi.product_id
       where o.org_id = $1 and extract(year from o.order_date) = $2
         and ($3::bigint is null or o.order_id > $3)
       order by o.order_id
       limit $4`,
      [orgId, year, afterOrderId, REPORT_PAGE_SIZE],
    );
    if (page.rows.length === 0) break;

    for (const row of page.rows) {
      const lineTotal = Number(row.unit_price) * row.quantity;
      monthlyTotals.set(row.order_month, (monthlyTotals.get(row.order_month) ?? 0) + lineTotal);
      productTotals.set(row.product_name, (productTotals.get(row.product_name) ?? 0) + lineTotal);
      customerTotals.set(row.customer_name, (customerTotals.get(row.customer_name) ?? 0) + lineTotal);
      afterOrderId = row.order_id;
    }
    if (page.rows.length < REPORT_PAGE_SIZE) break;
  }

  const toSortedTotals = (totals: Map<string, number>): ReportTotal[] =>
    Array.from(totals.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, TOP_N)
      .map(([label, total]) => ({ label, total: total.toFixed(2) }));

  return {
    year,
    orderCount,
    monthly: Array.from(monthlyTotals.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([label, total]) => ({ label, total: total.toFixed(2) })),
    topProducts: toSortedTotals(productTotals),
    topCustomers: toSortedTotals(customerTotals),
  };
}

export async function recordReportRun(
  client: Client,
  orgId: string,
  runId: string,
  requestedBy: string,
  year: number,
): Promise<void> {
  await client.query(
    "insert into sales_reports (org_id, run_id, requested_by, report_year) values ($1, $2, $3, $4)",
    [orgId, runId, requestedBy, year],
  );
}

export async function reportRunBelongsToOrg(client: Client, orgId: string, runId: string): Promise<boolean> {
  const result = await client.query("select 1 from sales_reports where org_id = $1 and run_id = $2", [orgId, runId]);
  return result.rows.length > 0;
}

export async function saveReportSummary(client: Client, orgId: string, runId: string, summary: ReportSummary): Promise<void> {
  await client.query("update sales_reports set summary = $3 where org_id = $1 and run_id = $2", [
    orgId,
    runId,
    JSON.stringify(summary),
  ]);
}

export async function recordApprovalOutcome(
  client: Client,
  orgId: string,
  runId: string,
  outcome: { approved: boolean; approvedBy: string | null },
): Promise<void> {
  await client.query(
    "update sales_reports set approved = $3, approved_by = $4, approved_at = case when $3 then now() else null end, published = $3 where org_id = $1 and run_id = $2",
    [orgId, runId, outcome.approved, outcome.approvedBy],
  );
}

export interface StoredReportRow {
  year: number;
  summary: ReportSummary | null;
  approved: boolean;
  approvedBy: string | null;
  published: boolean;
  createdAt: string;
}

export async function getStoredReport(client: Client, orgId: string, runId: string): Promise<StoredReportRow | null> {
  const result = await client.query<{
    report_year: number;
    summary: ReportSummary | null;
    approved: boolean;
    approved_by: string | null;
    published: boolean;
    created_at: string;
  }>(
    "select report_year, summary, approved, approved_by, published, created_at from sales_reports where org_id = $1 and run_id = $2",
    [orgId, runId],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0]!;
  return {
    year: row.report_year,
    summary: row.summary,
    approved: row.approved,
    approvedBy: row.approved_by,
    published: row.published,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

interface ApprovalEventPayload {
  approvedBy: string;
}

const APPROVAL_TIMEOUT = "1 day";

// What the run needs from the outside world, as plain functions. The
// Workflow class below wires each one to a durable step.do(); keeping
// the ORDER of steps and the membership re-checks here, in a function
// with no Cloudflare types, is what lets a test remove a user partway
// through a run with a plain fake.
export interface ReportRunDeps {
  verifyOwnership: () => Promise<boolean>;
  // Asks the auth database again whether the person who started this
  // run is still a member of the company with the same role.
  recheck: (label: string) => Promise<EnvelopeCheck>;
  compute: () => Promise<ReportSummary>;
  save: (summary: ReportSummary) => Promise<void>;
  waitForApproval: () => Promise<{ approved: boolean; approvedBy: string | null }>;
  finalize: (outcome: { approved: boolean; approvedBy: string | null }) => Promise<void>;
  log: (message: string) => void;
}

// The order is: verify the run belongs to the company, then re-check
// the requester before computing, before saving and (after a wait that
// can last a day) before publishing. A removed or demoted requester
// stops the run at the next check: nothing further is computed, saved
// or published on their behalf, and the run is recorded as not
// approved so get_report_status shows it was stopped, not still going.
export async function runReport(deps: ReportRunDeps): Promise<{ stoppedBecause: string | null }> {
  if (!(await deps.verifyOwnership())) {
    deps.log("report run does not belong to this company; aborting");
    return { stoppedBecause: "the run does not belong to this company" };
  }

  const stop = async (reason: string) => {
    deps.log(`report run stopped: ${reason}`);
    await deps.finalize({ approved: false, approvedBy: null });
    return { stoppedBecause: reason };
  };

  let check = await deps.recheck("before-compute");
  if (!check.ok) return stop(check.reason);

  const summary = await deps.compute();

  check = await deps.recheck("before-save");
  if (!check.ok) return stop(check.reason);
  await deps.save(summary);

  const outcome = await deps.waitForApproval();

  // The approval wait can last up to a day: the one place a removal or
  // demotion is most likely to have happened since the last check.
  check = await deps.recheck("before-finalize");
  if (!check.ok) return stop(check.reason);

  await deps.finalize(outcome);
  return { stoppedBecause: null };
}

// Durable execution: each step.do() result is saved, so a crash or
// redeploy between steps resumes here rather than restarting the
// report from scratch - re-running computeYearlyReport (a pure read)
// is harmless, but a crash after the report is computed never means
// re-reading a year of orders just to get back to where it was.
export class GenerateSalesReportWorkflow extends WorkflowEntrypoint<Cloudflare.Env, GenerateSalesReportParams> {
  async run(event: WorkflowEvent<GenerateSalesReportParams>, step: WorkflowStep): Promise<void> {
    const { envelope, year } = event.payload;
    const runId = event.instanceId;
    const lookup = d1MembershipLookup(this.env.DB);

    const tier = await step.do("resolve-tier", async () => withSharedClient((client) => resolveTier(client, envelope.orgId)));
    // The role the user had when they started the report, carried in
    // the envelope; whether they still hold it is re-checked below.
    const ctx: TenantContext = { orgId: envelope.orgId, userId: envelope.userId, role: envelope.role ?? "member", tier };

    await runReport({
      // Not transient - retrying this step can't make a run that was
      // never recorded for this company start belonging to it.
      verifyOwnership: () => step.do("verify-ownership", () => forTenant(ctx, (client) => reportRunBelongsToOrg(client, ctx.orgId, runId))),
      // One named step per check, so each answer is durable and shows
      // up on its own line in the Workflow's step list.
      recheck: (label) => step.do(`recheck-${label}`, () => recheckEnvelope(lookup, envelope)) as Promise<EnvelopeCheck>,
      compute: () => step.do("compute-report", () => forTenant(ctx, (client) => computeYearlyReport(client, ctx.orgId, year))) as Promise<ReportSummary>,
      save: (summary) => step.do("save-report", () => forTenant(ctx, (client) => saveReportSummary(client, ctx.orgId, runId, summary))),
      waitForApproval: async () => {
        try {
          const approval = await step.waitForEvent<ApprovalEventPayload>("wait-for-approval", {
            type: "approve-report",
            timeout: APPROVAL_TIMEOUT,
          });
          return { approved: true, approvedBy: approval.payload.approvedBy };
        } catch {
          // No approve_report call arrived within the timeout - not an
          // error in the report itself, just an approval that never came.
          // The report's summary (already saved) stays available either
          // way; only publication depends on approval.
          return { approved: false, approvedBy: null };
        }
      },
      finalize: (outcome) => step.do("finalize", () => forTenant(ctx, (client) => recordApprovalOutcome(client, ctx.orgId, runId, outcome))),
      log: (message) => console.error(`${message} (org ${ctx.orgId}, run ${runId})`),
    });
  }
}
