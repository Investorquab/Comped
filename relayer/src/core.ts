// Pure helpers shared by the relayer's endpoints. Nothing here talks to the
// chain, so it is all unit-tested.

export interface GasPrice {
  num: bigint; // ugnot
  den: bigint; // per this much gas
  marginPct: bigint; // the realm's FeeMarginPct
}

export const MAINNET_PRICE: GasPrice = { num: 1n, den: 1000n, marginPct: 120n };

function ceilDiv(a: bigint, b: bigint): bigint {
  return (a + b - 1n) / b;
}

// maxFee mirrors comped.Config.MaxFee in gno/p/comped/v0/config.gno:
// ceil(gas * num / den), then the margin, rounded up.
export function maxFee(gas: bigint, p: GasPrice): bigint {
  return ceilDiv(ceilDiv(gas * p.num, p.den) * p.marginPct, 100n);
}

export interface CallSpec {
  pkgPath: string;
  func: string;
  args: string[];
}

const ADDR = /^g1[02-9ac-hj-np-z]{38}$/;
const PKG = /^gno\.land\/r\/[a-z0-9_\/.-]{1,120}$/;
const FUNC = /^[A-Z][A-Za-z0-9_]{0,63}$/;

export function isAddress(s: unknown): s is string {
  return typeof s === "string" && ADDR.test(s);
}

// checkCall rejects malformed input before any chain work. The realm's rules
// decide what is covered; this only keeps junk away from the simulator.
export function checkCall(c: unknown, maxArgsBytes = 1024): CallSpec {
  const o = c as Partial<CallSpec> | null;
  if (!o || typeof o !== "object") throw new BadRequest("call is missing");
  if (typeof o.pkgPath !== "string" || !PKG.test(o.pkgPath)) throw new BadRequest("call.pkgPath must be a realm path");
  if (typeof o.func !== "string" || !FUNC.test(o.func)) throw new BadRequest("call.func must be an exported function name");
  const args = o.args ?? [];
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw new BadRequest("call.args must be strings");
  if (args.length > 16) throw new BadRequest("too many args");
  if (argsBytes(args) > maxArgsBytes) throw new BadRequest("args too large");
  return { pkgPath: o.pkgPath, func: o.func, args: args as string[] };
}

export function argsBytes(args: string[]): number {
  return args.reduce((n, a) => n + Buffer.byteLength(a, "utf8"), 0);
}

export class BadRequest extends Error {}

export class Refused extends Error {
  constructor(public code: string, public detail: string) {
    super(code + (detail ? " " + detail : ""));
  }
}

// parseString reads a qeval result such as `("covered 253262" string)`.
export function parseString(qeval: string): string {
  const m = qeval.match(/^\("((?:[^"\\]|\\.)*)" string\)/);
  if (!m) throw new Error("unexpected qeval result: " + qeval.slice(0, 120));
  return JSON.parse('"' + m[1] + '"');
}

export function parseInt64(qeval: string): bigint {
  const m = qeval.match(/^\((-?\d+) (?:int|int64|uint64)\)/);
  if (!m) throw new Error("unexpected qeval result: " + qeval.slice(0, 120));
  return BigInt(m[1]);
}

// dryRunVerdict turns the realm's DryRun answer into covered/refused.
export function dryRunVerdict(s: string): { covered: true; amount: bigint } | { covered: false; code: string; detail: string } {
  const c = s.match(/^covered (\d+)$/);
  if (c) return { covered: true, amount: BigInt(c[1]) };
  const r = s.match(/^refused (\S+)\s*(.*)$/);
  if (r) return { covered: false, code: r[1], detail: r[2] };
  return { covered: false, code: "unknown", detail: s };
}

// goStringLiteral quotes a value for a qeval expression.
export function goStringLiteral(s: string): string {
  return JSON.stringify(s);
}

// Headroom the relayer adds to a measured call. A covered call also runs
// the project's Confirm, and the Tavern Book's tree can rebalance, so the
// user's real numbers vary a little from the operator's probe.
export function withHeadroom(gas: bigint, deposit: bigint): { gas: bigint; deposit: bigint } {
  return { gas: (gas * 3n) / 2n, deposit: deposit + deposit / 10n + 10_000n };
}

// A small fixed-window limiter keyed by client address.
export class RateLimiter {
  private hits = new Map<string, { start: number; n: number }>();
  constructor(private perWindow: number, private windowMs: number) {}
  allow(key: string, now = Date.now()): boolean {
    const h = this.hits.get(key);
    if (!h || now - h.start >= this.windowMs) {
      this.hits.set(key, { start: now, n: 1 });
      if (this.hits.size > 10_000) this.prune(now);
      return true;
    }
    h.n++;
    return h.n <= this.perWindow;
  }
  private prune(now: number) {
    for (const [k, h] of this.hits) if (now - h.start >= this.windowMs) this.hits.delete(k);
  }
}

// Mutex serialises everything the operator key signs, so two requests never
// sign with the same sequence number.
export class Mutex {
  private last: Promise<unknown> = Promise.resolve();
  run<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.last.then(fn, fn);
    this.last = next.catch(() => undefined);
    return next;
  }
}
