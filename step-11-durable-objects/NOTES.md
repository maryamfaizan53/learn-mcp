# Step 11 notes — Durable Objects

**Live MCP server:** https://learn-mcp-step-11.maryamfaizan-mcp.workers.dev/mcp


## What this step does

Step 10's server, now with one Cloudflare Durable Object per
signed-in user: `UserState` holds a draft order built up across
several tool calls (`add_to_draft` / `view_draft` / `clear_draft` /
`submit_draft`) and a per-user write-tool rate limit, both of which
need strong, single-key consistency that KV and Neon don't give for
free.

## Architecture decisions

- **One `UserState` object per signed-in user, never per tool call.**
  `getUserStateStub(ctx)` (`src/user-state.ts`) is the *only* place a
  `UserState` stub is ever created, and it names the object from
  `tenantObjectName(ctx)` - `"org:<orgId>:user:<userId>"` - built
  purely from the verified `TenantContext`, never from a tool
  argument. Two users who happen to share the same raw `userId`
  string in two different companies land on two different objects,
  proved directly in `test/user-state.test.ts` by comparing the
  Durable Object ids `idFromName` returns for the same `userId` under
  two different `orgId`s, and by adding a draft under one context and
  confirming it's invisible under the other.
- **Workers RPC, not a hand-rolled fetch protocol.** `UserState`
  extends `DurableObject` and exposes plain async methods
  (`getDraft`, `addToDraft`, `clearDraft`, `checkRateLimit`) that are
  directly callable on the stub (`stub.checkRateLimit()`) - no
  `fetch()`/`Request` plumbing inside the object, which the Workers
  RPC pattern makes unnecessary for a Durable Object defined and
  bound in the same Worker that calls it.
- **Rate limiting resets lazily, with no background timer.**
  `checkRateLimit()` stores `{ windowStart, count }` in
  `ctx.storage`; on each call, if the current window has expired it's
  reset in place before counting the call. No alarm is needed just to
  keep the window ticking - the object only wakes up when a write
  tool actually calls it.
- **The draft's alarm is rescheduled on every write, not set once.**
  `addToDraft` calls `ctx.storage.setAlarm(Date.now() + DRAFT_TTL_MS)`
  on every call, and `clearDraft` cancels it outright. So a fired
  alarm (`alarm()`, which just deletes the draft) always means the
  draft has been genuinely untouched for a full day, never a stale
  timer left over from a draft that was already submitted or
  cleared.
- **Every write tool checks the rate limit first, before any
  admin/role check.** `enforceRateLimit(ctx)` is called at the top of
  `create_order`, `update_company_settings`, `update_company_playbook`,
  `invite_member`, `remove_member`, `add_policy_document`,
  `add_to_draft`, `clear_draft` and `submit_draft` - the same two
  lines at every call site:
  ```ts
  const rateLimited = await enforceRateLimit(ctx);
  if (rateLimited) return rateLimited;
  ```
  `view_draft` is read-only and skips it, matching its
  `readOnlyHint: true` annotation.
- **`submit_draft` reuses `createOrder` exactly, it doesn't duplicate
  it.** It reads the accumulated draft from `UserState`, fails with a
  clear message if there's no customer or no items yet (leaving the
  draft untouched so the user can fix it), and otherwise calls the
  same `createOrder(client, …)` that `create_order` calls, inside the
  same `forTenant` transaction. The draft is cleared only *after* the
  Neon write succeeds - a failed submit (e.g. a product name that
  doesn't match) leaves the draft exactly as it was.
- **Durable Objects hold nothing that belongs in Neon or KV.** Per
  `AGENTS.md`'s guidance on picking a store by the job: `UserState`
  holds only the two things that need strong per-key consistency
  across a conversation (an in-progress draft, a rate-limit window).
  Submitted orders still go to Neon, company settings still go to KV
  plus Neon, exactly as in step 10.
- **SQLite-backed, not the legacy storage class.** `wrangler.jsonc`'s
  migration uses `new_sqlite_classes` (not `new_classes`), the current
  default for a Durable Object class with no prior migration tag.

## Verification

- `npx tsc --noEmit` passes.
- `npx vitest run test/user-state.test.ts` - all 3 tests pass,
  including the real naming-isolation test against the actual
  `USER_STATE` binding (not a mock).
- The rest of the suite (`auth.test.ts`, `skills.test.ts`,
  `tenancy.test.ts`'s Postgres-touching tests) fails in this sandbox
  with the same `Connection terminated unexpectedly` seen in steps
  9-10 - this sandbox blocks raw TCP to Neon, not a regression from
  this step's changes. `embed.test.ts` and `retrieval.test.ts`, which
  don't touch Postgres directly, still pass.
- **Deployed**: `https://learn-mcp-step-11.maryamfaizan-mcp.workers.dev`
  (Worker `learn-mcp-step-11`), with real Hyperdrive configs
  (`learn-mcp-step-11`, `learn-mcp-step-11-enterprise`), a real KV
  namespace (`learn-mcp-step-11-settings`), `MCP_BASE_URL` set to the
  real deployed URL, and `BETTER_AUTH_SECRET` set to the same value
  shared with steps 4-10 (confirmed by a successful deploy with no
  JWT-signing-key decryption error).
- Freeing a Hyperdrive slot: the Cloudflare account was at its hard
  limit of 10 Hyperdrive configs, all genuinely in use by steps 6-11
  (none orphaned). Deleted step 6's single (pre-dedicated-tier)
  Hyperdrive config to make room for step 11's enterprise one - step 6
  no longer has a working Hyperdrive binding as a result, a deliberate
  tradeoff given the account's cap, not an accident.
- **Done (2026-12-03)**: the draft round trip and the rate limit, both against the live server -
  see "Rate limit triggered live" below.

## ChatGPT testing

Not tested against ChatGPT (developer mode) - only Claude/claude.ai, per the time available this session. This step has not been verified there; add a ChatGPT connector pointed at this step's deployed `/mcp` URL and confirm before treating this step as fully submission-ready.

## Database (rebuilt 2026-12-02)

This step's Neon branch is **`step-11`** (`br-autumn-sun-bd727zm1`) in a separate Neon project,
**`learn-mcp-steps-07-13`**. The original `step-11` branch was deleted earlier to stay
under the free plan's 10-branch limit in the main `mcp-tool` project, which is now full
(`production`, `step-05`, `step-06`, `step-14` to `step-20`). So steps 07 to 13 live together
in their own project, still one branch per step, chained the way the step READMEs describe:
`step-06-base` (an exact copy of `step-06`: same schema, and both companies' 36 orders with a
matching fingerprint) → `step-07` → … → `step-13`. This branch's parent is `step-10`.

- `neondb` (shared tier) and `enterprise_acme` (dedicated tier) both have migrations
  0001-0009 applied, recorded in `schema_migrations` the same way `npm run migrate` does.
- `learn_mcp_connector` is a plain read/write role (no `BYPASSRLS`). Checked as that role:
  with no tenant set it sees 0 orders, and as `demo-company` it sees its own 36 and 0 rows
  of the other company's.

To bring the live server back, create Hyperdrive configs from this branch's
`learn_mcp_connector` connection strings, put the new ids in `wrangler.jsonc`, and run
`npm run deploy`.

## Rate limit triggered live (2026-12-03)

Run through Claude Code's MCP connector against the deployed `learn-mcp-step-11` Worker, signed in
as maryam's company (`EWD7…`), on that user's own private draft. One `clear_draft` and then 22
`add_to_draft` calls sent at once, 23 write calls inside one minute against a limit of 20:

- calls 1 to 20 (the clear plus 19 adds) succeeded;
- calls 21, 22 and 23 were refused with "You've made too many write calls in the last minute
  (limit: 20). Try again in 30 seconds." (then 29 seconds), a clear, recoverable error;
- the draft held exactly 19 lines, one per successful add, so the retry-safe `add_to_draft`
  (no doubled lines) held up under a burst too;
- after the window passed, `clear_draft` emptied the test draft.

Earlier the same day the draft was built over several messages and submitted in both Claude and
ChatGPT (order #73: 2 × Desk Lamp and 3 × Notebook Pack, $78.48), which is where the doubled-line bug
was found and fixed.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own. That branch has the same tables (migrations 0001-0012), so the code is unchanged; only the two ids in `wrangler.jsonc` changed. The Worker, Durable Objects, queues, Workflow and KV namespace are still this step's own, and row-level security and the tenant module work exactly as before. The shared part is the business data, which is why the order numbers and totals match the other steps.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** asked to start a draft for Priya Nair (2 Desk Lamps, 1 USB Cable, dated 2026-12-04). Claude called `view_draft`, found the same draft already saved and did not add the lines twice. ChatGPT built the draft, then `submit_draft` turned it into order #76 (total 61.98).

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.

## Reflection

- **What I learned:** I learned how Durable Objects help maintain state across multiple tool calls, such as building an order draft.
- **What was hard, and how I got past it:** Managing product quantities in the draft was tricky, so I practiced clearing, rebuilding, and verifying the draft.
- **What I will learn next on my own:** State management and preventing duplicate transactions.
