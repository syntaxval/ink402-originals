import { Hono } from "hono";
import { resolveRequestRpId } from "../lib/rp-id.js";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { Ink402Store } from "../store.js";
import {
  type AutographRecord,
  createEntitlementToken,
  stampContentWithAutographAsync,
} from "../x402.js";

export function createAuctionsRouter(deps: {
  store: Ink402Store;
  relayer: StellarTestnetRelayer | null;
  mode: "live" | "simulated";
  seededSlugs: string[];
  ensureSeeded: () => Promise<void>;
}) {
  const { store, relayer, mode, seededSlugs, ensureSeeded } = deps;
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
      const settled = await relayer.settleEnglishAuction(slug, seededSlugs);
      let entitlementToken: string | undefined;
      let autograph: AutographRecord | undefined;

      if (settled.winner) {
        const stamped = await stampContentWithAutographAsync(item, settled.winner, settled.txHash);
        const settledAtIso = new Date().toISOString();
        autograph = {
          autographId: stamped.autographId,
          itemSlug: slug,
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
          itemSlug: slug,
          buyerAddress: settled.winner,
          txHash: settled.txHash,
          nonce: `auction-${slug}-${settled.txHash.slice(0, 12)}`,
          amountUsdc: settled.winningBidUsdc,
          autographId: stamped.autographId,
          grantedAtIso: settledAtIso,
        });
        entitlementToken = createEntitlementToken(slug, settled.winner);
      }

      return c.json({
        settled,
        autograph,
        entitlementToken,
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
    if (!item) return c.json({ error: "Item not found" }, 404);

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
