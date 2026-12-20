# Step 15 notes: Events

(Demo branch notes. A learner writes their own version of this file.)

## What was built in prompt 4

- `order.created` is emitted whenever `create_order` succeeds.
- `sales.threshold_reached` is emitted when the month's total first reaches the company's `sales_threshold` setting.
- Both are written to the `event_outbox` table (migration `0013_event_outbox.sql`) **in the same transaction as the order**. See `recordOrderEvents` in `src/outbox.ts`.
- After the commit, `drainOutbox` in `src/index.ts` sends unpublished outbox rows to the `EVENTS` queue and marks them published.
- The queue consumer writes the `events` row. Reading is by `list_recent_events` or `subscriptions/listen`.

## Why the outbox

| Problem | How the outbox solves it |
| --- | --- |
| A slow client must not block `create_order` | The tool only does a database write and a queue send. No client is called. |
| A failed send after the commit must not lose the event | The event is already saved in the outbox. A failed send leaves `published_at` empty, and the next publish retries it. |
| A rolled-back order must not send an event | The event row is in the same transaction, so it is rolled back too. |
| The queue delivers at least once | `event_id` is made once. The `events` table has primary key `(org_id, event_id)` and ignores a second insert. |

The threshold claim (`threshold_notifications`) is also inside the order's transaction. An order that rolls back therefore cannot use up the month's only threshold event.

## Where subscriptions and threshold state live

| What | Where | Why |
| --- | --- | --- |
| Which event types a user wants, and how far they have read | The user's own `UserState` Durable Object (step 11) | Per person, small, and it needs no company-wide lookup |
| The events themselves | Neon `events`, row-level security by company | Durable, shared by the whole company, and the tenant check is the same as every other table |
| "Was this month's threshold already announced?" | Neon `threshold_notifications`, claimed inside the order's transaction | It must commit or roll back together with the order. A Durable Object cannot join a database transaction |

**The trade-off (per user vs one Durable Object per company):**

- **Per user (chosen).** Simple. Each user's choices and read position are separate, and a Durable Object name comes from the verified company and user ids. The weak point: a company-wide event like `sales.threshold_reached` must reach every subscribed user. Here it does, without a fan-out job, because the event is stored once per company and every user reads it with their own cursor.
- **One Durable Object per company.** One place to fan out and to count subscribers. The weak point: it holds every member's subscriptions and becomes a busy shared object for a big company.
- The same events log makes both work. If a push mode is added later, a per-company object can be added then without changing the stored events.

## Tenant safety

- The envelope (`orgId`, `userId`, `role`, `requestId`) is stored with each outbox row and carried on every queue message.
- `drainOutbox`, the consumer and both readers run under `forTenant`, so row-level security decides what is visible. A reader only ever sees their own company's events.
- No tool takes a company or user id as input.

## Webhooks

Not built. No client available to test with can receive one, and the README says to check each URL if you deliver by webhook. If one is added later: https only, no private or local address (check the address after DNS lookup too), and do not follow redirects.

## Known limits

- **No company-wide sweeper.** Retrying a failed send needs that company's tenant context. So failed sends are retried the next time that company calls `create_order` or `subscriptions/listen`. `list_recent_events` is kept read-only and does not retry.
- **Only `create_order` emits.** Orders made by `submit_draft` and `bulk_import_orders` do not emit events yet.
- **Not tested against a real database in this sandbox.** The outbox logic is tested with a fake client. The rollback guarantee relies on `forTenant` rolling back on error, and has not been proven with a live Neon test yet.

## Run it

```bash
npm run migrate      # applies 0013_event_outbox.sql to every tenant database
npm test
```
