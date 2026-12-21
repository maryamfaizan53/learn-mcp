# Try the events: deploy, trigger, confirm

Run these on your own machine, inside `step-15-events/`. Each block is one command.

## 1. Create this step's own resources (once)

```powershell
npx wrangler login
```

```powershell
npx wrangler kv namespace create learn-mcp-step-15-settings
```

Paste the printed id over `REPLACE_WITH_NEW_KV_ID_STEP_15` in `wrangler.jsonc`.

```powershell
npx wrangler queues create learn-mcp-step-15-order-imports
npx wrangler queues create learn-mcp-step-15-order-imports-dlq
npx wrangler queues create learn-mcp-step-15-events
npx wrangler queues create learn-mcp-step-15-events-dlq
```

Create a Neon branch `step-15` from `step-14`, then two Hyperdrive configs (query caching off). Use the least-privilege `learn_mcp_connector` connection strings, not the owner's:

```powershell
npx wrangler hyperdrive create learn-mcp-step-15 --connection-string="<shared branch, connector role>" --caching-disabled
npx wrangler hyperdrive create learn-mcp-step-15-enterprise --connection-string="<enterprise_acme database, connector role>" --caching-disabled
```

Paste the two ids over the `REPLACE_WITH_NEW_HYPERDRIVE_...` placeholders. Put the owner connection string for the `step-15` branch in `.dev.vars` as `DATABASE_URL` (and `TENANT_DATABASE_URLS`).

## 2. Migrate, set the secret, deploy

```powershell
npm run migrate
```

This applies `0012_events.sql` and `0013_event_outbox.sql` to every tenant database.

```powershell
npx wrangler secret put BETTER_AUTH_SECRET
```

Use the same value as your earlier steps (they share the step-04 D1 database).

```powershell
npm run deploy
```

Your server: `https://learn-mcp-step-15.<your-subdomain>.workers.dev/mcp`. Add it as a custom connector in Claude (and ChatGPT), then sign in.

## 3. Trigger each event and confirm it arrived

You need the exact name of a customer and a product. This server has no "list customers" tool, so get them like this:

- Products: ask *"Find products for sale."* (this uses `find_products`).
- Customers: ask *"Show my 10 most recent orders."* (`list_orders` shows the customer names).

### `order.created`

1. Ask Claude: *"Create an order for customer `<name>` with 1 of `<product>`."*
2. Wait about 5 seconds (the queue batches).
3. Ask Claude: *"List my recent events."*
4. **Expect:** an `order.created` event with the order id, and a suggested next step `list_orders` (a table widget).

Orders placed through the order form (`submit_draft`) do not emit events yet. Use `create_order`.

### `sales.threshold_reached`

1. As an admin, ask Claude: *"Set my sales threshold to 1."* (This calls `update_company_settings`.)
2. Create another order, as above.
3. Ask: *"List my recent events."*
4. **Expect:** `order.created` and one `sales.threshold_reached` for this month, with a suggested next step `start_sales_report` and "ask the user first". Claude should ask before starting it.
5. Create a third order. **Expect:** a new `order.created` only. The threshold event fires once per month.

### Confirm in the database (outside Claude)

```powershell
npm run query "select type, payload, created_at from events order by created_at desc limit 6"
```

```powershell
npm run query "select type, published_at from event_outbox order by created_at desc limit 6"
```

- Every outbox row should have a `published_at`. A row with none means the queue send failed and is waiting for the next retry (any `create_order` or `subscriptions/listen` for that company).
- `select event_id, count(*) from events group by event_id having count(*) > 1` must return no rows (no duplicates).

### Confirm company isolation

Sign in as a user in a different company and ask: *"List my recent events."* **Expect:** none of the first company's events.

### Watch it live

```powershell
npx wrangler tail learn-mcp-step-15
```

Look for `outbox publish failed` (a send problem; it will retry) or `event message failed, retrying` (the consumer).

## 4. Run the tests

```powershell
npm test
```

Tests that need the database (`tenancy.test.ts`: the outbox rollback test, the duplicate-delivery test, and the "company B never receives company A's events" test) need `DATABASE_URL` and the Hyperdrive local connection strings in `.dev.vars`.
