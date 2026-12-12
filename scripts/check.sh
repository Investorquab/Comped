#!/usr/bin/env bash
# Runs every check before a commit: gno lint and tests, then the TypeScript
# packages when they exist. GNOROOT must point at a gno checkout (v1.8.1).
set -euo pipefail
cd "$(dirname "$0")/.."
: "${GNOROOT:?set GNOROOT to a gno v1.8.1 checkout}"
GNO="${GNO:-gno}"

for dir in $(find gno -name gnomod.toml -exec dirname {} \; | sort); do
  echo "== gno lint $dir"
  (cd "$dir" && "$GNO" lint .)
  echo "== gno test $dir"
  (cd "$dir" && "$GNO" test .)
done

for pkg in sdk relayer web; do
  if [ -f "$pkg/package.json" ]; then
    echo "== $pkg"
    (cd "$pkg" && npm run --silent check)
  fi
done
echo "all checks passed"
