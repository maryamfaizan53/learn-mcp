# Step 7 notes — multi-tenancy

**Live MCP server:** https://learn-mcp-step-07.maryamfaizan-mcp.workers.dev/mcp

## What this step does

Turns step 6's single-company-shaped server into one that genuinely
serves many companies: a tenant context resolved once per request from
the verified token (never from a tool argument), a router that sends a
shared-tier company through the same Hyperdrive/RLS setup step 6 already
built and a dedicated-tier company through its own Neon database,
per-company settings cached in KV, and admin-only member management.

## Architecture decisions

- **One `TenantContext` (`src/tenant.ts`), resolved once per request
  in `index.ts`'s `fetch` handler, carried through `AsyncLocalStorage`
  (`src/identity.ts`, renamed from step 6's `RequestIdentity`/
  `identityStorage` now that it carries a full tenant context, not just
  an identity).** Every tool calls `getTenantContext()` - never reads
  `orgId`/`userId`/`role` off a token claim or a tool argument directly.
  This is the one place a bug in resolving the tenant could hide,
  instead of one per tool.
- **Tier is resolved with an extra Neon round trip on every request**
  (`resolveTier()` against the shared database, inside the fetch
  handler, before any tool runs) - even for D1-only tools like
  `list_company_members`. The alternative (caching tier somewhere) risks
  serving a stale tier after a company is moved between tiers; a company
  changing tiers is rare enough that paying this cost on every request,
  always correct, beats caching it and occasionally being wrong.
- **`forTenant(ctx, fn)`'s signature changed** from step 6's
  `forTenant(orgId: string, fn)` to `forTenant(ctx: TenantContext, fn)` -
  every call site in `index.ts` was rewritten, and step 6's own
  `test/row-level-security.test.ts` (written against the old signature)
  was deleted rather than patched, since this step's `test/tenancy.test.ts`
  supersedes it with a broader suite anyway.
- **The tenant router lives in `bindingFor()` inside `src/db.ts`**, not a
  separate file (an earlier draft of `TENANCY.md` said
  `src/tenant-router.ts`; fixed once the code existed to say where the
  logic actually ended up). It's the one place that turns a
  `TenantContext.tier` into a Hyperdrive binding - `forTenant()` always
  goes through it, so no tool code picks a binding itself.
- **A real second database for the dedicated tier**: `enterprise_acme`,
  a second Neon database on this step's own branch (not a separate Neon
  project - see TENANCY.md for why), with the exact same migrations
  (including row-level security) applied as the shared database.
  `HYPERDRIVE_ENTERPRISE` is a second, optional Hyperdrive binding;
  `bindingFor()` throws a clear configuration error for a dedicated-tier
  context if it's ever missing, rather than silently falling back to the
  shared binding - that fallback would be the one bug that actually
  mixes tiers.
- **`company_settings`** (`db/migrations/0006_company_settings.sql`):
  one row per company, same RLS pattern as every other business table.
  Read through `get_company_settings`, cached in Workers KV
  (`SETTINGS_CACHE` binding) under `tenantKey(ctx, "settings")` with a
  5-minute TTL; `update_company_settings` (admin-only) upserts and then
  *clears* the cache key rather than refreshing it in place, so there's
  exactly one place settings are ever written into the cache - the next
  read repopulates it.
- **`invite_member` uses the organization plugin's `addMember`;
  `remove_member` goes straight to D1.** Read both endpoints' actual
  source in `better-auth`'s own package rather than guessing: `addMember`
  only needs `organizationId` in its body and works with no session at
  all, but `removeMember` is built around a real Better Auth session
  (`requireHeaders: true`, `orgSessionMiddleware`) - something this
  server structurally never has, since it authenticates `/mcp` with an
  OAuth bearer token, not a session cookie. Rather than fabricate a fake
  session to satisfy an endpoint that assumes one, `remove_member` does
  the same admin check the plugin endpoint would have, then deletes the
  membership row directly - consistent with `list_company_members`,
  which already reads D1 directly for the same structural reason.
- **`list_my_companies` doesn't switch anything.** It lists every company
  the caller belongs to and which one the current connection is acting
  as, and its own description explains why there's no switch-company
  tool: a connection speaks for one company for its whole life (the
  company is chosen when the user connects, never by a tool argument),
  so acting as a different company means disconnecting and reconnecting.

## Neon branches and databases

- `step-07`, branched from `step-06`. `step-07-dev`, branched from
  `step-07`, for local experimentation (this is where this step's own
  testing ran from, same pattern as steps 5-6).
- `learn_mcp_connector` exists on both branches independently (inherited
  from the parent branch's state *at branch-creation time* - a quirk
  worth remembering: data written to a parent branch *after* a child
  branches off doesn't propagate, but roles/grants that already existed
  at that moment do. A table created *after* branching needs its own
  grants, which `tenants` and `company_settings` both did).
- `enterprise_acme` exists on **both** branches too (`step-07`'s and
  `step-07-dev`'s), with the full migration set applied to each
  independently - a dedicated-tier company's database isn't something
  migrations reach automatically; `db/migrate.ts` was changed to accept
  `TENANT_DATABASE_URLS` (comma-separated) so one `npm run migrate` run
  reaches every tenant database, not just the shared one.

## What's still a placeholder

`wrangler.jsonc`'s `HYPERDRIVE`, `HYPERDRIVE_ENTERPRISE` and
`SETTINGS_CACHE` ids are placeholders until the real Hyperdrive configs
and KV namespace are created from your own machine (this sandbox can't
run authenticated `wrangler` commands against Cloudflare - confirmed by
`wrangler whoami` failing here, not guessed). No real company has been
assigned `tier = 'dedicated'` in the `tenants` table yet either - that's
real-world verification, done once there's a second real company to
assign it to (see the submission checklist and TENANCY.md).

## Sandbox limitation, same as steps 5 and 6

Every test that touches Neon (`test/tenancy.test.ts`'s row-level-security
and dedicated-tier groups, `test/auth.test.ts`'s `list_company_members`
tests, now via the tier-resolution lookup every request does) fails here
with "Connection terminated unexpectedly" - this sandbox can't open a raw
Postgres TCP connection, a known limitation from steps 5-6, not a bug in
this step's code. Run for real once deployed.

## Not yet done

- Per-company SSO (step 7's prompt 6, explicitly optional) - not
  attempted, given this step's deadline.
- Deployment and cross-client testing (Claude and ChatGPT, two companies):
  redeploy against the rebuilt `step-07` branch (see "Database" below), then
  test in both clients.

## Database (rebuilt 2026-12-02)

This step's Neon branch is **`step-07`** (`br-lingering-rain-bdo49lpm`) in a separate Neon project,
**`learn-mcp-steps-07-13`**. The original `step-07` branch was deleted earlier to stay
under the free plan's 10-branch limit in the main `mcp-tool` project, which is now full
(`production`, `step-05`, `step-06`, `step-14` to `step-20`). So steps 07 to 13 live together
in their own project, still one branch per step, chained the way the step READMEs describe:
`step-06-base` (an exact copy of `step-06`: same schema, and both companies' 36 orders with a
matching fingerprint) → `step-07` → … → `step-13`. This branch's parent is `step-06-base`.

- `neondb` (shared tier) and `enterprise_acme` (dedicated tier) both have migrations
  0001-0006 applied, recorded in `schema_migrations` the same way `npm run migrate` does.
- `learn_mcp_connector` is a plain read/write role (no `BYPASSRLS`). Checked as that role:
  with no tenant set it sees 0 orders, and as `demo-company` it sees its own 36 and 0 rows
  of the other company's.

To bring the live server back, create Hyperdrive configs from this branch's
`learn_mcp_connector` connection strings, put the new ids in `wrangler.jsonc`, and run
`npm run deploy`.

## Live testing after the rebuild (2026-12-03)

Redeployed against the rebuilt `step-07` branch with new Hyperdrive configs
(`learn-mcp-step-07` and `learn-mcp-step-07-enterprise`), then tested with real accounts.
Each sign-up gets its own company, and the company always comes from the sign-in token:

| Client | Signed in as | Company ID | Orders seen | Ask for `demo-company`'s orders |
| --- | --- | --- | --- | --- |
| ChatGPT | maryam's company | `EWD7OX9Y…` | 36 | refused: no tool accepts a company |
| Claude | bawany's company | `4MXq2qAP…` | 0 | refused |
| Claude | maryam's company (a second account with the same name) | `V47R8Pgk…` | 0 | refused |

Two companies with the same display name still see different data, because isolation is by company ID,
not by name. The server keeps you logged in with a cookie, so switching user means a private browser
window or reconnecting the connector.

Screenshots: `chatgpt.png` (User A in ChatGPT), `claude-2.png` (User B in Claude).
Still to capture: User A's orders in claude.ai (`claude.png`) and User B in ChatGPT.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own. That branch holds every table this step needs plus the ones later steps added (which is why a schema listing now shows more tables), so the code is unchanged; only the Hyperdrive ids in `wrangler.jsonc` changed. The Worker is still this step's own, and row-level security works exactly as before. The shared part is the business data, which is why the order numbers and totals match the other steps.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** asked which company I'm signed in to and to list my orders. ChatGPT's connection resolved to maryam's company (admin) and listed its 40 orders. Claude's connection had signed in with a different account, so it resolved to bawany's company, and `list_orders` came back empty - none of maryam's company's orders leaked into it. That is the tenant isolation this step builds: the company comes only from the verified sign-in, never from the prompt.

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.

## Reflection

- **What I learned:** I learned how multi-tenancy keeps each company's data separate and secure.
- **What was hard, and how I got past it:** Understanding tenant isolation was confusing, but checking company IDs, settings, and orders helped me understand it.
- **What I will learn next on my own:** OAuth and role-based access control.
