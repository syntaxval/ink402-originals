import { DatabaseSync } from "node:sqlite";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { readFees } from "./fees.js";
import { addLimits } from "./limits.js";
import { cloudflarePlatform, matchFilm } from "./platform.js";
import { SHOP, SHOP_SLUGS } from "./shop.js";
import { type Sql, SqliteStore } from "./sqlite-store.js";

const BUYER = "CAX33OQHOYX5RU5EDPNDF3VVCSUTJYNV47PEZ4GL4JHBSE2GKNBRWD7A";
const CREATOR = "GD6GYV7Q3LBPXZQ7U2UMCFEXDQPWOQSWRPFW2MJDIRWXJPQHWZQB3GCI";
const ID = "deadbeef12345678";

function openStore() {
  const database = new DatabaseSync(":memory:");
  const sql: Sql = {
    exec(query, ...values) {
      if (query.includes("CREATE TABLE")) {
        database.exec(query);
        return { toArray: () => [] };
      }
      const rows = database.prepare(query).all(...values);
      return { toArray: () => rows };
    },
  };
  const shop = SHOP.map((item) => ({ ...item, creatorAddress: CREATOR }));
  return new SqliteStore(sql, shop, () => null);
}

/** The demo server without Stellar. The payments are checked by `check:demo`. */
function startDemo() {
  const store = openStore();
  const platform = cloudflarePlatform({ store, later: () => {}, onVisit: () => {} });
  const app = new Hono();
  addLimits(app, store, "secret");
  app.route("/", createApp({ store, platform, relayer: null }));
  return { app, store };
}

function photoForm() {
  const form = new FormData();
  const fields = {
    title: "My ridge",
    creatorName: "Ann",
    creatorAddress: CREATOR,
    summary: "A photo",
    kind: "photo",
    accessMode: "unlock_once",
    pricingType: "fixed",
    priceUsdc: "0.25",
  };
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return form;
}

describe("the public demo server", () => {
  it("doesn't open a purchase for somebody who only knows the buyer's address", async () => {
    const { app, store } = startDemo();
    await store.saveEntitlement({
      itemSlug: "banana-cake",
      buyerAddress: BUYER,
      autographId: ID,
      txHash: "tx",
      nonce: "nonce",
      amountUsdc: "0.10",
      grantedAtIso: "2026-12-30T00:00:00.000Z",
    });
    const response = await app.request("/api/items/banana-cake", {
      headers: { "X-Payer-Address": BUYER },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ owned: true });
  });

  it("shows a retired item only to the people who own it", async () => {
    const { app, store } = startDemo();
    const slugs = async () => {
      const response = await app.request(`/api/catalog?buyer=${BUYER}`);
      const { items } = (await response.json()) as { items: { slug: string }[] };
      return items.map(({ slug }) => slug);
    };
    expect(await slugs()).not.toContain("matterhorn");
    expect((await app.request("/api/items/matterhorn")).status).toBe(410);
    await store.saveEntitlement({
      itemSlug: "matterhorn",
      buyerAddress: BUYER,
      autographId: ID,
      txHash: "tx",
      nonce: "nonce",
      amountUsdc: "0.50",
      grantedAtIso: "2026-12-30T00:00:00.000Z",
    });
    expect(await slugs()).toContain("matterhorn");
  });

  it("knows who gets the money for every item", () => {
    for (const { slug, paidLike } of SHOP) expect(SHOP_SLUGS).toContain(paidLike ?? slug);
  });

  it("shows a visitor's drop only in the browser that published it", async () => {
    const { app } = startDemo();
    const published = await app.request("/api/items", { method: "POST", body: photoForm() });
    expect(published.status).toBe(201);
    const { item } = (await published.json()) as { item: { slug: string } };
    const cookie = published.headers.getSetCookie()[0]?.split(";")[0] ?? "";

    const slugs = async (headers: Record<string, string>) => {
      const { items } = (await (await app.request("/api/catalog", { headers })).json()) as {
        items: { slug: string }[];
      };
      return items.map(({ slug }) => slug);
    };
    expect(await slugs({ cookie })).toContain(item.slug);
    expect(await slugs({})).not.toContain(item.slug);
    expect((await app.request(`/api/items/${item.slug}`)).status).toBe(404);
  });

  it("never shows a whole text in the preview", async () => {
    const { app } = startDemo();
    const form = photoForm();
    form.set("kind", "essay");
    form.set("contentText", "Snow on the ridge.");
    const published = await app.request("/api/items", { method: "POST", body: form });
    const { item } = (await published.json()) as { item: { previewPayload: { teaser: string } } };
    expect(item.previewPayload.teaser).toBe("Snow o…");
  });

  it("refuses large uploads and too many of them", async () => {
    const { app } = startDemo();
    const large = photoForm();
    large.append("file", new File([new Uint8Array(100_000)], "photo.jpg"));
    const headers = { "content-length": "101000" };
    const refused = await app.request("/api/items", { method: "POST", body: large, headers });
    expect(refused.status).toBe(413);

    for (let i = 0; i < 20; i++) {
      const { status } = await app.request("/api/items", { method: "POST", body: photoForm() });
      expect(status).toBe(201);
    }
    const last = await app.request("/api/items", { method: "POST", body: photoForm() });
    expect(last.status).toBe(429);
  });
});

describe("readFees", () => {
  const charged = { p50: "8458", p80: "37829", p95: "214810", max: "13522547" };
  const horizon = {
    last_ledger: "6531969",
    last_ledger_base_fee: "100",
    ledger_capacity_usage: "0.3",
    fee_charged: charged,
  };

  it("turns the answer from Horizon into numbers", async () => {
    const fees = JSON.parse(await readFees(async () => Response.json(horizon)));
    expect(fees).toMatchObject({ ledger: 6531969, baseFee: 100, paid: { p50: 8458, p95: 214810 } });
  });

  it("fails if Horizon does, so nobody pays for it", async () => {
    await expect(readFees(async () => new Response("", { status: 503 }))).rejects.toThrow("503");
  });
});

describe("matchFilm", () => {
  const bits = BigInt(`0x${ID}`).toString(2).padStart(64, "0");
  const flip = (count: number) =>
    [...bits].map((bit, i) => (i < count ? String(1 - Number(bit)) : bit)).join("");

  it("finds the buyer with a few wrong slices, and nobody with many", () => {
    const ids = ["0123456789abcdef", ID];
    expect(matchFilm(flip(4), ids)).toEqual({ autographId: ID, agree: 60 });
    expect(matchFilm(flip(20), ids).autographId).toBeNull();
  });
});
