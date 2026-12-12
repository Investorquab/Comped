import { config, realmUrl } from "../config";
import { Stats, stats } from "../chain";
import { duration, explain, gnot, group, per, shortAddr } from "../format";
import { h, link, loading } from "../ui";

export function ledgerPage(): HTMLElement {
  const body = h("div", {}, loading());
  stats(0).then((s) => body.replaceChildren(...render(s))).catch((e) =>
    body.replaceChildren(h("p", { class: "banner" }, "The sponsor realm could not be read: " + (e as Error).message)));
  return h("div", { class: "wrap" }, h("section", { class: "sec" },
    h("h1", { style: "font-size:clamp(34px,4.4vw,48px);margin-bottom:10px" }, "The tab"),
    h("p", { class: "intro" }, "Everything the sponsor realm has paid for and refused, read live from the chain. The same numbers are on the realm's own page: ",
      link(realmUrl(config.sponsorPath), config.sponsorPath.replace(/^gno\.land/, "")), "."),
    body));
}

function render(s: Stats): HTMLElement[] {
  const r = s.rules;
  const out: HTMLElement[] = [];
  if (s.paused) out.push(h("p", { class: "banner" }, "Paused: no calls are covered until the owner resumes."));
  if (s.breakerOpen) out.push(h("p", { class: "banner" }, "Breaker open: coverage stopped itself after a bad hour. The owner resets it."));
  if (s.pendingAt) out.push(h("p", { class: "banner" }, "A change that loosens the rules takes effect at " + new Date(s.pendingAt * 1000).toUTCString() + "."));

  out.push(h("div", { class: "tiles" },
    tile(gnot(s.budget) + " GNOT", "budget left"),
    tile(group(s.covered), "calls covered"),
    tile(group(s.uniqueIdentities), "people and agents"),
    tile(gnot(s.totalSpend) + " GNOT", "spent in total"),
    tile(gnot(s.feeSpent), "on fees, GNOT"),
    tile(gnot(s.depositSpent), "on storage, GNOT"),
    tile(group(s.confirmed) + " / " + group(s.attested), "grants confirmed by the realm / attested by the operator"),
    tile(group(s.refused), "refused"),
  ));

  const codes = Object.entries(s.refusals).sort((a, b) => b[1] - a[1]);
  out.push(h("h2", {}, "Refused, by rule"));
  out.push(codes.length
    ? h("div", { class: "scroll" }, h("table", {}, h("thead", {}, h("tr", {}, h("th", {}, "Code"), h("th", {}, "What it means"), h("th", { class: "n" }, "Times"))),
        h("tbody", {}, ...codes.map(([c, n]) => h("tr", {}, h("td", { class: "mono" }, c), h("td", {}, explain(c).says), h("td", { class: "n" }, group(n)))))))
    : h("p", { class: "muted" }, "Nothing refused on chain yet. The relayer turns most refusals away before they reach the chain, so they cost nothing."));

  out.push(h("h2", { style: "margin-top:40px" }, "House rules, as set"));
  out.push(h("div", { class: "scroll" }, h("table", {}, h("tbody", {},
    ...r.allowed.map((a) => row("Covered call", `${a.pkgPath.split("/").pop()}.${a.func}: gas up to ${group(a.maxGas)}, storage up to ${gnot(a.maxDeposit)} GNOT, arguments up to ${a.maxArgsBytes} bytes`)),
    row("Most for one call", gnot(r.grantCap) + " GNOT"),
    row("Per person, per " + per(r.window), `${gnot(r.identityWindowCap)} GNOT and ${r.maxCallsPerWindow} calls`),
    row("Per person, ever", gnot(r.identityTotalCap) + " GNOT"),
    row("Wait between calls", duration(r.cooldown)),
    row("Whole project, per " + per(r.window), gnot(r.projectWindowCap) + " GNOT"),
    row("Whole project, ever", gnot(r.projectTotalCap) + " GNOT"),
    row("Kept in reserve", gnot(r.reserveFloor) + " GNOT"),
    r.newUsersOnly ? row("Newcomers only", "holding at most " + gnot(r.newUserMaxBalance) + " GNOT") : null,
    r.firstTimeOnly ? row("First call only", "one covered call per address") : null,
    r.requireVoucher ? row("Identity", "a login voucher from the project is required") : null,
    r.oneOpenGrant ? row("Open grants", "one at a time, used within " + duration(r.grantTTL)) : null,
    row("Unused grants allowed", `${r.maxStrikes}, then no more`),
    row("Breaker", `over ${gnot(r.breakerMaxSpend)} GNOT or ${r.breakerMaxRefusals} refusals in ${duration(r.breakerPeriod)}`),
    row("Loosening waits", duration(r.loosenDelay)),
  ))));

  out.push(h("h2", { style: "margin-top:40px" }, "Recent"));
  out.push(s.recent.length
    ? h("div", { class: "scroll" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}, "Time, UTC"), h("th", { class: "n" }, "Block"), h("th", {}, "What"), h("th", {}, "Who"), h("th", { class: "n" }, "Fee"), h("th", { class: "n" }, "Storage"))),
        h("tbody", {}, ...s.recent.map((e) => h("tr", {},
          h("td", { class: "num" }, new Date(e.at * 1000).toISOString().slice(5, 16).replace("T", " ")),
          h("td", { class: "n" }, group(e.height)),
          h("td", {}, e.code ? "refused: " + e.code : e.kind + (e.mode && e.kind === "covered" ? " (" + e.mode + ")" : "")),
          h("td", { class: "mono" }, e.user ? shortAddr(e.user) : ""),
          h("td", { class: "n" }, e.kind === "covered" ? gnot(e.fee) : ""),
          h("td", { class: "n" }, e.kind === "covered" ? gnot(e.deposit) : ""))))))
    : h("p", { class: "muted" }, "Nothing yet. ", link("#/try", "Be the first"), "."));

  out.push(h("p", { class: "fine", style: "margin-top:24px" }, `Owner ${shortAddr(s.owner)} · operator ${shortAddr(s.operator)} · amounts in GNOT`));
  return out;
}

function tile(v: string, label: string) {
  return h("div", {}, h("b", {}, v), h("span", {}, label));
}
function row(k: string, v: string) {
  return h("tr", {}, h("th", { scope: "row", style: "text-transform:none;letter-spacing:0;font-size:15px;color:var(--chalk-2);width:38%" }, k), h("td", {}, v));
}
