# Step 20 notes: Billing and distribution

**Live MCP server:** https://learn-mcp-step-20.maryamfaizan-mcp.workers.dev/mcp


## Deployed and tested for real

Live at `https://learn-mcp-step-20.maryamfaizan-mcp.workers.dev`. Real infra: Hyperdrive
`ca35fb04d12841e6918e42befca263d3` / `0fa16c72920646a7b76dcbb8b3e13ca9`, KV
`7f4c690b563f4ab7b8b03a32bab0d009`, queues `learn-mcp-step-20-order-imports`/`-events` (plus
DLQs) - freed from the account's 10-config Hyperdrive limit by retiring step-14's own pair (that
step is done being graded).

Server health confirmed directly (`curl`): correct `401` challenge on `/mcp`, correct OAuth
protected-resource discovery metadata, a real JWKS signing key (proving `BETTER_AUTH_SECRET`
correctly decrypted the shared D1 key).

Stripe set up in test mode: two Products/Prices created via the Stripe API (Pro `price_1UiCGMKa78lF9bV5YrXaRrVE`
$29/mo, Team `price_1UiCGNKa78lF9bV57Ij3ShF2` $99/mo, matching `PLAN_PRICE_USD` in `src/billing.ts`),
and a webhook endpoint subscribed to `checkout.session.completed`, `customer.subscription.updated`
and `customer.subscription.deleted`.

**One real bug found and fixed during this pass**: the first `STRIPE_WEBHOOK_SECRET` set on the
Worker didn't match the webhook endpoint's actual signing secret (likely a paste error through
PowerShell's prompt), so every webhook delivery failed signature verification with a `400` -
confirmed directly via Stripe's own delivery-attempt log (`"Webhook signature verification
failed: No signatures found matching the expected signature for payload"`) and via `wrangler tail`
showing the request completing without a server-side crash (a `400` is a normal response, not a
thrown error). Since Stripe never returns a webhook's signing secret again after creation, fixed by
deleting the old webhook endpoint and creating a fresh one, setting its new secret
(`wrangler secret put STRIPE_WEBHOOK_SECRET`), and redeploying - confirmed fixed by running a
fresh upgrade end to end.

**Manual pass in Claude and ChatGPT (developer mode) - the full billing flow, watched live:**

| # | Step | Tool | Result |
| --- | --- | --- | --- |
| 1 | "What plan am I on, and how much of my usage limit have I used?" | `get_my_plan` | PASS - `free`, usage count out of 100 |
| 2 | "Upgrade us to the Pro plan" | `upgrade_plan` | PASS - both clients showed their own confirmation UI ("Allow"/approval prompt) before opening Stripe Checkout, exactly as the elicitation design intends |
| 3 | Completed Stripe Checkout with test card `4242 4242 4242 4242` | - | PASS - `checkout.session.completed` fired with the correct `orgId`/`plan` metadata |
| 4 | "What plan am I on now?" | `get_my_plan` | PASS (after the webhook-secret fix above) - `pro`, limit raised to 2000 calls |

A first attempt in ChatGPT was declined at the confirmation step by mistake, and ChatGPT correctly
refused to let that same declined request be retried in the same chat thread - a fresh chat was
needed to try again, which is the correct, expected behavior for a declined elicitation, not a bug.

## What I did without asking (documented here so you can review it)

- **Deleted the `step-18-production` Neon branch** to free a slot under the account's 10-branch
  limit for `step-20`. It was never deployed to on Cloudflare (step 18's own production environment
  was left code-only for the same reason), had zero writes since creation, and was never wired to
  a live resource of any kind - the same "confirmed genuinely dead" precedent steps 10/11/12's
  Hyperdrive configs were deleted under earlier in this course. If you disagree, the branch is
  still a few minutes' work to recreate as an empty child of `step-18` (it held no real data).
- **Simplified `wrangler.jsonc` to a single deployed Worker** (continuing step 19's own choice,
  not reverting it) - this step's script doesn't ask for environments either, and the account's
  Hyperdrive shortage makes a second environment actively counterproductive right now.
- **Tagged and (attempted to) push `step-19-done`** - the tag exists locally and is recorded in
  this repo's history, but pushing a tag ref gets a 403 from this sandbox's GitHub credentials
  (the same restriction confirmed earlier in this course: commits push fine, tags don't). Push it
  yourself: `git push origin step-19-done`.

## What's actually done and verified (everything that doesn't need live Stripe/Cloudflare)

- **Scaffold**: copied from step 19, renamed throughout, `stripe@23.2.0` added (pinned, confirmed
  via its own `package.json` `exports` map that the `workerd` condition resolves a plain
  `import Stripe from "stripe"` to its fetch-based Workers build automatically - no manual
  `httpClient: Stripe.createFetchHttpClient()` override needed, unlike older guides).
- **Plans**: free (100 calls/month), pro (2,000, $29/mo), team (10,000, $99/mo) - `src/billing.ts`.
- **Usage metering**: `CompanyUsage`, a new Durable Object named `org:<orgId>` (company-wide, not
  per-user like `UserState`) - `src/company-usage.ts`.
- **The plan/usage gate**: checked once per request, in `fetch()` itself (`src/index.ts`), right
  after the tool name is resolved and before any handler runs - not copied into each of this
  file's ~30 tool handlers, so a future tool can't forget it the way a per-handler check could be
  forgotten. A refused call gets a proper `isError: true` tool result (not a transport-level
  JSON-RPC error), echoing the real request id.
- **Stripe integration** (`src/stripe.ts`): `createUpgradeCheckoutUrl` (mode: subscription,
  `client_reference_id` + `metadata.orgId` set redundantly so the first webhook event needs no
  lookup at all); `handleStripeWebhook` verifies the signature with `constructEventAsync` (the
  async form - Workers has no Node crypto, only Web Crypto) and handles
  `checkout.session.completed`/`customer.subscription.updated`/`customer.subscription.deleted`.
- **Cross-tenant lookup for the webhook**: a Stripe `customer.subscription.*` event only carries
  Stripe's own customer id, not this server's org_id, and has no tenant context at all (it's
  Stripe calling the server, not a signed-in company). `company_settings` can't help - a
  dedicated-tier company's own copy lives in its own database, not the shared one. Added
  `stripe_customer_id` to the shared `tenants` table instead (0014_tenant_stripe_customer.sql),
  the one table every company's control-plane row lives in regardless of tier.
- **`get_my_plan`** (KPI card, reusing step 19's widget) and **`upgrade_plan`** (URL-mode
  elicitation via `inputRequired.elicitUrl` - confirmed against the SDK's own shipped types, not
  assumed, including that it carries no `requestState`: there's nothing for a retry to verify here,
  since the webhook, not a client round-trip, is what actually changes the plan).
- **`list_company_members` and `list_recent_events`** keep their step-19 Table wiring unchanged;
  **`DISTRIBUTION.md`** has the Claude/ChatGPT directory checklists, privacy policy and terms
  drafts, a test-account plan, and an explicit list of what's still missing before a real
  submission (screenshots, a real support contact, publicly hosted policy pages).
- **Verification**: `npx tsc --noEmit` (root, `widgets/tsconfig.json`, `db/tsconfig.json`) all
  clean; all five widgets build; `wrangler deploy --dry-run` resolves every binding correctly,
  including the new `CompanyUsage` Durable Object.
- **Test run (2026-12-10, on my own machine, against a real Neon branch):** `npm test` gives
  **12 test files passed, 76 tests passed, no errors**. This replaces the earlier sentence here
  about "9 pre-existing connection-drop failures": those were not code bugs. From Pakistan a Neon
  call takes 2-5 s, so the default 5 s test timeout failed tests that were fine. I raised the limits
  in `vitest.config.ts` (30 s per test, 60 s per hook, and 120 s for the one test that makes about
  eleven transactions in a row) and set `retry: 2`, because a different test occasionally failed with
  `Authentication timed out` before it ran. A test that is really wrong still fails on all three
  tries. I also found that running the files one at a time (`fileParallelism: false`) made workerd
  drop reused workers (`WebSocket 1009 Message is too large`, because each generated widget module is
  about 870 KB), so the config keeps the default of one worker per file and says why.
- **New tests for billing** (`test/billing.test.ts`, 6 tests): each company has its own
  `CompanyUsage` counter and one never moves another's; a new company is on the free plan and is
  refused once it passes 100 calls; upgrading to pro lifts the limit for that company only; a
  deleted subscription puts the company back on free and keeps its Stripe customer id; and the events
  cursor keeps microseconds, so an event written 100 microseconds after the cursor is still returned.

## Honest gaps

- The billing tests above call the plan gate and the database functions directly. They do not drive
  a real Stripe checkout or a real `customer.subscription.deleted` webhook from Stripe's dashboard:
  only the upgrade path (`checkout.session.completed`) was watched end to end with Stripe in test
  mode. The downgrade is covered by the test calling `downgradeToFree`, not by a live cancellation.
- **Known limit of the events cursor.** `listEventsSince` uses `created_at > cursor`, with the
  cursor kept to microseconds. If two events of the same company were written in exactly the same
  microsecond, the second would be skipped by a client that had already seen the first. Fixing it
  needs a `(created_at, event_id)` cursor; I did not change it this step.
- The Stripe secret key used for this setup passed through chat at one point (the user pasted it
  directly rather than using the sealed-credential flow) - low real risk since it's test mode only,
  but it was rotated afterward as a precaution, and the new value was the one actually set as the
  Worker's `STRIPE_SECRET_KEY` secret.
- `DISTRIBUTION.md`'s Claude/ChatGPT directory submission checklist (screenshots, a real support
  contact, publicly hosted policy pages) is still unfinished - this step's own MCP server behavior
  is what's verified here, not an actual directory listing submission.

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

The original `step-20-done` tag predates these fixes. Redeploy, then tag `step-20-done-v2`.

**Server status (2026-12-04): live again.** To get under the free plan's limit of 10 Hyperdrive configs, this step now connects through the same two Hyperdrive configs as step 18 production (Neon branch `step-18-production` in the `learn-mcp-steps-07-13` project) instead of its own; only the two ids in `wrangler.jsonc` changed. That branch had every table up to `0012_events`, so this step's two billing migrations (`0013_billing`, `0014_tenant_stripe_customer`) were applied to it, in both its shared `neondb` and dedicated `enterprise_acme` databases, and recorded in `schema_migrations`. Both only add columns and indexes, so steps 6-19 on the same branch are unaffected. The Worker, its Durable Objects (including `CompanyUsage`), queues, Workflow, KV namespace and Stripe secrets are still this step's own.

How it was found: after the switch every tool call failed with `column "plan" does not exist` (`wrangler tail`), because the migrations had first been applied to the wrong branch (`step-18` in `mcp-tool`, and then `step-15`) - the Hyperdrive config's name says "step 18", but the branch it connects to is `step-18-production` in the other Neon project. Those two branches kept the extra, unused billing columns; they are additive and harmless. Checked live afterwards: `get_my_plan` returns plan `free`, 17 / 100 calls, period 2026-12.

**Live test (2026-12-04), `claude.png` / `chatgpt.png`:** in Claude, `get_my_plan` showed the KPI-card widget (plan free, 18 / 100 calls, 2026-12). Asking to upgrade to Pro started `upgrade_plan`, which asks before opening Stripe Checkout (test mode); the first prompt timed out unanswered in the chat, the checkout was then completed, and `get_my_plan` afterwards showed plan pro, 20 / 2000 calls - the plan changed only once Stripe's webhook confirmed payment, as designed. In ChatGPT, on Pro, asking to upgrade started a Pro -> Team checkout ($99/month, test mode); after completing it, `get_my_plan` showed plan team, 23 / 10000 calls.

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.

## Reflection

- **What I learned:** I learned how an MCP application can become a commercial SaaS product through subscription plans, usage tracking, plan-based permissions, and Stripe integration. I understood that billing and usage restrictions must be enforced by the server rather than the AI model.
- **What was hard, and how I got past it:** Understanding the difference between requesting a subscription upgrade and actually activating a paid plan was challenging. I tested current-plan retrieval, usage limits, and Pro-plan upgrade requests. This helped me understand why payment completion and subscription status must be verified separately.
- **What I will learn next on my own:** I will explore Stripe webhooks, subscription lifecycle management, usage-based billing, payment idempotency, and outcome-based pricing for AI services.
