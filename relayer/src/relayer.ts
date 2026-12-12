// The Comped relayer: the operator key's only user. It measures each call by
// simulating it, asks the sponsor realm for a verdict, and signs only what
// the realm would cover. It holds no budget of its own: the sponsor realm
// repays the operator for every covered call.
import { randomBytes } from "node:crypto";
import { Any, Tx, TxSignature } from "@gnolang/tm2-js-client";
import { PUB_KEY_SECP256K1_TYPE_URL } from "@gnolang/gno-js-client";
import { Chain, callMsg, newTx, sendMsg } from "./chain.js";
import {
  BadRequest,
  CallSpec,
  GasPrice,
  Refused,
  argsBytes,
  dryRunVerdict,
  goStringLiteral as q,
  maxFee,
  parseString,
  withHeadroom,
  Mutex,
} from "./core.js";

export interface RelayerOptions {
  sponsorPath: string;
  price: GasPrice;
  prepareTtlMs?: number;
  maxTxGas?: bigint; // a little under the realm's MaxGas for the covered call
}

export interface GrantAnswer {
  status: "granted";
  user: string;
  amount: string;
  gasWanted: string;
  gasFee: string; // ugnot, for the wallet's fee field
  maxDeposit: string; // ugnot, for the call's max_deposit
  grantTx: string;
}

export interface QuoteAnswer {
  covered: boolean;
  code?: string;
  detail?: string;
  gasWanted: string;
  fee: string;
  maxDeposit: string;
  amount: string;
}

export interface PrepareAnswer {
  id: string;
  tx: string; // base64 protobuf Tx, unsigned; the user signs it as signer 2
  expiresAt: number;
  gasWanted: string;
  amount: string;
}

interface Prepared {
  id: string;
  user: string;
  pubKey: Uint8Array;
  tx: Tx;
  expiresAt: number;
}

const SIM_GAS = 60_000_000n;

export class Relayer {
  private lock = new Mutex();
  private prepared = new Map<string, Prepared>();
  private ttl: number;

  constructor(private chain: Chain, private o: RelayerOptions) {
    this.ttl = o.prepareTtlMs ?? 60_000;
  }

  private fee(gas: bigint): bigint {
    return maxFee(gas, this.o.price);
  }

  // measure simulates the user's call as if the operator sent it. The
  // project's realm runs the same code either way; the headroom covers the
  // differences (the confirm step, tree rebalancing).
  private async measure(c: CallSpec): Promise<{ gas: bigint; deposit: bigint }> {
    const probe = newTx([callMsg(this.chain.opAddress, c.pkgPath, c.func, c.args, 2_000_000n)], SIM_GAS, this.fee(SIM_GAS));
    probe.signatures = [await this.chain.signAsOperator(probe)];
    const sim = await this.chain.simulate(probe);
    if (!sim.ok) throw new Refused("call_fails", sim.error.slice(0, 300));
    return withHeadroom(sim.gasUsed, sim.deposit);
  }

  private async dryRun(mode: "grant" | "cosign", user: string, c: CallSpec, gas: bigint, deposit: bigint, msgCount: number, amount: bigint) {
    const expr = `DryRun(${q(mode)}, ${q(user)}, ${q(c.pkgPath)}, ${q(c.func)}, ${gas}, ${deposit}, ${argsBytes(c.args)}, ${msgCount}, ${amount})`;
    const v = dryRunVerdict(parseString(await this.chain.qeval(this.o.sponsorPath, expr)));
    if (!v.covered) throw new Refused(v.code, v.detail);
    if (v.amount !== amount) throw new Refused("amount_not_exact", `realm says ${v.amount}, relayer computed ${amount}`);
  }

  // quote measures a call and asks the realm whether it would be covered.
  // It signs nothing and spends nothing; the Try page and the rule tester
  // use it. For co-signing it quotes the call alone: the tx also runs
  // Admit, so the final fee is a little higher.
  async quote(mode: "grant" | "cosign", user: string, c: CallSpec): Promise<QuoteAnswer> {
    let m: { gas: bigint; deposit: bigint };
    try {
      m = await this.measure(c);
    } catch (e) {
      if (e instanceof Refused) return { covered: false, code: e.code, detail: e.detail, gasWanted: "0", fee: "0", maxDeposit: "0", amount: "0" };
      throw e;
    }
    const fee = this.fee(m.gas);
    const amount = fee + m.deposit;
    try {
      await this.dryRun(mode, user, c, m.gas, m.deposit, 1, amount);
      return { covered: true, gasWanted: String(m.gas), fee: String(fee), maxDeposit: String(m.deposit), amount: String(amount) };
    } catch (e) {
      if (e instanceof Refused) {
        return { covered: false, code: e.code, detail: e.detail, gasWanted: String(m.gas), fee: String(fee), maxDeposit: String(m.deposit), amount: String(amount) };
      }
      throw e;
    }
  }

  // grant: for wallets that sign only their own messages (Adena). The
  // operator sends the user exactly the call's fee and deposit; the user
  // then makes the call from their wallet with the returned fee numbers.
  async grant(user: string, c: CallSpec): Promise<GrantAnswer> {
    return this.lock.run(async () => {
      const m = await this.measure(c);
      const amount = this.fee(m.gas) + m.deposit;
      await this.dryRun("grant", user, c, m.gas, m.deposit, 1, amount);
      const msg = callMsg(this.chain.opAddress, this.o.sponsorPath, "Grant", [
        user, c.pkgPath, c.func, String(m.gas), String(m.deposit), String(argsBytes(c.args)), String(amount), "", "0", "",
      ]);
      const sent = await this.chain.operatorSend([msg], (g) => this.fee(g));
      return {
        status: "granted",
        user,
        amount: String(amount),
        gasWanted: String(m.gas),
        gasFee: String(this.fee(m.gas)),
        maxDeposit: String(m.deposit),
        grantTx: sent.hash,
      };
    });
  }

  // prepare: for keys the app controls (gnokey, JS, guest keys). Builds the
  // three-message tx [Admit, deposit send, user's call], with the operator
  // as first signer and fee payer, and simulates it whole before anything
  // is signed. The user signs next; submit adds the operator's signature.
  async prepare(user: string, userPubKey: Uint8Array, c: CallSpec): Promise<PrepareAnswer> {
    return this.lock.run(async () => {
      this.gc();
      const m = await this.measure(c);
      // First look, before spending anything: the call's own gas is a lower
      // bound for the tx (Admit runs in it too). The exact numbers are
      // checked again after the whole tx is simulated.
      let gas = m.gas;
      let amount = this.fee(gas) + m.deposit;
      await this.dryRun("cosign", user, c, gas, m.deposit, 1, amount);

      if (!(await this.chain.accountExists(user))) {
        // A signer must exist on chain. One ugnot creates the account; this
        // is spent only after the realm said it would cover the call.
        await this.chain.operatorSend([sendMsg(this.chain.opAddress, user, 1n)], (g) => this.fee(g));
      }

      const build = (g: bigint, amt: bigint): Tx =>
        newTx(this.cosignMsgs(user, c, g, m.deposit, amt), g, this.fee(g));

      // simulate the whole tx with the most gas the realm allows a co-signed
      // tx, then fix the numbers from what it used
      const top = this.o.maxTxGas ?? 34_000_000n;
      const sim = await this.simulateCosign(build(top, this.fee(top) + m.deposit), userPubKey);
      if (!sim.ok) throw new Refused(refusalCode(sim.error), sim.error.slice(0, 300));
      gas = (sim.gasUsed * 115n) / 100n;
      amount = this.fee(gas) + m.deposit;
      await this.dryRun("cosign", user, c, gas, m.deposit, 1, amount);
      const tx = build(gas, amount);
      const check = await this.simulateCosign(tx, userPubKey);
      if (!check.ok) throw new Refused(refusalCode(check.error), check.error.slice(0, 300));

      const id = randomBytes(16).toString("hex");
      const p: Prepared = { id, user, pubKey: userPubKey, tx, expiresAt: Date.now() + this.ttl };
      this.prepared.set(id, p);
      return { id, tx: encodeTx(tx), expiresAt: p.expiresAt, gasWanted: String(gas), amount: String(amount) };
    });
  }

  // submit takes only the user's signature, never a tx: the relayer signs
  // and broadcasts exactly what it prepared and simulated.
  async submit(id: string, sig: { pubKey: string; signature: string }): Promise<{ hash: string; height: string }> {
    return this.lock.run(async () => {
      this.gc();
      const p = this.prepared.get(id);
      if (!p) throw new BadRequest("unknown or expired request; prepare again");
      this.prepared.delete(id); // one use only
      const pub = Buffer.from(sig.pubKey, "base64");
      if (!Buffer.from(p.pubKey).equals(pub)) throw new BadRequest("signature is from a different key");
      const userSig: TxSignature = { pub_key: pubKeyAny(pub), signature: Buffer.from(sig.signature, "base64"), session_addr: "" };
      const opSig = await this.chain.signAsOperator(p.tx);
      const tx: Tx = { ...p.tx, signatures: [opSig, userSig] };
      // last look before money moves: the realm or the user's balance may
      // have changed since prepare
      const sim = await this.chain.simulate(tx);
      if (!sim.ok) throw new Refused(refusalCode(sim.error), sim.error.slice(0, 300));
      if (sim.gasUsed > p.tx.fee!.gas_wanted) throw new Refused("gas_changed", "prepare again");
      return this.chain.broadcast(tx);
    });
  }

  private cosignMsgs(user: string, c: CallSpec, gas: bigint, deposit: bigint, amount: bigint): Any[] {
    const op = this.chain.opAddress;
    return [
      callMsg(op, this.o.sponsorPath, "Admit", [
        user, c.pkgPath, c.func, String(gas), String(deposit), String(argsBytes(c.args)), "1", String(amount), "", "0", "",
      ]),
      sendMsg(op, user, deposit),
      callMsg(user, c.pkgPath, c.func, c.args, deposit),
    ];
  }

  private async simulateCosign(tx: Tx, userPubKey: Uint8Array) {
    const opSig = await this.chain.signAsOperator(tx);
    // simulation does not check signatures on plain calls; it needs the
    // right number of them and the user's public key
    const placeholder: TxSignature = { pub_key: pubKeyAny(userPubKey), signature: new Uint8Array(64), session_addr: "" };
    return this.chain.simulate({ ...tx, signatures: [opSig, placeholder] });
  }

  private gc() {
    const now = Date.now();
    for (const [k, p] of this.prepared) if (p.expiresAt <= now) this.prepared.delete(k);
  }
}

export function encodeTx(tx: Tx): string {
  return Buffer.from(Tx.encode(tx).finish()).toString("base64");
}

function pubKeyAny(raw: Uint8Array): Any {
  // PubKeySecp256k1 { key } in protobuf: field 1, length-delimited
  const v = new Uint8Array(2 + raw.length);
  v[0] = 0x0a;
  v[1] = raw.length;
  v.set(raw, 2);
  return { type_url: PUB_KEY_SECP256K1_TYPE_URL, value: v };
}

function refusalCode(err: string): string {
  const m = err.match(/refused:? (\w+)/);
  return m ? m[1] : "simulation_failed";
}
