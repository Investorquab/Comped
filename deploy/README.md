# Deploying Comped

Two parts deploy separately: the Gno packages go on chain with `scripts/deploy.sh`, and the relayer and web app go on one Linux server with `deploy/vps/setup.sh`.

## What you need

- A gnokey key whose address matches the namespace in the `gnomod.toml` files, with GNOT on the target chain: about 12.4 GNOT for the storage deposit of all three packages at mainnet prices, plus fees.
- For the server: Linux with systemd, Node 20 or newer on the system path, Caddy or nginx already serving HTTPS, and a name pointing at the server.

## 1. The packages

```bash
COMPED_KEY=mykey COMPED_REMOTE=https://rpc.gno.land:443 COMPED_CHAIN_ID=gnoland-1 ./scripts/deploy.sh
```

The script checks that the code's namespace is the key's address, leaves test files out, simulates each package and sends it with the measured gas plus a margin. `DRY_RUN=1` simulates only. The other settings are in its header.

On gnoland-1 and onyx-1 code submission is "inert": each package waits until a package approver enables it. Check with:

```bash
gnokey query vm/qpkgmeta_json -data "gno.land/r/<your address>/comped/sponsor" -remote https://rpc.gno.land:443
```

The storage deposit is taken from the deployer when the package is enabled, so keep it funded until then. The realm's owner is the deployer, not the approver.

Once the sponsor realm is live, the owner funds it with a direct `Fund` call and names the relayer's address with `SetOperator` (commands in the main README).

## 2. The relayer and the web app

```bash
sudo COMPED_NETWORK=mainnet COMPED_DOMAIN=your.domain ./deploy/vps/setup.sh
```

It builds the SDK, relayer and web app from this checkout, then:

| What | Where |
| --- | --- |
| Relayer | `/opt/comped/relayer`, owned by root, run by systemd as the system user `comped` (no shell, no home) |
| Relayer settings and operator key | `/etc/comped/relayer.env`, mode 640, root and `comped` only |
| Service | `comped-relayer.service`: listens on 127.0.0.1:8787 only, read-only system, no new privileges |
| Web app | static files in `/var/www/comped` |

The script generates the operator key the first time and prints only its address; it keeps the key on later runs. Then add the site block from `deploy/vps/Caddyfile.snippet` or `deploy/vps/nginx.conf.snippet`, validate the web server's config and reload it. Step by step, with checks: `deploy/vps/HANDOVER.md`.

## Updates

```bash
git pull && sudo COMPED_NETWORK=mainnet COMPED_DOMAIN=your.domain ./deploy/vps/setup.sh
```

It rebuilds, replaces the installed files and restarts the service. There is no automatic rollback: if `/v1/health` fails after an update, check out the previous commit and run the script again.

## Day to day

- Health: `curl -s http://127.0.0.1:8787/v1/health` and `journalctl -u comped-relayer -n 50`.
- The operator pays the fee of each co-signed call (repaid by the realm), opens accounts for new users and pays the ledger's storage, about 1.17 GNOT per new address. Watch its balance and keep it small; top it up from the owner.
- The ledger page in gnoweb and `Stats()` show spend, refusals by rule and the breaker.
- If the breaker trips, coverage stops until the owner looks and calls `ResetBreaker`.

## Backups and restore

The relayer keeps no data: the ledger is on chain. The only thing to keep is the operator key, and you do not need to: if it is lost, run the setup on a new server, which makes a new key, and have the owner call `SetOperator` with the new address.

Back up the owner's key yourself, off the server. It is the only key that can withdraw the budget or change the rules.

## If a key leaks

- **Operator key:** the owner calls `Pause` (the operator can too), then `SetOperator` with a new address, and `Unpause` once the relayer runs with the new key. A leaked operator key can spend only within the rules until then.
- **Owner key:** `Withdraw` the budget to the owner at once, then `TransferOwnership` to a new key and `AcceptOwnership` from it.

## Firewall

Only the web server's ports (80 and 443) need to be open. The relayer listens on localhost and is reached through the web server's `/relay/` route.
