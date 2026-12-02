# Test coverage: what is tested, what isn't, and how

This is the single pass the step's plan asks for: every tool, resource, widget, Durable Object,
queue consumer, workflow, task and event this server has, and the evidence behind each one.
Tests from steps 7 to 16 were kept and re-checked here rather than rewritten.

Three kinds of evidence, strongest first:

- **Unit/integration** - a `test/*.test.ts` case run by `npm test` (vitest in the Workers runtime).
  Tests marked **DB** need a real Neon branch through `CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_*`.
  They can't run from a sandbox that blocks raw Postgres TCP, but run in CI once its secrets are set.
- **Live SQL** - checked directly against the real Neon branch over Neon's SQL API, logged in as the
  Worker's own `learn_mcp_connector` role (see "Live isolation check" below).
- **Eval** - a prompt in `evals/prompts.json` that checks the model picks this tool. Proves the
  description works, not that the handler is correct.

## Tenant isolation (the part that fails a step outright)

| What | Evidence |
| --- | --- |
| Bare `select` as company A sees only A's rows | `tenancy` (DB) + live SQL |
| Asking for company B's `org_id` explicitly is still blocked | `tenancy` (DB) + live SQL |
| `company_settings`, `policy_passages`, `imports`, `sales_reports`, `events` isolated the same way | `tenancy` (DB) |
| `create_order` can't be pointed at another company's customer | `tenancy` (DB), `injection` |
| `search_sales_policy` never returns another company's passage, even with an identical vector | `tenancy` (DB) |
| Queue message can't write into another company's import | `tenancy` (DB) |
| Workflow run can't be read or approved by another company | `tenancy` (DB) |
| Shared and dedicated tiers reach different physical databases | `tenancy` (DB) |
| A removed member loses access on their very next call | `tenancy` (DB) |
| Skills: each company sees only its own playbook skill | `skills` (DB) |
| Durable Object per user is also per company | `user-state` |
| Confirmation tokens are bound to company and user | `confirm` |

## Tools (28)

| Tool | Handler tested | Eval prompt | Gap |
| --- | --- | --- | --- |
| `list_company_members` | `auth`, `tenancy` (DB) | yes | - |
| `list_my_companies` | - | yes | No test; reads D1 membership for the verified user only |
| `get_company_settings` / `update_company_settings` | `tenancy` (DB) | yes | - |
| `update_company_playbook` | `skills` (DB), incl. non-admin refused | yes | - |
| `invite_member` | - | yes | No test of the admin-only check |
| `remove_member` | `confirm`, `tenancy` (DB), `injection` | yes | Live elicitation round trip needs a second real member |
| `describe_schema` | - | yes | Read-only catalog query; checked live in Claude |
| `answer_business_question` / `compare_designs` | - | yes | Fixed, parameterised queries; checked live in Claude |
| `list_orders` | `tenancy` (DB) | yes | Widget render checked live in Claude |
| `get_sales_summary` | - | yes | Runs inside `forTenant`, covered by RLS, no own test |
| `create_order` | `tenancy` (DB), `injection` | yes | - |
| `add_to_draft` / `view_draft` / `clear_draft` / `submit_draft` | `user-state` (isolation only) | yes | Rate limit (20 writes/min) only tested in step 11, never live |
| `bulk_import_orders` | `imports` (CSV parsing, batching), `confirm` (shared helper) | yes | - |
| `get_import_status` | `imports` table isolation in `tenancy` (DB) | yes | No test calls the tool itself |
| `start_sales_report` / `get_report_status` / `approve_report` | `sales_reports` isolation in `tenancy` (DB) | yes | Workflow retry and the 1-day `waitForEvent` timeout are untested |
| `subscribe_events` / `list_recent_events` | `events` table isolation and redelivery no-op in `tenancy` (DB) | yes | No test calls the tools themselves |
| `search_sales_policy` | `searchSalesPolicy` in `tenancy` (DB), `retrieval-eval` | yes | - |
| `find_products` | - | yes | Same retrieval path as policies, no own test |
| `add_policy_document` | `retrieval`, `injection`, `confirm` (shared helper) | yes | - |
| `new_order_form` | - | yes | Returns only today's date, no company data |

## Resources and widgets

| Resource | Evidence | Gap |
| --- | --- | --- |
| `ui://widgets/orders-table.html` | Rendered live in Claude (step 17 manual eval) | No automated render test |
| `ui://widgets/sales-chart.html` | Rendered live in Claude (step 9) | No automated render test |
| `ui://widgets/order-form.html` | Built by `npm run build:widgets` | Not checked live in this step |

Widgets only display what a tool already returned for the caller's company, so isolation is covered by
the tool tests above. No prompts are registered.

## Platform pieces

| Piece | Evidence | Gap |
| --- | --- | --- |
| Durable Object `UserState` | `user-state` (naming and isolation) | Rate-limit window not re-tested here |
| Queue consumer (`queue()` in `src/index.ts`) | `imports`, `tenancy` (DB) | Retry/DLQ not watched in the dashboard |
| Workflow `GenerateSalesReportWorkflow` | `tenancy` (DB); full lifecycle checked live (step 13) | Retry and timeout paths untested |
| Tasks (`tasks/get`, `tasks/cancel`) | - | Raw JSON-RPC methods; need a Tasks-capable client or a manual call with a real token |
| Events (`subscriptions/listen` and the fallback tools) | `tenancy` (DB) | Streaming path not tested against a real client |
| Auth (`/mcp` 401 challenge, sign-up creates a company) | `auth` | - |
| Secrets not committed | `scripts/check-secrets.sh` in `npm test` | - |

## Live isolation check (2026-12-02)

Run over Neon's SQL API as `learn_mcp_connector` on the `step-17` branch: every tenant table has
row-level security enabled and forced, and the role has no `BYPASSRLS`. With no `app.tenant_id` it sees 0
orders. As `demo-company` it sees its own 36 orders and 0 rows of the other company's orders, customers
or policy passages. This is the same check `tenancy.test.ts` makes, against the real data rather than fixtures.
