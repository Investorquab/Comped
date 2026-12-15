import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BadRequest, MAINNET_PRICE, Mutex, RateLimiter, checkCall, dryRunVerdict, isAddress, maxFee, parseInt64, parseString,
} from "../src/core.js";

test("maxFee matches the realm's formula", () => {
  // same numbers as the integration test: ((gas+999)/1000*120 + 99) / 100
  for (const g of [1n, 999n, 1000n, 1001n, 7_444_320n, 12_071_858n, 34_000_000n]) {
    const want = (((g + 999n) / 1000n) * 120n + 99n) / 100n;
    assert.equal(maxFee(g, MAINNET_PRICE), want, `gas ${g}`);
  }
});

test("checkCall accepts a plain realm call and rejects the rest", () => {
  assert.deepEqual(checkCall({ pkgPath: "gno.land/r/demo/book", func: "Sign", args: ["hi"] }), {
    pkgPath: "gno.land/r/demo/book", func: "Sign", args: ["hi"],
  });
  for (const bad of [
    null,
    { pkgPath: "gno.land/p/demo/lib", func: "Sign" },
    { pkgPath: "gno.land/r/demo/book", func: "sign" },
    { pkgPath: "gno.land/r/demo/book", func: "Sign", args: [1] },
    { pkgPath: "gno.land/r/demo/book", func: "Sign", args: ["x".repeat(2000)] },
  ]) assert.throws(() => checkCall(bad), BadRequest);
});

test("isAddress", () => {
  assert.ok(isAddress("g1lgewvk845mr04qdegs72k28qksfwhefka4k26c"));
  assert.ok(!isAddress("g1lgewvk845mr04qdegs72k28qksfwhefka4k26"));
  assert.ok(!isAddress("cosmos1lgewvk845mr04qdegs72k28qksfwhefka4k"));
});

test("qeval parsing", () => {
  assert.equal(parseString('("covered 253262" string)'), "covered 253262");
  assert.equal(parseString('("say \\"hi\\"" string)'), 'say "hi"');
  assert.equal(parseInt64("(1000 int64)"), 1000n);
  assert.throws(() => parseString("(1 int)"));
});

test("dry run verdicts", () => {
  assert.deepEqual(dryRunVerdict("covered 42"), { covered: true, amount: 42n });
  assert.deepEqual(dryRunVerdict("refused cooldown (cooldown) 12s left"), { covered: false, code: "cooldown", detail: "(cooldown) 12s left" });
  assert.equal(dryRunVerdict("weird").covered, false);
});

test("rate limiter", () => {
  const r = new RateLimiter(2, 1000);
  assert.ok(r.allow("a", 0));
  assert.ok(r.allow("a", 10));
  assert.ok(!r.allow("a", 20));
  assert.ok(r.allow("b", 20));
  assert.ok(r.allow("a", 1000));
});

test("mutex runs one at a time, even after a failure", async () => {
  const m = new Mutex();
  const order: string[] = [];
  const slow = (name: string, fail = false) => m.run(async () => {
    order.push(name + "+");
    await new Promise((r) => setTimeout(r, 5));
    order.push(name + "-");
    if (fail) throw new Error(name);
  });
  await Promise.allSettled([slow("a", true), slow("b"), slow("c")]);
  assert.deepEqual(order, ["a+", "a-", "b+", "b-", "c+", "c-"]);
});

test("rate limit key: behind our proxy, the last X-Forwarded-For entry counts", async () => {
  const { clientKey } = await import("../src/server.js");
  const req = (xff?: string) => ({ headers: xff ? { "x-forwarded-for": xff } : {}, socket: { remoteAddress: "127.0.0.1" } }) as never;
  // a client cannot pick its own key by sending the header itself
  assert.equal(clientKey(req("1.1.1.1, 203.0.113.7"), true), "203.0.113.7");
  assert.equal(clientKey(req("203.0.113.7"), true), "203.0.113.7");
  // not behind a proxy: the header is ignored
  assert.equal(clientKey(req("1.1.1.1"), false), "127.0.0.1");
});
