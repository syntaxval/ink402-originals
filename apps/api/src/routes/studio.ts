import { calculateCurrentPriceUsdc, type PricingRule } from "@ink402/shared";
import { type Context, Hono } from "hono";
import type { Platform } from "../platform.js";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { Ink402Store, SeededCatalogItem } from "../store.js";

/** On a public server you only manage what you published from this browser. */
export const mayManage = (platform: Platform, c: Context, item: SeededCatalogItem) =>
  !platform.isPublic || (!!item.shelf && item.shelf === platform.shelfOf?.(c));

export function createStudioRouter(deps: {
  store: Ink402Store;
  relayer: StellarTestnetRelayer | null;
  mode: "live" | "simulated";
  seededSlugs: string[];
  ensureSeeded: () => Promise<void>;
  platform: Platform;
}) {
  const { store, relayer, mode, seededSlugs, ensureSeeded, platform } = deps;
  const router = new Hono();

  /**
   * Creator Studio: List all items (including archived) with private Postgres sales analytics.
   */
  router.get("/studio/items", async (c) => {
    await ensureSeeded();
    const [allItems, stats] = await Promise.all([
      store.listItems({ includeArchived: true }),
      store.getItemSalesStats(),
    ]);
    const studioItems = allItems
      .filter((item) => mayManage(platform, c, item))
      .map((item) => {
        const s = stats[item.slug] ?? {
          salesCount: 0,
          totalRevenueUsdc: "0.00",
          lastSaleAtIso: null,
        };
        return {
          id: item.id,
          slug: item.slug,
          title: item.title,
          creatorName: item.creatorName,
          creatorAddress: item.creatorAddress,
          kind: item.kind,
          accessMode: item.accessMode,
          pricing: item.pricing,
          currentPriceUsdc: calculateCurrentPriceUsdc(item.pricing),
          summary: item.summary,
          previewPayload: item.previewPayload,
          autographTier: item.autographTier,
          archived: Boolean(item.archived),
          salesCount: s.salesCount,
          totalRevenueUsdc: s.totalRevenueUsdc,
          lastSaleAtIso: s.lastSaleAtIso,
        };
      });
    return c.json({ items: studioItems });
  });

  /**
   * Creator Studio: Safe Commerce metadata/price edit & soft-unpublish (archive).
   * Never deletes master files or revokes existing buyers' entitlements.
   */
  router.patch("/items/:slug", async (c) => {
    await ensureSeeded();
    const slug = c.req.param("slug");
    const existing = await store.getItemBySlug(slug);
    if (!existing || !mayManage(platform, c, existing)) {
      return c.json({ error: "Item not found" }, 404);
    }
    const body = (await c.req.json().catch(() => null)) as {
      title?: unknown;
      summary?: unknown;
      priceUsdc?: unknown;
      archived?: unknown;
    } | null;
    if (!body) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const patch: {
      title?: string;
      summary?: string;
      pricing?: PricingRule;
      archived?: boolean;
    } = {};

    if (typeof body.title === "string" && body.title.trim()) {
      patch.title = body.title.trim();
    }
    if (typeof body.summary === "string" && body.summary.trim()) {
      patch.summary = body.summary.trim();
    }
    if (typeof body.archived === "boolean") {
      // Anti-rug-pull guard: never archive an active 1-of-1 English auction that has bids
      if (
        body.archived &&
        existing.pricing.type === "english_auction" &&
        mode === "live" &&
        relayer
      ) {
        try {
          const liveAuction = await relayer.getEnglishAuction(slug, seededSlugs);
          if (liveAuction && liveAuction.bidCount > 0 && !liveAuction.settled) {
            return c.json(
              {
                error:
                  "Cannot unpublish an active 1-of-1 auction with live bids (anti-rug-pull protection).",
              },
              409,
            );
          }
        } catch {
          // Ignore RPC lookup failure if auction wasn't initialized on-chain
        }
      }
      patch.archived = body.archived;
    }
    if (typeof body.priceUsdc === "string" && body.priceUsdc.trim()) {
      const nextPrice = body.priceUsdc.trim();
      if (!/^\d+(\.\d{1,7})?$/.test(nextPrice) || Number(nextPrice) <= 0) {
        return c.json({ error: "Valid positive USD price is required" }, 400);
      }
      if (existing.pricing.type === "fixed") {
        patch.pricing = { type: "fixed", priceUsdc: nextPrice };
      } else if (existing.pricing.type === "pwyw") {
        patch.pricing = {
          ...existing.pricing,
          minPriceUsdc: nextPrice,
        };
      } else {
        return c.json({ error: "Live auction pricing cannot be edited after launch." }, 409);
      }
    }

    const updated = await store.updateItem(slug, patch);
    if (!updated) {
      return c.json({ error: "Failed to update item" }, 500);
    }
    return c.json({
      id: updated.id,
      slug: updated.slug,
      title: updated.title,
      summary: updated.summary,
      pricing: updated.pricing,
      currentPriceUsdc: calculateCurrentPriceUsdc(updated.pricing),
      archived: Boolean(updated.archived),
    });
  });

  return router;
}
