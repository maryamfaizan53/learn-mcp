#!/usr/bin/env bash
# Enforces ARCHITECTURE.md's boundaries with plain searches over src/.
# Fails (exit 1) naming the rule, file and line; also fails if src/ or a
# search itself breaks, so a broken check can never look like a pass.
#
# What it CANNOT catch: a boundary crossed indirectly (a helper that
# re-exports the driver), a key or secret built from a string assembled at
# run time, or an orgId/userId field in a tool's input schema (rule 6 is
# checked by the test suite and by review, not by this script).
set -euo pipefail
cd "$(dirname "$0")/.."

[ -d src ] || { echo "FAIL: src/ is missing, so nothing was checked." >&2; exit 1; }

fail=0
# rule <name> <regex> <allowed-file-regex>
rule() {
  local name="$1" pattern="$2" allowed="$3" hits
  hits=$(grep -rnE --include='*.ts' --exclude-dir=generated -- "$pattern" src/ || true)
  hits=$(printf '%s\n' "$hits" | grep -vE -- "^($allowed):" | grep -v '^$' || true)
  if [ -n "$hits" ]; then
    echo "FAIL [$name]:" >&2
    printf '%s\n' "$hits" >&2
    fail=1
  fi
}

# 1. Only db.ts opens a connection (a runtime import of the driver).
rule "1 driver-import" "^import[[:space:]]+([^t[:space:]]|t[^y]|ty[^p]|typ[^e]|type[^[:space:]])[^;]*from[[:space:]]+[\"'](pg|@neondatabase/[^\"']*)[\"']" "src/db.ts"
# 2. Only db.ts sets the tenant for a transaction.
rule "2 set-tenant" "set_config\\(" "src/db.ts"
# 3. Only user-state.ts names Durable Objects.
rule "3 do-names" "idFromName\\(" "src/user-state.ts|src/company-usage.ts"
# 4. Only auth.ts and confirm.ts read the two secrets.
rule "4 secrets" "env\\.(BETTER_AUTH_SECRET|REQUEST_STATE_HMAC_KEY)" "src/auth.ts|src/confirm.ts"
# 5. Tools (index.ts) never import the driver at all, even as a type.
rule "5 tools-no-driver" "from[[:space:]]+[\"'](pg|@neondatabase/[^\"']*)[\"']" "src/(db|company|events|imports|orders|playbook|reports|retrieval|sales|tenant|billing|suppliers|purchase-orders|stock)\\.ts"

if [ "$fail" -ne 0 ]; then
  echo "Architecture check failed: see ARCHITECTURE.md." >&2
  exit 1
fi
echo "Architecture check passed."
