# Step 13 notes — Durable Jobs with Cloudflare Workflows

**Live MCP server:** https://learn-mcp-step-13.maryamfaizan-mcp.workers.dev/mcp


## What this step does

Step 12's server, now with a `generate_sales_report` Cloudflare
Workflow: `start_sales_report` kicks off a durable, multi-step job
that reads a year of Neon sales data in pages, computes monthly/
product/customer totals, saves them, and then pauses for a person's
approval before it's considered published. `get_report_status` checks
progress and reads the finished numbers; `approve_report` sends the
approval event the paused run is waiting for.

## Architecture decisions

- **One Workflow class, bound and exported like the step 11 Durable
  Object.** `GenerateSalesReportWorkflow` (`src/reports.ts`) extends
  `WorkflowEntrypoint`, is bound in `wrangler.jsonc`'s `workflows`
  array, and is exported from `src/index.ts` - Wrangler finds a
  Workflow's class the same way it finds `UserState`: by name, from
  the Worker's main module.
- **The tenant envelope travels as the Workflow's params, not a live
  request context.** `start_sales_report` calls `buildEnvelope(ctx)`
  (the same step-7 helper every queue message in step 12 uses) and
  passes it as `{ envelope, year }` to `env.GENERATE_SALES_REPORT.create()`.
  A Workflow instance can run long after the request that started it
  is gone, so it never has access to `getTenantContext()` - everything
  it needs to re-derive a `TenantContext` (orgId, userId) has to be in
  its own params from the start.
- **The Workflow re-verifies ownership itself, it doesn't trust the
  caller already checked.** Its very first real step,
  `verify-ownership`, confirms the run_id it was given (its own
  `event.instanceId`) is actually recorded for that org in
  `sales_reports` before doing anything else - the same principle as
  step 12's queue consumer re-checking `importBelongsToOrg`, just
  applied to a Workflow run instead of a queue message. In practice
  this can only fail if `recordReportRun` itself failed after
  `instance.create()` succeeded; it's defense in depth, not a path
  expected to trigger in normal use.
- **Every step is read-only until `save-report`, so retries are
  free.** `resolve-tier` and `compute-report` only read from Neon;
  Workflows re-runs a step's callback only when that step hasn't
  completed yet, so a retry of either one just re-reads and
  re-aggregates the same rows and gets the same answer. Only
  `save-report` and `finalize` write, and each writes to a row keyed
  uniquely by `(org_id, run_id)`, so re-running either (say, after a
  crash mid-step) overwrites with the same computed values rather
  than creating a duplicate or double-applying anything.
- **`computeYearlyReport` pages through order line items, not the
  whole year in one query** (`REPORT_PAGE_SIZE = 500`), per this
  step's own "reads a year of Neon sales data in pages" goal. Totals
  are aggregated in memory as each page comes in. `orderCount` is a
  separate, single `count(*)` query rather than counted from the
  paged rows - counting distinct orders across line-item pages would
  double-count an order whose items happen to straddle a page
  boundary, and a plain count avoids that correctness trap entirely
  rather than working around it.
- **Approval is `step.waitForEvent`, with a real timeout
  (`1 day`).** While waiting, the instance uses no compute - Workflows
  hibernates it until either `approve_report`'s `sendEvent` arrives or
  the timeout fires. A timeout is caught (not left to crash the run):
  the report's already-saved summary stays readable either way, only
  `published` stays `false` if no one approved it in time.
- **A finding worth being honest about**: the real `WorkflowInstance.status()`
  API returns an overall `status` (`queued`/`running`/`waiting`/`complete`/`errored`/...),
  not a named "current step" - there's no API to ask "which step is it
  on right now" from outside the instance. `get_report_status`'s tool
  description was written to match what the API actually gives
  (overall status, plus the report once it's computed), not the
  step-11-README's literal "shows the current step" wording, which
  isn't something a status call can honestly promise.
- **`sales_reports` has the same row-level security as every other
  business table** (`db/migrations/0011_sales_reports.sql`), applied
  through the same `forTenant` every tool and the Workflow itself use.
  `get_report_status`/`approve_report` for company B can never resolve
  company A's run_id, on top of the Workflow's own `verify-ownership`
  step - two independent layers, the same pattern as every tenant
  boundary since step 7.

## Verification

- `npx tsc --noEmit` passes.
- The sandbox-safe test files (`user-state.test.ts`, `embed.test.ts`,
  `retrieval.test.ts`, `imports.test.ts`) all still pass - 18 tests,
  no regressions from adding the Workflow.
- A new cross-tenant test in `test/tenancy.test.ts`
  ("sales_reports is isolated the same way...") proves
  `reportRunBelongsToOrg` returns `false` for the wrong company and
  `true` for the right one, that `getStoredReport` returns `null`
  across companies, and that a saved summary round-trips correctly -
  this couldn't be run against a real Postgres connection in this
  sandbox (the same `Connection terminated unexpectedly` limitation as
  every step since 9), so it's verified by inspection and will run for
  real once deployed/tested against the actual Neon branch.
- Migration `0011_sales_reports.sql` applied directly to both the
  `neondb` and `enterprise_acme` databases on the `step-13` Neon
  branch via the Neon MCP connector.
- **Deployed**: `https://learn-mcp-step-13.maryamfaizan-mcp.workers.dev`
  (Worker `learn-mcp-step-13`), with real Hyperdrive configs, a real
  KV namespace, `MCP_BASE_URL` set to the real deployed URL, and
  `BETTER_AUTH_SECRET` set to the same value shared with steps 4-12.
  A Workflow needs no separate `wrangler`-create command the way
  Hyperdrive/KV/queues do - it's just code plus a `workflows` binding
  in `wrangler.jsonc` - but this step still carries forward step 12's
  queue, which *does* need provisioning: `wrangler deploy` detected
  `learn-mcp-step-13-order-imports` didn't exist yet and auto-created
  it (and its dead-letter queue) during deploy, confirmed by a
  `queues create` for the DLQ name afterward correctly erroring
  "already taken".
- Freeing Hyperdrive slots: the account's 10-config limit was hit yet
  again (same as steps 11 and 12). Deleted step 8's pair of Hyperdrive
  configs (shared + enterprise) to make room for step 13's own pair -
  step 8 no longer has a working Hyperdrive binding as a result, the
  same deliberate tradeoff as steps 6 and 7's deletions before it.
- **Tested for real, directly through the deployed `/mcp` endpoint**:
  `start_sales_report({ year: 2026 })` returned a real Workflow
  instance id (`cf_f642e5...`). `get_report_status` immediately after
  showed `status: "running"` with the full computed report already
  attached - 40 real orders, correct monthly/product/customer totals
  from the actual seeded data (Standing Desk, James Okafor, etc.) -
  proving `compute-report` and `save-report` had already run and the
  instance was sitting in `step.waitForEvent`. `approve_report` with
  that run ID returned `{ sent: true }`, and a follow-up
  `get_report_status` showed `status: "complete"`, `approved: true`,
  `published: true` - the full lifecycle (start → durable compute →
  pause for approval → resume on event → finalize) verified end to
  end against the real deployment, not just the unit tests.
- **Not yet done**: watching a retried step in the Cloudflare
  dashboard, and testing the `step.waitForEvent` timeout path (no
  approval within 1 day). To be recorded here once checked.

## ChatGPT testing

Not tested against ChatGPT (developer mode) - only Claude/claude.ai, per the time available this session. This step has not been verified there; add a ChatGPT connector pointed at this step's deployed `/mcp` URL and confirm before treating this step as fully submission-ready.

## Database (rebuilt 2026-12-02)

This step's Neon branch is **`step-13`** (`br-fancy-haze-bdjbad3m`) in a separate Neon project,
**`learn-mcp-steps-07-13`**. The original `step-13` branch was deleted earlier to stay
under the free plan's 10-branch limit in the main `mcp-tool` project, which is now full
(`production`, `step-05`, `step-06`, `step-14` to `step-20`). So steps 07 to 13 live together
in their own project, still one branch per step, chained the way the step READMEs describe:
`step-06-base` (an exact copy of `step-06`: same schema, and both companies' 36 orders with a
matching fingerprint) → `step-07` → … → `step-13`. This branch's parent is `step-12`.

- `neondb` (shared tier) and `enterprise_acme` (dedicated tier) both have migrations
  0001-0011 applied, recorded in `schema_migrations` the same way `npm run migrate` does.
- `learn_mcp_connector` is a plain read/write role (no `BYPASSRLS`). Checked as that role:
  with no tenant set it sees 0 orders, and as `demo-company` it sees its own 36 and 0 rows
  of the other company's.

To bring the live server back, create Hyperdrive configs from this branch's
`learn_mcp_connector` connection strings, put the new ids in `wrangler.jsonc`, and run
`npm run deploy`.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own. That branch has the same tables (migrations 0001-0012), so the code is unchanged; only the two ids in `wrangler.jsonc` changed. The Worker, Durable Objects, queues, Workflow and KV namespace are still this step's own, and row-level security and the tenant module work exactly as before. The shared part is the business data, which is why the order numbers and totals match the other steps.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** `start_sales_report` for 2026, then `get_report_status`. The run went from queued to running, with the numbers filled in (39 orders, $5,108.78), and stopped before the approval step as designed.

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.


## Background work re-checks the user's authority (added 2026-12-10)

Queued and Workflow work can run long after the request that started it, so the user may have been
removed or demoted by then. In this step, the queue consumer before every imported row, and the report Workflow (`src/reports.ts`) in a separate `recheck-<label>` step before computing, before saving, and again after the approval wait before it publishes. `recheckEnvelope` (`src/tenant.ts`) looks the user
up in the auth database by the envelope's `userId` and `orgId`. If the user is gone, or their role is
not the one in the envelope, the work stops, records the reason, and writes nothing more. Rows
already written are not rolled back.

**Tests:** `test/background-auth.test.ts` has 18 tests and all pass (run 2026-12-10). They cover a user
who is removed partway through, a user who is demoted partway through, a user already gone when the
message arrives, a re-check before each row (not once per batch), and (for the Workflow) removal
during the approval wait so nothing is published. They exercise `runImportRows` and `runReport`.

**What is not proven:** these tests use a fake membership lookup. I did not remove or demote a real
member on the live deployed server while a real import or report was running, so the live path is
backed by the code and these tests, not by a live trial.

## Reflection

- **What I learned:** I learned how Cloudflare Workflows support durable, multi-stage business processes that can continue independently of a single tool call. I understood how a sales report can move through processing, human approval, and completion stages.
- **What was hard, and how I got past it:** Understanding the difference between background queues and durable workflows was challenging. I broke the sales-report process into individual stages to understand status checking, approval, and recovery from failures.
- **What I will learn next on my own:** I will explore workflow orchestration, checkpointing, automatic retries, human-in-the-loop approval, and recovery from interrupted workflows.
