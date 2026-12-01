# Step 19 notes: Generative UI dashboard

## Still pending: real deployment and live testing

Everything in this step that doesn't need a live, deployed server is done (see below). What's
still open needs your own terminal, because this sandbox has no Cloudflare credentials and can
never run `wrangler` against your real account:

**1. Decide how to free two Hyperdrive slots.** `wrangler hyperdrive list` (run before this step
started) showed the account already at Cloudflare's 10-config limit: steps 14-17 (8 configs) plus
step-18-staging (2 configs). Step 19 needs its own pair (shared + enterprise). I didn't delete
anything myself - that's destructive to an already-graded step and needed your own call. Options:
retire one of those pairs for real (only if that step is done being graded), or ask Cloudflare
support to raise the limit for this account. Once you've decided, create this step's pair against the real `step-19` Neon branch
(`br-damp-breeze-bdk036jt`). Get the `learn_mcp_connector` role's direct (non-pooled) connection
string for that branch from the Neon console (Dashboard → your project → branch `step-19` →
Connect, role `learn_mcp_connector`, database `neondb` for the first command and
`enterprise_acme` for the second) - never committed here, since a connection string is a
credential:

```bash
wrangler hyperdrive create learn-mcp-step-19 --connection-string="<learn_mcp_connector's direct connection string for neondb on the step-19 branch>" --caching-disabled
```

```bash
wrangler hyperdrive create learn-mcp-step-19-enterprise --connection-string="<learn_mcp_connector's direct connection string for enterprise_acme on the step-19 branch>" --caching-disabled
```

**2. Create the KV namespace and queues:**

```bash
wrangler kv namespace create learn-mcp-step-19-settings
wrangler queues create learn-mcp-step-19-order-imports
wrangler queues create learn-mcp-step-19-order-imports-dlq
wrangler queues create learn-mcp-step-19-events
wrangler queues create learn-mcp-step-19-events-dlq
```

**3. Fill in `wrangler.jsonc`'s four `REPLACE_WITH_STEP19_*` placeholders** with the real ids from
steps 1-2, and `MCP_BASE_URL` with your real `https://learn-mcp-step-19.<subdomain>.workers.dev`.

**4. Deploy, then set secrets, then deploy again** (secrets aren't live until the Worker that
reads them has been deployed at least once):

```bash
npm run deploy
wrangler secret put BETTER_AUTH_SECRET
wrangler secret put REQUEST_STATE_HMAC_KEY
npm run deploy
```

`BETTER_AUTH_SECRET` must be the exact same value every earlier step (04 through 18) already uses
- it decrypts the same shared D1 database's signing key. `REQUEST_STATE_HMAC_KEY` can be a fresh
`openssl rand -base64 32` value, same as every other step.

**5. Test it.** Connect it as an MCP connector in Claude (claude.ai or Claude Desktop) and in
ChatGPT developer mode, and run the 20 prompts in `evals/prompts.json` by hand, checking both
which tool got called and which widget actually rendered - the two things the automated
`npm run evals` script (below) can't fully cover on its own. Record what you see in
`evals/results.md`, same shape the automated run already writes.

**6. Optional: the automated eval run.** `npm run evals` needs a real, funded `ANTHROPIC_API_KEY`
and the one-time D1 setup in `evals/README.md`. It only checks tool selection (the Messages API
has no way to report which widget rendered), so it's a useful first pass but not a substitute for
step 5's manual check above.

Only once all of this has actually happened should this step be tagged `step-19-done` - not
before, regardless of how much of the code below is finished and verified locally.

## What's actually done and verified (everything that doesn't need live infra)

- **Scaffold** (prompt 1): copied from step 18, renamed throughout, dependencies bumped
  (`better-auth` 1.7.28 → 1.7.29 - the pinned version no longer resolved against its own peer
  dependency), Neon branch `step-19` created from `step-18`.
- **Dashboard design** (prompt 2): `DASHBOARD.md` maps ten example intents to tools, skills and
  widgets, grounded in the real 28 tools and 3 widgets that existed before this step touched
  anything.
- **Widget library** (prompt 3): `widgets/lib/` (`useWidgetData`, `theme`, shared `Card`/
  `StateMessage`) pulled out of the three original widgets' duplicated boilerplate. Five widget
  types: Table and Chart and Form (generalized from the originals) plus two new ones, KPI card and
  Report. `list_orders` reshaped onto Table's generic `{columns, rows, nextCursor}` contract so
  the same widget could later serve more tools without changing again.
- **Wiring** (prompt 4): `get_dashboard_overview` (new tool, KPI card). `list_company_members`
  and `list_recent_events` switched to `registerAppTool` and now render as Table.
  `get_import_status`, `get_report_status` and `approve_report` now render as Report, sharing one
  `REPORT_WIDGET_SCHEMA`; `get_report_status` includes an Approve action only while
  `status === "waiting_approval"`. `bulk_import_orders`/`start_sales_report` stay unwidgeted on
  purpose - they only hand back an id for their own `get_*_status` tool to look up.
- **Eval script** (prompt 5, the part that doesn't need a live server): `evals/prompts.json` has
  20 realistic prompts, each with an expected tool and (where relevant) an expected widget.
  `db/run-evals.ts` reports both, but is honest in its own output that only tool selection is
  something the Messages API can actually confirm - widget rendering is a client-side fact this
  script literally cannot see, so `expectedWidget` is carried through as a reminder for the manual
  pass, not something the automated run verifies itself.
- **Deploy shape**: simplified `wrangler.jsonc` back to a single deployed Worker (no staging/
  production split, unlike step 18) - this step's own build script never asked for environments,
  and the account's Hyperdrive shortage made a second environment here actively counterproductive.
- **Verification run on every change above**: `npx tsc --noEmit` (both the root config and
  `widgets/tsconfig.json`) clean at every step; all five widgets build via `npm run build:widgets`;
  `wrangler deploy --dry-run` resolves every binding correctly against the simplified config; the
  full test suite run against the real `step-19` Neon branch holds at 30/48 passing across every
  change in this step, with the same 9 failures each time - a "Connection terminated unexpectedly"
  from the local pg-over-Hyperdrive-bypass socket under multi-round-trip test flows, confirmed to
  reproduce identically against step-18's own already-graded code with the same credentials, so
  it predates this step rather than being caused by anything in it.

## Honest gaps

- Live deployment, the manual Claude/ChatGPT pass, and the automated eval run are all still
  pending - see the top of this file.
- The widget library's two-widgets-at-once case (intent #5, the `monthly-sales-review` skill
  combining Chart and Table) has never actually been watched render in a live client - that's
  part of the pending manual pass too.
- The same 9-test local-socket flakiness documented in every change above has never been chased
  to a root cause; it's been proven to predate this step, not fixed.
