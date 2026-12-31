import { createHmac } from "node:crypto";
import { X402_HEADERS } from "@ink402/shared";
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { SqliteStore } from "./sqlite-store.js";

const HOUR = 60 * 60_000;

/**
 * Cloudflare says who is calling, and callers can't change that. One home usually has 2^64 IPv6
 * addresses, so all of them count as one.
 */
function callerOf(c: Context): string {
  const address = c.req.header("cf-connecting-ip") ?? "unknown";
  if (!address.includes(":")) return address;
  const [start = "", end] = address.toLowerCase().split("::");
  const left = start ? start.split(":") : [];
  const right = end ? end.split(":") : [];
  const zeros = end === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array<string>(zeros).fill("0"), ...right].slice(0, 4).join(":");
}

interface Limit {
  name: string;
  perCaller: number;
  /** For everybody together, because each of these costs network fees or space. */
  inTotal: number;
}

/** The first one that fits a request counts. Everything is per hour. */
const LIMITS: { method: string; path: RegExp; limit: Limit }[] = [
  {
    method: "POST",
    path: /^\/api\/passkey\/account$/,
    limit: { name: "accounts", perCaller: 10, inTotal: 300 },
  },
  {
    method: "POST",
    path: /^\/api\/passkey\//,
    limit: { name: "devices", perCaller: 60, inTotal: 1000 },
  },
  {
    method: "POST",
    path: /^\/api\/(ledger|budget)\//,
    limit: { name: "ledger", perCaller: 30, inTotal: 300 },
  },
  {
    method: "POST",
    path: /^\/api\/auctions\//,
    limit: { name: "bids", perCaller: 120, inTotal: 2000 },
  },
  { method: "POST", path: /^\/api\/items$/, limit: { name: "items", perCaller: 20, inTotal: 300 } },
];
const PAYMENTS: Limit = { name: "payments", perCaller: 60, inTotal: 1000 };
const OTHER_CHANGES: Limit = { name: "changes", perCaller: 200, inTotal: 5000 };
const READS_PER_MINUTE = 400;

export function addLimits(app: Hono, store: SqliteStore, secret: string) {
  /** Reads are only counted in memory. A write for each of them would be slower than the read. */
  let reads = new Map<string, number>();
  let readsUntil = 0;

  app.use(
    "/api/*",
    bodyLimit({
      maxSize: 64 * 1024,
      onError: (c) => c.json({ error: "That's too large" }, 413),
    }),
  );

  app.use("/api/*", async (c, next) => {
    const caller = createHmac("sha256", secret).update(callerOf(c)).digest("hex").slice(0, 32);
    const { method, path } = c.req;
    const isPayment = method === "GET" && !!c.req.header(X402_HEADERS.paymentSignature);
    let wait = 0;
    if (method === "GET" && !isPayment) {
      if (Date.now() > readsUntil) {
        reads = new Map();
        readsUntil = Date.now() + 60_000;
      }
      const count = (reads.get(caller) ?? 0) + 1;
      reads.set(caller, count);
      if (count > READS_PER_MINUTE) wait = Math.ceil((readsUntil - Date.now()) / 1000);
    } else if (method !== "OPTIONS") {
      const { name, perCaller, inTotal } = isPayment
        ? PAYMENTS
        : (LIMITS.find((entry) => entry.method === method && entry.path.test(path))?.limit ??
          OTHER_CHANGES);
      // One caller who was turned away doesn't use up what everybody shares.
      wait =
        store.count(`${name}|${caller}`, perCaller, HOUR) ||
        store.count(`${name}|all`, inTotal, HOUR);
    }
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      const time = wait < 90 ? `${wait} seconds` : `${Math.ceil(wait / 60)} minutes`;
      return c.json({ error: `Too many requests. Try again in ${time}.` }, 429);
    }
    await next();
  });
}
