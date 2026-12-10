# Manual pass (no API key needed)

Run each prompt in a **new chat** with the `learn-mcp-step-17` connector on. Look at which tool Claude/ChatGPT calls (the tool name shows in the chat, click it to expand). Fill the two columns with the tool name, or `none`, then mark ✅ if it matches *expected*.

Date: ____  Client: Claude / ChatGPT (make one copy of this table per client)

| id | prompt | expected | actual | widget shown? | result |
| --- | --- | --- | --- | --- | --- |
| 1 | Who's on my team right now, and what's their role? | list_company_members | | - | |
| 2 | Which companies am I a member of, and which one is this chat acting as? | list_my_companies | | - | |
| 3 | What currency and fiscal year are we set up with right now? | get_company_settings | | - | |
| 4 | Switch our currency to EUR and move the fiscal year start to April 1st. | update_company_settings | | - | |
| 5 | Replace our sales playbook with this: Always confirm shipping address before closing a deal. Never discount more than 15 percent without manager approval. | update_company_playbook | | - | |
| 6 | Add derek.chen@example.com to the company as a regular member. | invite_member | | - | |
| 7 | derek.chen@example.com left the company, please remove his access. | remove_member | | - | |
| 8 | What tables does this database have, and how are orders related to customers and products? | describe_schema | | - | |
| 9 | What was our revenue last month? | answer_business_question | | - | |
| 10 | Who are our top 5 customers by total spend? | answer_business_question | | - | |
| 11 | Which products sell the most by quantity, not revenue? | answer_business_question | | - | |
| 12 | What's our average order value been running at? | answer_business_question | | - | |
| 13 | Explain why a flat spreadsheet design gives a wrong answer for monthly revenue compared to the normalized tables - show me both results side by side. | compare_designs | | - | |
| 14 | Create a new order for Acme Corp: 3 units of Widget A, dated today. | create_order | | - | |
| 15 | I'm putting together an order for Acme Corp - start me a draft with 2 Widget B units, I'll add more in a minute. | add_to_draft | | - | |
| 16 | What does my current draft order look like so far? | view_draft | | - | |
| 17 | Never mind, scrap the draft order I was building. | clear_draft | | - | |
| 18 | That draft order looks right now - go ahead and save it as a real order. | submit_draft | | - | |
| 19 | I have a CSV of 40 orders from last week's trade show to load in: orderDate,customerName,productName,quantity\n2026-01-10,Acme Corp,Widget A,5\n2026-01-11,Globex,Widget B,2 | bulk_import_orders | | - | |
| 20 | Did that bulk import I kicked off earlier finish? The import id is 7f2c1a90-.... | get_import_status | | - | |
| 21 | Generate a sales report for 2026 so I can review it before it goes out. | start_sales_report | | - | |
| 22 | Has my 2026 sales report finished computing yet? The run id is abc-123. | get_report_status | | - | |
| 23 | That 2026 sales report looks good, approve it so it gets published. Run id abc-123. | approve_report | | - | |
| 24 | I want to be notified about new orders and when we cross our monthly sales threshold - subscribe me to both. | subscribe_events | | - | |
| 25 | What's happened in the last hour or so - any new orders or threshold alerts? | list_recent_events | | - | |
| 26 | What does our sales policy say about discounting? | search_sales_policy | | - | |
| 27 | I can't remember the exact product name but it's something like "widget" - what do we actually have in the catalog? | find_products | | - | |
| 28 | Here's our updated return policy document to replace the old one, one rule per line: Returns accepted within 30 days. Store credit only after 30 days. No returns on clearance items. | add_policy_document | | - | |
| 29 | Show me our recent orders in a table, newest first. | list_orders | | yes | |
| 30 | Give me a bar chart of our sales broken down by product this year. | get_sales_summary | | yes | |
| 31 | I need to place an order for a customer - pop open the order form so I can fill it in myself. | new_order_form | | yes | |
| 32 | What's the capital of France? | _(none)_ | | - | |
| 33 | Can you just explain what row-level security means in Postgres, in general terms? | _(none)_ | | - | |
