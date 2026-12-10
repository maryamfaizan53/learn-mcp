# Step 16 notes: Security Hardening

**Live MCP server:** https://learn-mcp-step-16.maryamfaizan-mcp.workers.dev/mcp


## What this step actually built

Step 16 didn't change the server's architecture — it reviewed everything from steps 1–15 against
the MCP-specific threats in `AGENTS.md` and this step's own README, and added one new real
mechanism: an HMAC-sealed, multi-round-trip confirmation for `remove_member`, using the SDK's own
`createRequestStateCodec`/`inputRequired`/`requestState.verify` support. The full threat model,
every risk considered, its fix (or the honest decision not to fix it), and the test proving each
one, is in `SECURITY.md` — this file is the build log and the gotchas, not a duplicate of that.

## The real SDK-support finding

Steps 14 (Tasks) and 15 (Events) both found that `@modelcontextprotocol/server@2.4.0` ships the
*wire types* for those extensions but no server-side runtime for them — both were hand-registered
as custom protocol methods via `server.server.setRequestHandler`. This step's own build prompt
pointed at a third mechanism — sealed `requestState` for elicitation confirmations — expecting the
same kind of gap. It isn't one: `createRequestStateCodec`, `inputRequired`, `acceptedContent` and
`ServerOptions.requestState.verify` are all real, current (2026-07-28), fully-typed SDK exports,
confirmed by reading the shipped `.d.mts` and `.mjs`, not assumed from AGENTS.md's own description
of the pattern (which turned out to match the real API almost exactly).

## A real bug this caught before it shipped

`createRequestStateCodec`'s `mint(payload, ctx?)` **throws a `TypeError`** if `ctx` is omitted
while a `bind` callback is configured (`node_modules/@modelcontextprotocol/server/dist/index.mjs`,
`mint()`: `if (bind !== void 0) { if (ctx === void 0) throw new TypeError(...) }`). The first draft
of `src/confirm.ts` called `getConfirmCodec().mint({ tool: toolName, argsHash })` with no second
argument — it would have thrown on every single call to `remove_member`, confirmed or not, the
moment it actually ran. This was caught by writing `test/confirm.test.ts` and running it for real,
not by reading the types alone (`tsc --noEmit` didn't catch it either — `ctx` is typed optional,
so the omission type-checked cleanly and only failed at runtime). Fixed by threading
`requireConfirmation`'s own `mcpCtx` parameter through to `mint()` — the `bind` callback ignores
its `ctx` argument entirely in favor of `getTenantContext()` (the course's own `AsyncLocalStorage`
bridge, same pattern `tasks/get` and `subscriptions/listen` already use), so any real
`ServerContext` satisfies the runtime check; constructing a second one would have been pointless.

A second, smaller mismatch the same test run caught: `acceptedContent`'s actual wire shape for an
accepted elicitation response is `{ action: "accept", content: {...} }` (confirmed by reading
`inputResponse()`'s real implementation), not the flatter `{ confirmed: true }` the first draft of
the test assumed. `src/confirm.ts` itself was already correct here (it calls `acceptedContent`
the right way); only the test's fake `inputResponses` needed the real shape.

## What's genuinely new in `src/confirm.ts` / `src/index.ts`

- `requireConfirmation(mcpCtx, toolName, args, message)`: the single call site every destructive
  tool's handler would use (currently just `remove_member`). Returns `null` to mean "proceed",
  or an `inputRequired()` result to mean "ask first" — mirrors `enforceRateLimit`'s existing
  two-line shape on purpose, so the two checks read the same way at every call site.
- `verifyConfirmRequestState`, wired into `McpServer`'s own `requestState.verify` option
  (`new McpServer({...}, { requestState: { verify: verifyConfirmRequestState } })` — note the
  **two-argument** constructor; `McpServer(serverInfo, options)`, not one merged object, which
  the first draft got wrong and `tsc` caught immediately).
- The confirmation is bound to company, user, exact tool name, and a SHA-256 hash of the exact
  arguments, with a 300-second expiry — all enforced by the SDK's own verify hook before
  `remove_member`'s handler, or `requireConfirmation`'s own payload check, ever runs.

## Gaps closed after tagging (fixed on 2026-12-02, see `SECURITY.md`)

- **Two-call fallback for clients without elicitation: done.** `requireConfirmation` checks the
  client's declared capabilities first; a client without elicitation gets a plain message asking it
  to repeat the call with `"confirmed": true`. Tightened so `confirmed: true` is only honored for a
  client that *can't* show a prompt - a client that can (Claude) is always asked, so the model can't
  approve its own destructive call by setting the flag on the first try.
- **`bulk_import_orders` and `add_policy_document` are now confirmed** the same sealed way as
  `remove_member` (bound to company, user, tool and a hash of the exact CSV / document text, 5-minute
  expiry). The CSV is parsed first, so a malformed import fails before anyone is asked to approve it.
  `add_policy_document` is also annotated `destructiveHint: true`, since it replaces a document.
- **A test that never tested anything was fixed.** `test/confirm.test.ts`'s "no elicitation" fake
  passed `undefined` for the capability, which JavaScript swaps for the `{}` default - so it declared
  elicitation support after all, and the regression test for the live fallback bug was failing
  silently. It now passes `null`, and a new test checks `confirmed: true` is ignored for a client
  that can elicit. All 10 confirmation tests pass.
- **`clear_draft`** is still deliberately unconfirmed despite `destructiveHint: true`: it only
  discards the *caller's own*, not-yet-submitted draft, which is low-stakes and trivially
  rebuildable. A judgment call, documented rather than silently skipped.

## Tenant isolation checked against the real Neon branch

The database-backed tests can't run from the sandbox (raw Postgres TCP is blocked), so the same check
was run over Neon's SQL API instead, logged in as the Worker's own `learn_mcp_connector` role on the
`step-16` branch: every tenant table has row-level security enabled **and forced**, the role has no
`BYPASSRLS`, with no `app.tenant_id` set it sees 0 orders, and as `demo-company` it sees its own 36
orders and **0** rows of the other company's orders, customers, products or policy passages - even
when filtering for that company's `org_id` explicitly. The same check passed on the `step-14`,
`step-15`, `step-17`, `step-18`, `step-19` and `step-20` branches.

One least-privilege gap found, not yet changed: `learn_mcp_connector` has INSERT/UPDATE/DELETE on
`tenants` (no RLS) and `schema_migrations`, though the Worker only ever *reads* `tenants`
(`src/tenant.ts`). It can't leak another company's data, but tightening it is one statement per
branch, run as the owner:

```sql
revoke insert, update, delete on tenants, schema_migrations from learn_mcp_connector;
revoke select on schema_migrations from learn_mcp_connector;
```

## Test results

- `test/confirm.test.ts` (6 tests, all passing, no live database): proves the sealed
  `requestState` actually enforces what `SECURITY.md` claims — a fresh call asks first; a
  confirmation for different arguments doesn't carry over; a confirmation minted in one company,
  or by a different user in the same company, is refused by `verifyConfirmRequestState` itself
  (not just by `requireConfirmation`'s own payload check); an expired confirmation is refused;
  and the matching case actually proceeds.
- `test/injection.test.ts` (3 tests, all passing, no live database): an injected instruction
  survives `splitIntoPassages`/`replacePolicyDocument` as inert, byte-for-byte data, and the same
  string used as a `customerName` is rejected by `createOrder`'s catalog check.
- `scripts/check-secrets.sh` (run manually, confirmed passing — not reachable by `npm test` in
  this sandbox; see below): no committed source contains either secret's literal local value or
  a `??` fallback default for either name.
- **Pre-existing, unrelated to this step, now confirmed against the real step-16 branch (not just
  the sandbox)**: `test/auth.test.ts` passes cleanly for real (own-company member listing, and a
  non-admin correctly refused). `test/tenancy.test.ts` and `test/skills.test.ts` fail with
  `TestTimeoutError`/`HookTimeoutError` and `TypeError: This socket has been closed`, even when run
  in isolation (one file alone, not as part of the full suite) — ruling out "too many files open
  at once" as the cause. Both files are unchanged from step 15 and open many direct, non-pooled
  `pg.Client` connections in quick succession (one per `forTenant` call, and these files make many
  per test); the most likely explanation is the free-tier Neon branch's own connection or compute
  limits, not anything this step changed. One run of `tenancy.test.ts` alone did pass its
  previously-failing "a removed member loses access on their very next call" test, which fits
  connection pressure (intermittent) better than a deterministic bug. Not root-caused further in
  this session under time pressure; tracked as an open item, not silently claimed as passing.

## ChatGPT testing

Deferred to the end-of-course batch pass, per the standing instruction given partway through step
14 ("we did all the testings of chatgpt in the end, move forward now"). Not tested in ChatGPT for
this step specifically; this is a known, acknowledged gap carried forward from every step since.

## Deployment and the live test that was actually run

Infra provisioned for real: Hyperdrive `learn-mcp-step-16` (`0b40d2906171462fa2e2da7e9bc1c3f5`) and
`learn-mcp-step-16-enterprise` (`c0c8a1f458ef43c09e1633379acf0b32`) — freed by deleting step-10's
two configs, which already pointed at a Neon branch deleted in the earlier incident, so nothing
live was lost. KV namespace `learn-mcp-step-16-settings` (`42ac1df1f6c64be8be7a3804445a4596`).
Deployed to `https://learn-mcp-step-16.maryamfaizan-mcp.workers.dev`, `BETTER_AUTH_SECRET` and
`REQUEST_STATE_HMAC_KEY` both set as real Wrangler secrets, redeployed so they took effect.

Connected to the live server through a real MCP client in this session (after the connector took
a few retries to register — consistent with earlier steps' "session connector availability lag").
`list_company_members` against the real company showed exactly one member (the signed-in admin).
Called `remove_member` with a made-up email to probe the confirmation path live: it returned
`"confirmation-flow-test@example.com is not a member of your company."` **before** reaching the
confirmation step — reading the deployed source confirmed why: the handler's real order is role
check → membership lookup (a real D1 query) → self-check → *then* `requireConfirmation`. That's a
sensible order (never ask the user to confirm removing someone who was never a member), but it
means the confirmation step can't be reached live without a second real member account, and this
session had none to invite (inviting requires someone who has already signed in to this server at
least once, and no second test account was available here).

**Honest status**: the confirmation round-trip's correctness is proven by `test/confirm.test.ts`
against the real `createRequestStateCodec`/`requireConfirmation`/`verifyConfirmRequestState`
functions (strong evidence — same code the deployed handler calls), and the live connection proved
the deployed server runs this exact code path up to the membership check. A full live elicitation
round trip through a real client, actually removing a real second member, was not performed in
this session. If you want to close that gap, invite a second account you control, then run
`remove_member` against it for real.

## Tagging

Tagged `step-16-done` (the original submission). The fixes above came after that tag, so they're
submitted as `step-16-done-v2` once redeployed.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own. That branch has the same tables (migrations 0001-0012), so the code is unchanged; only the two ids in `wrangler.jsonc` changed. The Worker, Durable Objects, queues, Workflow and KV namespace are still this step's own, and row-level security and the tenant module work exactly as before. The shared part is the business data, which is why the order numbers and totals match the other steps.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** `bulk_import_orders` with one row. In Claude the import finished with no failures. In ChatGPT the tool call returned an output-validation error and no order was created - a real bug, now fixed: ChatGPT can't show confirmation prompts, so the server answers with a plain "call again with confirmed: true" message, and that message had no `structuredContent` while `bulk_import_orders` declares an `outputSchema`, so the SDK rejected it. `src/confirm.ts` now marks that reply as an error result (`isError: true`), which skips output validation and is also the honest shape for "nothing done yet"; `test/confirm.test.ts` checks it. The same fix is in steps 17-21. `chatgpt.png` shows the failure from before the fix.

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.


## Background work re-checks the user's authority (added 2026-12-10)

Queued and Workflow work can run long after the request that started it, so the user may have been
removed or demoted by then. In this step, the queue consumer before every imported row, and the report Workflow in a `recheck-<label>` step before computing, before saving and after the approval wait before it publishes. `recheckEnvelope` (`src/tenant.ts`) looks the user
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

- **What I learned:** I learned that an MCP server must enforce security independently of the AI model. Authentication alone is insufficient without authorization, tenant isolation, token validation, least-privilege permissions, and protection against prompt injection.
- **What was hard, and how I got past it:** Understanding which security decisions belong to the model and which must be enforced by the server was challenging. My earlier cross-tenant testing helped me understand why user prompts must never override server-side authorization. I also learned the importance of confirmation before sensitive operations.
- **What I will learn next on my own:** I will explore threat modeling, OAuth token audience validation, prompt-injection testing, secret management, audit logging, and security testing for production MCP applications.
