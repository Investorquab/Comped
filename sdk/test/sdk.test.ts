import { test } from "node:test";
import assert from "node:assert/strict";
import { MsgCall, MsgSend } from "@gnolang/gno-js-client";
import { Tx } from "@gnolang/tm2-js-client";
import { checkPrepared, guestWallet, CompedClient, CompedRefused } from "../src/index.js";

const OP = "g1lgewvk845mr04qdegs72k28qksfwhefka4k26c";
const USER = "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5";
const BOOK = "gno.land/r/demo/book";

function call(caller: string, func: string, args: string[], send = "") {
  return { type_url: "/vm.m_call", value: MsgCall.encode({ caller, send, max_deposit: "", pkg_path: func === "Admit" ? "gno.land/r/x/sponsor" : BOOK, func, args }).finish() };
}
function send(to: string) {
  return { type_url: "/bank.MsgSend", value: MsgSend.encode({ from_address: OP, to_address: to, amount: "100ugnot" }).finish() };
}
function tx(messages: ReturnType<typeof call>[]): Tx {
  return { messages, fee: { gas_wanted: 1n, gas_fee: "1ugnot" }, signatures: [], memo: "" };
}

test("checkPrepared accepts the relayer's shape", () => {
  checkPrepared(tx([call(OP, "Admit", []), send(USER), call(USER, "Sign", ["hi"])]), USER, { pkgPath: BOOK, func: "Sign", args: ["hi"] });
});

test("checkPrepared refuses anything that spends the user's money or changes the call", () => {
  const c = { pkgPath: BOOK, func: "Sign", args: ["hi"] };
  const bad = [
    tx([call(USER, "Admit", []), send(USER), call(USER, "Sign", ["hi"])]), // user pays the fee
    tx([call(OP, "Admit", []), send(OP), call(USER, "Sign", ["hi"])]), // deposit goes elsewhere
    tx([call(OP, "Admit", []), send(USER), call(USER, "Sign", ["other"])]), // args changed
    tx([call(OP, "Admit", []), send(USER), call(USER, "Sign", ["hi"], "5ugnot")]), // sends coins
    tx([call(OP, "Admit", []), send(USER), call(USER, "Drain", ["hi"])]),
    tx([call(OP, "Admit", []), call(USER, "Sign", ["hi"])]),
  ];
  for (const t of bad) assert.throws(() => checkPrepared(t, USER, c));
});

test("guest wallet is kept between visits", async () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  const a = await (await guestWallet(store)).getAddress();
  const b = await (await guestWallet(store)).getAddress();
  assert.equal(a, b);
  assert.match(a, /^g1/);
});

test("a 403 from the relayer becomes CompedRefused with the realm's code", async () => {
  const fake = (async () => new Response(JSON.stringify({ error: "refused", code: "cooldown", detail: "12s" }), { status: 403 })) as typeof fetch;
  const c = new CompedClient("http://relayer/", fake);
  await assert.rejects(c.grant(USER, { pkgPath: BOOK, func: "Sign" }), (e: unknown) => e instanceof CompedRefused && e.code === "cooldown");
});
