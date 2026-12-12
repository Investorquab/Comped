// End-to-end: the real relayer and SDK against a node started by
// TestCompedRelayerE2E (test/integration). Not part of `npm test`.
import { TransactionEndpoint } from "@gnolang/tm2-js-client";
import { Chain } from "../src/chain.js";
import { parseInt64, parseString } from "../src/core.js";
import { Relayer } from "../src/relayer.js";
import { makeServer } from "../src/server.js";
import type { AddressInfo } from "node:net";

const env = (k: string) => {
  const v = process.env[k];
  if (!v) throw new Error("missing " + k);
  return v;
};
const rpc = env("COMPED_RPC_URL");
const sponsorPath = env("COMPED_SPONSOR_PATH");
const book = env("COMPED_BOOK_PATH");

// the SDK is a separate package; load its build by path
const sdkPath = new URL("../../../sdk/dist/src/index.js", import.meta.url).href;
const sdk = await import(sdkPath);

function must(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error("FAILED: " + msg);
}
const log = (s: string) => console.log(s);

const chain = await Chain.connect(rpc, env("COMPED_OPERATOR_MNEMONIC"));
const cfg = async (f: string) => parseInt64(await chain.qeval(sponsorPath, `Config().${f}`));
const price = { num: await cfg("GasPriceNum"), den: await cfg("GasPriceDen"), marginPct: await cfg("FeeMarginPct") };
const relayer = new Relayer(chain, { sponsorPath, price });
const server = makeServer(relayer, { allowOrigin: "*", perMinute: 100, trustProxy: false });
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const client = new sdk.CompedClient(url);
const count = async () => Number(parseInt64(await chain.qeval(book, "Count()")));
try {
  // ---- co-sign: a guest key that has never touched the chain
  const mem = new Map<string, string>();
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const guest = await sdk.connectWallet(await sdk.guestWallet(store), rpc);
  const gAddr = await guest.getAddress();
  must(!(await chain.accountExists(gAddr)), "guest starts with no account");
  const opBefore = await chain.balance(chain.opAddress);
  const c0 = await count();
  const qt = await client.quote(gAddr, { pkgPath: book, func: "Sign", args: ["A guest with no wallet signs in"] }, "cosign");
  must(qt.covered, "quote says covered: " + JSON.stringify(qt));
  const qBad = await client.quote(gAddr, { pkgPath: book, func: "Count", args: [] });
  must(!qBad.covered && qBad.code === "call_fails", "quote for a call not on the list: " + JSON.stringify(qBad));
  log(`quote: Sign covered for ${qt.amount} ugnot; Count (not a callable function) refused with ${qBad.code}`);
  const res = await client.cosign(guest, { pkgPath: book, func: "Sign", args: ["A guest with no wallet signs in"] });
  must(res.hash, "co-sign returned a tx hash");
  must((await count()) === c0 + 1, "the guest's line is in the book");
  const gBal = await chain.balance(gAddr);
  const opAfter = await chain.balance(chain.opAddress);
  log(`co-sign: tx ${res.hash} at height ${res.height}; guest holds ${gBal} ugnot (1 to open the account plus unused deposit headroom); operator net ${opAfter - opBefore} ugnot (account opening and ledger storage; the fee is repaid by the realm)`);

  // ---- the same guest again at once: the realm's cooldown refuses it
  try {
    await client.cosign(guest, { pkgPath: book, func: "Sign", args: ["again"] });
    must(false, "second co-sign should be refused");
  } catch (e) {
    must(e instanceof sdk.CompedRefused, "refusal is CompedRefused: " + String(e));
    log(`co-sign refused as expected: ${(e as { code: string }).code}`);
  }

  // ---- a forged submit: unknown id
  const bad = await fetch(url + "/v1/cosign/submit", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: "0".repeat(32), pubKey: Buffer.alloc(33, 2).toString("base64"), signature: "AA==" }),
  });
  must(bad.status === 400, "unknown id is a 400, got " + bad.status);
  log("forged submit refused: 400");

  // ---- grant: a fresh address, then the call as Adena would send it
  const { GnoWallet } = await import(new URL("../../../sdk/node_modules/@gnolang/gno-js-client/dist/index.mjs", import.meta.url).href);
  const user = await sdk.connectWallet(await GnoWallet.createRandom(), rpc);
  const uAddr = await user.getAddress();
  const g = await client.grant(uAddr, { pkgPath: book, func: "Sign", args: ["Granted, signed from my own wallet"] });
  const held = await chain.balance(uAddr);
  must(String(held) === g.amount, `user holds exactly the grant (${held} vs ${g.amount})`);
  must(parseString(await chain.qeval(sponsorPath, `DryRun("grant", "${uAddr}", "${book}", "Sign", 1, 1, 1, 1, 1)`)).startsWith("refused"), "an open grant blocks another");
  await user.callMethod(book, "Sign", ["Granted, signed from my own wallet"], TransactionEndpoint.BROADCAST_TX_COMMIT,
    undefined, new Map([["ugnot", Number(g.maxDeposit)]]), { gas_wanted: BigInt(g.gasWanted), gas_fee: `${g.gasFee}ugnot` });
  must((await count()) === c0 + 2, "the granted user's line is in the book");
  const open = await chain.qeval(sponsorPath, `HasOpenGrant("${uAddr}")`);
  must(open.startsWith("(false"), "the call closed the grant: " + open);
  log(`grant: ${g.amount} ugnot sent in ${g.grantTx}; user signed with fee ${g.gasFee} and deposit ${g.maxDeposit}; left with ${await chain.balance(uAddr)} ugnot; grant closed`);
  log("E2E OK");
} finally {
  server.close();
}
