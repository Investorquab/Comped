// HTTP front for the relayer. Three endpoints, JSON in and out:
//   POST /v1/quote           {mode, user, call}           -> QuoteAnswer (spends nothing)
//   POST /v1/grant           {user, call}                 -> GrantAnswer
//   POST /v1/cosign/prepare  {user, pubKey, call}         -> PrepareAnswer
//   POST /v1/cosign/submit   {id, pubKey, signature}      -> {hash, height}
//   GET  /v1/health
import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { BadRequest, RateLimiter, Refused, checkCall, isAddress } from "./core.js";
import { Relayer } from "./relayer.js";
import { errText } from "./chain.js";

export interface ServerOptions {
  allowOrigin: string; // the web app's origin, or "*"
  perMinute: number;
  trustProxy: boolean; // read X-Forwarded-For (behind a reverse proxy only)
}

const MAX_BODY = 8 * 1024;

export function makeServer(r: Relayer, o: ServerOptions) {
  const limiter = new RateLimiter(o.perMinute, 60_000);
  return createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", o.allowOrigin);
    res.setHeader("Access-Control-Allow-Headers", "content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Cache-Control", "no-store");
    if (req.method === "OPTIONS") return end(res, 204);
    try {
      if (req.method === "GET" && req.url === "/v1/health") return json(res, 200, { ok: true });
      if (req.method !== "POST") return json(res, 404, { error: "not_found" });
      if (!limiter.allow(clientKey(req, o.trustProxy))) return json(res, 429, { error: "rate_limited" });
      const body = await readJson(req);
      switch (req.url) {
        case "/v1/quote": {
          const user = mustAddress(body.user);
          const mode = body.mode === "cosign" ? "cosign" : "grant";
          return json(res, 200, await r.quote(mode, user, checkCall(body.call)));
        }
        case "/v1/grant": {
          const user = mustAddress(body.user);
          return json(res, 200, await r.grant(user, checkCall(body.call)));
        }
        case "/v1/cosign/prepare": {
          const user = mustAddress(body.user);
          const pub = mustPubKey(body.pubKey);
          return json(res, 200, await r.prepare(user, pub, checkCall(body.call)));
        }
        case "/v1/cosign/submit": {
          if (typeof body.id !== "string" || !/^[0-9a-f]{32}$/.test(body.id)) throw new BadRequest("id is missing");
          if (typeof body.signature !== "string" || body.signature.length > 200) throw new BadRequest("signature is missing");
          mustPubKey(body.pubKey);
          return json(res, 200, await r.submit(body.id, { pubKey: body.pubKey as string, signature: body.signature }));
        }
        default:
          return json(res, 404, { error: "not_found" });
      }
    } catch (e) {
      if (e instanceof BadRequest) return json(res, 400, { error: "bad_request", detail: e.message });
      if (e instanceof Refused) return json(res, 403, { error: "refused", code: e.code, detail: e.detail });
      console.error(new Date().toISOString(), req.url, errText(e));
      return json(res, 502, { error: "chain_error" });
    }
  });
}

function mustAddress(v: unknown): string {
  if (!isAddress(v)) throw new BadRequest("user must be a g1 address");
  return v;
}

function mustPubKey(v: unknown): Uint8Array {
  if (typeof v !== "string") throw new BadRequest("pubKey is missing");
  const b = Buffer.from(v, "base64");
  if (b.length !== 33 || (b[0] !== 2 && b[0] !== 3)) throw new BadRequest("pubKey must be a compressed secp256k1 key, base64");
  return new Uint8Array(b);
}

export function clientKey(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const f = req.headers["x-forwarded-for"];
    // the last entry is the one our own proxy added; earlier ones come from
    // the client and can be anything
    if (typeof f === "string" && f) return f.split(",").pop()!.trim();
  }
  return req.socket.remoteAddress ?? "unknown";
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  if (!(req.headers["content-type"] ?? "").startsWith("application/json")) throw new BadRequest("send application/json");
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY) throw new BadRequest("body too large");
    chunks.push(c as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new BadRequest("body is not a JSON object");
  }
}

function json(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

function end(res: ServerResponse, status: number) {
  res.statusCode = status;
  res.end();
}
