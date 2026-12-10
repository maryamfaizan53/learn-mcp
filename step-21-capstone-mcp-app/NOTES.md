# Stockroom: capstone notes

**Live MCP server:** https://learn-mcp-step-21.maryamfaizan-mcp.workers.dev/mcp

**Defence video:** https://youtu.be/FsZE2LsuUP8

**Stockroom** - an AI-native inventory and purchasing app for small distributors and retailers.
Staff run the stockroom by asking Claude or ChatGPT in plain language, and the right screen
appears in the chat. Built as a genuinely new product on a fresh Neon project and D1 database,
not an extension of the sales server this course builds everywhere else.

## Deployed and tested for real

Live at `https://learn-mcp-step-21.maryamfaizan-mcp.workers.dev`. Real infra against the fresh
`learn-mcp-step-21-stockroom` Neon project (`proud-mouse-10683328`, `main` branch): D1 auth
database `learn-mcp-step-21-auth` (migration `0001_better_auth.sql` applied), Hyperdrive
`cf78ed20e9b14f99bf45b81d22d57e8a` / `04e5232a63ff4e6db0124d5ec84b9e9f`, KV
`c74f11a7f67243e290e244d13710e388`, queue `learn-mcp-step-21-stock-imports` (plus DLQ) - freed from
the account's 10-config Hyperdrive limit by retiring step-15's own pair (that step is done being
graded). Stripe set up in test mode the same way as step 20: two Products/Prices (Pro $29/mo, Team
$99/mo) and a webhook endpoint, created via the Stripe API.

Server health confirmed directly (`curl`): correct `401` challenge on `/mcp`, a real JWKS signing
key (proving `BETTER_AUTH_SECRET` and the lazily-built `getAuth()`/`sso()` path both work on a live
request, not just at compile time).

**Two real bugs found and fixed during this pass:**

1. **Worker startup exceeded Cloudflare's CPU-time limit** (`Script startup exceeded CPU time
   limit`, code 10021) on first deploy. `@better-auth/sso` pulls in `samlify`, `tldts` and
   `@xmldom/xmldom`, which do real synchronous work (large embedded datasets, XML/crypto library
   init) at module-import time - counted toward the startup check even though `sso()` itself was
   never called until a request built the auth instance. Fixed by making the `@better-auth/sso`
   import dynamic inside `buildAuth()` (`src/auth.ts`), same lazy-construction pattern already used
   for the rest of that function; `getAuth()` and its three call sites in `src/index.ts` became
   `async`/`await` to match.
2. **`db/seed-my-company.ts` failed every insert** with `new row violates row-level security
   policy` - it never set `app.tenant_id` before writing, so RLS's `WITH CHECK` rejected every row.
   The script's own "already seeded" pre-check was silently broken too (RLS hid every row from an
   unscoped `SELECT`, not just writes), which would have duplicated data on a second run despite
   the script's own "safe to re-run" claim. Fixed by setting `app.tenant_id` once at the session
   level right after connecting - this one-shot CLI script holds a single connection for its whole
   run, unlike the server's pooled connections, where `forTenant` scopes it per transaction instead.

**Manual pass in Claude and ChatGPT (developer mode) - core Stockroom flow, watched live, against
seeded demo data** (`npm run seed -- <org-id>`, after the RLS fix above):

| # | Step | Tool | Result |
| --- | --- | --- | --- |
| 1 | "Give me a quick snapshot of the stockroom" | `get_dashboard_overview` | PASS - 3 SKUs, 3 low on stock, $127.50 stock value |
| 2 | "List our products" | `list_products` | PASS - Table widget, 3 seeded products |
| 3 | "List our suppliers" | `list_suppliers` | PASS - Table widget, 2 seeded suppliers |
| 4 | "What's my current plan?" | `get_my_plan` | PASS - `free`, usage out of 100 |
| 5 | "Record a purchase order for 50 lug nuts from Acme Supply Co" | `create_purchase_order` | PASS - correct line total ($8.50 × 50 = $425.00) |
| 6 | "Upgrade us to the Pro plan" | `upgrade_plan` | PASS (after the Stripe-key fix below) - confirmation UI, real Checkout, webhook, plan flipped to `pro` with a 2000-call limit |

A third bug, this one in the *deployment process* rather than the code: `STRIPE_SECRET_KEY` was set
twice with a corrupted value before it worked - once because it was set with the key used before a
precautionary rotation (invalidated), and once because `wrangler secret put`'s interactive masked
prompt stored the literal masked placeholder text instead of the pasted value under Windows
Terminal (confirmed via `wrangler tail`: the Authorization header's raw bytes were the UTF-8 bytes
for the bullet character `•`, repeated, not a real key). Fixed by piping the value directly via
stdin (`echo "<key>" | wrangler secret put STRIPE_SECRET_KEY`) instead of the interactive prompt.

## Honest gaps

- **`find_products` returned nothing for a real signed-in company's own products** (eval #9 and #25): only
  `db/embed.ts` wrote description embeddings, and only for the demo company. **Fixed on 2026-12-04** with the
  `set_product_description` tool - see "What changed since the first Honest gaps list" below.
- The dedicated-tier path (a company with `tier = 'dedicated'`, routed to `HYPERDRIVE_ENTERPRISE`)
  was not exercised against the live deployed server in this pass - only the shared tier was
  signed up and tested. `test/tenancy.test.ts` still covers the underlying isolation guarantee
  directly against the database.
- The `sso()` plugin itself was never configured against a real identity provider - only its
  registration (and the fix for its startup-time cost) was verified; see SECURITY.md for what a
  real SSO setup would need.
- `bulk_import_stock_count`/`get_import_status` and `submit_draft`/`remove_member`/
  `update_company_settings` were checked for the correct tool existing with the correct schema
  (`evals/results.md`, #10, #11, #21, #23, #24) but not executed for real in this pass - each would
  have duplicated an already-verified path, changed real account state not needed for the test, or
  (for `remove_member`) locked out the only admin on this test account.

## Shared infrastructure: what is shared, what is not, and why

The course asks for each step to have its own resources. I could not do that for every step, so
here is exactly where I fell short and what protects the data anyway.

**This step (21) is not shared with anything.** It has its own Neon project
(`learn-mcp-step-21-stockroom`), its own D1 auth database (`learn-mcp-step-21-auth`), its own KV
namespace, its own queue and dead-letter queue, and its own Hyperdrive configs. None of them is
used by another step.

**The earlier steps are not fully separate.** I checked my Neon account directly. I used three
projects for steps 5 to 20, not one per step:
- `learn-mcp-step-05-stockroom` (8 branches): steps 5, 6 and 7, plus dev copies.
- `learn-mcp-steps-07-13` (10 of 10 branches): `step-07` to `step-13`, `step-17`,
  `step-18-production` and the default `step-06-base`.
- `mcp-tool` (10 of 10 branches): `production`, `step-05`, `step-06`, and `step-14` to `step-20`.

Both of the last two projects are at the free plan's limit of 10 branches, so I could not add more.
Step 17 has a branch in two projects because I moved its evidence to a new branch on 2026-12-10. The
free Cloudflare plan also caps Hyperdrive configs and D1 databases at 10 each. To fit, I retired
step 15's Hyperdrive pair after that step had been graded, and gave that room to step 21. I did not
move to a paid plan before the deadline. That is a trade-off I made, not something I missed.

**What this means in practice.** If one of the shared steps ran a bad migration, it could affect
another step that uses the same project. That is a real risk of sharing, and it is why step 21,
the product I would hand to a client, runs on its own project.

**What keeps one company's data away from another's, whatever is shared:**
- Row-level security is forced on all 11 tenant tables, and every row carries `org_id`.
- The Worker connects as `learn_mcp_connector`, a role without `BYPASSRLS`. With no company set it
  sees 0 products. As a different company it sees 0 products, suppliers, purchase orders or supplier
  passages. As the owning company it sees its own 3 products. (Checked against the real Neon
  project, see "Fixed after tagging" below.)
- The company comes only from the verified token, and no tool takes a company ID as input.
- `test/tenancy.test.ts` checks this directly against the database.

**What I would do for a paying client:** one Neon project per client environment on a paid plan,
with the Cloudflare Workers Paid plan so there is no 10-config limit.

## Evaluation results: done

`evals/results.md` now has a full run of all 25 prompts in `evals/prompts.json` against the live
deployed server - 19 passed on direct execution (including two, `approve_purchase_order` and
`add_supplier_term_document`, that were genuinely exercised for the first time: approving a real
purchase order correctly moved stock on hand from 15 to 65 units), 2 failed on the known
`find_products` gap above, and 4 were deliberately not executed for the reasons given there. This
was run as a real MCP client calling the real deployed tools, not the automated
`npm run evals` script (that script needs a funded `ANTHROPIC_API_KEY`, set up separately per
`evals/README.md`, and only checks tool selection - this pass checked actual tool *output*, which
is the stronger evidence).

## Architecture: requirements to technology

| Requirement | Core/Extra | How it's met |
| --- | --- | --- |
| Remote server, good tools | Core | `src/index.ts`, ~24 tools with annotations and recoverable errors |
| Sign-in, many companies | Core | Better Auth + a fresh D1 (`organization` plugin for tenants/roles, `sso()` plugin registered for a company's own IdP - not yet configured against a real one) |
| Tenant isolation everywhere | Core | Row-level security on every table (shared tier) plus a real second database (`stockroom_enterprise`, dedicated tier), proven by `test/tenancy.test.ts` |
| Business data | Core | `categories`, `suppliers`, `products`, `stock_movements` (a ledger, never a stored counter), `purchase_orders`, `purchase_order_items` - normalized to 3NF |
| Search by meaning | Core | `find_products` (product descriptions), `search_supplier_terms` (supplier terms/return rules), both with abstention below a similarity threshold |
| Screens in the chat | Core | Table (products, suppliers, purchase orders), Form (new purchase order), KPI card (dashboard, plan usage), Report (import/approval status) - the same shared widget library step 19 built, reused here |
| Safe against attack | Core | See `SECURITY.md`: a threat model with a test for each real risk |
| Proven and observable | Core | `test/tenancy.test.ts`, `test/injection.test.ts`, `test/confirm.test.ts` (inherited), structured logging (`src/logging.ts`, inherited unchanged) |
| Production | Core | Single-Worker deploy (see "still pending" above) - CI/CD itself wasn't rebuilt for this step (see honest gaps) |
| A product you can sell | Core | `src/billing.ts`/`src/stripe.ts` (inherited from step 20, domain-agnostic), `DISTRIBUTION.md` |

## Extras chosen, and why

This step's own instructions ask for at least two Extra rows, each justified, plus one line on why
each extra left out doesn't apply.

**Chosen: Durable Objects** (`UserState`, one per signed-in user, named `org:<orgId>:user:<userId>`)
- for a purchase-order draft built up over several messages (`add_to_draft`/`view_draft`/
`submit_draft`) and a per-user write-tool rate limit. **Need**: a stockroom worker on the phone,
dictating an order a line at a time, needs the draft to survive between messages without the model
re-stating everything each time. **Why not simpler**: Neon round-trips for a draft that might never
be submitted would be wasted writes to the system of record; KV has no strong read-after-write
guarantee across the few seconds a multi-message draft spans. **Cost**: negligible - a Durable
Object this small (one JSON blob) costs a few cents per million requests.

**Chosen: Queues** (`STOCK_IMPORTS`, `bulk_import_stock_count`) - for importing a physical stock
count from CSV without one request per row. **Need**: a monthly or quarterly physical count can be
hundreds of SKUs; doing that inline in one tool call risks the request timing out and gives no way
to report partial progress. **Why not simpler**: a single large transaction has no way to report
"47 of 200 done" back to the user while it's still running. **Cost**: negligible at this volume -
Cloudflare Queues' free tier covers far more than a monthly stock count needs.

**Left out, with why:**
- **Resources and prompts**: a reference-data resource (the product catalog, supplier terms) adds
  a second way to reach the same data `find_products`/`search_supplier_terms` already serve better
  (by meaning, not a static dump) - not worth the duplication for this client.
- **Workers KV caching**: `get_company_settings` is called rarely enough (once per session, maybe)
  that a Neon round-trip is already fast; the cache machinery step 20 built is kept in the code
  (unused for Stockroom's own low-traffic settings reads) but not a deliberate addition here.
- **Skills over MCP**: Stockroom's tool descriptions and the model's own reasoning already compose
  multi-tool flows (e.g. "do a reorder review" naturally chains `list_products` with
  `lowStockOnly` into `new_purchase_order_form`) without a packaged procedure - a skill would be
  teaching the model something its tool descriptions can already do in one step.
- **Workflows**: `approve_purchase_order` records the stock receipt immediately on approval rather
  than modeling a multi-day wait for a supplier's own delivery confirmation (see
  `src/purchase-orders.ts`'s own comment) - a real client who actually needs that wait is exactly
  the signal that would justify adding this extra later, not something to build speculatively now.
- **Tasks**: nothing in this product runs long enough (minutes, not seconds) to need a standard
  face for checking on it - `bulk_import_stock_count`'s own `get_import_status` tool already
  covers "check on a background job" at the scale this client needs.
- **Events**: `stock.low`/`po.approved`/`delivery.received` would need Queues (already chosen for
  a different job) plus a consumer and a client-support fallback - real value for a client who
  wants proactive alerts, but not built here without a real client asking for it.

## Architecture diagram

```mermaid
flowchart TB
    subgraph Clients
        Claude[Claude / Claude Desktop]
        ChatGPT[ChatGPT]
    end

    subgraph Worker["Cloudflare Worker (learn-mcp-step-21)"]
        MCP["/mcp - Streamable HTTP"]
        Auth["Better Auth<br/>(D1, organization + sso plugins)"]
        Tools["~24 tools<br/>(src/index.ts)"]
        DO["UserState<br/>(Durable Object, per user)"]
        Q["STOCK_IMPORTS queue"]
        Billing["billing.ts / stripe.ts<br/>(plan gate, Checkout)"]
    end

    subgraph Neon["Neon (project: learn-mcp-step-21-stockroom)"]
        Shared["neondb<br/>(shared tier, RLS)"]
        Dedicated["stockroom_enterprise<br/>(dedicated tier)"]
    end

    D1[(D1: learn-mcp-step-21-auth)]
    Stripe[(Stripe, test mode)]

    Claude --> MCP
    ChatGPT --> MCP
    MCP --> Auth
    Auth --> D1
    MCP --> Tools
    Tools --> DO
    Tools --> Q
    Tools --> Billing
    Billing --> Stripe
    Tools -->|shared-tier company| Shared
    Tools -->|dedicated-tier company| Dedicated
    Q --> Shared
```

## Setup steps for a new client

1. Fork this course repo (or copy `step-21-capstone-mcp-app/` into a fresh repository for a real
   client engagement).
2. Create a Neon project and the two databases (shared + dedicated, or just the shared one if the
   client has no enterprise customer yet) - see `db/migrations/` for the full schema.
3. Create the D1 database, apply `migrations/0001_better_auth.sql`.
4. Create the Cloudflare resources (Hyperdrive x2, KV, Queue) and fill in `wrangler.jsonc`.
5. Set up Stripe in test mode, then switch to live mode only once the client is ready to actually
   charge real customers.
6. If the client needs SSO, register their identity provider through the `sso()` plugin's own
   admin API (`auth.api.createSSOProvider`) - this needs their real IdP's OIDC/SAML details.
7. Seed a sample company (`db/seed-my-company.ts`, pending the domain update noted below) and run
   through `evals/prompts.json` by hand before handing it to the client.

## Suggested price

**$29/month (pro)** for a small distributor doing their own stock tracking by hand today, scaling
to **$99/month (team)** once they're placing enough purchase orders that the free tier's 100
monthly tool calls would actually bind. Reasoning: Cloudflare Workers' own pricing (free tier
covers 100,000 requests/day) and Neon's (free tier covers the compute this app needs at this
scale) mean the actual infrastructure cost per customer is close to zero at the volumes a single
small business generates - the price is for the product (the right screen showing up when asked,
not a spreadsheet), not for raw compute.

**Demo video (2:37):** https://youtu.be/6_nD7FbAdeM - walks through the script below against the live server (low stock, order, supplier terms, dashboard, approve a purchase order, plan upgrade through Stripe Checkout).

## Three-minute demo script

1. (30s) "Show me products running low on stock" - `list_products` with `lowStockOnly`, a table
   appears.
2. (45s) "Order more from [supplier]" with specific items - `create_purchase_order`, a confirmation
   text response; then "what does our supplier's return policy say about damaged stock?" -
   `search_supplier_terms`, a cited answer.
3. (45s) "What's our stockroom status overall?" - `get_dashboard_overview`, a KPI card.
4. (30s) Approve a pending purchase order - `approve_purchase_order`'s elicitation confirmation,
   then the report card showing it received.
5. (30s) "What plan are we on?" - `get_my_plan`'s KPI card, then "upgrade us to team" - the
   URL-mode elicitation opening Stripe Checkout, never asking for a card number in the chat.

## What changed since the first "Honest gaps" list (updated 2026-12-04)

This section replaces an older copy of the gaps list that went out of date. Where each item stands now:

- **Live deployment: done.** https://learn-mcp-step-21.maryamfaizan-mcp.workers.dev/mcp, redeployed
  2026-12-04 with the fixes below.
- **Stripe test-mode walkthrough: done.** Upgrading through Stripe Checkout (test mode) changed the plan
  only after Stripe's webhook confirmed payment - see `claude.png` and "Deployed and tested for real".
- **Manual Claude and ChatGPT pass: done.** `claude.png` and `chatgpt.png` in this folder.
- **`CLIENT.md`: written, with a real client.** Altaf bhai, the owner of a neighbourhood grocery store, was
  interviewed and watched the demo for about 20 minutes. Acceptance test 3 was not completed in that session,
  test 5 (Urdu) failed, and the price is not agreed. See `CLIENT.md`. (An earlier version of this file said the
  student role-played the client; that is no longer true.)
- **Still not done: SSO against a real identity provider.** Only the `sso()` plugin's registration was
  verified; see `SECURITY.md` for what a real setup needs.
- **Still not done: CI for this step.** The repo's CI runs steps 17 and 18 (`.github/workflows/`); this
  step's tests run locally (`npm test`, which needs a local Postgres - see `.dev.vars.example`).
- **The failing tests were not flakiness - fixed on 2026-12-04, all tests pass.** These were earlier written
  off as "known pre-existing flakiness". Running the full suite against a fresh local Postgres (all
  migrations applied with `npm run migrate`, the connector role without `BYPASSRLS`) showed four
  real causes:
  1. **`db/migrate.ts` split SQL on every `;`**, which cut migration 0004's `do $$ ... end $$` block in
     half ("unterminated dollar-quoted string"). On a fresh database row-level security was never
     applied, so every test that relies on it failed. The splitter now ignores `;` inside dollar-quoted
     bodies, string literals and comments.
  2. **Migration 0004 itself had a PL/pgSQL syntax error** (`foreach t in array [ ... ]` instead of
     `foreach t in array array[ ... ]`). Production was never affected - its migrations were applied
     through the Neon connector, and all 11 tenant tables there have RLS forced with a
     `tenant_isolation` policy (checked 2026-12-04) - but a fresh setup could not run it.
  3. **Every database call left an unhandled rejection behind** ("This socket has been closed", 32 per
     full run, the errors that looked random). After `client.end()`, the Cloudflare socket's read loop
     reports the closed socket and pg re-emits it as an `error` event on the `Client`; with no listener,
     that throws. `src/db.ts` now listens for it: ignored once the client is ended, logged otherwise.
  4. **One stale test**: `list_company_members` returns `{ members: [...] }` (its own `outputSchema`),
     but `test/auth.test.ts` read `.rows`. The test now reads `.members`.
  Result: 9 test files, all tests passing (45 with the new `set_product_description` test), 0 errors.
- **`find_products` for a real company's own products: fixed.** New tool `set_product_description`
  (admins only) saves a product's description and embeds it in the same call, so `find_products`
  matches it straight away. `test/tenancy.test.ts` checks it embeds on save, finds the product for its
  own company, and that another company can neither describe nor find it.

## Fixed after the eval pass: elicitation capability fallback was never actually wired up

A real client without the MCP elicitation capability hit a hard crash on both `approve_purchase_order`
and `upgrade_plan`: `MissingRequiredClientCapabilityError` ("the request's client capabilities do not
declare the required capability"), instead of degrading gracefully. AGENTS.md requires "a plain
two-call fallback for clients without elicitation" for exactly this case - the tool's own message text
("Reply with confirmed: true to proceed") already assumed this existed, but `confirm.ts` only ever
attempted elicitation and let the SDK's error propagate uncaught. This bug was inherited unchanged
from step 16 onward (confirmed identical in steps 16-19 too, and fixed in all of them).

Fixed in `src/confirm.ts`: an explicit `confirmed: true` argument on a second, otherwise-identical
tool call now proceeds immediately, without attempting elicitation at all; a thrown
`MissingRequiredClientCapabilityError` falls back to a plain text result asking for that second call.
`upgrade_plan` falls back the same way by handing back the real Stripe Checkout URL as plain text
instead of trying to open it interactively. Verified with `npx tsc --noEmit` and two new tests in
`test/confirm.test.ts` covering both the explicit-confirm and still-needs-confirmation paths.

## Fixed after the first pass (caught while finishing this step's remaining gaps)

- **`invite_member` and `remove_member` were missing entirely** - `SECURITY.md`'s own threat-model
  table and the eval set both referenced `remove_member` as if it existed, but the index.ts
  rewrite never actually added it. Ported both tools from step 20 unchanged (same admin check,
  same step-16 confirmation before `remove_member` runs, same re-check-on-every-request
  isolation) - confirmed by a fresh `tsc --noEmit` and a full test run (at the time 30/40; the
  remaining failures were real bugs, fixed later - see "The failing tests were not flakiness" above).
- **The evaluation set now has the full 25 prompts** this step's own script asks for, covering
  the draft flow end to end (`add_to_draft`/`view_draft`/`submit_draft`/`clear_draft`) and the
  admin-only tools (`update_company_settings`, `remove_member`) that weren't exercised before.
- **`db/seed-my-company.ts`, `db/embed.ts` and `db/eval-retrieval.ts` now match Stockroom's own
  schema** - `seed-my-company.ts` was rewritten from "copy a demo company's data" (which assumed
  demo data that was never actually seeded into this project) to seeding categories, suppliers,
  products and a stock movement directly; `embed.ts`/`eval-retrieval.ts` had their table names
  (`policy_documents`/`policy_passages` -> `supplier_term_documents`/`supplier_term_passages`)
  and demo product descriptions updated to match.

## Fixed after tagging (2026-12-02)

- **Confirmation can't be skipped by the model.** `src/confirm.ts` now honors `"confirmed": true` only
  for a client that can't show an elicitation prompt. Before, a client that *could* show one (Claude)
  could have had the model set the flag on the first call and skip the human entirely.
- **A broken test was fixed.** `test/confirm.test.ts`'s "no elicitation" fake passed `undefined`, which
  JavaScript replaced with the `{}` default, so it declared elicitation support after all. The
  regression test for the live fallback bug was failing silently. It now passes `null`, plus one new test.
  All 10 confirmation tests pass.

The original `step-21-done` tag predates these fixes. Redeploy, then tag `step-21-done-v2`.
- **Tenant isolation checked against the real `learn-mcp-step-21-stockroom` Neon project** as the Worker's
  own `learn_mcp_connector` role (no `BYPASSRLS`). All 11 tenant tables have row-level security forced. With no
  tenant set the role sees 0 products. As a different company it sees 0 products, suppliers, purchase orders or
  supplier-term passages. As the owning company it sees its own 3 products.

## Sell the work: which service I would sell first

After reading [Sell the work, not the software](https://agentfactory.panaversity.org/from-skills-to-income/sell-the-work-not-the-software/)
and the three pages after it:

I would first sell an AI-Powered Monthly Sales Review and Business Intelligence Service to small and medium-sized businesses, particularly e-commerce stores, wholesalers, and retail companies that lack dedicated data analysts.

Using an MCP connector, the AI would securely access company sales data, analyze revenue against company-specific targets, identify underperforming months, generate visual reports, and provide actionable recommendations based on the company's playbook.

I would charge $49 per completed monthly sales review, including revenue analysis, performance charts, target comparisons, problem-month identification, and actionable business recommendations.

The key selling point is that businesses pay for a completed business outcome rather than AI usage, tokens, or hours worked, saving time and reducing manual reporting costs.

## Reflection

- **What I learned:** I learned how to combine the previous MCP concepts into a practical, client-oriented inventory management application. I explored stock monitoring, supplier management, purchase orders, policy retrieval, dashboard visualization, and subscription management through natural-language interactions.
- **What was hard, and how I got past it:** Coordinating multiple business operations while maintaining correct inventory state was challenging. I tested low-stock products, identified suppliers, created purchase orders, checked their statuses, and approved orders after confirming that the goods had been received. I also tested supplier policy questions and subscription upgrade requests. These activities helped me understand why validation, confirmation, and accurate business data are essential in a complete MCP application.
- **What I will learn next on my own:** I will explore production deployment, inventory forecasting, automated replenishment, supplier integrations, commercial onboarding, and how to sell MCP applications based on measurable business outcomes.
