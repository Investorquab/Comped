# Comped: internal security audit

This is our own audit, not a third party's. We attacked the library, the sponsor realm, the demo realm, the relayer and the SDK, in unit tests, in attack scripts against the default rulebook, and end to end on an in-process gno.land node (v1.8.1) with the relayer in front of it. Every finding below was fixed and the tests were run again, except one accepted limit, which says so.

| | |
| --- | --- |
| Date | Dec 15, 2026 |
| Commit audited | the commit that adds this file |
| Packages | `gno.land/p/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/v0`, `gno.land/r/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/sponsor`, `gno.land/r/g1lgewvk845mr04qdegs72k28qksfwhefka4k26c/comped/tavernbook` |
| Network | local node and onyx-1 (submitted, waiting for package approval); not yet on gnoland-1 |
| Automated tests | 14 library, 7 realm (4 of them attack scripts), 2 Go integration tests on a node, 8 relayer, 4 SDK, 8 web |

## Summary

| Area | Checks | Result |
| --- | --- | --- |
| Roles and money paths | who can send, withdraw, pause, unpause, change rules, change roles | pass |
| Abuse limits | grant farming, one person with many addresses, many fresh addresses, stolen operator key | pass, bounded as promised |
| Storage refunds | can a user's call free sponsor storage and keep the refund | failed, fixed (F-1) |
| Co-sign transaction | can the user or the relayer change the prepared transaction | pass |
| Relayer inputs and keys | body and argument limits, address and key checks, what the operator key signs, rate limit key | two findings, fixed (F-3, F-4) |
| Ledger honesty | can anyone write a false entry | one finding, fixed (F-2) |
| Deploy under the "inert" code policy | who becomes owner when an approver enables the realm | pass |
| Operator cost per new address | can someone make the operator pay for many fresh addresses | accepted limit (F-5) |

Five findings: four fixed, one accepted with limits. The worst possible impact before the fixes was F-1: each grant leaked about 0.17 GNOT of the sponsor's storage deposit to the user.

## Threat model

Comped promises:

1. Money leaves the sponsor realm only for a call its rules cover, for at most the fee plus the storage deposit of that call, or to the owner by `Withdraw`.
2. A stolen operator key can spend only within the rules: it cannot loosen them, withdraw, unpause or change roles.
3. Any rule change that lets more through waits a public delay; tightening is immediate.
4. The per-identity, per-project and breaker limits on the ledger page hold against an attacker who controls many addresses.
5. In co-signing, the user signs exactly the call they asked for and never pays the fee; the relayer broadcasts exactly what it prepared.
6. The ledger tells the truth about what was covered, refused, confirmed, attested and funded.

The attacker: any number of addresses and clients, can call every public function directly, can send any request to the relayer, and may hold the operator key. The owner key and the gno.land chain itself are trusted.

## Roles and money paths

- Every state-changing function checks its caller: `assertOwner` or `assertOperator`, or an allowed realm for `Confirm`. `TestRealm` calls `Grant` and `Confirm` from a stranger, and `TestAttackStolenOperator` calls `Withdraw`, `SetLimit`, `AllowCall`, `SetVoucherKey`, `SetOperator` and `Unpause` with the operator key; each aborts.
- `Withdraw` sends only to the owner. Ownership moves in two steps (`TransferOwnership`, then `AcceptOwnership` by the new owner).
- `Grant` and `Admit` send only the amount the rules approved: `exact_amount` refuses a negative or zero gas, a negative deposit, an amount below the deposit, and anything above the fee (at the set margin) plus the deposit.
- A refusal in `Admit` panics, so the whole co-signed transaction fails and the user's call never runs on the sponsor's money (`TestRealm`, "co-sign refusal panics").

## Abuse limits

Attack scripts in `gno/r/sponsor/attack_test.gno`, run against the default rulebook (output saved in our evidence log):

| Test | Result |
| --- | --- |
| `TestAttackGrantFarming`: one address takes grants and never makes the call | 0.166 GNOT over 10 tries, then stopped by strikes; bound 1 GNOT |
| `TestAttackSybilVoucher`: five addresses, one voucher identity, four rounds | 5 calls, 0.332 GNOT; the identity cap is 1.5 GNOT per window |
| `TestAttackManyAddresses`: 250 fresh addresses, no voucher | 120 covered, 9.96 GNOT, then the breaker stopped everything at 10 GNOT |
| `TestAttackStolenOperator`: the operator key tries to loosen, withdraw, unpause, change roles | all refused |

## Storage refunds

gno.land refunds freed storage to the transaction's caller. The integration test (`TestCompedIntegration`) runs a grant, the user's call and the confirm on a node, and asserts that the user's transaction releases no storage (no `StorageUnlockEvent`). See F-1.

## Co-sign transaction

- The relayer's submit endpoint takes only a signature and a request id, never a transaction. It signs and broadcasts exactly the transaction it built and simulated, once (the id is deleted on use).
- A submit with an unknown or already used id is refused: `TestCompedRelayerE2E`, "forged submit refused: 400". A signature from a key other than the one the transaction was prepared for is refused in `relayer.ts` (`submit`); no test covers that line yet.
- The SDK's `checkPrepared` refuses a prepared transaction where the user would pay the fee, send anything but the deposit back, or make a different call (SDK tests 1 and 2).

## Relayer inputs and keys

- Bodies are capped at 8 KB, arguments at 16 strings and 1 KB, the package path and function name are checked by pattern, addresses and public keys are checked before use.
- The operator mnemonic is read from the service environment and deleted from the process environment after reading. The service runs as its own system user, and the env file is readable only by root and that user.
- What the operator key signs: see F-3. Rate limit key: see F-4.

## Ledger honesty

Only the operator writes grants, admits, refusals from screening and attestations; only an allowed realm confirms. Attested calls are counted apart from confirmed ones. `Fund` notes: see F-2.

## Deploy under the "inert" code policy

On gnoland-1 and onyx-1 a package waits until an approver enables it, and the realm's `init` runs in the approver's transaction. `init` makes `OriginCaller` the owner, so we checked who that is: gno.land v1.8.1 sets it to the package's creator, not the approver (`gno.land/pkg/sdk/vm/keeper_inert.go`, "The origin caller is the package's creator, not the approver").

## Findings

| ID | Severity | What was wrong, and the impact | Fix and re-check |
| --- | --- | --- | --- |
| F-1 | High | Confirming a grant deleted the grant record inside the user's own call, so the freed storage deposit, paid by the sponsor, was refunded to the user: about 0.17 GNOT a grant. | Closed grants stay in storage with a flag, counters only go up, and confirm writes no history. Commit f698243. The integration test asserts the user's call releases no storage. |
| F-2 | Low | `Fund` logged the coins sent with the whole transaction. A realm calling `Fund` could make the ledger show funding that went to that realm instead. No money moved. | `Fund` accepts only a direct call from a user. Commit 5e5ab9a. `TestRealm` calls it from a realm and expects the abort. |
| F-3 | Medium | To measure a call, the relayer signed a simulation transaction with the real operator key, and `/v1/quote` accepts any call. A valid operator-signed transaction for a requester's chosen call, with the current sequence number, was sent to the RPC node. A dishonest node could have broadcast it. | Simulated transactions now carry the operator's public key and a blank signature; the key signs only what is broadcast. Commit 6496786. `TestCompedRelayerE2E` passes: quote, grant and co-sign still measure correctly. |
| F-4 | Low | With `COMPED_TRUST_PROXY=1`, the rate limit used the first `X-Forwarded-For` entry, which a client can set itself behind a proxy that appends. The shipped nginx and Caddy configs overwrite the header, so it was not exploitable with them. | The last entry, the one our proxy adds, is used. Commit 6496786. Relayer test "rate limit key". |
| F-5 | Medium, accepted | A fresh address that passes the rules costs the operator its account opening (a send of 1 ugnot plus the fee) and about 1.17 GNOT of ledger storage, which the budget does not repay. Someone with many IPs and addresses can drain the operator's float, up to the rate limit (20 requests a minute per client) and the project's caps. | Not fixed in code. Keep the operator's float small and top it up; turn on `require_voucher` so one person's addresses count as one identity; the breaker and project caps bound the budget side. |

## Limitations

- Not audited by a third party.
- Not yet tested on gnoland-1 or onyx-1 end to end: the packages are waiting for approval. All live-network checks so far ran on a local node with mainnet prices.
- Adena's grant path was tested with the same messages Adena sends, not with the Adena extension itself.
- The owner key and the chain are trusted. A stolen owner key can withdraw the budget and, after the delay, loosen any rule.
- In co-signing the realm trusts the gas and deposit the relayer declares; a misbehaving relayer can waste the project's budget within its caps.
