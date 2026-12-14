#!/usr/bin/env bash
# Builds and installs Comped on a Linux server: the relayer as a systemd
# service on 127.0.0.1:8787, and the web app as static files. It does not
# touch the web server's config: see HANDOVER.md for the site block.
#
#   sudo COMPED_NETWORK=testnet COMPED_DOMAIN=comped.185.7.81.139.sslip.io ./deploy/vps/setup.sh
#
# Safe to run again: it rebuilds, keeps /etc/comped/relayer.env and the
# operator key in it, and restarts the service.
set -euo pipefail
repo="$(cd "$(dirname "$0")/../.." && pwd)"
: "${COMPED_DOMAIN:?set COMPED_DOMAIN, e.g. comped.185.7.81.139.sslip.io}"
net="${COMPED_NETWORK:-testnet}"
ns="g1lgewvk845mr04qdegs72k28qksfwhefka4k26c"
case "$net" in
  testnet) rpc="https://rpc.onyx.testnets.gno.land:443"; chain="onyx-1"; gnoweb="https://onyx.testnets.gno.land"; txurl="" ;;
  mainnet) rpc="https://rpc.gno.land:443"; chain="gnoland-1"; gnoweb="https://gno.land"; txurl="https://gnoscan.io/transactions/details?txhash=" ;;
  *) echo "COMPED_NETWORK must be testnet or mainnet"; exit 2 ;;
esac
sponsor="gno.land/r/$ns/comped/sponsor"
book="gno.land/r/$ns/comped/tavernbook"
webroot="${COMPED_WEBROOT:-/var/www/comped}"

need() { command -v "$1" >/dev/null || { echo "missing: $1"; exit 1; }; }
need node; need npm; need curl
major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 20 ] || { echo "Node 20 or newer is needed (found $(node -v))"; exit 1; }

echo "== build sdk, relayer, web"
(cd "$repo/sdk" && npm ci --no-audit --no-fund && npm run build)
(cd "$repo/relayer" && npm ci --no-audit --no-fund && npm run build)
cat > "$repo/web/.env.production.local" <<ENV
VITE_RPC_URL=$rpc
VITE_NETWORK=$chain
VITE_RELAYER_URL=https://$COMPED_DOMAIN/relay
VITE_SPONSOR_PATH=$sponsor
VITE_BOOK_PATH=$book
VITE_GNOWEB=$gnoweb
VITE_TX_URL=$txurl
ENV
(cd "$repo/web" && npm ci --no-audit --no-fund && npx vite build --logLevel warn)

echo "== service user and config"
id comped >/dev/null 2>&1 || useradd --system --home /nonexistent --shell /usr/sbin/nologin comped
install -d -m 750 -o root -g comped /etc/comped
envf=/etc/comped/relayer.env
if [ ! -f "$envf" ]; then
  cat > "$envf" <<ENV
COMPED_RPC_URL=$rpc
COMPED_SPONSOR_PATH=$sponsor
COMPED_ALLOW_ORIGIN=https://$COMPED_DOMAIN
COMPED_PER_MINUTE=20
COMPED_TRUST_PROXY=1
HOST=127.0.0.1
PORT=8787
ENV
fi
chmod 640 "$envf"; chown root:comped "$envf"
echo "== operator key (only the address is printed)"
op="$(cd "$repo/relayer" && node scripts/new-operator-key.mjs "$envf" | tail -1)"
chmod 640 "$envf"; chown root:comped "$envf"
echo "operator: $op"

echo "== install"
install -d /opt/comped
rm -rf /opt/comped/relayer.new && cp -a "$repo/relayer" /opt/comped/relayer.new && rm -f /opt/comped/relayer.new/.env
rm -rf /opt/comped/relayer && mv /opt/comped/relayer.new /opt/comped/relayer
chown -R root:root /opt/comped
install -d "$webroot"
find "$webroot" -mindepth 1 -delete && cp -a "$repo/web/dist/." "$webroot/"
install -m 644 "$repo/deploy/vps/comped-relayer.service" /etc/systemd/system/comped-relayer.service
systemctl daemon-reload
systemctl enable comped-relayer >/dev/null
systemctl restart comped-relayer || true
sleep 3
if curl -fsS http://127.0.0.1:8787/v1/health >/dev/null; then
  echo "relayer: running"
else
  echo "relayer: not running yet. If the log says this key is not the sponsor realm's operator,"
  echo "send $op to the developer so the owner can call SetOperator, then: systemctl restart comped-relayer"
  journalctl -u comped-relayer -n 5 --no-pager | sed -E 's/(MNEMONIC=)[^ ]+/\1[hidden]/' || true
fi
echo "web files: $webroot"
echo "done. Next: add the site block from deploy/vps/ (Caddyfile or nginx), see HANDOVER.md."
