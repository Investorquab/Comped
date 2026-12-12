import { test } from "node:test";
import assert from "node:assert/strict";
import { checkLine, duration, per, gnot, group, parseBook, readInt, readString, explain } from "../src/format.ts";

test("gnot", () => {
  assert.equal(gnot(254551n), "0.254551");
  assert.equal(gnot("12390000"), "12.390000");
  assert.equal(gnot(1_234_000_000_000), "1,234,000.000000");
  assert.equal(gnot(-5), "-0.000005");
});
test("group", () => assert.equal(group(1204117), "1,204,117"));
test("duration", () => {
  assert.equal(duration(30), "30 seconds");
  assert.equal(duration(3600), "1 hour");
  assert.equal(duration(86400), "1 day");
  assert.equal(duration(90), "90 seconds");
});
test("qeval answers", () => {
  assert.equal(readString('("{\\"a\\":1}" string)'), '{"a":1}');
  assert.equal(readInt("(3 int)"), 3);
  assert.throws(() => readString("(3 int)"));
});
test("checkLine mirrors the Tavern Book", () => {
  assert.equal(checkLine("Two pints and a song"), null);
  assert.ok(checkLine("  "));
  assert.ok(checkLine("x".repeat(141)));
  assert.ok(checkLine("**bold**"));
  assert.ok(checkLine("a\nb"));
});
test("parseBook", () => {
  const md = "# Tavern Book\n\n- **g1abcd...wxyz**, Dec 12 12:30: Two pints\n- **g1efgh...1234**, Dec 12 12:31: A song: loud\n";
  assert.deepEqual(parseBook(md), [
    { who: "g1abcd...wxyz", when: "Dec 12 12:30", line: "Two pints" },
    { who: "g1efgh...1234", when: "Dec 12 12:31", line: "A song: loud" },
  ]);
});
test("every rule has words", () => {
  assert.equal(explain("cooldown").group, "How often");
  assert.equal(explain("nope").group, "House rules");
});
test("per", () => {
  assert.equal(per(86400), "day");
  assert.equal(per(7200), "2 hours");
});
