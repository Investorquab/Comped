import { config } from "../config";
import { stats } from "../chain";
import { duration, gnot, group, per } from "../format";
import { tab } from "../tab";
import { h, link } from "../ui";

export function home(): HTMLElement {
  const proof = h("div", { class: "proof", "aria-label": "From the live ledger" },
    ...["calls covered", "people and agents", "GNOT spent on fees and storage", "refused, by rule"].map((s) =>
      h("a", { href: "#/ledger" }, h("b", {}, "..."), h("span", {}, s))));
  const worst = h("p", { class: "formula" }, "Reading this project's settings...");

  stats().then((s) => {
    const vals = [group(s.covered), group(s.uniqueIdentities), gnot(s.totalSpend), group(s.refused)];
    proof.querySelectorAll("b").forEach((b, i) => (b.textContent = vals[i]));
    const r = s.rules;
    worst.replaceChildren(
      "One identity, unused grants: ", n(gnot(r.worstCaseUnused >= 0 ? r.worstCaseUnused : 0)), " GNOT, once.", h("br"),
      "Whole project, per ", per(r.window), ": at most ", n(gnot(r.projectWindowCap)), " GNOT.", h("br"),
      "Bad hour: the breaker stops at ", n(gnot(r.breakerMaxSpend)), " GNOT.", h("br"),
      "Loosening a rule: ", n(duration(r.loosenDelay)), " of public notice.");
  }).catch(() => {
    proof.querySelectorAll("b").forEach((b) => (b.textContent = "-"));
    worst.replaceChildren("The sponsor realm could not be read right now. Its rules are on its ", link("#/ledger", "ledger page"), ".");
  });

  return h("div", {},
    h("div", { class: "wrap" },
      h("section", { class: "hero" },
        h("div", {},
          h("h1", {}, "Your first call on gno.land is on the house."),
          h("p", { class: "lede" }, "Any Gno project can pay for its newcomers' calls: the fee and the storage, nothing else, under rules written on chain where anyone can read them."),
          h("div", { class: "row-btns" }, h("a", { class: "btn primary", href: "#/try" }, "Try free"), h("a", { class: "btn ghost", href: "#/kit" }, "Set up your project")),
          h("p", { class: "fine", style: "margin-top:18px" }, "Works with Adena, gnokey, Go, JS, bots, and with no wallet at all.")),
        tab({ project: "Tavern Book", user: "g1x7...k4d2", title: "Sign the Tavern Book", call: 'tavernbook.Sign("Two pints and a song for the house")', fee: "15311", deposit: "239240", state: "comped" })),
      proof,
      h("section", { class: "sec" },
        h("h2", {}, "Two ways to pay, one set of rules"),
        h("p", { class: "intro" }, "Adena signs only its own messages, so it gets a grant of the exact amount. Everything else gets co-signed: the sponsor signs first and pays the fee in the same transaction."),
        h("div", { class: "two" },
          h("div", { class: "card" }, h("h3", {}, "Grant, for Adena"), h("div", { class: "who" }, "people with a browser wallet"),
            h("ol", { class: "steps" },
              h("li", {}, h("span", {}, "You ask to make one call. The relayer measures it on a dry run.")),
              h("li", {}, h("span", {}, "The sponsor realm checks every rule, then sends you exactly the fee plus the storage.")),
              h("li", {}, h("span", {}, "You sign the call in Adena as usual. The project's realm confirms it ran.")))),
          h("div", { class: "card" }, h("h3", {}, "Co-sign, for everything else"), h("div", { class: "who" }, "Go, JS, bots, guest keys"),
            h("ol", { class: "steps" },
              h("li", {}, h("span", {}, "The relayer builds one transaction: ", h("code", {}, "Admit"), ", the storage deposit to you, your call.")),
              h("li", {}, h("span", {}, "You sign. Your SDK checks the transaction first: you are never the fee payer.")),
              h("li", {}, h("span", {}, "The sponsor signs in front and broadcasts. One block, nothing left open.")))))),
      h("section", { class: "sec" },
        h("h2", {}, "House rules"),
        h("p", { class: "intro" }, "Every rule runs in the sponsor realm, before any coin moves. The relayer asks the realm first and only sends what it would cover, so a refusal costs the sponsor nothing."),
        h("div", { class: "rules" },
          rule("Who", [b("New users only"), " by balance, ", b("first time only"), ", a ", b("blocklist"), ", and optional ", b("identity vouchers"), " so five addresses of one person count as one."]),
          rule("What", [b("Allowed calls"), " by realm and function, ", b("no coins attached"), ", ", b("plain calls only"), ", one call per transaction."]),
          rule("How much", [b("Exact amount"), ": never more than fee plus storage. Caps on ", b("gas"), ", ", b("storage"), ", ", b("arguments"), ", and per call."]),
          rule("How often", [b("Cooldown"), ", ", b("calls per window"), ", a ", b("budget per identity"), " per window and for life."]),
          rule("Grants", [b("One open grant"), " per identity. Unused in time, it becomes a ", b("strike"), ". Too many strikes and that identity is done."]),
          rule("Owner safety", ["A ", b("breaker"), " stops spending in a bad hour. Loosening any rule ", b("waits"), ", in public. The operator key can never withdraw."]))),
      h("section", { class: "sec worst" },
        h("div", {}, h("h2", {}, "The worst case, in numbers"),
          h("p", { class: "intro" }, "What a farmer can take before the rules stop them, read live from this project's settings. The rule tester checks any call against them."),
          worst),
        h("div", { class: "scroll" }, h("table", {},
          h("thead", {}, h("tr", {}, h("th", {}, "Who"), h("th", {}, "Can move money?"))),
          h("tbody", {},
            tr("Owner", "Withdraw, to the owner only. Loosen rules after the delay."),
            tr("Operator key", "Only what the rules cover. Can pause, never unpause or withdraw."),
            tr("User", "Only the grant they were sent, for the one call."),
            tr("Relayer server", "Holds the operator key. Nothing more."))))),
      h("section", { class: "sec" },
        h("h2", {}, "What runs today, and what does not"),
        h("ul", { class: "limits" },
          h("li", {}, b("Network: "), config.network, ". The live realm is ", link("#/ledger", "on the ledger page"), "."),
          h("li", {}, b("Adena cannot co-sign yet"), ", so Adena users get a grant and keep any unused storage headroom, a few hundredths of a GNOT."),
          h("li", {}, b("Realms already deployed"), " cannot confirm a call. The operator attests it instead, and the ledger counts those apart."),
          h("li", {}, b("A new address costs the sponsor more than its call"), ": the ledger's own storage, about 1 GNOT, paid as a deposit by the operator."),
          h("li", {}, b("Not audited by a third party."), " Our own attack tests and their results are in the ", link(config.repo, "repository"), "."))),
      h("section", { class: "sec" },
        h("h2", {}, "Try it, then read the tab"),
        h("div", { class: "row-btns" }, h("a", { class: "btn primary", href: "#/try" }, "Try free"), h("a", { class: "btn ghost", href: "#/kit" }, "The kit"), h("a", { class: "btn ghost", href: config.repo, target: "_blank", rel: "noopener" }, "GitHub")))));
}

const b = (s: string) => h("b", {}, s);
const n = (s: string) => h("span", { class: "n" }, s);
function rule(title: string, body: (string | HTMLElement)[]) {
  return h("div", {}, h("h4", {}, title), h("p", {}, ...body));
}
function tr(a: string, c: string) {
  return h("tr", {}, h("td", {}, a), h("td", {}, c));
}
