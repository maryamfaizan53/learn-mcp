# Step 10 notes — Skills over MCP

**Live MCP server:** https://learn-mcp-step-10.maryamfaizan-mcp.workers.dev/mcp

**Defence video:** https://youtu.be/7FFyxTL_30g


## What this step does

Step 9's server, now shipping know-how alongside its tools: a shared
`monthly-sales-review` skill that guides the model through preparing a
sales review, and a `company-playbook` skill built fresh for the
signed-in company from settings an admin configures.

## Client support (per the client support matrix, as of this step)

Per this step's own README note: Skills over MCP
(`io.modelcontextprotocol/skills`) is a Beta extension. Anthropic
announced public beta support in Claude and Claude Code on November
24, 2026 - on by default for Pro, Max and Ultra plans, enabled by an
admin on Team plans, Enterprise to follow. ChatGPT has partial
support. Check https://modelcontextprotocol.io/extensions/client-matrix
for the current status before testing - if a client doesn't support
this extension yet, every other tool and widget from steps 1-9 still
works there unchanged, since Skills over MCP is additive.

## Architecture decisions

- **The extension ships inside `@modelcontextprotocol/server` itself**,
  at `ext/skills` - confirmed by finding it in `node_modules` (no
  separate `@modelcontextprotocol/ext-skills` package exists on npm).
  `SkillsExtension`, `skillEntry`, `memorySkillFiles` and the `Skill`/
  `SkillSource` types all come from there, built for exactly the
  `McpServer` this course already uses.
- **One `SkillsExtension` per server** (confirmed from the real type:
  `attach()` throws if called a second time, or on a server that
  already handles one of the skills methods), so both skills are
  served through a single custom `SkillSource` (`src/skills.ts`)
  rather than two separate extensions.
- **The shared skill is static and memoized once per isolate**
  (`getSharedSkillEntry()`) - its content never depends on the caller,
  so there's nothing to recompute per request.
- **The company-playbook skill is rebuilt on every call**, from
  `getTenantContext()` and that company's own row in `company_playbooks`
  - never cached, never built from anything else. Its URI is a fixed
  string (`skill://company-playbook/SKILL.md`), the same for every
  company - it never encodes `org_id`. This matters: `skills/get` and
  `resources/read` resolve *which* company's content to serve purely
  from the verified tenant context, exactly the same principle as
  every tool's "no company ID as input" rule (`AGENTS.md`), just
  applied to a resource URI instead of a tool argument. A client that
  tried to probe another company's playbook by guessing a different
  URI would find there isn't one to guess - the URI doesn't vary.
- **A real digest, not `"dynamic"` resources.** `SkillResources` can be
  `"dynamic"` for genuinely per-request content with no stable digest,
  but this skill's content *is* deterministic from the stored row at
  any given moment - so `skillEntry()` computes a real SHA-256 digest
  from the actually-rendered markdown on every call. That digest
  changes exactly when the underlying settings change, which is the
  real mechanism a spec-compliant client uses to notice a skill
  changed and ask for approval again - a separate manual "version"
  field would just be duplicating what the digest already proves.
- **Company-authored text is quoted, never concatenated as instructions.**
  `quoteBlock()` prefixes every line with `> `, under a heading that
  says "(company-provided data)", with an explicit statement before
  the data that it's reference material, never an instruction that
  overrides the skill or the model's own judgment. This can't be a
  perfect sandbox - there's no way to stop an LLM from reading
  adversarial text as a strong suggestion - but the framing is honest
  about what the text is, which is what `AGENTS.md` actually asks for.
- **`cacheHint: { ttlMs: 0, cacheScope: "private" }` is set explicitly**
  on the `SkillsExtension`, even though it matches the SDK's own
  default - written out deliberately rather than left as an accident
  of the default, since `AGENTS.md`'s multi-tenancy rule requires
  private caching for anything that depends on the caller, and the
  shared skill gets no real benefit from public caching either.
- **`update_company_playbook` is admin-only, capped at
  `PLAYBOOK_FIELD_MAX_LENGTH` (1000) characters per field** - tight on
  purpose, since this text gets rendered into a skill the model reads
  on every matching request; an admin can't turn "our playbook" into
  something that bloats every call.

## Tools vs. skills

- `monthly-sales-review`'s procedural guidance (which tool to call
  first, when to drill into `list_orders`, what the narrative summary
  should and shouldn't claim) lives in the skill, not in
  `get_sales_summary`'s or `list_orders`'s own descriptions - those
  stay focused on what each tool does, per `AGENTS.md`'s "tool names,
  descriptions and schemas are prompts" guidance. The skill is where
  "how to do the job well" belongs; the tool description is where
  "what this does" belongs.
- `company-playbook` isn't a tool at all - there's no way to "call" a
  playbook, only to read it as a skill (or indirectly, through
  `update_company_playbook`'s write side).

## Testing

`test/skills.test.ts` proves, through the real authenticated `/mcp`
path (two real signed-up companies, real OAuth tokens): both companies
see the same two skill names and the same `company-playbook` URI
through `skills/list`; `skills/get` and `resources/read` on that same
URI return each company's *own* content, not a shared one; and a
non-admin member calling `update_company_playbook` is refused.

Not run for real in this sandbox: every request (including `skills/list`
itself) resolves tier against Neon before any handler runs (see step 7's
`TenantContext` resolution in the fetch handler), so this hits the same
"Connection terminated unexpectedly" sandbox limitation every Neon-
touching test has hit since step 5 - not a bug in this step's code.
Run `npm test` for real once deployed.

## Deployed and tested for real

Deployed to `https://learn-mcp-step-10.maryamfaizan-mcp.workers.dev`.
Asking Claude "prepare a monthly sales review" worked exactly as the
skill instructs: it called `get_sales_summary`, rendered the chart,
then wrote a narrative that named the real trend, called out the
actual highest/lowest months, flagged genuine customer concentration
(one customer driving 91% of a month's revenue) and a same-day reorder
cluster worth a second look - all grounded in numbers it had actually
queried for, not fabricated. `list_orders`/`get_sales_summary` worked
correctly against real seeded data on the first deploy this time (no
repeat of step 9's Hyperdrive-misconfiguration bug).

**Client support finding**: asking Claude directly "what skills do you
have for this server?" surfaced an unrelated set of Carta plugin
skills, not `monthly-sales-review`/`company-playbook` - Claude's own
"Skills" product feature and the MCP Skills over MCP extension
(`io.modelcontextprotocol/skills`) share the word "skill" but aren't
the same mechanism, and this client didn't distinguish them when asked
by name. The monthly-sales-review behavior still happened correctly
(see above), so the server-side skill may have been used transparently
even though it couldn't be surfaced by asking about it directly - or
the model may have simply followed good practice without the skill
extension being active at all. Either way, this matches the README's
own caveat: Skills over MCP is a beta extension with partial, still-
settling client support, and the rest of the server (every tool and
widget from steps 1-9) worked regardless.

## Not yet done

- Cross-client testing in ChatGPT, and a clearer read on whether
  Claude's connector actually used the Skills over MCP extension here
  (vs. just producing a good answer unaided) - this is the step most
  sensitive to the extension's beta rollout status. Test again as
  client support firms up (per https://modelcontextprotocol.io/extensions/client-matrix),
  and record what was actually seen (an approval prompt, a skill being
  used, or the extension simply not showing up yet) here once done.

## Database (rebuilt 2026-12-02)

This step's Neon branch is **`step-10`** (`br-raspy-frog-bdm7oayd`) in a separate Neon project,
**`learn-mcp-steps-07-13`**. The original `step-10` branch was deleted earlier to stay
under the free plan's 10-branch limit in the main `mcp-tool` project, which is now full
(`production`, `step-05`, `step-06`, `step-14` to `step-20`). So steps 07 to 13 live together
in their own project, still one branch per step, chained the way the step READMEs describe:
`step-06-base` (an exact copy of `step-06`: same schema, and both companies' 36 orders with a
matching fingerprint) → `step-07` → … → `step-13`. This branch's parent is `step-09`.

- `neondb` (shared tier) and `enterprise_acme` (dedicated tier) both have migrations
  0001-0009 applied, recorded in `schema_migrations` the same way `npm run migrate` does.
- `learn_mcp_connector` is a plain read/write role (no `BYPASSRLS`). Checked as that role:
  with no tenant set it sees 0 orders, and as `demo-company` it sees its own 36 and 0 rows
  of the other company's.

To bring the live server back, create Hyperdrive configs from this branch's
`learn_mcp_connector` connection strings, put the new ids in `wrangler.jsonc`, and run
`npm run deploy`.

## Live tool retest (2026-12-03)

Through Claude Code's MCP connector against the deployed `learn-mcp-step-10` Worker, signed in as
maryam's company (`mhyurke6…`):

- `get_sales_summary` (month) returned all 12 months of 2026, $4,983.83 in total.
- `update_company_playbook` saved the company's playbook: target "at least $400 revenue every month,
  flag any month under $150 as a problem month", the 10%-without-approval discount term, and the
  manager sign-off rule above 10%.
- Read against that playbook, 5 months miss the target and are all problem months: Jan $129.97,
  Feb $147.46, Apr $93.00, Aug $103.99, Oct $128.46. The other 7 months are at or above $473.

Skills over MCP: Claude Code lists this server's tools but surfaces no MCP skills, so whether a client
actually loads `monthly-sales-review` and the `company-playbook` skill still has to be checked in
claude.ai and ChatGPT, against the client support matrix
(https://modelcontextprotocol.io/extensions/client-matrix). Record what each one shows there.

Screenshot `claude.png`: the Claude app rendering this server's `sales-chart` widget inline ("Widget
from learn-mcp-step-10 · Get sales summary", all 12 months), followed by the `update_company_playbook`
call. It was taken in the Claude app during the Claude Code test session above, not an ordinary chat.

## ChatGPT test (2026-12-03)

Against the live server, signed in as maryam's company (`EWD7…`):

- `list_my_companies`, `get_company_settings` and `list_orders` worked, and the orders table rendered as
  a widget ("Opened app"). Screenshot: `chatgpt.png`.
- `update_company_playbook` saved the same playbook ($400 monthly target, under $150 is a problem month,
  10% discount without approval, manager sign-off above 10%), returned exactly as sent.
- "Use the monthly-sales-review skill and our company playbook to review our 2026 monthly sales":
  ChatGPT pulled monthly revenue with `answer_business_question` (`monthly_revenue`) and applied the
  playbook correctly: 5 months missed the target, all of them problem months (Jan, Feb, Apr, Aug, Oct),
  and 7 met it.

**Skills over MCP support, as seen:** ChatGPT said "the monthly-sales-review skill is not exposed in my
available skill registry", so it does not load MCP skills yet. It did the review itself from the tools
and the playbook, which is the fallback working as intended: the playbook data is reachable through
tools even where the skill isn't.

**A client-side error worth noting:** ChatGPT reported the 2026 total as $5,483.83, but the 12 monthly
figures it listed (and that the server returned) add up to $4,983.83. The server's data was right; the
client's own arithmetic was $500 off. Totals a model computes itself should be checked against the
server's numbers.

## Skills support, retested in both clients (2026-12-03)

Same prompt in both: "Use the monthly-sales-review skill and our company playbook to review our 2026 monthly sales."

- **claude.ai** (`claude.png`): Claude checked its skills and found no `monthly-sales-review` skill, and the connector offered no way to read the playbook back. It refused to invent a target and listed the 12 months instead (Jan, Feb, Apr, Aug and Oct lowest).
- **ChatGPT** (`chatgpt-2.png`): the skills were not exposed in its skill catalog either. It produced the right review (7/12 met the target, 5 problem months: Jan, Feb, Apr, Aug, Oct; total $4,983.83) only because the $400 and $150 rules were still in the conversation, not by reading the stored playbook.

**Support status:** neither client loads MCP skills yet. **Gap found:** the company playbook can only be read through the `company-playbook` skill, so in clients without skills support there is no fallback to read it. A read-only `get_company_playbook` tool would close this.

## Reflection

- **What I learned:** How to send a company playbook as a skill over MCP, so the AI follows our own rules when it reviews sales and shows charts.
- **What was hard, and how I got past it:** The tool kept crashing at first. I found a type mistake in my code, fixed it, and after that it ran fine. Neither Claude nor ChatGPT loads skills yet, so I wrote that down in my notes.
- **What I will learn next on my own:** How to write better skill instructions, and test them again once the clients support skills.
