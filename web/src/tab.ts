// The tab: the product's object. One call, its real price, and what
// happened to it.
import { gnot } from "./format";
import { h } from "./ui";

export interface TabInput {
  project: string;
  user?: string;
  title: string;
  call: string;
  fee: string; // ugnot
  deposit: string; // ugnot
  state: "before" | "comped" | "landed";
  landed?: { hash: string; height: string; href?: string | null; left?: number };
  animate?: boolean;
}

export function tab(t: TabInput): HTMLElement {
  const total = BigInt(t.fee) + BigInt(t.deposit);
  const comped = t.state !== "before";
  const price = (v: string) => h("span", { class: comped ? "was num" : "num" }, gnot(v) + " GNOT");
  const head = h("div", { class: "head" }, h("span", {}, "Tab · " + t.project), h("span", { class: "num" }, t.user ?? (comped ? "comped" : "before")));
  const totalRow = comped
    ? h("div", { class: "r total" }, h("span", {}, "You pay"),
        h("span", {}, h("span", { class: "comp" + (t.animate ? " in" : "") }, "on the house"), h("span", { class: "zero num" }, "0 GNOT")))
    : h("div", { class: "r total" }, h("span", {}, "Total"), h("span", { class: "num" }, gnot(total) + " GNOT"));
  const why = h("details", {},
    h("summary", {}, "Why this amount?"),
    h("p", {}, "The fee is the gas the call needs, measured on a dry run, at the network's price, with headroom. The storage is the deposit gno.land charges for the bytes the call writes, also with headroom. The sponsor sends exactly the sum, and the realm refuses any other amount."));
  const el = h("div", { class: "tab" + (t.state === "landed" ? " landed" : ""), "aria-live": "polite" },
    head,
    h("div", { class: "call" }, t.title, h("small", {}, t.call)),
    h("div", { class: "r" }, h("span", {}, "Fee"), price(t.fee)),
    h("div", { class: "r" }, h("span", {}, "Storage"), price(t.deposit)),
    totalRow,
    h("div", { class: "by" }, "Paid by ", h("b", {}, t.project), " from its sponsor realm. Covers this one call, nothing else."),
    t.state === "before" ? why : null,
  );
  if (t.landed) {
    el.append(h("dl", {},
      h("dt", {}, "Transaction"), h("dd", { class: "mono" }, t.landed.href ? h("a", { href: t.landed.href, target: "_blank", rel: "noopener" }, t.landed.hash) : t.landed.hash),
      h("dt", {}, "Block"), h("dd", {}, t.landed.height),
      t.landed.left !== undefined ? h("dt", {}, "Left in your wallet") : null,
      t.landed.left !== undefined ? h("dd", {}, gnot(t.landed.left) + " GNOT of unused headroom") : null,
    ));
  }
  return el;
}
