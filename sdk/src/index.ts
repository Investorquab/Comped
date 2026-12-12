// @comped/sdk: the browser and Node side of Comped.
//
// Two ways to have a sponsor pay for a user's call:
//  - grant(): for wallets that sign only their own messages (Adena). The
//    relayer sends the user exactly the call's fee and deposit; the user's
//    wallet then makes the call with the fee numbers returned here.
//  - cosign(): for keys the app holds (a guest key, a gnokey export, a bot).
//    The relayer builds one tx [Admit, deposit, your call], the user signs
//    it, the relayer adds the sponsor's signature in front and broadcasts.
import { decodeTxMessages, GnoJSONRPCProvider, GnoWallet } from "@gnolang/gno-js-client";
import { Tx } from "@gnolang/tm2-js-client";

export interface Call {
  pkgPath: string;
  func: string;
  args?: string[];
}

export interface Grant {
  status: "granted";
  user: string;
  amount: string;
  gasWanted: string;
  gasFee: string;
  maxDeposit: string;
  grantTx: string;
}

export interface Quote {
  covered: boolean;
  code?: string;
  detail?: string;
  gasWanted: string;
  fee: string;
  maxDeposit: string;
  amount: string;
}

export class CompedRefused extends Error {
  constructor(public code: string, public detail: string) {
    super(`not covered: ${code}${detail ? " (" + detail + ")" : ""}`);
  }
}

export class CompedClient {
  constructor(private relayerUrl: string, private fetchFn: typeof fetch = globalThis.fetch.bind(globalThis)) {
    this.relayerUrl = relayerUrl.replace(/\/+$/, "");
  }

  private async post<T>(path: string, body: unknown): Promise<T> {
    const res = await this.fetchFn(this.relayerUrl + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const out = (await res.json().catch(() => ({}))) as Record<string, string>;
    if (res.status === 403) throw new CompedRefused(out.code ?? "refused", out.detail ?? "");
    if (!res.ok) throw new Error(`relayer ${res.status}: ${out.error ?? ""} ${out.detail ?? ""}`.trim());
    return out as T;
  }

  // quote returns a call's price and whether the sponsor would cover it,
  // without spending anything.
  quote(user: string, call: Call, mode: "grant" | "cosign" = "grant"): Promise<Quote> {
    return this.post<Quote>("/v1/quote", { mode, user, call: { args: [], ...call } });
  }

  // grant asks the sponsor to send `user` exactly what `call` costs.
  grant(user: string, call: Call): Promise<Grant> {
    return this.post<Grant>("/v1/grant", { user, call: { args: [], ...call } });
  }

  // cosign has the sponsor pay for `call`, signed by `wallet`.
  async cosign(wallet: GnoWallet, call: Call): Promise<{ hash: string; height: string }> {
    const user = await wallet.getAddress();
    const pub = await wallet.getSigner().getPublicKey();
    const p = await this.post<{ id: string; tx: string }>("/v1/cosign/prepare", {
      user,
      pubKey: b64(pub),
      call: { args: [], ...call },
    });
    const tx = Tx.decode(unb64(p.tx));
    checkPrepared(tx, user, call);
    const signed = await wallet.signTransaction({ ...tx, signatures: [] }, decodeTxMessages);
    const sig = signed.signatures[signed.signatures.length - 1];
    return this.post("/v1/cosign/submit", { id: p.id, pubKey: b64(pub), signature: b64(sig.signature) });
  }
}

// checkPrepared makes sure the tx the relayer asks us to sign contains our
// call, unchanged, and spends nothing of ours. The user is never the fee
// payer (signer 1 is the operator), and the only message with the user as
// caller is the call they asked for.
export function checkPrepared(tx: Tx, user: string, call: Call): void {
  const msgs = decodeTxMessages(tx.messages) as Array<Record<string, unknown>>;
  if (msgs.length !== 3) throw new Error("prepared tx: expected 3 messages");
  const [admit, send, mine] = msgs;
  if (admit["@type"] !== "/vm.m_call" || admit.func !== "Admit") throw new Error("prepared tx: first message is not Admit");
  if (admit.caller === user) throw new Error("prepared tx: user would pay the fee");
  if (send["@type"] !== "/bank.MsgSend" || send.to_address !== user) throw new Error("prepared tx: second message is not the deposit to you");
  if (mine["@type"] !== "/vm.m_call" || mine.caller !== user) throw new Error("prepared tx: third message is not your call");
  if (mine.pkg_path !== call.pkgPath || mine.func !== call.func) throw new Error("prepared tx: your call was changed");
  if (JSON.stringify(mine.args ?? []) !== JSON.stringify(call.args ?? [])) throw new Error("prepared tx: your call's args were changed");
  if (mine.send) throw new Error("prepared tx: your call would send coins");
}

// Adena's injected provider, the part used here.
export interface AdenaLike {
  DoContract(req: {
    messages: Array<{ type: string; value: Record<string, unknown> }>;
    gasFee: number;
    gasWanted: number;
    memo?: string;
  }): Promise<{ status: string; data?: { hash?: string }; message?: string }>;
}

// adenaCall gets a grant, then has Adena make the call with the granted
// fee and deposit. The user approves one ordinary call in Adena.
export async function adenaCall(client: CompedClient, adena: AdenaLike, user: string, call: Call) {
  const g = await client.grant(user, call);
  const res = await adena.DoContract({
    messages: [{
      type: "/vm.m_call",
      value: {
        caller: user,
        send: "",
        max_deposit: `${g.maxDeposit}ugnot`,
        pkg_path: call.pkgPath,
        func: call.func,
        args: call.args ?? [],
      },
    }],
    gasFee: Number(g.gasFee),
    gasWanted: Number(g.gasWanted),
  });
  return { grant: g, result: res };
}

// Guest keys: a throwaway key kept in the browser, for people with no
// wallet at all. Anything it signs is paid by the sponsor.
export interface KeyStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
}

export async function guestWallet(store: KeyStore, key = "comped.guest"): Promise<GnoWallet> {
  let hex = store.getItem(key);
  if (!hex || !/^[0-9a-f]{64}$/.test(hex)) {
    const b = new Uint8Array(32);
    globalThis.crypto.getRandomValues(b);
    hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
    store.setItem(key, hex);
  }
  const bytes = new Uint8Array(hex.match(/../g)!.map((h) => parseInt(h, 16)));
  return GnoWallet.fromPrivateKey(bytes);
}

function b64(u: Uint8Array): string {
  let s = "";
  for (const x of u) s += String.fromCharCode(x);
  return btoa(s);
}

function unb64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// connectWallet attaches a wallet to a gno.land RPC node.
export async function connectWallet(wallet: GnoWallet, rpcUrl: string): Promise<GnoWallet> {
  wallet.connect(await GnoJSONRPCProvider.create(rpcUrl));
  return wallet;
}
