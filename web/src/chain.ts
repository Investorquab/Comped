// Reads from the chain. Nothing here signs.
import { GnoJSONRPCProvider } from "@gnolang/gno-js-client";
import { config } from "./config";
import { BookLine, parseBook, readInt, readString } from "./format";

let provider: Promise<GnoJSONRPCProvider> | null = null;
export function rpc(): Promise<GnoJSONRPCProvider> {
  provider ??= GnoJSONRPCProvider.create(config.rpc);
  return provider;
}

export interface Rules {
  allowed: { pkgPath: string; func: string; maxGas: number; maxDeposit: number; maxArgsBytes: number }[];
  grantCap: number; window: number; identityWindowCap: number; identityTotalCap: number; cooldown: number;
  maxCallsPerWindow: number; projectWindowCap: number; projectTotalCap: number; reserveFloor: number;
  newUsersOnly: boolean; newUserMaxBalance: number; firstTimeOnly: boolean; requireVoucher: boolean;
  oneOpenGrant: boolean; grantTTL: number; maxStrikes: number; breakerPeriod: number; breakerMaxSpend: number;
  breakerMaxRefusals: number; loosenDelay: number; worstCaseUnused: number; worstCaseWindow: number;
}

export interface LedgerEvent {
  at: number; height: number; kind: string; mode: string; user: string; call: string;
  fee: number; deposit: number; code: string; note: string;
}

export interface Stats {
  realm: string; owner: string; operator: string; paused: boolean; breakerOpen: boolean;
  budget: number; windowSpend: number; totalSpend: number; feeSpent: number; depositSpent: number;
  covered: number; uniqueUsers: number; uniqueIdentities: number; confirmed: number; attested: number;
  openGrants: number; expired: number; refused: number; refusals: Record<string, number>;
  rules: Rules; pendingAt?: number; recent: LedgerEvent[];
}

let statsCache: { at: number; v: Promise<Stats> } | null = null;
export function stats(maxAgeMs = 10_000): Promise<Stats> {
  if (!statsCache || Date.now() - statsCache.at > maxAgeMs) {
    const v = rpc().then((p) => p.evaluateExpression(config.sponsorPath, "Stats()")).then((r) => JSON.parse(readString(r)) as Stats);
    v.catch(() => { statsCache = null; });
    statsCache = { at: Date.now(), v };
  }
  return statsCache.v;
}

export async function bookLines(): Promise<BookLine[]> {
  const p = await rpc();
  return parseBook(await p.getRenderOutput(config.bookPath, ""));
}

export async function bookCount(): Promise<number> {
  const p = await rpc();
  return readInt(await p.evaluateExpression(config.bookPath, "Count()"));
}

export async function balance(addr: string): Promise<number> {
  const p = await rpc();
  return p.getBalance(addr, "ugnot");
}
