# Architecture: the server's boundaries

Coding agents write most of this server's code, so these rules, not a line-by-line read,
are what keep it safe. `scripts/check-architecture.sh` enforces them and CI runs it. Never
change a rule and the code it governs in the same commit.

| # | Rule | Only these files may do it |
| --- | --- | --- |
| 1 | Open a database connection (runtime import of the `pg` driver) | `src/db.ts` |
| 2 | Set the company for a transaction (`set_config('app.tenant_id', ...)`) | `src/db.ts` |
| 3 | Name a Durable Object (`idFromName`), from the verified company and user | `src/user-state.ts`, `src/company-usage.ts` |
| 4 | Read `BETTER_AUTH_SECRET` or `REQUEST_STATE_HMAC_KEY` from `env` | `src/auth.ts`, `src/confirm.ts` |
| 5 | Import the driver at all (even as a type) | the data modules, never `src/index.ts` (the tools) |
| 6 | Take a company or user ID as tool input | nobody (checked by tests and review, not by the script) |

KV keys use `tenantKey(ctx, ...)` from `src/tenant.ts`. The company always comes from the verified
token (step 7's tenant module), never from tool input.

## What the check cannot catch

A boundary crossed indirectly (a helper that re-exports the driver), keys built from strings
assembled at run time, and rule 6.

## Changing a rule

Propose the change in its own commit, explain why in `NOTES.md`, and only then change the code.
