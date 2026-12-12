import { CompedClient } from "@comped/sdk";
import { config } from "../config";
import { explain, gnot, group } from "../format";
import { h } from "../ui";

export function testerPage(): HTMLElement {
  const client = new CompedClient(config.relayer);
  const pkg = h("input", { id: "pkg", value: config.bookPath, spellcheck: "false" }) as HTMLInputElement;
  const fn = h("input", { id: "fn", value: "Sign", spellcheck: "false" }) as HTMLInputElement;
  const args = h("textarea", { id: "args", spellcheck: "false" }, "Two pints and a song for the house") as HTMLTextAreaElement;
  const user = h("input", { id: "user", placeholder: "g1...", spellcheck: "false", value: "g1jg8mtutu9khhfwc4nxmuhcpftf0pajdhfvsqf5" }) as HTMLInputElement;
  const mode = h("select", { id: "mode" }, h("option", { value: "grant" }, "Grant (Adena)"), h("option", { value: "cosign" }, "Co-sign (everything else)")) as HTMLSelectElement;
  const out = h("div", { "aria-live": "polite" });
  const run = h("button", { class: "btn primary", type: "submit" }, "Run dry run") as HTMLButtonElement;

  const form = h("form", {},
    h("label", { for: "pkg" }, "Realm"), pkg,
    h("label", { for: "fn" }, "Function"), fn,
    h("label", { for: "args" }, "Arguments, one per line"), args,
    h("label", { for: "user" }, "Caller address"), user,
    h("p", { class: "hint" }, "The realm judges this address as it stands now: its balance, its history, its open grants."),
    h("label", { for: "mode" }, "Way to pay"), mode,
    h("div", { style: "margin-top:20px" }, run));

  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!config.relayer) { out.replaceChildren(h("p", { class: "banner" }, "No relayer is configured for this page.")); return; }
    run.disabled = true;
    out.replaceChildren(h("p", { class: "muted" }, "Measuring the call and asking the realm..."));
    try {
      const a = args.value.split("\n").filter((l, i, all) => l !== "" || all.length === 1);
      const q = await client.quote(user.value.trim(), { pkgPath: pkg.value.trim(), func: fn.value.trim(), args: a }, mode.value as "grant" | "cosign");
      const facts = h("table", {}, h("tbody", {},
        tr("Gas, with headroom", group(q.gasWanted)),
        tr("Fee", gnot(q.fee) + " GNOT"),
        tr("Storage, with headroom", gnot(q.maxDeposit) + " GNOT"),
        tr("Total the sponsor pays", gnot(q.amount) + " GNOT")));
      if (q.covered) {
        out.replaceChildren(h("div", { class: "ok" }, h("b", {}, "Covered. "), "The sponsor realm would pay for this call."), facts);
      } else {
        const r = explain(q.code ?? "");
        out.replaceChildren(h("div", { class: "refused" }, h("b", {}, q.code), ": ", r.says, q.detail ? h("div", { class: "fine" }, q.detail) : null),
          h("p", { class: "fine" }, r.stops ? r.group + ". This rule stops: " + r.stops : ""),
          q.amount !== "0" ? facts : h("span"));
      }
    } catch (e) {
      out.replaceChildren(h("div", { class: "refused" }, (e as Error).message));
    } finally {
      run.disabled = false;
    }
  });

  return h("div", { class: "wrap" }, h("section", { class: "try" },
    h("div", {},
      h("h1", { style: "font-size:clamp(34px,4.4vw,48px)" }, "Rule tester"),
      h("p", { class: "lede" }, "Ask the sponsor realm what it would do with any call, before anyone signs or spends. The call runs on a dry run to measure it, and the realm answers with the same rules it uses for real."),
      form),
    h("div", {}, h("h3", { style: "margin-bottom:12px" }, "The realm's answer"), out,
      h("p", { class: "fine", style: "margin-top:18px" }, "Nothing is written on chain by a dry run. The relayer still rate-limits it."))));
}

function tr(k: string, v: string) {
  return h("tr", {}, h("td", {}, k), h("td", { class: "n" }, v));
}
