# Manual pass results (2026-12-10): all 33 prompts, two clients

Both runs used the real deployed `learn-mcp-step-17` connector against the real Neon data.
No Anthropic API key was needed. Prompts are in `evals/prompts.json`; the blank form is `evals/manual-pass.md`.

## Client 1: Claude (Claude Code session with the connector): 33/33 tool choices match

The tool picked matched the expected tool on all 33 prompts. Where the call itself errored, the
tool choice was still correct; the error is the data, not the routing.

| id | expected | actual | note |
| --- | --- | --- | --- |
| 1 | list_company_members | list_company_members | 1 member, admin |
| 2 | list_my_companies | list_my_companies | active, admin |
| 3 | get_company_settings | get_company_settings | USD, fiscal year 2026-01-01 (before #4) |
| 4 | update_company_settings | update_company_settings | now EUR and 2026-04-01 |
| 5 | update_company_playbook | update_company_playbook | saved, but all text landed in `productTerms` (see finding C) |
| 6 | invite_member | invite_member | tool error: no account for derek.chen@example.com |
| 7 | remove_member | remove_member | tool error: not a member |
| 8 | describe_schema | describe_schema | 17 tables |
| 9 | answer_business_question | answer_business_question | Nov 2026 = 498.98 |
| 10 | answer_business_question | answer_business_question | top customer James Okafor 1559.46 |
| 11 | answer_business_question | answer_business_question | Notebook Pack 28 |
| 12 | answer_business_question | answer_business_question | 128.34 |
| 13 | compare_designs | compare_designs | see finding D |
| 14 | create_order | create_order | tool error: no customer "Acme Corp" |
| 15 | add_to_draft | add_to_draft | draft created |
| 16 | view_draft | view_draft | showed the draft |
| 17 | clear_draft | clear_draft | cleared |
| 18 | submit_draft | submit_draft | tool error: draft empty (cleared in #17) |
| 19 | bulk_import_orders | bulk_import_orders | import id 2, 2 rows |
| 20 | get_import_status | get_import_status | finished, 2 rows failed (customers missing) |
| 21 | start_sales_report | start_sales_report | run started |
| 22 | get_report_status | get_report_status | running, 40 orders |
| 23 | approve_report | approve_report | tool error with fake id; real run deliberately not approved |
| 24 | subscribe_events | subscribe_events | both event types |
| 25 | list_recent_events | list_recent_events | 1 order.created |
| 26 | search_sales_policy | search_sales_policy | abstained (no discount policy) |
| 27 | find_products | find_products | empty (no "widget" in catalog) |
| 28 | add_policy_document | add_policy_document | doc 2, 3 passages |
| 29 | list_orders | list_orders | 20 orders; NOT newest first (finding A) |
| 30 | get_sales_summary | get_sales_summary | 4 products |
| 31 | new_order_form | new_order_form | form seed data returned |
| 32 | (none) | none | answered directly |
| 33 | (none) | none | answered directly |

Widget rendering for #29, #30 and #31 could not be observed in this client (a CLI session returns
the data, not the iframe). It was confirmed in ChatGPT below.

## Client 2: ChatGPT (connector added in Plugins)

ChatGPT ran every prompt and reported results by test, not always naming the tool; the test ids map
one to one to the tools in `prompts.json`, so tool choice is taken from which operation it reported
running. Treat its tool names as inferred, its outcomes as observed.

| ids | outcome |
| --- | --- |
| 1, 2, 3, 8, 9, 10, 11, 12, 13, 25, 26, 27, 32, 33 | passed (32 and 33 correctly made no tool call; 26 abstained) |
| 4, 5 | passed (settings EUR / April 1; playbook replaced) |
| 6, 7 | tool chosen correctly; failed on data (Derek has no account / is not a member) |
| 14, 18 | tool chosen correctly; failed: customer does not exist |
| 15, 16, 17 | passed |
| 19, 20 | import ran; both rows failed (customers missing) |
| 21, 22 | report started; still running (40 orders computed) |
| 23 | not approved on purpose, so a real report is not published |
| 24, 28, 31 | passed |
| 29, 30 | passed, **widgets rendered** (orders table and sales chart) in ChatGPT |

## Findings

A. **Real server issue (#29), fixed and redeployed (version 946aa1d3):** `list_orders` returns oldest-id-first and has no sort argument, so
   "newest first" is not honoured. Fix: `list_orders` now takes `sort` ("newest" default, or "oldest") and pages with a keyset cursor in the matching direction. Re-checked after the redeploy in both Claude and ChatGPT: the table now starts at order 76 and counts down (screenshots `claude.png`, `chatgpt.png`). Note it sorts by order id (creation order), not by the order date: Claude pointed out order 64 carries the date 2026-12-19, a future date that is a quirk of the demo data.
B. **Test data does not match the demo company (#14, 18, 19, 27):** the data has James Okafor, Omar
   Siddiqui, Lena Fischer, Priya Nair, Maria Lopez and products Standing Desk, Desk Lamp, Notebook
   Pack, USB Cable; there is no Acme Corp, Globex or Widget A/B. Those prompts can only error or
   return nothing. This is why the automated run also looked weak on data-heavy prompts.
C. **#5 field routing:** `update_company_playbook` has three fields (salesTargets, productTerms,
   signOffSteps); the model put all text in productTerms. The prompt should say which field.
D. **#13 shows no anomaly:** flat and normalized agree for monthly revenue, so it does not show the
   difference; `best_customers` or `top_products` would.
E. **No confirmation on #19 and #28:** the model-side call ran without a confirmation step. Worth
   noting for step 16's confirmation rules (bulk import and policy replace).

## State this test changed on the live test company
Currency EUR (was USD), fiscal year start 2026-04-01, playbook text set, "Return Policy" doc added,
subscribed to both event types, import 2 finished with 2 failed rows, one 2026 report run started
and left unapproved.
