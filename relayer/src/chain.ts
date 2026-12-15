// The relayer's view of the chain: one operator key, simulate-then-send.
import {
  GnoJSONRPCProvider,
  GnoWallet,
  MsgCall,
  MsgSend,
  decodeTxMessages,
  parseStorageEvents,
} from "@gnolang/gno-js-client";
import { Any, Tx, TxSignature, TransactionEndpoint, extractSimulateFromResponse } from "@gnolang/tm2-js-client";

export const UGNOT = "ugnot";

export function callMsg(caller: string, pkgPath: string, func: string, args: string[], maxDeposit = 0n, send = 0n): Any {
  return {
    type_url: "/vm.m_call",
    value: MsgCall.encode({
      caller,
      send: send > 0n ? `${send}${UGNOT}` : "",
      max_deposit: maxDeposit > 0n ? `${maxDeposit}${UGNOT}` : "",
      pkg_path: pkgPath,
      func,
      args,
    }).finish(),
  };
}

export function sendMsg(from: string, to: string, amount: bigint): Any {
  return {
    type_url: "/bank.MsgSend",
    value: MsgSend.encode({ from_address: from, to_address: to, amount: `${amount}${UGNOT}` }).finish(),
  };
}

export function newTx(messages: Any[], gasWanted: bigint, gasFee: bigint): Tx {
  return { messages, fee: { gas_wanted: gasWanted, gas_fee: `${gasFee}${UGNOT}` }, signatures: [], memo: "" };
}

export interface SimResult {
  ok: boolean;
  gasUsed: bigint;
  deposit: bigint; // storage deposits charged, all packages
  refund: bigint; // storage refunds
  error: string;
}

export class Chain {
  constructor(public provider: GnoJSONRPCProvider, public op: GnoWallet, public opAddress: string) {}

  static async connect(rpcUrl: string, mnemonic: string): Promise<Chain> {
    const provider = await GnoJSONRPCProvider.create(rpcUrl);
    const op = await GnoWallet.fromMnemonic(mnemonic);
    op.connect(provider);
    return new Chain(provider, op, await op.getAddress());
  }

  async accountExists(addr: string): Promise<boolean> {
    try {
      await this.provider.getAccountNumber(addr);
      return true;
    } catch {
      return false;
    }
  }

  balance(addr: string): Promise<number> {
    return this.provider.getBalance(addr, UGNOT);
  }

  qeval(pkgPath: string, expr: string): Promise<string> {
    return this.provider.evaluateExpression(pkgPath, expr);
  }

  // probeSignature stands in for the operator's signature on transactions
  // that are only simulated. Simulation checks the number of signatures and
  // the public keys, not the signatures, so the real key never signs a
  // transaction whose message came from a request (quote takes any call).
  async probeSignature(): Promise<TxSignature> {
    if (!this.opPubKey) {
      // signed once, over a transaction with no messages, which no node accepts
      const empty = newTx([], 1n, 1n);
      this.opPubKey = (await this.signAsOperator(empty)).pub_key;
    }
    return { pub_key: this.opPubKey, signature: new Uint8Array(64), session_addr: "" };
  }
  private opPubKey?: TxSignature["pub_key"];

  async signAsOperator(tx: Tx): Promise<TxSignature> {
    const signed = await this.op.signTransaction({ ...tx, signatures: [] }, decodeTxMessages);
    return signed.signatures[0];
  }

  // simulate never throws: a refusal comes back as ok=false with the log.
  async simulate(tx: Tx): Promise<SimResult> {
    try {
      // the raw query keeps the node's log, which simulateTx drops on error
      const q = await this.provider.abciQuery({ path: ".app/simulate", data: Tx.encode(tx).finish(), height: 0, prove: false });
      const r = extractSimulateFromResponse(q);
      if (r.response_base?.error?.type_url) {
        return { ok: false, gasUsed: r.gas_used, deposit: 0n, refund: 0n, error: `${r.response_base.error.type_url}: ${firstLines(r.response_base.log)}` };
      }
      const ev = parseStorageEvents(r.response_base?.events ?? []);
      let deposit = 0n;
      let refund = 0n;
      for (const d of ev.deposits) deposit += BigInt(d.feeDelta.amount);
      for (const u of ev.unlocks) refund += BigInt(u.feeRefund.amount);
      return { ok: true, gasUsed: r.gas_used, deposit, refund, error: "" };
    } catch (e) {
      return { ok: false, gasUsed: 0n, deposit: 0n, refund: 0n, error: errText(e) };
    }
  }

  async broadcast(tx: Tx): Promise<{ hash: string; height: string }> {
    const r = await this.provider.sendTransaction(Buffer.from(Tx.encode(tx).finish()).toString("base64"), TransactionEndpoint.BROADCAST_TX_COMMIT);
    return { hash: r.hash, height: String(r.height) };
  }

  // operatorSend simulates an operator-only tx, then sends it with the
  // measured gas plus a margin. Nothing is broadcast if simulation fails.
  async operatorSend(messages: Any[], price: (gas: bigint) => bigint, maxGas = 60_000_000n): Promise<{ hash: string; sim: SimResult }> {
    const probe = newTx(messages, maxGas, price(maxGas));
    probe.signatures = [await this.probeSignature()];
    const sim = await this.simulate(probe);
    if (!sim.ok) throw new Error("simulation failed: " + sim.error);
    const gas = (sim.gasUsed * 12n) / 10n + 50_000n;
    const tx = newTx(messages, gas, price(gas));
    tx.signatures = [await this.signAsOperator(tx)];
    const out = await this.broadcast(tx);
    return { hash: out.hash, sim };
  }
}

export function errText(e: unknown): string {
  if (e instanceof Error) return (e.constructor?.name && e.constructor.name !== "Error" ? e.constructor.name + ": " : "") + e.message;
  return String(e);
}

function firstLines(log: string): string {
  return log.split("\n").filter((l) => l.trim()).slice(0, 6).join(" | ").slice(0, 600);
}
