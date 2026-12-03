# Step 18 notes: Deploying and Testing on claude.ai, Claude Desktop and ChatGPT

**Live MCP server (production):** https://learn-mcp-step-18-production.maryamfaizan-mcp.workers.dev/mcp

**Defence video:** https://youtu.be/c8ne42O0aC0


## Scope decided with the student up front

- **No custom domain.** No real domain was available, so staging and production both use
  `workers.dev` subdomains, same as every earlier step. Documented as a deliberate scope
  decision, not an oversight.
- **Staging + production only, no separate "dev" environment.** Local `wrangler dev`/`npm test`
  (the base, undeployed config in `wrangler.jsonc`) already serves that role.

## Environments: real, and confirmed against the actual docs, not assumed

`wrangler.jsonc` now has `env.staging` and `env.production` blocks, each a fully separate deployed
Worker with its own name, Neon branch, pair of Hyperdrive configs, KV namespace and queues.
Before writing these, a fresh read of
[developers.cloudflare.com/workers/wrangler/configuration/](https://developers.cloudflare.com/workers/wrangler/configuration/)
confirmed the actual inheritance rule: bindings (`vars`, `d1_databases`, `hyperdrive`,
`kv_namespaces`, `queues`, `durable_objects`, `workflows`, among others) are **not** inherited from
the top-level config into an `env` block and must be restated in full; only non-binding keys like
`name`, `main`, `compatibility_date` and `migrations` inherit automatically. Every binding in both
env blocks is restated for exactly that reason. Verified for real with
`wrangler deploy --env staging --dry-run` and `--env production --dry-run`: each resolved its own,
non-overlapping set of bindings with nothing leaking from the other or from the base config.

Three new Neon branches: `step-18` (from `step-17`, for local dev only — never deployed),
`step-18-staging` and `step-18-production` (both children of `step-18`, never siblings of each
other's data).

## Staging: fully deployed and real

- Deployed to `https://learn-mcp-step-18-staging.maryamfaizan-mcp.workers.dev`
  (`wrangler deploy --env staging`), with real Hyperdrive ids
  (`b57ba3f257814b94a13782ac5f277ad7`/`90bdb115a8704882babad2439ef30f23`) and KV id
  (`80fa666b3ce6439f8ce301c9891f6647`), both secrets set.
- **A real practice rollback was done against it**, both directions, using the exact commands
  `RELEASE_CHECKLIST.md` documents:
  `wrangler rollback f0c32c5f-4ced-4818-910d-10c0936966bf --env staging` (back to the first
  version, before secrets were even set) and then
  `wrangler rollback c0a430c5-a061-490d-9f15-f68744954340 --env staging` (forward again to the
  current one). Both succeeded and Cloudflare's own rollback warning text (replaces 100% of
  traffic immediately; does not roll back bound resources) was read and is quoted in
  `RELEASE_CHECKLIST.md`.
- **Server health confirmed directly** (`curl`, not a client): the unauthenticated `/mcp` endpoint
  returns the correct `401` with a `WWW-Authenticate: Bearer resource_metadata=...` challenge
  pointing at the right URL; `/.well-known/oauth-protected-resource/mcp` reports the correct
  `resource` and `authorization_servers`; `/api/auth/.well-known/oauth-authorization-server`
  reports a consistent issuer and endpoints; `/api/auth/jwks` returns a real signing key (proving
  `BETTER_AUTH_SECRET` correctly decrypted the stored key — a mismatch here, the exact failure
  mode step 5's own history warns about, would have broken this).
- **A live connector test from this session hit "Authorization with learn-mcp-step-18 failed"**
  on the first attempt. Every server-side check above came back clean afterward, so this was not
  chased further — most likely a transient client-side issue on the first connection attempt, not
  a real server bug, but **not re-confirmed working end to end through an actual client** in this
  session (the student asked to skip re-testing it for now). If this recurs, re-check it before
  trusting the rest of this document's claims about staging.

## Production: real code, not deployed

Cloudflare's Hyperdrive account limit (10 configs) was already at 8 with real, live earlier steps
(14 through 17, all still intact and gradeable) before this step started, and staging's own 2
configs brought it to the hard limit. Freeing 2 more for production would mean retiring one of
those earlier steps' real database connections — not dead weight like the step-10/11/12
precedent earlier in this course, where the Neon branches behind those configs had already been
deleted in an unrelated incident. The student chose to leave production code-only rather than
retire a real, graded step. `env.production` in `wrangler.jsonc` is correct, dry-run-verified
configuration with placeholder ids (`REPLACE_WITH_STEP18_PRODUCTION_*`); `.github/workflows/
step-18-deploy.yml`'s `deploy-production` job would fail on a real run until those are replaced
with real ids from two freed (or newly available) Hyperdrive slots.

## CI/CD: what's real, what still needs a one-time repo setting

`.github/workflows/step-18-deploy.yml` has four jobs: `test` (every push/PR, same pattern as
step 17's workflow), `deploy-staging` (push to `main` only), `eval-staging` (runs step 17's eval
set against the just-deployed staging server, gated by a new `EVAL_MIN_PASS_RATE` check added to
`db/run-evals.ts` in this step — it now exits non-zero below the threshold, which it didn't
before), and `deploy-production` (behind a GitHub `environment: production`).

**Not done in this session** (none of these are things a session can do without repo-owner
access to GitHub's web settings):
- The `production` GitHub Environment needs required reviewers configured
  (Settings → Environments → production → "Required reviewers") for the approval gate to actually
  block anything — without that one-time setting, a protected environment with no reviewers
  deploys immediately, same as no protection at all.
- Repository secrets: `CLOUDFLARE_API_TOKEN`, `ANTHROPIC_API_KEY`, and the `STEP18_*` secrets
  `step-18-deploy.yml`'s `test` job reads (same naming pattern as step 17's `STEP17_*` secrets).
- This pipeline has consequently **never actually run** past the `test` job in this session — its
  YAML is valid and its logic was reasoned through carefully, but "the staging auto-deploy and
  eval gate actually work in real CI" is not something this session observed happen.

## Cross-client testing

`CROSS_CLIENT_TEST_PLAN.md` is written as a real, runnable checklist, but **running it was
skipped this session** at the student's request (the live connector test above hit an error and
the student chose to move on rather than debug it further right now). ChatGPT testing remains
deferred per this course's standing policy from step 14 onward (one batch pass across every step,
at the end) — step 18 is the natural point that pass is due, but it has not happened yet.

## Still pending for this step

- Re-confirm the staging connector actually works end to end through a real client (the one
  attempt this session saw failed; the server-side diagnosis found nothing wrong, but that's not
  the same as a passing live test).
- Run `CROSS_CLIENT_TEST_PLAN.md` for real, in both claude.ai/Claude Desktop and ChatGPT.
- The deferred, end-of-course ChatGPT batch pass across every step — due now, not yet started.
- Production: either free two Hyperdrive slots (by retiring a real earlier step, a decision only
  the student should make) or accept it as permanently code-only for this course's purposes, then
  wire in the real ids and deploy.
- GitHub repo settings: the `production` environment's required reviewers, and every secret
  `step-18-deploy.yml` reads.
- Tagging and pushing `step-18-done`.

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

The original `step-18-done` tag predates these fixes. Redeploy, then tag `step-18-done-v2`.

## Production deployed (2026-12-03)

The "code-only" production environment above is now real. `wrangler deploy --env production` deployed
`learn-mcp-step-18-production` with its own resources, none shared with staging:

- **Database:** its own Neon branch, `step-18-production` (in the `learn-mcp-steps-07-13` project, since
  `mcp-tool` is at the free plan's 10-branch limit). It's a copy of the step-13 schema plus `0012_events`,
  and its columns, policies, indexes and row-level security match the `step-18` branch exactly.
  Checked as `learn_mcp_connector`: no tenant set → 0 orders; as one company → its own 36, 0 from others.
- **Hyperdrive:** `learn-mcp-step-18-production` and `learn-mcp-step-18-production-enterprise`.
- **KV:** `learn-mcp-step-18-production-settings`.
- **Queues:** `learn-mcp-step-18-production-order-imports` and `-events`, each with a dead-letter queue.
- **Workflow:** `learn-mcp-step-18-production-generate-sales-report`.
- **Secrets:** `BETTER_AUTH_SECRET` (the same one every step uses, since they share the D1 sign-in
  database) and a fresh `REQUEST_STATE_HMAC_KEY` that belongs to production only.

Staging's Hyperdrive configs were freed earlier to make room under the 10-config limit, so staging's
database tools are offline until its two configs are recreated.

Tested on production in claude.ai and ChatGPT on 2026-12-03 with the cross-client test plan: both clients
signed in, ran the read-only tools, rendered the orders table and sales-chart widgets, answered business
questions, ran the report workflow and submitted a draft order. Screenshots: `claude.png` and `chatgpt.png`.
The differences found are recorded in `CROSS_CLIENT_TEST_PLAN.md` under "Known differences".

Events checked on production the same day, through Claude Code's MCP connector (signed in as `EWD7…`):
`list_recent_events` started empty; `create_order` recorded order #75 (1 × Desk Lamp, Priya Nair,
$24.99); the `order.created` event was not visible straight away but appeared about 20 seconds later,
once the `learn-mcp-step-18-production-events` queue delivered its batch to the consumer.

**About the shared database (2026-12-04):** the Neon branch behind the shared Hyperdrive configs, `step-18-production` in the `learn-mcp-steps-07-13` project, only ever received additive migrations: `0001`-`0012` from the steps up to 18, plus `0013_billing` and `0014_tenant_stripe_customer` for step 20, which only add columns and indexes. No migration drops or changes anything an earlier step reads, so every step that shares it keeps working.

## Reflection

- **What I learned:** How to run a separate staging and production version of the same server, each with its own database branch and settings.
- **What was hard, and how I got past it:** Cloudflare's free plan only allows 10 Hyperdrive configs, so I had no room for production. I freed up slots from older steps and then deployed it.
- **What I will learn next on my own:** Setting up GitHub Actions properly, so a deploy happens on its own after my tests pass.
