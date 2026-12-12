import { CompedClient, CompedRefused, Quote, connectWallet, guestWallet } from "@comped/sdk";
import type { GnoWallet } from "@gnolang/gno-js-client";
import { config, txLink } from "../config";
import { balance, bookLines, stats } from "../chain";
import { checkLine, explain, shortAddr } from "../format";
import { tab } from "../tab";
import { h, loading } from "../ui";

const BOOK = { project: "Tavern Book", title: "Sign the Tavern Book", func: "Sign" };

interface AdenaApi {
  AddEstablish(name: string): Promise<{ status: string }>;
  GetAccount(): Promise<{ status: string; data?: { address: string; chainId?: string } }>;
  GetNetwork?(): Promise<{ status: string; data?: { chainId: string } }>;
  SwitchNetwork?(chainId: string): Promise<{ status: string }>;
  DoContract(req: unknown): Promise<{ status: string; data?: { hash?: string; height?: string }; message?: string }>;
}
declare global { interface Window { adena?: AdenaApi } }

export function tryPage(): HTMLElement {
  const client = new CompedClient(config.relayer);
  const input = h("input", { id: "line", maxlength: "140", autocomplete: "off", value: "Two pints and a song for the house" }) as HTMLInputElement;
  const err = h("p", { class: "err", id: "line-err", role: "alert" });
  const stage = h("div", {}, loading("Pricing your line"));
  const status = h("p", { class: "status", role: "status" });
  const adenaBtn = h("button", { class: "btn primary", type: "button" }, "Try free with Adena") as HTMLButtonElement;
  const guestBtn = h("button", { class: "btn ghost", type: "button" }, "No wallet? Send as guest") as HTMLButtonElement;
  const book = h("ol", { class: "book" }, h("li", {}, loading()));
  let guest: GnoWallet | null = null;
  let quoteFor = "";

  const call = () => ({ pkgPath: config.bookPath, func: BOOK.func, args: [input.value.trim()] });
  const callText = () => `tavernbook.Sign(${JSON.stringify(input.value.trim())})`;
  const busy = (on: boolean) => { adenaBtn.disabled = on; guestBtn.disabled = on; };

  async function getGuest(): Promise<GnoWallet> {
    guest ??= await connectWallet(await guestWallet(localStorage), config.rpc);
    return guest;
  }

  function showRefused(q: { code?: string; detail?: string }) {
    status.textContent = "";
    const r = explain(q.code ?? "");
    stage.replaceChildren(
      h("h3", {}, "Not this time"),
      h("p", { class: "muted" }, "The house rules said no, and nothing was spent."),
      h("div", { class: "refused" }, h("b", {}, q.code ?? "refused"), ": ", r.says, q.detail ? h("div", { class: "fine" }, q.detail) : null),
      h("p", { class: "fine" }, r.stops ? r.group + ". This rule stops: " + r.stops : ""),
      h("a", { href: "#/", class: "fine" }, "Read all the house rules"));
  }

  function showBefore(q: Quote, who?: string) {
    stage.replaceChildren(tab({ project: BOOK.project, user: who, title: BOOK.title, call: callText(), fee: q.fee, deposit: q.maxDeposit, state: "before" }));
  }

  // price the line as a guest would send it; no key leaves the browser
  let timer = 0;
  async function preview() {
    const problem = checkLine(input.value);
    err.textContent = problem ?? "";
    input.setAttribute("aria-invalid", problem ? "true" : "false");
    if (problem || !config.relayer) {
      if (!config.relayer) stage.replaceChildren(h("p", { class: "banner" }, "The relayer for this page is not configured, so calls cannot be covered here yet."));
      return;
    }
    const key = input.value.trim();
    quoteFor = key;
    try {
      const g = await getGuest();
      const q = await client.quote(await g.getAddress(), call(), "cosign");
      if (quoteFor !== key) return;
      if (q.covered) showBefore(q); else showRefused(q);
    } catch (e) {
      stage.replaceChildren(h("p", { class: "banner" }, "Could not reach the relayer: " + (e as Error).message));
    }
  }
  input.addEventListener("input", () => { clearTimeout(timer); timer = window.setTimeout(preview, 500); });

  guestBtn.addEventListener("click", async () => {
    if (checkLine(input.value)) return preview();
    busy(true);
    status.textContent = "The sponsor is checking the rules and building your transaction...";
    try {
      const g = await getGuest();
      const addr = await g.getAddress();
      const q = await client.quote(addr, call(), "cosign");
      if (!q.covered) { showRefused(q); return; }
      stage.replaceChildren(tab({ project: BOOK.project, user: shortAddr(addr), title: BOOK.title, call: callText(), fee: q.fee, deposit: q.maxDeposit, state: "comped", animate: true }));
      const res = await client.cosign(g, call());
      const left = await balance(addr).catch(() => undefined);
      landed(q, addr, res.hash, res.height, left);
    } catch (e) {
      if (e instanceof CompedRefused) showRefused(e); else status.textContent = "Something went wrong: " + (e as Error).message;
    } finally {
      busy(false);
    }
  });

  adenaBtn.addEventListener("click", async () => {
    if (checkLine(input.value)) return preview();
    const adena = window.adena;
    if (!adena) {
      status.replaceChildren("Adena is not installed in this browser. ", h("a", { href: "https://adena.app", target: "_blank", rel: "noopener" }, "Get Adena"), ", or send as a guest.");
      return;
    }
    busy(true);
    try {
      status.textContent = "Connecting to Adena...";
      await adena.AddEstablish("Comped");
      const acct = await adena.GetAccount();
      const addr = acct.data?.address;
      if (!addr) throw new Error("Adena did not share an address");
      const net = await adena.GetNetwork?.();
      if (net?.data?.chainId && net.data.chainId !== config.network && adena.SwitchNetwork) await adena.SwitchNetwork(config.network);
      status.textContent = "The sponsor is checking the rules...";
      const q = await client.quote(addr, call(), "grant");
      if (!q.covered) { showRefused(q); return; }
      const g = await client.grant(addr, call());
      stage.replaceChildren(tab({ project: BOOK.project, user: shortAddr(addr), title: BOOK.title, call: callText(), fee: g.gasFee, deposit: g.maxDeposit, state: "comped", animate: true }));
      status.textContent = `${BOOK.project} sent you exactly what this call costs. Adena will ask you to sign it.`;
      const r = await adena.DoContract({
        messages: [{ type: "/vm.m_call", value: { caller: addr, send: "", max_deposit: `${g.maxDeposit}ugnot`, pkg_path: config.bookPath, func: BOOK.func, args: [input.value.trim()] } }],
        gasFee: Number(g.gasFee), gasWanted: Number(g.gasWanted),
      });
      if (r.status !== "success") throw new Error(r.message ?? "Adena did not send the call. The grant stays open for an hour.");
      const left = await balance(addr).catch(() => undefined);
      landed({ ...q, fee: g.gasFee, maxDeposit: g.maxDeposit }, addr, r.data?.hash ?? "", r.data?.height ?? "", left);
    } catch (e) {
      if (e instanceof CompedRefused) showRefused(e); else status.textContent = (e as Error).message;
    } finally {
      busy(false);
    }
  });

  async function landed(q: Quote, addr: string, hash: string, height: string, left?: number) {
    status.textContent = "";
    // show what was actually charged, from the ledger, not the quote
    try {
      const e = (await stats(0)).recent.find((x) => x.kind === "covered" && x.user === addr);
      if (e) q = { ...q, fee: String(e.fee), maxDeposit: String(e.deposit) };
    } catch { /* keep the quote */ }
    stage.replaceChildren(
      h("h3", {}, "Your line is in the book"),
      h("p", { class: "muted", style: "margin-bottom:14px" }, `Paid by ${BOOK.project}. Here is the proof.`),
      tab({ project: BOOK.project, user: shortAddr(addr), title: BOOK.title, call: callText(), fee: q.fee, deposit: q.maxDeposit, state: "landed",
        landed: { hash, height: height || "confirmed", href: txLink(hash), left } }),
      h("div", { class: "row-btns", style: "margin-top:16px" }, h("a", { class: "btn primary", href: "#/ledger" }, "See it on the ledger")));
    loadBook();
  }

  async function loadBook() {
    try {
      const lines = (await bookLines()).slice(0, 12);
      book.replaceChildren(...(lines.length ? lines.map((l) => h("li", {}, h("div", {}, l.line), h("div", { class: "meta" }, l.who + ", " + l.when))) : [h("li", { class: "muted" }, "Nobody has signed yet. Be the first.")]));
    } catch {
      book.replaceChildren(h("li", { class: "muted" }, "The book could not be read right now."));
    }
  }

  setTimeout(() => { preview(); loadBook(); });

  return h("div", { class: "wrap" }, h("section", { class: "try" },
    h("div", {},
      h("h1", { style: "font-size:clamp(34px,4.4vw,48px)" }, "Sign the Tavern Book"),
      h("p", { class: "lede" }, "One short line, on chain for good. You need no GNOT: the Tavern Book's sponsor pays the fee and the storage."),
      h("label", { for: "line" }, "Your line"),
      input,
      h("p", { class: "hint" }, "Plain text, up to 140 bytes."),
      err,
      h("div", { class: "row-btns", style: "margin-top:18px" }, adenaBtn, guestBtn),
      status,
      h("p", { class: "guest" }, "As a guest, a key is made in this browser and kept here. It never leaves the page, and it only signs this one call."),
      h("h3", { style: "margin-top:40px" }, "In the book"),
      book),
    h("div", {}, stage)));
}
