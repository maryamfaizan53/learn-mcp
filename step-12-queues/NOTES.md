# Step 12 notes — Background Work with Queues

**Live MCP server:** https://learn-mcp-step-12.maryamfaizan-mcp.workers.dev/mcp


## What this step does

Step 11's server, now with a `bulk_import_orders` tool that accepts
CSV text, hands the rows to a Cloudflare Queue, and answers right
away with an import ID. The same Worker's `queue()` handler consumes
the rows in the background and writes orders to Neon. `get_import_status`
reports progress, including which rows failed and why.

## Architecture decisions

- **One message per batch of rows, not one message per row.** The
  tool (`bulk_import_orders`) splits the parsed CSV into chunks of
  `IMPORT_BATCH_SIZE` (50) and sends them in a single `sendBatch`
  call - Cloudflare Queues' `sendBatch` accepts up to 100 messages per
  call, and at the 2000-row limit that's at most 40 messages, well
  under it.
- **Idempotency is per row, not per message.** `import_row_results`
  has a primary key of `(org_id, import_id, row_number)`, and
  `recordRowResult` inserts with `on conflict do nothing`. At-least-once
  delivery means the same message (and so the same rows) can be
  processed twice; `rowAlreadyProcessed` is checked before doing any
  work for a row, so a redelivered message just skips straight
  through its already-done rows instead of creating duplicate orders.
- **Each message is acked or retried on its own, inside `queue()`'s
  loop** (`for (const message of batch.messages) { try { ... ack() }
  catch { ... retry() } }`), not by throwing out of the whole handler.
  One bad message in a batch of several never holds up the others.
- **A bad row and a transient failure are told apart inside
  `processImportBatch`.** `OrderValidationError` (an unknown customer
  or product - the same error `create_order` raises) is caught and
  recorded as a failed row, then processing moves on to the next row
  in the message - it does *not* throw, because retrying a message
  can never fix a row that names a customer that doesn't exist. Any
  other error (a dropped connection, Neon briefly unreachable) is left
  to propagate, which rolls back the whole message's transaction and
  calls `message.retry()` - that kind of failure might genuinely
  succeed on a retry. `max_retries: 3` and a dead-letter queue
  (`wrangler.jsonc`) stop a truly broken message from retrying
  forever.
- **The consumer re-verifies the envelope, it doesn't trust it.**
  `processImportBatch` re-resolves the company's tier and calls
  `importBelongsToOrg` before writing anything - a queued message's
  `TenantEnvelope` is data written by an earlier request, not
  something a background call trusts just because it's already on
  the queue. If it doesn't match (which should never happen in
  practice, since only `bulk_import_orders` ever builds one), the
  message is logged and dropped rather than retried forever or
  silently accepted.
- **One row = one order with one line item.** Keeps the CSV format
  trivial (`orderDate,customerName,productName,quantity`, no quoting)
  and keeps `createOrder` exactly as step 5 wrote it - `processImportBatch`
  calls it unchanged, it doesn't duplicate its validation.
- **`imports`/`import_row_results` have the same row-level security
  as every other business table** (`db/migrations/0010_imports.sql`),
  set per transaction by the same `forTenant` every tool already
  uses. `get_import_status` for company B can never see company A's
  import, on top of the consumer's own `importBelongsToOrg` check -
  two independent layers, same as the shared/dedicated-tier binding
  choice sitting on top of RLS since step 7.
- **Naive CSV parsing, on purpose.** `parseImportCsv` splits on commas
  with no quoted-field support - this is teaching code, and the exact
  required header is what makes a file that actually needs CSV
  quoting fail loudly and immediately, rather than being silently
  misparsed.

## Verification

- `npx tsc --noEmit` passes.
- `npx vitest run test/imports.test.ts` - all 9 tests pass (pure CSV
  parsing, no database needed).
- The new cross-tenant test in `test/tenancy.test.ts` ("imports is
  isolated the same way...") proves `importBelongsToOrg` returns
  `false` for the wrong company and `true` for the right one, and that
  `get_import_status` returns `null` across companies - this couldn't
  be run against a real Postgres connection in this sandbox (same
  `Connection terminated unexpectedly` sandbox limitation as every
  step since 9), so it's verified by inspection and will run for real
  once deployed/tested against the actual Neon branch.
- Migration `0010_imports.sql` applied directly to both the
  `neondb` and `enterprise_acme` databases on the `step-12` Neon
  branch via the Neon MCP connector (the project's shared+dedicated
  database pattern, same as every migration since step 7).
- **Deployed**: `https://learn-mcp-step-12.maryamfaizan-mcp.workers.dev`
  (Worker `learn-mcp-step-12`), with real queues
  (`learn-mcp-step-12-order-imports` as both producer and consumer,
  dead-lettering to `learn-mcp-step-12-order-imports-dlq`), real
  Hyperdrive configs, a real KV namespace, `MCP_BASE_URL` set to the
  real deployed URL, and `BETTER_AUTH_SECRET` set to the same value
  shared with steps 4-11.
- Freeing Hyperdrive slots: the account's 10-config limit was hit
  again (same as step 11). Deleted step 7's pair of Hyperdrive
  configs (shared + enterprise) to make room for step 12's own pair -
  step 7 no longer has a working Hyperdrive binding as a result, the
  same kind of deliberate tradeoff as step 6's deletion for step 11.
- **Tested for real in Claude**: a well-formed two-row import
  (customer and product names pulled from real existing orders, not
  invented) completed with both rows done, confirmed by polling
  `get_import_status` until `finished: true`. A second, deliberately
  mixed import (one valid row, one row naming a nonexistent customer,
  one naming a nonexistent product) finished with exactly 1 done and 2
  failed, and the two failure reasons were the exact `OrderValidationError`
  messages `create_order` raises ("No customer named..."/"No product
  named..."), proving `processImportBatch`'s bad-row handling (record
  and move on, don't retry) works end to end against the real
  deployment, not just in the unit tests.
- **Rate limit not triggered**: asked to call `update_company_settings`
  25 times in a row with no real change, to force the per-user rate
  limit (step 11) past its 20-call window. Claude in that session
  declined the request on its own judgment (redundant writes, possible
  log noise) rather than running the calls, so this specific behavior
  remains unverified against the real deployment - the rate-limit
  logic itself is still covered by step 11's own tests and NOTES.md.
- **Not yet done**: looking at the queue/DLQ in the Cloudflare
  dashboard. To be recorded here once checked.

## ChatGPT testing

Not tested against ChatGPT (developer mode) - only Claude/claude.ai, per the time available this session. This step has not been verified there; add a ChatGPT connector pointed at this step's deployed `/mcp` URL and confirm before treating this step as fully submission-ready.

## Database (rebuilt 2026-12-02)

This step's Neon branch is **`step-12`** (`br-cold-river-bd56i3x6`) in a separate Neon project,
**`learn-mcp-steps-07-13`**. The original `step-12` branch was deleted earlier to stay
under the free plan's 10-branch limit in the main `mcp-tool` project, which is now full
(`production`, `step-05`, `step-06`, `step-14` to `step-20`). So steps 07 to 13 live together
in their own project, still one branch per step, chained the way the step READMEs describe:
`step-06-base` (an exact copy of `step-06`: same schema, and both companies' 36 orders with a
matching fingerprint) → `step-07` → … → `step-13`. This branch's parent is `step-11`.

- `neondb` (shared tier) and `enterprise_acme` (dedicated tier) both have migrations
  0001-0010 applied, recorded in `schema_migrations` the same way `npm run migrate` does.
- `learn_mcp_connector` is a plain read/write role (no `BYPASSRLS`). Checked as that role:
  with no tenant set it sees 0 orders, and as `demo-company` it sees its own 36 and 0 rows
  of the other company's.

To bring the live server back, create Hyperdrive configs from this branch's
`learn_mcp_connector` connection strings, put the new ids in `wrangler.jsonc`, and run
`npm run deploy`.

## Live testing after the rebuild (2026-12-03)

Redeployed against the rebuilt `step-12` branch with new Hyperdrive configs; the deploy wired the Worker
as both producer and consumer of `learn-mcp-step-12-order-imports`. The same 4-row CSV was imported in
Claude (import 1) and ChatGPT (import 2): two valid rows and two bad ones.

- `bulk_import_orders` returned an import ID straight away: the rows are processed in the background.
- `get_import_status` first showed 0 rows done, then, after about a minute (the queue delivers in
  batches), `finished: true` with **2 done and 2 failed**: row 3 "No customer named \"Nobody Real\""
  and row 4 "No product named \"Flying Car\"". One bad row doesn't stop the others.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own. That branch has the same tables (migrations 0001-0012), so the code is unchanged; only the two ids in `wrangler.jsonc` changed. The Worker, Durable Objects, queues, Workflow and KV namespace are still this step's own, and row-level security and the tenant module work exactly as before. The shared part is the business data, which is why the order numbers and totals match the other steps.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** imported a 3-row CSV with `bulk_import_orders`, then polled `get_import_status` until it finished. In both clients, 2 rows were imported and row 3 failed with a clear reason (no customer named "Nobody Real").

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.


## Background work re-checks the user's authority (added 2026-12-10)

Queued and Workflow work can run long after the request that started it, so the user may have been
removed or demoted by then. In this step, the queue consumer (`processImportBatch` in `src/index.ts`) calls `recheckEnvelope` before **every row** of a bulk import. `recheckEnvelope` (`src/tenant.ts`) looks the user
up in the auth database by the envelope's `userId` and `orgId`. If the user is gone, or their role is
not the one in the envelope, the work stops, records the reason, and writes nothing more. Rows
already written are not rolled back.

**Tests:** `test/background-auth.test.ts` has 13 tests and all pass (run 2026-12-10). They cover a user
who is removed partway through, a user who is demoted partway through, a user already gone when the
message arrives, a re-check before each row (not once per batch), and (for the Workflow) removal
during the approval wait so nothing is published. They exercise `runImportRows`.

**What is not proven:** these tests use a fake membership lookup. I did not remove or demote a real
member on the live deployed server while a real import or report was running, so the live path is
backed by the code and these tests, not by a live trial.

## Reflection

- **What I learned:** I learned how queues handle bulk imports and background processing.
- **What was hard, and how I got past it:** Understanding how invalid records are handled was challenging, so I tested a CSV containing both valid and invalid entries and checked its import status.
- **What I will learn next on my own:** Queue retries, background jobs, and failure handling.
