// Makes the relayer's operator key on the machine that will run it, and
// writes it into the relayer's env file. Prints only the public address.
//   node scripts/new-operator-key.mjs /etc/comped/relayer.env
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { Bip39, EnglishMnemonic } from "@cosmjs/crypto";
import { GnoWallet } from "@gnolang/gno-js-client";

const file = process.argv[2];
if (!file) {
  console.error("usage: node scripts/new-operator-key.mjs <env file>");
  process.exit(2);
}
const old = existsSync(file) ? readFileSync(file, "utf8") : "";
if (/^COMPED_OPERATOR_MNEMONIC=.+/m.test(old)) {
  const m = old.match(/^COMPED_OPERATOR_MNEMONIC="?([^"\n]+)"?/m)[1];
  const w = await GnoWallet.fromMnemonic(m);
  console.error("operator key already set");
  console.log(await w.getAddress());
  process.exit(0);
}
const mnemonic = Bip39.encode(randomBytes(32)).toString();
new EnglishMnemonic(mnemonic); // checks the words
const w = await GnoWallet.fromMnemonic(mnemonic);
const lines = old.split("\n").filter((l) => !l.startsWith("COMPED_OPERATOR_MNEMONIC="));
lines.push(`COMPED_OPERATOR_MNEMONIC="${mnemonic}"`);
writeFileSync(file, lines.filter((l, i) => l || i < lines.length - 1).join("\n") + "\n", { mode: 0o600 });
chmodSync(file, 0o600);
console.log(await w.getAddress());
