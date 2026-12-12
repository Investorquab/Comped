// A tiny DOM helper and the pieces every page shares.
type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, string | number | boolean | EventListener | undefined>;

export function h(tag: string, attrs: Attrs = {}, ...children: (Child | Child[])[]): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function svg(markup: string): Element {
  const t = document.createElement("template");
  t.innerHTML = markup.trim();
  return t.content.firstElementChild!;
}

export const LOGO = `<svg class="mark" width="28" height="28" viewBox="0 0 32 32" aria-hidden="true"><rect x="3" y="5" width="20" height="24" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M8 13h10M8 18h10" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M6 25c6-1 14-6 22-15" stroke="#B8913A" stroke-width="3" stroke-linecap="round" fill="none"/></svg>`;

export function link(href: string, text: string, cls = ""): HTMLElement {
  const external = /^https?:/.test(href);
  return h("a", { href, class: cls || undefined, target: external ? "_blank" : undefined, rel: external ? "noopener" : undefined }, text);
}

export function copyBlock(code: string, label = "Copy"): HTMLElement {
  const btn = h("button", { class: "copy", type: "button" }, label);
  btn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code);
      btn.textContent = "Copied";
    } catch {
      btn.textContent = "Select and copy";
    }
    setTimeout(() => (btn.textContent = label), 1600);
  });
  return h("div", { class: "code" }, h("pre", {}, h("code", {}, code)), btn);
}

export function loading(text = "Reading the chain"): HTMLElement {
  return h("p", { class: "muted", role: "status" }, text, "...");
}
