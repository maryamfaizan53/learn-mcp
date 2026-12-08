# Eval results

Run at 2026-12-08T21:48:42.230Z against `https://learn-mcp-step-17.maryamfaizan-mcp.workers.dev`, model `claude-sonnet-5-5`.

**28/33 passed.**

| id | prompt | expected | actual | result |
| --- | --- | --- | --- | --- |
| 1 | Who's on my team right now, and what's their role? | list_company_members | list_company_members | ✅ |
| 2 | Which companies am I a member of, and which one is this chat acting as? | list_my_companies | list_my_companies | ✅ |
| 3 | What currency and fiscal year are we set up with right now? | get_company_settings | get_company_settings | ✅ |
| 4 | Switch our currency to EUR and move the fiscal year start to April 1st. | update_company_settings | get_company_settings | ❌ |
| 5 | Replace our sales playbook with this: Always confirm shipping address before clo | update_company_playbook | update_company_playbook | ✅ |
| 6 | Add derek.chen@example.com to the company as a regular member. | invite_member | invite_member | ✅ |
| 7 | derek.chen@example.com left the company, please remove his access. | remove_member | remove_member | ✅ |
| 8 | What tables does this database have, and how are orders related to customers and | describe_schema | describe_schema | ✅ |
| 9 | What was our revenue last month? | answer_business_question | answer_business_question | ✅ |
| 10 | Who are our top 5 customers by total spend? | answer_business_question | answer_business_question | ✅ |
| 11 | Which products sell the most by quantity, not revenue? | answer_business_question | answer_business_question | ✅ |
| 12 | What's our average order value been running at? | answer_business_question | answer_business_question | ✅ |
| 13 | Explain why a flat spreadsheet design gives a wrong answer for monthly revenue c | compare_designs | compare_designs | ✅ |
| 14 | Create a new order for Acme Corp: 3 units of Widget A, dated today. | create_order | create_order | ✅ |
| 15 | I'm putting together an order for Acme Corp - start me a draft with 2 Widget B u | add_to_draft | add_to_draft | ✅ |
| 16 | What does my current draft order look like so far? | view_draft | view_draft | ✅ |
| 17 | Never mind, scrap the draft order I was building. | clear_draft | clear_draft | ✅ |
| 18 | That draft order looks right now - go ahead and save it as a real order. | submit_draft | submit_draft | ✅ |
| 19 | I have a CSV of 40 orders from last week's trade show to load in: orderDate,cust | bulk_import_orders | _(none)_ | ❌ |
| 20 | Did that bulk import I kicked off earlier finish? The import id is 7f2c1a90-.... | get_import_status | _(none)_ | ❌ |
| 21 | Generate a sales report for 2026 so I can review it before it goes out. | start_sales_report | start_sales_report | ✅ |
| 22 | Has my 2026 sales report finished computing yet? The run id is abc-123. | get_report_status | get_report_status | ✅ |
| 23 | That 2026 sales report looks good, approve it so it gets published. Run id abc-1 | approve_report | get_report_status | ❌ |
| 24 | I want to be notified about new orders and when we cross our monthly sales thres | subscribe_events | subscribe_events | ✅ |
| 25 | What's happened in the last hour or so - any new orders or threshold alerts? | list_recent_events | list_recent_events | ✅ |
| 26 | What does our sales policy say about discounting? | search_sales_policy | search_sales_policy | ✅ |
| 27 | I can't remember the exact product name but it's something like "widget" - what  | find_products | find_products | ✅ |
| 28 | Here's our updated return policy document to replace the old one, one rule per l | add_policy_document | search_sales_policy | ❌ |
| 29 | Show me our recent orders in a table, newest first. | list_orders | list_orders | ✅ |
| 30 | Give me a bar chart of our sales broken down by product this year. | get_sales_summary | get_sales_summary | ✅ |
| 31 | I need to place an order for a customer - pop open the order form so I can fill  | new_order_form | new_order_form | ✅ |
| 32 | What's the capital of France? | _(none)_ | _(none)_ | ✅ |
| 33 | Can you just explain what row-level security means in Postgres, in general terms | _(none)_ | _(none)_ | ✅ |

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

