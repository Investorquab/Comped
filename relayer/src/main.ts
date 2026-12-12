// Start the relayer. Configuration comes from the environment only; the
// operator mnemonic is never logged.
import { Chain } from "./chain.js";
import { MAINNET_PRICE, parseInt64 } from "./core.js";
import { Relayer } from "./relayer.js";
import { makeServer } from "./server.js";

function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === "") {
    console.error(`missing ${name}`);
    process.exit(2);
  }
  return v;
}

const rpc = env("COMPED_RPC_URL");
const sponsorPath = env("COMPED_SPONSOR_PATH");
const mnemonic = env("COMPED_OPERATOR_MNEMONIC");
delete process.env.COMPED_OPERATOR_MNEMONIC;

const chain = await Chain.connect(rpc, mnemonic);
// read the realm's gas price settings so the relayer's fee maths match
const cfg = async (field: string) => parseInt64(await chain.qeval(sponsorPath, `Config().${field}`));
const price = { num: await cfg("GasPriceNum"), den: await cfg("GasPriceDen"), marginPct: await cfg("FeeMarginPct") };
if (price.num <= 0n || price.den <= 0n) Object.assign(price, MAINNET_PRICE);
const operator = await chain.qeval(sponsorPath, "Operator()");
if (!operator.includes(chain.opAddress)) {
  console.error(`this key (${chain.opAddress}) is not the sponsor realm's operator: ${operator}`);
  process.exit(2);
}

const relayer = new Relayer(chain, { sponsorPath, price });
const server = makeServer(relayer, {
  allowOrigin: env("COMPED_ALLOW_ORIGIN", "*"),
  perMinute: Number(env("COMPED_PER_MINUTE", "20")),
  trustProxy: env("COMPED_TRUST_PROXY", "0") === "1",
});
const port = Number(env("PORT", "8787"));
server.listen(port, env("HOST", "127.0.0.1"), () => {
  console.log(`comped relayer on :${port}, operator ${chain.opAddress}, sponsor ${sponsorPath}`);
});
