import { config } from "../config";
import { copyBlock, h, link } from "../ui";

export function kitPage(): HTMLElement {
  const sponsor = config.sponsorPath.replace("/tavernbook", "/sponsor");
  return h("div", { class: "wrap" },
    h("section", { class: "sec" },
      h("h1", { style: "font-size:clamp(34px,4.4vw,48px);margin-bottom:10px" }, "The kit"),
      h("p", { class: "intro" }, "Four parts, all in the ", link(config.repo, "repository"), ": the comped library (rules, ledger, vouchers), a sponsor realm you copy and deploy under your own address, the relayer that holds your operator key, and the SDK for your web page or bot.")),
    h("section", { class: "sec" },
      h("h2", {}, "1. Your sponsor realm"),
      h("p", { class: "intro" }, "Copy gno/r/sponsor, set the calls you pay for in DefaultConfig, and deploy. The script simulates each package first and leaves test files out."),
      copyBlock(`git clone ${config.repo} && cd Comped
# set your address in the gnomod.toml files, then:
COMPED_KEY=mykey COMPED_REMOTE=https://rpc.gno.land:443 COMPED_CHAIN_ID=gnoland-1 \\
  ./scripts/deploy.sh`),
      h("p", { class: "intro" }, "Fund it, and hand the day-to-day key to an operator that can only spend within the rules:"),
      copyBlock(`gnokey maketx call -pkgpath ${sponsor} -func Fund -send 50000000ugnot \\
  -gas-fee 20000ugnot -gas-wanted 20000000 -broadcast -chainid gnoland-1 -remote https://rpc.gno.land:443 mykey
gnokey maketx call -pkgpath ${sponsor} -func SetOperator -args <operator address> \\
  -gas-fee 20000ugnot -gas-wanted 20000000 -broadcast -chainid gnoland-1 -remote https://rpc.gno.land:443 mykey`)),
    h("section", { class: "sec" },
      h("h2", {}, "2. One line in your realm"),
      h("p", { class: "intro" }, "So an Adena grant closes as soon as the call runs. Realms you cannot change still work: the operator attests the call instead, and the ledger shows it apart."),
      copyBlock(`import "gno.land/r/<your address>/comped/sponsor"

func Sign(cur realm, line string) {
	// ... your code ...
	caller := cur.Previous().Address()
	if sponsor.HasOpenGrant(caller) && sponsor.CanConfirm(cur.PkgPath()) {
		sponsor.Confirm(cross(cur), caller)
	}
}`)),
    h("section", { class: "sec" },
      h("h2", {}, "3. The relayer"),
      h("p", { class: "intro" }, "A small Node server. It simulates every call, asks your realm for a verdict, and signs only what the realm would cover. The operator key lives in its environment, never in a file in the repo."),
      copyBlock(`cd relayer && npm ci && npm run build
COMPED_RPC_URL=https://rpc.gno.land:443 \\
COMPED_SPONSOR_PATH=${sponsor} \\
COMPED_OPERATOR_MNEMONIC="..." \\
COMPED_ALLOW_ORIGIN=https://your.site \\
npm start`)),
    h("section", { class: "sec" },
      h("h2", {}, "4. Your page or bot"),
      h("p", { class: "intro" }, "Guest keys and anything you hold a key for: co-sign. Adena: a grant, then an ordinary call in the wallet."),
      copyBlock(`import { CompedClient, guestWallet, connectWallet, adenaCall } from "@comped/sdk";

const comped = new CompedClient("https://your.site/relay");
const call = { pkgPath: "${config.bookPath}", func: "Sign", args: ["hello"] };

// no wallet: a key made and kept in this browser
const guest = await connectWallet(await guestWallet(localStorage), "https://rpc.gno.land:443");
await comped.cosign(guest, call);

// Adena: the sponsor sends the exact amount, the user signs as usual
await adenaCall(comped, window.adena, userAddress, call);`),
      h("p", { class: "fine" }, "gnokey cannot add a second signature to a transaction, so command-line users co-sign through the SDK or Go (see test/integration in the repo for the Go version).")),
    h("section", { class: "sec" },
      h("h2", {}, "Compared with the alternatives"),
      h("div", { class: "scroll" }, h("table", {},
        h("thead", {}, h("tr", {}, h("th", {}), h("th", {}, "Comped"), h("th", {}, "Realm sponsorship in the protocol (gno PR 5382)"), h("th", {}, "Cosmos fee grants"))),
        h("tbody", {},
          tr("Needs a chain upgrade", "No. Works on gno.land today.", "Yes. Open since March 2026.", "Yes, a protocol module."),
          tr("Pays storage, not only gas", "Yes, the exact deposit.", "Yes, by design.", "No storage deposit concept."),
          tr("Rules", "Per identity, per window, per call, breaker, delayed loosening.", "Set by the realm.", "Spend limit, period, allowed messages."),
          tr("Works with Adena", "Yes, through grants.", "Once wallets support it.", "Not applicable."),
          tr("Public ledger", "Yes, on chain.", "Not specified.", "No."))))));
}

function tr(a: string, ...cells: string[]) {
  return h("tr", {}, h("th", { scope: "row", style: "text-transform:none;letter-spacing:0;font-size:15px;color:var(--chalk)" }, a), ...cells.map((c) => h("td", {}, c)));
}
