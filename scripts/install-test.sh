#!/usr/bin/env bash
# Install the packed plugins the way a user would, in an empty OpenClaw home, and check that both load.
# Usage: scripts/install-test.sh <dir with the .tgz files>
#
# The CLI hands installs to a Gateway when it finds one. A throwaway home, a port nothing listens on and a
# cleared environment keep this test away from any real OpenClaw on the machine.
set -euo pipefail
[ $# -eq 1 ] || { echo "usage: scripts/install-test.sh <dir>" >&2; exit 2; }
dist=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
root=$PWD
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/home" "$tmp/work"
port=$(node -e 'const s=require("net").createServer().listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close()})')

# Run from an empty folder so nothing resolves from this checkout.
oc() {
  ( cd "$tmp/work" && env -i PATH="$PATH" HOME="$tmp/home" OPENCLAW_HOME="$tmp/home" OPENCLAW_GATEWAY_PORT="$port" \
      HANDOFFS_DB="$tmp/home/handoffs.db" "$root/plugin/node_modules/.bin/openclaw" "$@" )
}

for dir in plugin panel; do
  id=$(node -p "require('./$dir/openclaw.plugin.json').id")
  ver=$(node -p "require('./$dir/package.json').version")
  echo "== $id $ver"
  oc plugins install "npm-pack:$dist/$id-$ver.tgz" --force --accept-capabilities
  oc plugins inspect "$id" --runtime --json > "$tmp/$id.json"
  node scripts/check-installed.mjs "$dir" "$tmp/$id.json"
done
