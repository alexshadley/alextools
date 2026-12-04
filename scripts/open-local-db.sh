#!/bin/zsh
# Open this workspace's local Wrangler D1 database (alextools-fetch) in TablePlus.
set -euo pipefail

cd "${CONDUCTOR_WORKSPACE_PATH:-$(dirname "$0")/..}"
dir=.wrangler/state/v3/d1/miniflare-D1DatabaseObject

find_db() {
  ls -t "$dir"/*.sqlite 2>/dev/null | grep -v '/metadata\.sqlite$' | head -n 1
}

db=$(find_db || true)
if [[ -z "$db" ]]; then
  echo "No local D1 database yet; applying migrations to create it..."
  pnpm db:migrate:local
  db=$(find_db || true)
fi

if [[ -z "$db" ]]; then
  echo "Could not find a local D1 database in $dir" >&2
  exit 1
fi

db=$(realpath "$db")
echo "Opening $db"
open -a TablePlus "$db"
