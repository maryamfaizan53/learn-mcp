# Step 15 demo walkthrough: from step 14 to Events

Branch: `demo/step-15-events`. This is a teaching aid for the demo, not part of the submission (the learner's write-up goes in `NOTES.md`).

## Part A: Prompt 1, what the copy did

| Action | What |
| --- | --- |
| Copied | `src/`, `test/`, `db/`, `migrations/`, `evals/`, `widgets/`, `scripts/`, `auth.cli.ts`, `TENANCY.md`, `package.json`, `package-lock.json`, `tsconfig.json`, `vitest.config.ts`, `wrangler.jsonc`, `.dev.vars.example` |
| Skipped | `README.md` (must not change), `NOTES.md`, screenshots, `node_modules/`, `.wrangler/`, `.dev.vars`, generated `worker-configuration.d.ts` |
| Renamed `step-14` to `step-15` | Worker name, `package.json` name, server name in `src/index.ts`, `MCP_BASE_URL`, queue names, Workflow name, comments |
| `compatibility_date` | `2026-12-20` (today, UTC). Note: the local workerd binary here only supports up to `2026-12-17`, so local `npm test` needs an updated Wrangler or that date |
| Placeholders (resources the learner creates) | KV id, two Hyperdrive ids in `wrangler.jsonc` |

Resources the learner creates by hand (needs their own Cloudflare and Neon login):

1. `wrangler kv namespace create learn-mcp-step-15-settings`, then paste the id.
2. `wrangler queues create learn-mcp-step-15-order-imports` and `...-order-imports-dlq`.
3. Neon branch `step-15` from `step-14`; set `DATABASE_URL` in `.dev.vars`.
4. Two Hyperdrive configs (query caching off): `learn-mcp-step-15` and `learn-mcp-step-15-enterprise`; paste both ids.
5. Same `BETTER_AUTH_SECRET` as earlier steps (they share the step-04 D1 database).
6. `npm run deploy`, then review, commit and tag `step-15-done` in GitHub Desktop.

## Part B: What step 15 adds on top of step 14 (Prompts 2 to 6)

### New and changed files

| File | Role |
| --- | --- |
| `src/events.ts` (new) | Event types (`order.created`, `sales.threshold_reached`), the message shape, and the database helpers: `recordEvent` (idempotent insert), `listRecentEvents`, `listEventsSince` (cursor for `subscriptions/listen`), `claimThresholdMonth` (fire the threshold event once per month), `getMonthlyTotal` |
| `db/migrations/0012_events.sql` (new) | Tables `events` and `threshold_notifications`, both with `org_id`, forced row-level security, plus an index for "newest events per company" |
| `src/index.ts` (changed) | Registers the two new tools and the `subscriptions/listen` method, publishes events from `create_order` to the `EVENTS` queue, and adds the queue consumer (`processEventMessage`) beside the step 12 consumer |
| `src/user-state.ts` (changed) | The per-user Durable Object now stores each user's event subscription and how far they have read |
| `wrangler.jsonc` (changed) | A second queue `learn-mcp-step-15-events` with its own dead-letter queue, bound as `EVENTS` |
| `test/tenancy.test.ts`, `test/user-state.test.ts` (changed) | Company A never sees company B's events; a duplicate delivery is ignored |

### Tools: 25 in step 14, 27 in step 15

| Tool | What it does |
| --- | --- |
| `subscribe_events` (new) | Picks which event types you want (default: both). The choice is saved per user in their Durable Object |
| `list_recent_events` (new) | Returns the newest events (up to 50) for your company. This is the fallback that works in every client, because Claude and ChatGPT do not yet support the Events extension |
| `create_order` (changed) | Now also publishes `order.created`, and `sales.threshold_reached` when the month's total crosses the company threshold |

New protocol method: `subscriptions/listen` (poll-based Events extension), registered as a custom handler because the SDK has no server runtime for it yet.

### How an event travels

1. `create_order` succeeds and sends a message to the `EVENTS` queue. The tool returns at once, so a slow subscriber never delays an order.
2. The queue consumer inserts a row into `events` with `on conflict do nothing`. The same `event_id` on a redelivered message is therefore harmless.
3. The consumer decides the threshold crossing and uses `threshold_notifications` so the threshold event fires once per month.
4. The user reads events through `list_recent_events` or `subscriptions/listen`. Row-level security keeps every company's events separate.

### Demo script (in Claude or ChatGPT)

1. Call `subscribe_events` (default, both types).
2. Call `create_order` once, then `list_recent_events`: you see `order.created`.
3. Place orders until the month total passes the company threshold: `sales.threshold_reached` appears once, not on every later order.
4. Switch to a second company and call `list_recent_events`: none of the first company's events show up.

## Part C: The commits on this branch (one per prompt)

Show students the diff of each commit with `git show <commit>` or in GitHub Desktop, **History** tab.

| Commit | Prompt | What it shows |
| --- | --- | --- |
| `demo: step-15 reset to a fresh copy of step 14` | 1 | The copy and the rename |
| `prompt 3: define order.created and sales.threshold_reached` | 3 | `src/events.ts` and `db/migrations/0012_events.sql` |
| `prompts 4-5: emit events through a queue ...` | 4, 5 | The `EVENTS` queue in `wrangler.jsonc`, the queue consumer, `subscribe_events`, `list_recent_events`, `subscriptions/listen` |
| `prompt 5: suggestedAction on events` | 5 | `suggestNextAction` in `src/events.ts`: an event leads the model to a widget (`list_orders`) or a report task (`start_sales_report`); example flow in `NOTES.md` |
| `prompt 6: tests` | 6 | Cross-company and duplicate-delivery tests |

Honest note: this code was restored from the finished step 15 on `main`, not newly written. Prompt 2 (the plan) is Part B above.
Test result in the build sandbox: 39 pass, 9 fail only because the Neon database is not reachable there. Run them on your own machine.
