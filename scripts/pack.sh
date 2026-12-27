#!/usr/bin/env bash
# Build and pack plugin/ and panel/ into <outdir>/<id>-<version>.tgz. Used by the checks and release workflows.
# Usage: scripts/pack.sh <outdir>   (run `npm ci` in plugin/ and panel/ first)
set -euo pipefail
[ $# -eq 1 ] || { echo "usage: scripts/pack.sh <outdir>" >&2; exit 2; }
mkdir -p "$1"
out=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."

for dir in plugin panel; do
  id=$(node -p "require('./$dir/openclaw.plugin.json').id")
  ver=$(node -p "require('./$dir/package.json').version")
  # The panel shows its version tag from src/build-info.js; stamp the real version before building.
  [ ! -f "$dir/stamp.mjs" ] || ( cd "$dir" && node stamp.mjs )
  ok=""
  # The CLI comes from the package's own devDependencies (npx resolves it from node_modules).
  # A first pack after build sometimes reports a stale Control UI build; rebuild and retry.
  for attempt in 1 2 3; do
    ( cd "$dir" && npx --no-install openclaw plugins build --root . )
    if ( cd "$dir" && npx --no-install openclaw plugins pack --root . --out "$out/$id-$ver.tgz" --json ); then ok=1; break; fi
    rm -f "$out/$id-$ver.tgz"
  done
  [ -n "$ok" ] || { echo "pack failed for $id" >&2; exit 1; }
done
