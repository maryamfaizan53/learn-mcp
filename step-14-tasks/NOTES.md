# Step 14 notes — Long-Running Work with Tasks

## What this step does

Step 13's server, now also exposing `generate_sales_report` through the
MCP Tasks extension (`io.modelcontextprotocol/tasks`): `tasks/get` and
`tasks/cancel` work against the same run ID `start_sales_report`
already returns, giving any Tasks-aware client a standard way to track
and cancel the job. `start_sales_report`, `get_report_status` and
`approve_report` (step 13) are kept exactly as they were - the
fallback for clients without Tasks support, per this step's own
README note.

## A real finding that shaped this step's scope

Before writing any code, I installed and inspected the real packages,
the same discipline as every step since 4 - and found something worth
being explicit about: **there is currently no official server-side SDK
support for the Tasks extension.**

- The installed `@modelcontextprotocol/server@2.4.0` (the latest
  published version) does ship task-related wire *types*
  (`TaskSchema`, `CreateTaskResultSchema`, `GetTaskResultSchema`, ...),
  but every one of them is explicitly documented
  `@deprecated 2025-11-25 wire vocabulary with no SDK runtime; kept
  importable for interoperability only`. Confirmed directly in the
  shipped `.d.mts` file, not assumed. The SDK's own `RequestMethod`
  type deliberately excludes `tasks/get` / `tasks/result` /
  `tasks/list` / `tasks/cancel` from its typed request-handling
  surface - a clear signal these are meant to be registered as custom
  methods, not that the SDK handles them for you.
- `@modelcontextprotocol/ext-tasks@0.2.3` ("Client and protocol
  support for MCP Tasks", downloaded and inspected directly) turns out
  to ship only `dist/client/` and `dist/receiver/` - both bind to an
  SDK `Client`, i.e. this package is for building MCP **clients** that
  handle tasks, not servers that expose them. There is no
  `dist/server/`.
- The *current* wire format (confirmed from this package's own shipped
  schemas, not the deprecated v1 types) is versioned "v2", extension ID
  `io.modelcontextprotocol/tasks`. A `tools/call` requests task mode by
  declaring the extension in `_meta["io.modelcontextprotocol/clientCapabilities"]
  .extensions["io.modelcontextprotocol/tasks"]`; a task-augmented
  response is `{ resultType: "task", status, taskId, createdAt,
  lastUpdatedAt, ttlMs, statusMessage?, pollIntervalMs? }`, not a plain
  `CallToolResult`. The status enum is exactly five values: `working`,
  `input_required`, `completed`, `failed`, `cancelled`. `tasks/get` and
  `tasks/cancel` both take `{ taskId }` and return the same
  discriminated task shape, with `result` (on `completed`) or `error`
  (on `failed`) added.

Given no off-the-shelf runtime exists for either side of this (server
*or* having `registerTool` natively emit a `resultType: "task"`
response), implementing `tasks/get`/`tasks/cancel` as custom protocol
methods via `server.server.setRequestHandler` - the SDK's own
documented extension point for exactly this situation - is the honest,
spec-accurate approach available right now, rather than guessing at an
unsupported shape or silently skipping the step.

## Architecture decisions

- **`start_sales_report`'s existing `runId` doubles as the `taskId`,
  unchanged.** It already does exactly what a task-creating call
  should: returns a handle immediately, never blocks on the Workflow
  finishing. No change was needed there - `tasks/get`/`tasks/cancel`
  just give a second, standard way to reach the same run that
  `get_report_status`/`approve_report` already serve.
- **`tasks/get` and `tasks/cancel` run inside the same tenant context
  every tool call does.** They're registered on `server.server`
  (the raw `Server` `McpServer.server` wraps) inside the same
  `createServer()` call, which runs inside the `tenantStorage.run(...)`
  block in `src/index.ts`'s `fetch()` - so `getTenantContext()`
  resolves correctly for these custom methods exactly as it does for
  every tool, and the ownership check (`reportRunBelongsToOrg`, the
  same function step 13's `get_report_status`/`approve_report` already
  use and that step 13's cross-tenant test already covers) applies
  identically.
- **Every non-terminal Cloudflare Workflow status maps to `working`,
  with the real status kept in `statusMessage`.** The v2 status enum
  has no "paused" or "waiting for approval" state of its own - only
  `working`/`input_required`/`completed`/`failed`/`cancelled`. Rather
  than inventing a status the spec doesn't define, `loadDetailedTask`
  folds `queued`/`running`/`waiting`/`paused`/`waitingForPause`/
  `rollingBack`/`unknown` all into `working`, with `statusMessage` set
  to e.g. `"Report computed, waiting for approve_report."` when the
  Workflow is specifically paused on `step.waitForEvent` - honest
  detail without faking a status value that doesn't exist.
- **Deliberately not implemented: `tasks/update` and `input_required`
  for the approval step.** Per the real schema, `input_required`'s
  `inputRequests`/`inputResponses` exist specifically to relay a
  `sampling/createMessage` or `elicitation/create` request the *task
  itself* makes to the client mid-run - not an arbitrary external
  business approval. Our approval is a human business decision made
  through `approve_report`, already reachable by every client whether
  or not it supports Tasks. Modeling it as `input_required` would
  force the wrong protocol semantics onto it just to check a box.
  `tasks/list` was in the older v1 receiver surface but didn't appear
  in the v2 schema set at all - not implemented either, for the same
  reason: no evidence it's part of the current wire format.
- **Cancelling an already-finished task is a no-op, not an error**,
  the same idempotency `approve_report` already follows ("approving
  twice... has no effect"). `cancelTask` only calls
  `WorkflowInstance.terminate()` when the instance isn't already
  `errored`/`terminated`/`complete` (`terminate()`'s own documented
  restriction), then always returns the current detailed task either
  way.
- **No `TaskStatus` widget this step.** Given the scope of the real
  finding above (hand-rolling a wire protocol with no server SDK
  support, confirmed by reading the actual shipped packages) and the
  time this step took to get right, the widget from the README's step
  5 is deferred - noted here honestly rather than built against
  invented assumptions about how a client would render task state.

## Verification

- `npx tsc --noEmit` passes, including `server.server.setRequestHandler`
  accepting the hand-written Zod schemas for `tasks/get`/`tasks/cancel`
  against the SDK's own generic signature - confirms the custom-method
  extension point works exactly as documented.
- The ownership check `tasks/get`/`tasks/cancel` both rely on
  (`reportRunBelongsToOrg`) is the exact function step 13's
  `test/tenancy.test.ts` already proves cross-tenant-safe (a run ID
  from another company returns `false`) - no new DB-touching test was
  needed to cover the same boundary a second time.
- **Blocked**: this step's own Neon branch (`step-14`) couldn't be
  created - Neon's branch limit was hit again, and for the first time
  every remaining branch has a child branch depending on it (the chain
  production → step-05 → ... → step-13 is strictly linear), so there
  was no disposable branch left to delete the way steps 11-13 each
  freed one. Asked the user to upgrade the Neon plan rather than
  delete a real step's branch (and its children) outright. Local
  `.dev.vars`-dependent tests can't run until that branch exists.
  To be recorded here once resolved.
- **Not yet done**: real deployment, and testing `tasks/get`/
  `tasks/cancel` against a live Workflow run through an actual
  Tasks-aware client. To be recorded here once run.
