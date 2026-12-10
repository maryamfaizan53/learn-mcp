# Step 17 notes: Testing, Evals and Observability

**Live MCP server:** https://learn-mcp-step-17.maryamfaizan-mcp.workers.dev/mcp


## What this step actually built, in order

1. **Scaffold** from step 16: Worker renamed to `learn-mcp-step-17`, Hyperdrive/KV ids reset to
   placeholders, `MCP_BASE_URL` reset to localhost, Neon branch `step-17` created from `step-16`
   (`br-fragrant-forest-bdpusbay`, parent `br-broad-river-bdrsc7oi`). Verified: `npm install`,
   `npm run build:widgets`, `tsc --noEmit` and the 7 test files that don't need a live database
   (28 tests) all pass unchanged.
2. **Structured logging** (`src/logging.ts`, wired into `src/index.ts`'s `fetch()`): one JSON log
   line per `tools/call` request — tool, orgId, userId, role, tier, duration, HTTP status, outcome
   (`ok`/`error`), and an error type on a thrown exception. Never the call's arguments or response
   body. See the real bug this caught below.
3. **Custom spans** (`src/db.ts`, `src/index.ts`): `neon.query` around the one shared Neon
   connection helper every tool's database access already passes through; `queue.send
   order-imports`/`queue.send events` around the two `sendBatch` calls; `workflow.create
   generate-sales-report` around the Workflow's `.create()` call. All via Cloudflare's own
   `tracing.startActiveSpan` (`cloudflare:workers`), confirmed real by reading the shipped
   `@cloudflare/workers-types` declarations, not assumed from the linked docs alone.
4. **`OBSERVABILITY.md`**: what each log line and span shows, where to find them in the
   Cloudflare dashboard, and the honest gaps (queue-consumer and Workflow-step logging weren't
   converted to the structured format; no alerting).
5. **CI** (`.github/workflows/step-17-tests.yml`, at the repo root — GitHub only reads workflow
   files from `.github/workflows/`, never from inside a step folder): runs `npm test` for this
   step only, scoped by a `paths` filter so later steps get their own workflow file instead of one
   file trying to build every step. See "CI secrets" below for what's needed for it to actually
   pass, not just run.

## A real bug the first logging attempt caused, caught before it shipped

The first implementation wrapped every `server.registerTool`/`registerAppTool` call through a
generic `withToolLogging<Args, Result>` higher-order function, so logging could be added without
touching any of this file's ~30 tool handlers individually. `tsc --noEmit` immediately surfaced
dozens of errors: every handler's destructured arguments (`email`, `cursor`, `question`, ...)
silently became type `any` once routed through the generic wrapper, because
`server.registerTool`/`registerAppTool` are heavily overloaded (zero-arg tool, tool with
`inputSchema`, tool with `outputSchema`, ...) and TypeScript's overload resolution — the thing that
normally gives each handler its own precisely-typed arguments from its own `inputSchema` — breaks
once a generically-typed function sits between the config object and the handler. Loosening the
wrapper's own types to `any` made the compiler stop complaining, but at the real cost of losing
argument type-checking across every tool in the file for a logging feature that didn't need that
trade. Reverted in favor of instrumenting `fetch()` once, reading the tool name from a *clone* of
the incoming request body (so the real, unread request still reaches the MCP handler) — zero
changes to any `registerTool`/`registerAppTool` call site, and `tsc --noEmit` passed clean with no
loosening anywhere. This is the kind of thing `npm run build:widgets && tsc --noEmit` is for:
catching a regression immediately, before it ships, as this step's own README (and book lesson
17.6, "specify, generate, verify") asks for.

## CI secrets

`.github/workflows/step-17-tests.yml` runs `npm test` for this step on every push/PR that touches
`step-17-testing-and-observability/**`. Without secrets configured, the database-backed tests
(`tenancy.test.ts`, `skills.test.ts`, most of `auth.test.ts`) fail in CI the same way they'd fail
locally with no `.dev.vars` — not a bug in the workflow, just no database to reach. For CI to
actually exercise those tests (the submission checklist's own "Tenant isolation: the cross-tenant
suite runs in CI on every push"), add these as repository secrets (your fork's **Settings → Secrets
and variables → Actions → New repository secret**), using this step's own Neon branch credentials
(the same values your local `.dev.vars` has):

- `STEP17_BETTER_AUTH_SECRET`
- `STEP17_REQUEST_STATE_HMAC_KEY`
- `STEP17_DATABASE_URL`
- `STEP17_TENANT_DATABASE_URLS`
- `STEP17_HYPERDRIVE_SHARED`
- `STEP17_HYPERDRIVE_ENTERPRISE`

**Not done in this session**: these secrets were not added to the fork's GitHub repository
settings (this session has no access to do that), so CI has not yet been confirmed actually
passing with the database-backed tests included — only confirmed to have valid YAML and to mirror
exactly what `npm test` already does locally. Add the secrets above, push, and check the Actions
tab to close this gap.

## Test results (this session, same sandbox TCP block to Neon as every prior step)

- The 7 test files that don't touch a live database (`confirm.test.ts`, `injection.test.ts`,
  `user-state.test.ts`, `retrieval.test.ts`, `embed.test.ts`, `imports.test.ts`,
  `retrieval-eval.test.ts` — 28 tests) pass, both before and after the logging/tracing changes.
- `auth.test.ts`'s two non-database tests ("authentication") pass; its two database-backed
  `list_company_members` tests fail with `Connection terminated unexpectedly` — the same sandbox
  limitation documented in every step since step 7, not a regression from this step's work.
- `tenancy.test.ts` and `skills.test.ts` were not re-run in this session beyond what step 16
  already documented (both time out against this sandbox even in isolation).

## Eval set: built, deployed against, blocked on a real API key

`evals/prompts.json` (33 realistic prompts, covering all 28 tools plus two off-topic distractors
expecting no tool call) and `db/run-evals.ts` (sends each one through the real Claude API's MCP
connector against a deployed server) were built — see the "What this step actually built" section
above. Since then, for real:

- **Deployed** to `https://learn-mcp-step-17.maryamfaizan-mcp.workers.dev`, with real Hyperdrive
  (`325eac575faf4bacbcbe7e02b5cf33c5`/`744fc9404c2c46f08f8b40dff69d7974`, freed by deleting
  step-11/step-12's configs — both already pointed at Neon branches deleted in the earlier
  incident, same as step-10 before them) and KV (`bce9523a493f4910ba6631ad25bfbfb2`) ids, and both
  secrets set.
- **The one-time D1 setup** (`evals/README.md`) was run for real against the deployed database,
  and it surfaced two real bugs in what this session had written, both fixed:
  1. The original `oauthClientResource` insert selected `oauthResource.id`, but the column is a
     foreign key to `oauthResource.identifier` (the URL string) — it failed with
     `SQLITE_CONSTRAINT_FOREIGNKEY` until fixed to insert the identifier directly.
  2. PowerShell doubles embedded quotes (`""openid""`) where bash backslash-escapes them
     (`\"openid\"`) — the original doc's bash-style escaping made Wrangler's CLI parser choke on
     the student's real Windows terminal. Fixed and documented.
- **Running `npm run evals` for real** against the deployed server surfaced a third real bug:
  `eval-auth.ts`'s sign-up call had no `Origin` header, and Better Auth's CSRF protection refused
  it outright (`403 MISSING_OR_NULL_ORIGIN`) — never hit inside `test/auth.test.ts`'s Workers test
  runtime, which calls `worker.fetch()` directly with no real HTTP layer to add one. Fixed by
  sending `Origin: baseURL` on both the sign-up and token-exchange calls.
- **The automated live run through the Claude API's MCP connector was completed**: the first run
  scored 20/33, but 9 of those misses were network `fetch failed` errors on prompts 25 to 33, not
  tool choices (kept in `evals/results.run1-20of33.md`). Re-running gave **28/33**
  (`evals/results.md`). The 5 real misses (#4, #19, #20, #23, #28) are explained one by one in
  `evals/analysis.md`: four are weak test data or an over-strict "first tool call only" rule, and one
  (#28) is a real gap in `add_policy_document`'s description. I did not change the prompts to turn
  them green. `db/run-evals.ts` now also checks `expectedWidget` against the server's `tools/list`,
  which the 28/33 run predates.
- **A manual pass in Claude also happened, and it's real**: this session's own connector to the
  deployed server, for 6 of the 33 prompts (a spread across tool categories, not all 33, under
  time constraints) — see `evals/analysis.md`. All 6 passed, and the run also confirmed, for real,
  that the deployed server's full stack works: token verification, tenant resolution, the real
  Neon/Hyperdrive connection (`describe_schema` read the real catalog), and a widget-rendering tool
  call (`list_orders`, which returned real order data for `ui://widgets/orders-table.html`).

## Still pending for this step

Updated 2026-12-10. This replaces an older list that said the manual pass and the ChatGPT pass were pending.

- **Done: the full manual pass.** All 33 prompts in Claude (33/33 tool choices correct) and all 33 in ChatGPT.
  Results and five findings are in `evals/manual-pass-results.md`.
- **Not done: a fresh automated run.** `evals/results.md` is still the 28/33 run from 2026-12-08, which
  predates the widget check in `db/run-evals.ts`, the `list_orders` sort fix and the prompt data fixes. A
  new run needs a funded `ANTHROPIC_API_KEY`, which I do not have. The manual pass is the evidence I have.
- **CI:** the workflow now always runs the typecheck, the architecture check and the secret check. The
  database-backed tests run in CI only when the six `STEP17_*` repository secrets exist. I have not added
  them, so those tests are skipped in CI and run locally with `npm test` (70/70 on my machine).
- **Open question from the manual pass (finding E):** prompts #19 (bulk import) and #28 (replace a policy
  document) showed no confirmation step. The server asks for one in both tools (`requireConfirmation`).
  A client that supports elicitation is always asked, and `confirmed: true` is ignored for it. A client
  without elicitation, such as ChatGPT, gets a plain two-call fallback in which the model can pass
  `confirmed: true`. That fallback cannot prove a human agreed, and I have not shown which path ran in
  those two prompts. Also, #19 used customers and products that do not exist in the demo data.
- ~~Integration/isolation coverage write-up~~ **Done**: `TEST-COVERAGE.md` maps every tool, resource,
  widget, Durable Object, queue consumer, workflow, task and event to the test (or live check) behind
  it, and lists what's still untested.

## Fixed after tagging (2026-12-02)

- **Confirmation can't be skipped by the model.** `src/confirm.ts` now honors `"confirmed": true` only
  for a client that can't show an elicitation prompt. Before, a client that *could* show one (Claude)
  could have had the model set the flag on the first call and skip the human entirely.
- **A broken test was fixed.** `test/confirm.test.ts`'s "no elicitation" fake passed `undefined`, which
  JavaScript replaced with the `{}` default, so it declared elicitation support after all. The
  regression test for the live fallback bug was failing silently. It now passes `null`, plus one new test.
  All 10 confirmation tests pass.
- **`bulk_import_orders` and `add_policy_document` now ask for confirmation** the same sealed way as
  `remove_member` (bound to company, user, tool and a hash of the exact CSV or document text). These were
  step 16's two open gaps. `add_policy_document` is now annotated `destructiveHint: true`.
- **Tenant isolation checked against this step's real Neon branch** as the Worker's own
  `learn_mcp_connector` role. Row-level security is forced on every tenant table. With no tenant set the role
  sees 0 orders. As `demo-company` it sees its own 36 and 0 rows of the other company's orders, customers or
  policy passages.

The original `step-17-done` tag predates these fixes. Redeploy, then tag `step-17-done-v2`.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own. That branch has the same tables (migrations 0001-0012), so the code is unchanged; only the two ids in `wrangler.jsonc` changed. The Worker, Durable Objects, queues, Workflow and KV namespace are still this step's own, and row-level security and the tenant module work exactly as before. The shared part is the business data, which is why the order numbers and totals match the other steps.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** asked which company I'm signed in to, my recent orders and the monthly sales summary. Both clients showed maryam's company (admin), the orders-table widget and the sales-summary widget.

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.

## Reflection

- **What I learned:** I learned the difference between traditional software testing and AI evaluations. A tool can function correctly at the code level while the AI still selects the wrong tool, passes incorrect arguments, or misinterprets the result.
- **What was hard, and how I got past it:** Throughout connector testing, I encountered unavailable tools, database connection failures, empty results, and duplicate draft quantities. Testing operations individually and inspecting their returned results helped me distinguish infrastructure problems from application and AI behavior problems.
- **What I will learn next on my own:** I will explore automated MCP evaluations, regression testing, structured logging, distributed tracing, and continuous integration pipelines for AI applications.

- **Full manual pass, all 33 prompts, in two clients (2026-12-10):** Claude 33/33 tool choices correct, ChatGPT ran every prompt too and rendered the orders table and sales chart widgets. Details, and 5 findings (for example `list_orders` is not newest-first, and the prompts use customers that do not exist in the demo data), are in `evals/manual-pass-results.md`.
