#!/usr/bin/env bash
# Deploys the three Comped packages with gnokey: the library, the sponsor
# realm, the Tavern Book. Each package is simulated first and sent with the
# measured gas plus a margin. Test files are left out of the upload.
#
#   COMPED_KEY        gnokey key name of the deployer (its address is the namespace)
#   COMPED_REMOTE     RPC, e.g. https://rpc.gno.land:443
#   COMPED_CHAIN_ID   e.g. gnoland-1
#   GNOKEY_HOME       gnokey home (optional)
#   COMPED_PASSWORD_FILE  file holding the key's password (optional; else gnokey asks)
#   COMPED_ONLY       deploy only these, e.g. "sponsor tavernbook" (optional)
#   COMPED_UGNOT_PER_KGAS  gas price in ugnot per 1,000 gas (default 1, mainnet)
#   DRY_RUN=1         simulate only, broadcast nothing
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
: "${COMPED_KEY:?}" "${COMPED_REMOTE:?}" "${COMPED_CHAIN_ID:?}"
GNOKEY="${GNOKEY:-gnokey}"
home_args=(); [ -n "${GNOKEY_HOME:-}" ] && home_args=(-home "$GNOKEY_HOME")

addr="$("$GNOKEY" list "${home_args[@]}" | sed -n "s/.*\b$COMPED_KEY (local) - addr: \(g1[a-z0-9]*\).*/\1/p")"
[ -n "$addr" ] || { echo "no key named $COMPED_KEY"; exit 1; }
echo "deployer: $addr"

# the code's namespace must be the deployer's address
ns="$(sed -n 's/^module = "gno.land\/p\/\(g1[a-z0-9]*\)\/comped\/v0"/\1/p' "$here/gno/p/comped/v0/gnomod.toml")"
[ "$ns" = "$addr" ] || { echo "code namespace is $ns, deployer is $addr"; exit 1; }

declare -A dirs=([lib]="gno/p/comped/v0" [sponsor]="gno/r/sponsor" [tavernbook]="gno/r/tavernbook")
declare -A paths=([lib]="gno.land/p/$ns/comped/v0" [sponsor]="gno.land/r/$ns/comped/sponsor" [tavernbook]="gno.land/r/$ns/comped/tavernbook")
order=(${COMPED_ONLY:-lib sponsor tavernbook})

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
sign() {
  if [ -n "${COMPED_PASSWORD_FILE:-}" ]; then
    "$GNOKEY" "$@" -insecure-password-stdin <"$COMPED_PASSWORD_FILE"
  else
    "$GNOKEY" "$@"
  fi
}

for name in "${order[@]}"; do
  src="$here/${dirs[$name]}"; pkg="$tmp/$name"; mkdir -p "$pkg"
  find "$src" -maxdepth 1 -type f \( -name '*.gno' -o -name 'gnomod.toml' \) ! -name '*_test.gno' ! -name '*_filetest.gno' -exec cp {} "$pkg/" \;
  common=(maketx addpkg "${home_args[@]}" -pkgdir "$pkg" -pkgpath "${paths[$name]}"
    -max-deposit 20000000ugnot -remote "$COMPED_REMOTE" -chainid "$COMPED_CHAIN_ID" -broadcast)
  echo "== $name: ${paths[$name]} ($(cat "$pkg"/*.gno | wc -c) bytes of source)"
  out="$(sign "${common[@]}" -gas-wanted 300000000 -gas-fee 330000ugnot -simulate only "$COMPED_KEY" 2>&1)" || { echo "$out"; exit 1; }
  used="$(printf '%s\n' "$out" | sed -n 's/^GAS USED: *\([0-9]*\).*/\1/p' | head -1)"
  [ -n "$used" ] || { echo "$out"; echo "could not read GAS USED"; exit 1; }
  gas=$(( used * 12 / 10 + 100000 )); fee=$(( (gas + 999) / 1000 * ${COMPED_UGNOT_PER_KGAS:-1} * 11 / 10 + 1 ))
  echo "   simulated: gas $used; sending with gas $gas, fee ${fee}ugnot"
  printf '%s\n' "$out" | grep -E "STORAGE|DEPOSIT" || true
  [ "${DRY_RUN:-0}" = 1 ] && continue
  sign "${common[@]}" -gas-wanted "$gas" -gas-fee "${fee}ugnot" -simulate skip "$COMPED_KEY"
done
