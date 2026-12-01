# Step 17 notes: Testing, Evals and Observability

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

## Still pending for this step

- **Eval set** (`evals/` with 30 realistic prompts, an automated run through the Claude API's MCP
  connector, and a manual pass in Claude and ChatGPT): not yet built. This needs a real Anthropic
  API key (costs a little per run) and a staging deployment to attach the MCP connector to — ask
  before spending real money on this.
- **Real Hyperdrive/KV provisioning for step 17** (placeholders currently in `wrangler.jsonc`),
  the deploy dance, and a live connector test.
- **CI secrets**, as above.
- **Integration/isolation test additions** beyond what step 7-16 already built: the step's own
  plan (prompt 2/3) asks for a fresh pass listing exactly what's tested vs. not across every tool,
  resource, widget, Durable Object, queue consumer, workflow, task and event — not yet written up
  as its own deliverable (the coverage exists piecemeal across `test/*.test.ts` from earlier
  steps, but no single document says so).
- Tagging and pushing `step-17-done`.
