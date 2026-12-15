# Comped

**A kit that lets any gno.land project pay for its users' calls, under rules written on chain where anyone can read them.**

A newcomer with an empty wallet, a script, a bot or a guest with no wallet at all can call your realm. Your project's own sponsor realm pays the fee and the storage deposit for that one call, and nothing else. Every covered call, every refusal and every rule change is on a public ledger.

Built for the Gno.land Gnome Tavern hackathon (DoraHacks), on gno.land v1.8.1.

![Comped home page](docs/screenshots/home.png)

| | |
| --- | --- |
| Library | `gno.land/p/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/v0` |
| Sponsor realm (demo project) | `gno.land/r/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/sponsor` |
| Demo project realm | `gno.land/r/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/tavernbook` |
| Testnet (onyx-1) | All three submitted on Dec 14, 2026 (heights 1865489 to 1865491). Testnet holds new code until a package approver enables it; they are waiting for that. |
| Mainnet (gnoland-1) | Not deployed yet. |
| Stack | Gno (library and realms), TypeScript (relayer, SDK), Vite with plain TypeScript (web app) |
| Tests | 14 library tests, 7 realm tests including 4 attack scripts, 2 Go integration tests on an in-process gno.land node, 8 relayer, 4 SDK and 8 web tests. Internal audit: [audit.md](audit.md). |

## Contents

- [Why this exists](#why-this-exists)
- [What it does](#what-it-does)
- [How it works](#how-it-works)
- [The rules](#the-rules)
- [Worst case, in numbers](#worst-case-in-numbers)
- [Using the kit](#using-the-kit)
- [Compared with the alternatives](#compared-with-the-alternatives)
- [Architecture](#architecture)
- [Security](#security)
- [Run it locally](#run-it-locally)
- [Deploy](#deploy)
- [Repository layout](#repository-layout)
- [Limitations](#limitations)
- [Licence](#licence)

## Why this exists

On gno.land a transaction's first signer pays its fee, and a call that writes state also locks a storage deposit, paid by the caller. A signer's account must already exist on chain and hold GNOT. So the first thing a new user meets is "unknown address" or "insufficient funds", before they have seen what the project does.

The core team wants sponsorship too: issue [gnolang/gno#2152](https://github.com/gnolang/gno/issues/2152) asked for it, and pull request [gnolang/gno#5382](https://github.com/gnolang/gno/pull/5382), "realm transaction sponsorship", has been open since March 2026. In that pull request, the maintainers asked for a comparison with a co-signed sponsor model and named denial-of-service safety as a merge blocker. Comped is that co-signed model, built and running without a protocol change, with the abuse limits written down and tested.

## What it does

| | |
| --- | --- |
| ![Try page after a covered call](docs/screenshots/try-landed.png) | ![Public ledger](docs/screenshots/ledger.png) |
| A guest signs the Tavern Book with 0 GNOT. The sponsor paid the fee and the storage; the tab shows what it cost. | The ledger, read live from the sponsor realm: calls covered, spend, refusals by rule, recent events. |
| ![Rule tester](docs/screenshots/test.png) | |
| The rule tester asks the realm whether any call would be covered, and why not. It spends nothing. | |

The screenshots are from a local test chain.

Two ways to pay, one set of rules:

- **Grant, for Adena.** Adena signs only its own messages. The relayer measures the call on a dry run, the sponsor realm checks every rule and sends the user exactly the fee plus the storage deposit, and the user signs the call in Adena as usual. The project's realm then tells the sponsor the call ran.
- **Co-sign, for everything else** (Go, JS, bots, guest keys in the browser). One transaction holds three messages: the sponsor's `Admit`, a send of the storage deposit to the user, and the user's call. The operator signs first, so it pays the fee. If any rule refuses, `Admit` fails and the whole transaction fails with it: the user's call never runs on the sponsor's money.

## How it works

```mermaid
sequenceDiagram
    participant U as User (guest key)
    participant R as Relayer (operator key)
    participant S as Sponsor realm
    participant P as Project realm
    U->>R: prepare(call)
    R->>R: simulate the call, measure gas and deposit
    R->>S: DryRun (query, spends nothing)
    S-->>R: covered, exact amount
    R-->>U: tx [Admit, deposit send, call]
    U->>U: SDK checks the tx: user is not the fee payer, call unchanged
    U->>R: signature only
    R->>S: broadcast, operator signs first and pays the fee
    S->>S: Admit: every rule again, ledger updated, operator repaid
    S->>U: storage deposit
    U->>P: the call itself
```

Every rule runs inside the sponsor realm, before any coin moves. The relayer asks first and only sends what the realm would cover, so a refusal normally costs the sponsor nothing. The relayer never accepts a transaction from the user, only a signature: it signs and broadcasts exactly what it built and simulated. The SDK, on the user's side, refuses any prepared transaction that would make the user pay or change the call.

## The rules

All of them live in the library (`gno/p/comped/v0/rules.gno`), each with its own refusal code. A project switches them on and sets the numbers in its sponsor realm.

| Group | Rules |
| --- | --- |
| Who | new users only (by balance), first time only, blocklist, identity vouchers (an ed25519 signature from the project's login service, so five addresses of one person count as one) |
| What | allowed calls by realm and function, no coins attached, plain calls only (no `run`, no `addpkg`), one user call per transaction |
| How much | exact amount (never more than the fee plus the deposit, with a set margin), caps on gas, storage deposit, argument size and per call |
| How often | cooldown, calls per window, budget per identity per window and for life, project budget per window and in total, a reserve the budget never goes below |
| Grants | one open grant per identity; an unused grant expires into a strike; too many strikes and that identity is done |
| Owner safety | a breaker that stops all spending when spend or refusals in an hour pass a limit; any change that lets more through waits a delay (1 hour by default) in public, while tightening is instant; separate owner, operator and voucher keys; two-step ownership transfer; withdraw goes to the owner only |

## Worst case, in numbers

The demo sponsor's default rulebook, as tested by the attack scripts in `gno/r/sponsor/attack_test.gno`:

| Attack | Result |
| --- | --- |
| One address takes grants and never makes the call | took 0.166 GNOT over 10 tries, then stopped by strikes; bound 1 GNOT |
| One person, five addresses, one voucher identity | 5 calls, 0.332 GNOT in all; caps count per identity, so extra addresses buy nothing |
| 250 fresh bot addresses, no voucher | 120 covered, 9.96 GNOT spent, then the breaker stopped everything at its 10 GNOT limit |
| A stolen operator key | can spend only within the rules; cannot loosen them, withdraw or unpause |

Measured costs on a local gno.land node with mainnet prices (100 ugnot per byte of storage, 1 ugnot per 1,000 gas):

| | GNOT |
| --- | --- |
| A covered Tavern Book line, grant path (fee and deposit sent to the user) | about 0.25 |
| Ledger storage for a new address, paid by the operator | about 1.17 |
| A covered Tavern Book line, co-sign path (paid by the operator, repaid from the budget) | 0.78 to 0.92 |
| Deploying the library and both realms | about 12.4 |

## Using the kit

**1. Your sponsor realm.** Copy `gno/r/sponsor`, put your address in the `gnomod.toml` files, set the calls you pay for in `DefaultConfig`, and deploy. The script simulates each package first and leaves test files out.

```bash
COMPED_KEY=mykey COMPED_REMOTE=https://rpc.gno.land:443 COMPED_CHAIN_ID=gnoland-1 ./scripts/deploy.sh
```

Fund it with a direct call, and hand the day-to-day key to an operator:

```bash
gnokey maketx call -pkgpath gno.land/r/<your address>/comped/sponsor -func Fund -send 50000000ugnot -gas-fee 20000ugnot -gas-wanted 20000000 -broadcast -chainid gnoland-1 -remote https://rpc.gno.land:443 mykey
```

```bash
gnokey maketx call -pkgpath gno.land/r/<your address>/comped/sponsor -func SetOperator -args <operator address> -gas-fee 20000ugnot -gas-wanted 20000000 -broadcast -chainid gnoland-1 -remote https://rpc.gno.land:443 mykey
```

**2. One line in your realm**, so a grant closes as soon as the call runs:

```go
caller := cur.Previous().Address()
if sponsor.HasOpenGrant(caller) && sponsor.CanConfirm(cur.PkgPath()) {
	sponsor.Confirm(cross(cur), caller)
}
```

Realms that are already deployed and cannot change still work: the operator attests the call instead (`Attest`), and the ledger counts those apart.

**3. The relayer.** A small Node server that holds the operator key. Its settings are in `relayer/.env.example`; the key comes from the service's environment, never from a file in the repo.

```bash
cd relayer && npm ci && npm run build && npm start
```

Endpoints: `POST /v1/quote`, `POST /v1/grant`, `POST /v1/cosign/prepare`, `POST /v1/cosign/submit`, `GET /v1/health`.

**4. Your page or bot**, with the SDK in `sdk/`:

```ts
import { CompedClient, guestWallet, connectWallet, adenaCall } from "@comped/sdk";

const comped = new CompedClient("https://your.site/relay");
const call = { pkgPath: "gno.land/r/<your address>/tavernbook", func: "Sign", args: ["hello"] };

// no wallet: a key made and kept in this browser
const guest = await connectWallet(await guestWallet(localStorage), "https://rpc.gno.land:443");
await comped.cosign(guest, call);

// Adena: the sponsor sends the exact amount, the user signs as usual
await adenaCall(comped, window.adena, userAddress, call);
```

gnokey cannot add a second signature to a transaction, so command-line users co-sign through the SDK or Go. `test/integration/comped_integration_test.go` shows the Go version.

## Compared with the alternatives

| | Comped | Realm sponsorship in the protocol ([gnolang/gno#5382](https://github.com/gnolang/gno/pull/5382)) | Cosmos `x/feegrant` |
| --- | --- | --- | --- |
| Needs a chain upgrade | No, works on gno.land today | Yes; open since March 2026 | Yes, a protocol module |
| Pays the storage deposit | Yes, the exact deposit | Yes ("PayGas + PayStorage") | No storage deposit concept |
| Abuse limits | per identity, per window, per call, breaker, delayed loosening, all on chain and tested | up to each realm | spend limit, period, allowed messages |
| Works with Adena today | Yes, through grants | once wallets support it | not applicable |
| Public ledger | Yes, on chain | not part of the proposal | no |
| Cost | an extra message and the sponsor's ledger storage per call | lower, built into the chain | lower, built into the chain |

gno.land v1.8.1 also has session accounts (`MsgCreateSession`), which let a user's own account delegate spending to a session key with a limit. They solve signing convenience for people who already hold GNOT; Comped is for people who hold none.

Comped does not argue against a protocol feature: if #5382 lands, a sponsor realm could keep its rules and ledger and pay through it instead of through a relayer.

## Architecture

```mermaid
flowchart LR
    subgraph Chain[gno.land]
        L[p/comped/v0 library<br/>rules, ledger, vouchers]
        S[sponsor realm<br/>budget, rulebook, roles]
        P[project realm<br/>e.g. Tavern Book]
        S --> L
        P -->|Confirm| S
    end
    W[web app / your page] -->|SDK| R[relayer<br/>operator key]
    B[bots, scripts, Go] -->|SDK or Go| R
    R -->|DryRun, Grant, Admit| S
    A[Adena user] -->|own call| P
```

- `gno/p/comped/v0`: the library. Rules with refusal codes, the ledger type, the `Rule` interface for project-specific checks, voucher parsing.
- `gno/r/sponsor`: the sponsor realm template, deployed once per project. Holds the budget, the rulebook and the roles; renders the ledger page in gnoweb; `Stats()` returns it as JSON.
- `gno/r/tavernbook`: the demo project, a guest book.
- `relayer/`: Node server. Simulates, asks the realm, signs as the operator, broadcasts once.
- `sdk/`: `@comped/sdk` for pages and bots, including the check that the user never pays.
- `web/`: the Comped site: Try, Ledger, Rule tester, Kit.
- `deploy/vps/`: setup script, systemd unit and web server snippets for one Linux server.

## Security

- The budget lives in the project's own realm. No shared pot: one project's sponsor cannot spend another's money.
- The operator key, on the relayer, is the only hot key. It can spend only what the rules allow, can pause but never unpause, and can never withdraw or loosen a rule.
- The owner key changes the rulebook. Loosening waits a public delay; withdrawals go to the owner only; ownership moves in two steps.
- The relayer keeps the operator mnemonic only in its service environment (mode 640, its own system user) and deletes it from the process environment after reading. Requests are rate limited per client.
- Freed storage on gno.land is refunded to the transaction's caller. An early version let a user's call free sponsor storage and pocket the refund (about 0.17 GNOT a call). The ledger now never deletes or shortens records in a user's call; the integration test checks that a sponsored call releases no storage.
- This code has not been audited by a third party. Our own audit, with its five findings, fixes and limits, is in [audit.md](audit.md).

## Run it locally

Requirements: Node 20 or newer, Go, and a gno v1.8.1 checkout with the `gno` binary on your PATH.

```bash
GNOROOT=/path/to/gno ./scripts/check.sh
```

```bash
GNOROOT=/path/to/gno ./scripts/integration.sh
```

`check.sh` runs the gno lint and tests and the TypeScript checks and tests. `integration.sh` starts an in-process gno.land node, deploys the packages and runs a grant, a co-sign and a refusal end to end. With `COMPED_TEST=TestCompedRelayerE2E` it also runs the relayer against that node.

For the web app, copy `web/.env.example` to `web/.env.local`, point it at a node and a relayer, then:

```bash
cd web && npm ci && npm run dev
```

## Deploy

- Packages: `scripts/deploy.sh` (settings in its header). Both gnoland-1 and onyx-1 use the "inert" code policy: a submitted package waits until a package approver enables it.
- Relayer and web app on one Linux server: `deploy/vps/setup.sh`, with the steps in `deploy/vps/HANDOVER.md`.
- The operator's guide (layout, updates, day to day, leaked keys): [deploy/README.md](deploy/README.md).

## Repository layout

```
gno/p/comped/v0     library: rules, ledger, vouchers
gno/r/sponsor       sponsor realm template (and attack tests)
gno/r/tavernbook    demo project realm
relayer/            relayer server
sdk/                @comped/sdk
web/                the Comped site
test/integration/   Go test on an in-process gno.land node
scripts/            check, integration, deploy
deploy/vps/         server setup
docs/screenshots/   images for this README
```

## Limitations

- Not on mainnet yet, and the testnet packages are waiting for approval. This README will carry the live links once they are enabled.
- Adena cannot co-sign, so Adena users get a grant. They keep any unused headroom of the grant, a few hundredths of a GNOT.
- A new address costs the sponsor more than its call: about 1.17 GNOT of ledger storage, paid by the operator.
- In co-signing the realm trusts the gas the relayer declares; a misbehaving relayer can waste that project's budget, but only within its caps and the breaker.
- Realms that cannot call `Confirm` rely on the operator's attestation, which is shown apart on the ledger.
- Not audited by a third party.

## Licence

MIT, see [LICENSE](LICENSE). Uses `@gnolang/gno-js-client` and `@gnolang/tm2-js-client` (Apache 2.0), `@cosmjs/crypto` (Apache 2.0) and Vite (MIT).
