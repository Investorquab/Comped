// Pure helpers: number formatting, the realm's answers, the rule names.

const UGNOT_PER_GNOT = 1_000_000n;

// gnot formats ugnot as GNOT with six decimals: 254551 -> "0.254551".
export function gnot(ugnot: bigint | number | string): string {
  let v = BigInt(ugnot);
  const neg = v < 0n;
  if (neg) v = -v;
  const whole = v / UGNOT_PER_GNOT;
  const frac = (v % UGNOT_PER_GNOT).toString().padStart(6, "0");
  return (neg ? "-" : "") + group(whole.toString()) + "." + frac;
}

// group adds thousands separators: 1204117 -> "1,204,117".
export function group(n: bigint | number | string): string {
  const s = BigInt(n).toString();
  const neg = s.startsWith("-");
  const d = neg ? s.slice(1) : s;
  return (neg ? "-" : "") + d.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function shortAddr(a: string): string {
  return a.length > 14 ? a.slice(0, 6) + "..." + a.slice(-4) : a;
}

export function shortHash(h: string): string {
  return h.length > 16 ? h.slice(0, 8) + "..." + h.slice(-5) : h;
}

export function duration(seconds: number): string {
  if (seconds % 86400 === 0 && seconds >= 86400) return plural(seconds / 86400, "day");
  if (seconds % 3600 === 0 && seconds >= 3600) return plural(seconds / 3600, "hour");
  if (seconds % 60 === 0 && seconds >= 60) return plural(seconds / 60, "minute");
  return plural(seconds, "second");
}

// per reads a window as a phrase: 86400 -> "day", 7200 -> "2 hours".
export function per(seconds: number): string {
  const d = duration(seconds);
  return d.startsWith("1 ") ? d.slice(2) : d;
}

function plural(n: number, unit: string): string {
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}

// readString unwraps a vm/qeval string result: ("..." string) -> ...
export function readString(qeval: string): string {
  const m = qeval.match(/^\("((?:[^"\\]|\\.)*)" string\)\s*$/s);
  if (!m) throw new Error("unexpected answer from the chain");
  return JSON.parse('"' + m[1] + '"');
}

export function readInt(qeval: string): number {
  const m = qeval.match(/^\((-?\d+) int(?:64)?\)/);
  if (!m) throw new Error("unexpected answer from the chain");
  return Number(m[1]);
}

// The Tavern Book's rule for a line, mirrored so people see the problem
// before anything is sent.
export function checkLine(line: string): string | null {
  const t = line.trim();
  if (!t) return "Write something first.";
  if (new TextEncoder().encode(t).length > 140) return "Keep it under 140 bytes.";
  if (/[\n\r|<>\[\]`*_#!\\]/.test(t)) return "Plain text on one line, please: no markdown characters.";
  return null;
}

export interface BookLine {
  who: string;
  when: string;
  line: string;
}

// parseBook reads the Tavern Book's Render page.
export function parseBook(md: string): BookLine[] {
  const out: BookLine[] = [];
  for (const l of md.split("\n")) {
    const m = l.match(/^- \*\*(.+?)\*\*, (.+?): (.*)$/);
    if (m) out.push({ who: m[1], when: m[2], line: m[3] });
  }
  return out;
}

// What each refusal code means, in plain words, and which group of the
// house rules it belongs to.
export const RULES: Record<string, { group: string; says: string; stops: string }> = {
  paused: { group: "Owner safety", says: "The owner has paused coverage.", stops: "Spending while the owner looks into something." },
  breaker_open: { group: "Owner safety", says: "The breaker tripped: too much spent or refused in a short time.", stops: "A fast drain. Coverage stops itself until the owner resets it." },
  call_not_allowed: { group: "What", says: "This call is not on the list the sponsor pays for.", stops: "Using the budget for anything but the project's own calls." },
  call_fails: { group: "What", says: "The call fails when run, so there is nothing to pay for.", stops: "Paying for calls that would fail anyway." },
  coins_attached: { group: "What", says: "The call sends coins, and covered calls cannot.", stops: "Routing the sponsor's money into a payment." },
  not_plain_call: { group: "What", says: "Only plain calls are covered, not scripts or package uploads.", stops: "Running arbitrary code on the sponsor's tab." },
  too_many_messages: { group: "What", says: "One covered call per transaction.", stops: "Packing many calls into one sponsored transaction." },
  gas_over_cap: { group: "How much", says: "The call needs more gas than the cap for it.", stops: "Inflating the fee." },
  deposit_over_cap: { group: "How much", says: "The call stores more than the cap for it.", stops: "Filling storage at the sponsor's cost." },
  args_too_large: { group: "How much", says: "The arguments are too long.", stops: "Storing large data at the sponsor's cost." },
  amount_not_exact: { group: "How much", says: "The amount asked is not exactly the fee plus the storage.", stops: "Asking for more than the call costs." },
  grant_over_cap: { group: "How much", says: "One call would cost more than the most the sponsor pays for one.", stops: "Expensive calls on a small budget." },
  identity_window_budget: { group: "How often", says: "You have used your budget for this window.", stops: "One person taking a large share." },
  identity_lifetime_budget: { group: "How often", says: "You have used your budget for good.", stops: "One person coming back forever." },
  cooldown: { group: "How often", says: "One covered call at a time: wait a little.", stops: "Draining the budget with many quick calls." },
  rate_limit: { group: "How often", says: "Too many covered calls in this window.", stops: "Scripts that call in a loop." },
  project_window_budget: { group: "How much", says: "The project has spent its budget for this window.", stops: "Losing more than one window's budget, whatever happens." },
  project_total_budget: { group: "How much", says: "The project has spent its whole budget.", stops: "Spending past what the owner set aside." },
  reserve_floor: { group: "How much", says: "The budget is down to its reserve.", stops: "Running the realm dry." },
  not_new_user: { group: "Who", says: "This wallet already holds GNOT, so it does not need covering.", stops: "Established accounts taking newcomer money." },
  not_first_time: { group: "Who", says: "This address has had its covered call.", stops: "Repeat use by one address." },
  blocked: { group: "Who", says: "This address or identity is blocked.", stops: "Known abusers." },
  voucher_missing: { group: "Who", says: "This project asks for a login voucher.", stops: "Many addresses from one person." },
  voucher_invalid: { group: "Who", says: "The login voucher does not check out.", stops: "Forged identities." },
  voucher_expired: { group: "Who", says: "The login voucher has expired.", stops: "Old vouchers reused." },
  voucher_mismatch: { group: "Who", says: "The voucher is for another address.", stops: "Sharing one voucher between addresses." },
  grant_already_open: { group: "Grants", says: "You already have a grant waiting to be used.", stops: "Collecting grants without using them." },
  struck_out: { group: "Grants", says: "Too many grants went unused.", stops: "Farming grants and keeping the money." },
};

export function explain(code: string) {
  return RULES[code] ?? { group: "House rules", says: "The sponsor's rules said no.", stops: "" };
}
