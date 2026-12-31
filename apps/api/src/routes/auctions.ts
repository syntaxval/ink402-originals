import { Hono } from "hono";
import { resolveRequestRpId } from "../lib/rp-id.js";
import { isSignedIn } from "../lib/session.js";
import type { Platform } from "../platform.js";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { Ink402Store, SeededCatalogItem } from "../store.js";
import { type AutographRecord, createEntitlementToken } from "../x402.js";
import { mayManage } from "./studio.js";

/** End an auction on Stellar. The winner's copy is theirs from then on. */
export async function settleAuction(
  deps: {
    store: Ink402Store;
    relayer: StellarTestnetRelayer;
    platform: Platform;
    seededSlugs: string[];
  },
  item: SeededCatalogItem,
) {
  const { store, relayer, platform, seededSlugs } = deps;
  const settled = await relayer.settleEnglishAuction(item.slug, seededSlugs);
  if (!settled.winner) return { settled };

  const stamped = await platform.stamp(item, settled.winner, settled.txHash);
  const settledAtIso = new Date().toISOString();
  const autograph: AutographRecord = {
    autographId: stamped.autographId,
    itemSlug: item.slug,
    creatorAddress: item.creatorAddress,
    buyerAddress: settled.winner,
    txHash: settled.txHash,
    originalSha256: item.originalSha256,
    autographedSha256: stamped.autographedSha256,
    tier: item.autographTier,
    settledAtIso,
  };
  await store.saveAutograph(autograph);
  await store.saveEntitlement({
    itemSlug: item.slug,
    buyerAddress: settled.winner,
    txHash: settled.txHash,
    nonce: `auction-${item.slug}-${settled.txHash.slice(0, 12)}`,
    amountUsdc: settled.winningBidUsdc,
    autographId: stamped.autographId,
    grantedAtIso: settledAtIso,
  });
  return { settled, autograph };
}

export function createAuctionsRouter(deps: {
  store: Ink402Store;
  relayer: StellarTestnetRelayer | null;
  mode: "live" | "simulated";
  seededSlugs: string[];
  ensureSeeded: () => Promise<void>;
  platform: Platform;
}) {
  const { store, relayer, mode, seededSlugs, ensureSeeded, platform } = deps;
  const router = new Hono();

  router.get("/:slug", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ active: false });
    }
    const auction = await relayer.getEnglishAuction(c.req.param("slug"), seededSlugs);
    if (!auction) return c.json({ active: false }, 404);
    return c.json({ active: true, auction });
  });

  router.post("/:slug/bid/prepare", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      bidderAddress?: unknown;
      amountUsdc?: unknown;
    } | null;
    const bidderAddress = typeof body?.bidderAddress === "string" ? body.bidderAddress.trim() : "";
    const amountUsdc = typeof body?.amountUsdc === "string" ? body.amountUsdc.trim() : "";
    if (!bidderAddress || !/^\d+(\.\d{1,7})?$/.test(amountUsdc)) {
      return c.json({ error: "Valid bidderAddress and amountUsdc required" }, 400);
    }
    try {
      const prepared = await relayer.prepareEnglishBid({
        bidderAddress,
        itemSlug: c.req.param("slug"),
        amountUsdc,
        creatorSlugs: seededSlugs,
      });
      return c.json(
        prepared.authScheme === "soroban_passkey_auth"
          ? { ...prepared, rpId: resolveRequestRpId(c) }
          : prepared,
      );
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to prepare bid" }, 400);
    }
  });

  router.post("/:slug/bid/submit", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      bidderAddress?: string;
      signedTransactionXdr?: string;
      authEntryXdr?: string;
      webauthn?: {
        credentialId?: string;
        signatureBase64: string;
        authenticatorDataBase64: string;
        clientDataJsonBase64: string;
      };
      signatureExpirationLedger?: number;
    } | null;
    if (!body?.bidderAddress) {
      return c.json({ error: "bidderAddress is required" }, 400);
    }
    try {
      const result = await relayer.submitEnglishBid({
        bidderAddress: body.bidderAddress,
        itemSlug: c.req.param("slug"),
        signedTransactionXdr: body.signedTransactionXdr,
        authEntryXdr: body.authEntryXdr,
        webauthn: body.webauthn,
        signatureExpirationLedger: body.signatureExpirationLedger,
        creatorSlugs: seededSlugs,
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to submit bid" }, 400);
    }
  });

  router.post("/:slug/settle", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const slug = c.req.param("slug");
    const item = await store.getItemBySlug(slug);
    if (!item) return c.json({ error: "Item not found" }, 404);

    try {
      const result = await settleAuction({ store, relayer, platform, seededSlugs }, item);
      // Anybody may end an auction, but only the winner gets to open the prize.
      const { winner } = result.settled;
      const isWinner = winner !== null && (await isSignedIn(c, store, winner));
      return c.json({
        settled: result.settled,
        entitlementToken: isWinner ? createEntitlementToken(slug, winner) : undefined,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to settle auction" },
        400,
      );
    }
  });

  router.post("/:slug/cancel", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const slug = c.req.param("slug");
    const item = await store.getItemBySlug(slug);
    if (!item || !mayManage(platform, c, item)) return c.json({ error: "Item not found" }, 404);

    try {
      const cancelled = await relayer.cancelAndRefundEnglishAuction(slug, seededSlugs);
      await store.updateItem(slug, { archived: true });
      return c.json({ cancelled });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to cancel auction" },
        400,
      );
    }
  });

  return router;
}
