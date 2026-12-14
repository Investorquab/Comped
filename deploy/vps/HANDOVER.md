# Comped on the VPS: handover

For the Claude Code session that runs on the developer's server (185.7.81.139).
The developer has approved hosting the Comped relayer and web app on this
server. Anything beyond the steps below, or anything that touches what is
already running here (Foul Brew), needs the developer's yes first.

## What goes on the server

- **Relayer**: a small Node service on 127.0.0.1:8787, run by systemd as the
  user `comped`. It holds one key, the sponsor realm's operator key, which
  pays the gas of covered calls. It only listens on localhost.
- **Web app**: static files in /var/www/comped.
- **Site block**: the web server (Caddy or nginx, whichever already serves
  Foul Brew) serves https://comped.185.7.81.139.sslip.io and proxies
  `/relay/*` to the relayer.

Network: testnet (onyx-1) for now. Mainnet comes later, only when the
developer says so.

## Rules

- Never print, copy, log, commit or send the operator mnemonic. It lives
  only in /etc/comped/relayer.env (mode 640, root:comped). Do not `cat` that
  file; to check it, use `grep -c COMPED_OPERATOR_MNEMONIC /etc/comped/relayer.env`.
- Report back only: the operator address, the URL, and pass/fail of each step.
- Validate the web server config before every reload. If validation fails,
  revert your change and stop.
- Do not change Foul Brew's site block, ports, firewall or services.
- Ask the developer before installing system packages.

## Steps

### 1. Check what is there

```bash
node -v; npm -v; curl --version | head -1
systemctl is-active caddy nginx 2>/dev/null
ss -ltnp | grep -E ':(80|443|8787)\b'
```

Node 20 or newer must be on the system PATH (for example /usr/bin/node), not
only under /root/.nvm, because the service runs as `comped`. If it is missing
or older, ask the developer, then install Node 22 from NodeSource or the
distro. If port 8787 is taken, stop and report it.

### 2. Unpack and run the setup

The bundle is a copy of https://github.com/Investorquab/Comped (public). Either
unzip it or clone the repo:

```bash
mkdir -p /opt/src && cd /opt/src
git clone https://github.com/Investorquab/Comped.git comped   # or: unzip comped-vps.zip -d comped
cd comped
sudo COMPED_NETWORK=testnet COMPED_DOMAIN=comped.185.7.81.139.sslip.io ./deploy/vps/setup.sh
```

The script builds the SDK, relayer and web app, creates the `comped` user,
writes /etc/comped/relayer.env, generates the operator key (it prints only
the address), installs the files and the systemd unit, and starts the
service. Running it again keeps the existing key.

The relayer is expected **not** to start yet: the sponsor realm is not on
testnet yet, and the key is not its operator yet. That is fine. Note the line
`operator: g1...`.

### 3. Add the site block

If Caddy serves Foul Brew: append `deploy/vps/Caddyfile.snippet` to the
Caddyfile, then

```bash
caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy
```

If nginx: copy `deploy/vps/nginx.conf.snippet` to
/etc/nginx/sites-available/comped, link it into sites-enabled, then

```bash
nginx -t && systemctl reload nginx
```

and get a certificate for the name, for example
`certbot --nginx -d comped.185.7.81.139.sslip.io` (ask first if certbot is not
installed). Port 80 must stay reachable for the certificate challenge.

Check: `curl -sI https://comped.185.7.81.139.sslip.io | head -1` gives 200.
Foul Brew must still answer as before; check it the same way.

### 4. Report back

Tell the developer:

- the operator address from step 2
- the URL, and whether the page loads
- the web server used, and the file you changed
- anything that failed

The developer's other session then deploys the realms to testnet, calls
`SetOperator` with that address and funds the sponsor. The operator address
also needs testnet GNOT of its own: it pays the ledger storage, about 1.2 GNOT
for each new user and about 0.9 GNOT per co-signed call. Around 50 GNOT is
plenty for testing.

### 5. After SetOperator

```bash
systemctl restart comped-relayer
curl -s http://127.0.0.1:8787/v1/health
curl -s https://comped.185.7.81.139.sslip.io/relay/v1/health
```

Both should return JSON with `"ok":true`. Logs: `journalctl -u comped-relayer -n 50`.

## Updating later

```bash
cd /opt/src/comped && git pull
sudo COMPED_NETWORK=testnet COMPED_DOMAIN=comped.185.7.81.139.sslip.io ./deploy/vps/setup.sh
```

## Switching to mainnet (only when the developer says so)

Mainnet uses a different chain, so it needs its own operator key. Move the
testnet env file aside (do not delete it, and do not print it), then run the
setup again with `COMPED_NETWORK=mainnet`; it writes a new env file and key:

```bash
sudo mv /etc/comped/relayer.env /etc/comped/relayer.testnet.env
sudo COMPED_NETWORK=mainnet COMPED_DOMAIN=comped.185.7.81.139.sslip.io ./deploy/vps/setup.sh
```

Report the new operator address, as in step 4.

## Undo

```bash
systemctl disable --now comped-relayer
rm /etc/systemd/system/comped-relayer.service && systemctl daemon-reload
rm -rf /opt/comped /var/www/comped
```

Then remove the site block and reload the web server. Keep /etc/comped until
the developer says the key is no longer needed.
