# Eval analysis (hand-written)

Kept apart from `results.md` because `npm run evals` overwrites that file on every run.
The table below the first heading refers to the 28/33 run of 2026-12-08.

## Why the 5 automated prompts failed (28/33)

I read each failure rather than just re-running until it went green. None is a server crash; each is
either weak test data or a real description gap.

| id | expected → actual | Cause | Verdict |
| --- | --- | --- | --- |
| 4 | `update_company_settings` → `get_company_settings` | The model read the current settings first before changing them. Reasonable behaviour, the first call in a read-then-write chain. | Eval too strict: it only inspects the *first* tool call. |
| 19 | `bulk_import_orders` → none | The prompt says "40 orders" but the pasted CSV has 2 rows, so the model asked a clarifying question instead of calling the tool. | Bad test data (prompt contradicts itself). |
| 20 | `get_import_status` → none | The import id is the placeholder `7f2c1a90-....`, not a valid UUID, so the model asked for the real id. | Bad test data (fake id). |
| 23 | `approve_report` → `get_report_status` | The run id `abc-123` is fake; the model checked the report status first before approving, which is the safe order. | Eval too strict, and fake id. |
| 28 | `add_policy_document` → `search_sales_policy` | Real gap: the prompt does not name the document, and the tool description does not say to use it when the user pastes new policy text, so the model searched instead. | Real description weakness, to fix in `add_policy_document`'s description. |

So 4 of the 5 are weaknesses in my test prompts and only 1 (#28) points at the server. I have not
edited `prompts.json` after seeing the results (that would be tuning the test to the answer). The
fix for #19, #20 and #23 is realistic data (a 40-row CSV, a real import id, a real run id), and
for #28 a clearer tool description; each needs a fresh `npm run evals` run to count.

The widget column (added later) checks that the tool the model picked declares the expected
`ui://` resource in the server's own `tools/list`. The 28/33 run above predates that check, so its
rows have no widget column; the next run will show it.

## Manual pass in Claude (claude.ai, this session's connector), against the real deployed server

6/6 passed. Each row is a real tool call made through the live `learn-mcp-step-17` connector
against `https://learn-mcp-step-17.maryamfaizan-mcp.workers.dev`, not a simulation.

| id | prompt | expected | actual | result |
| --- | --- | --- | --- | --- |
| 1 | Who's on my team right now, and what's their role? | list_company_members | list_company_members | ✅ |
| 3 | What currency and fiscal year are we set up with right now? | get_company_settings | get_company_settings | ✅ |
| 8 | What tables does this database have, and how are orders related to customers and products? | describe_schema | describe_schema | ✅ |
| 27 | I can't remember the exact product name but it's something like "widget" - what do we actually have in the catalog? | find_products | find_products | ✅ |
| 29 | Show me our recent orders in a table, newest first. | list_orders | list_orders | ✅ |
| 32 | What's the capital of France? | _(none)_ | _(none)_ | ✅ |

This also confirmed, for real, against the deployed server: token verification, tenant resolution,
the real Neon/Hyperdrive connection (`describe_schema` read the real catalog), and a widget-
rendering tool call (`list_orders`, which returned real order data — 20 rows, customers like
"James Okafor" and "Lena Fischer" — for `ui://widgets/orders-table.html`).

