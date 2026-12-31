import { DurableObject } from "cloudflare:workers";
import { Hono } from "hono";
import { createApp } from "./app.js";
import { AuctionHouse } from "./cloudflare/auction-house.js";
import { readConfig, systemAccount } from "./cloudflare/config.js";
import { addLimits } from "./cloudflare/limits.js";
import { cloudflarePlatform } from "./cloudflare/platform.js";
import { SHOP } from "./cloudflare/shop.js";
import { type Sql, SqliteStore } from "./cloudflare/sqlite-store.js";
import { StellarTestnetRelayer } from "./stellar-testnet.js";

interface Env {
  SERVER: DurableObjectNamespace<Ink402Originals>;
}

/**
 * The public demo's server: the same app as on your own machine, on testnet, with its own database.
 * There is only one of it, so it can send one transaction per account at a time.
 */
export class Ink402Originals extends DurableObject<Env> {
  private readonly app = new Hono();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    const config = readConfig(env as unknown as Record<string, unknown>);
    if (process.env.ENTITLEMENT_SECRET !== config.tokenSecret) {
      throw new Error("The tokens would be signed with the wrong secret");
    }
    const shop = SHOP.map((item) => ({
      ...item,
      creatorAddress: config.accounts[`creator:${item.paidLike ?? item.slug}`] ?? "",
    }));
    const store = new SqliteStore(ctx.storage.sql as unknown as Sql, shop, (role) =>
      systemAccount(config, role),
    );
    store.dropOld();
    const relayer = new StellarTestnetRelayer(store, { isSetUp: true });
    const later = (work: Promise<unknown>) => ctx.waitUntil(work);
    const platform = cloudflarePlatform({
      store,
      later,
      onVisit: () => later(auctionHouse.check()),
    });
    const auctionHouse = new AuctionHouse(store, relayer, platform);

    addLimits(this.app, store, config.tokenSecret);
    this.app.route("/", createApp({ store, relayer, platform }));
  }

  override async fetch(request: Request): Promise<Response> {
    const answer = Promise.resolve(this.app.fetch(request));
    // If the visitor closes the page during a payment, it still has to be written down.
    this.ctx.waitUntil(answer.catch(() => {}));
    return answer;
  }
}

export default {
  /** The website sends requests to the server itself. This is for running it alone. */
  fetch: (request: Request, env: Env) =>
    env.SERVER.get(env.SERVER.idFromName("main")).fetch(request),
};
