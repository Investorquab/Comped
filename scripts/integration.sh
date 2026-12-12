#!/usr/bin/env bash
# Runs the integration test on an in-memory gno.land node. GNOROOT must be a
# gno v1.8.1 checkout. The repo's packages are linked into its examples tree
# and the test file into its gnoclient package; both are removed afterwards.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
: "${GNOROOT:?set GNOROOT to a gno v1.8.1 checkout}"
ns="g1lgewvk845mr04qdegs72k28qksfwhefka4k26c"
ex="$GNOROOT/examples/gno.land"
dst="$GNOROOT/gno.land/pkg/gnoclient/zz_comped_integration_test.go"
cleanup() { rm -f "$dst"; rm -rf "$ex/p/$ns" "$ex/r/$ns"; }
trap cleanup EXIT
mkdir -p "$ex/p/$ns/comped" "$ex/r/$ns/comped"
ln -s "$here/gno/p/comped/v0" "$ex/p/$ns/comped/v0"
ln -s "$here/gno/r/sponsor" "$ex/r/$ns/comped/sponsor"
ln -s "$here/gno/r/tavernbook" "$ex/r/$ns/comped/tavernbook"
cp "$here/test/integration/comped_integration_test.go" "$dst"
cd "$GNOROOT/gno.land/pkg/gnoclient"
# COMPED_TEST=TestCompedRelayerE2E runs the relayer and SDK against the node
# (build them first: npm run build in relayer/ and sdk/).
COMPED_REPO="$here" COMPED_EVIDENCE="${COMPED_EVIDENCE:-}" \
  go test -run "${COMPED_TEST:-TestCompedIntegration}" -count=1 -v . 2>&1 \
  | grep -v "^go: downloading" | grep -E "integration_test|PASS|FAIL|^ok|Error|panic|expected|actual" || true
