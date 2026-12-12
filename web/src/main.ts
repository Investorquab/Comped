import "./polyfills";
import "./styles.css";
import { config } from "./config";
import { home } from "./pages/home";
import { kitPage } from "./pages/kit";
import { ledgerPage } from "./pages/ledger";
import { testerPage } from "./pages/tester";
import { tryPage } from "./pages/try";
import { LOGO, h, svg } from "./ui";

const routes: Record<string, { title: string; page: () => HTMLElement }> = {
  "/": { title: "Comped: the house covers your first call on gno.land", page: home },
  "/try": { title: "Try it free · Comped", page: tryPage },
  "/ledger": { title: "The tab · Comped", page: ledgerPage },
  "/test": { title: "Rule tester · Comped", page: testerPage },
  "/kit": { title: "The kit · Comped", page: kitPage },
};
const NAV: [string, string][] = [["/try", "Try"], ["/ledger", "Ledger"], ["/test", "Rule tester"], ["/kit", "Kit"]];

function header() {
  const nav = h("nav", { class: "nav", id: "nav", "aria-label": "Main" },
    ...NAV.map(([p, t]) => h("a", { href: "#" + p, "data-path": p }, t)),
    h("a", { href: config.repo, class: "gh", target: "_blank", rel: "noopener" }, "GitHub"));
  const menu = h("button", { class: "menu", type: "button", "aria-expanded": "false", "aria-controls": "nav" }, "Menu");
  menu.addEventListener("click", () => {
    const open = nav.classList.toggle("open");
    menu.setAttribute("aria-expanded", String(open));
  });
  const logo = h("a", { class: "logo", href: "#/" }, svg(LOGO), "Comped");
  document.getElementById("top")!.replaceChildren(h("div", { class: "top" }, h("div", { class: "wrap" }, logo, menu, nav)));
  document.getElementById("foot")!.replaceChildren(h("div", { class: "wrap" },
    h("span", {}, "Comped, a kit for gno.land projects. Open source."),
    h("span", {}, h("a", { href: config.repo, target: "_blank", rel: "noopener" }, "Source"), " · ", h("a", { href: "#/ledger" }, "Ledger"), " · network ", config.network)));
}

function route() {
  const path = location.hash.replace(/^#/, "") || "/";
  const r = routes[path] ?? routes["/"];
  document.title = r.title;
  const main = document.getElementById("main")!;
  main.replaceChildren(r.page());
  document.querySelectorAll<HTMLAnchorElement>("#nav a[data-path]").forEach((a) => {
    if (a.dataset.path === path) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current");
  });
  document.getElementById("nav")?.classList.remove("open");
  window.scrollTo(0, 0);
  if (path !== "/") main.focus({ preventScroll: true });
}

header();
window.addEventListener("hashchange", route);
route();
