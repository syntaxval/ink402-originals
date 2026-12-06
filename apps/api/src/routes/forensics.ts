import { getStellarExplorerTxUrl, STELLAR_NETWORKS } from "@ink402/shared";
import { verifyEd25519AuthEntrySignature } from "@ink402/signers";
import { Hono } from "hono";
import {
  verifyAudioWithSidecar,
  verifyImageWithSidecar,
  verifyVideoAbWithSidecar,
} from "../autograph-client.js";
import type { Ink402Store } from "../store.js";
import { createEntitlementToken } from "../x402.js";

export function createForensicsRouter(deps: {
  store: Ink402Store;
  ensureSeeded: () => Promise<void>;
}) {
  const { store, ensureSeeded } = deps;
  const router = new Hono();

  /**
   * Cross-Device Entitlement Recovery:
   * Buyer signs a short challenge proving ownership of buyerAddress; server checks Postgres
   * and re-issues an X-Entitlement-Token for $0.00 USDC.
   */
  router.post("/entitlements/recover", async (c) => {
    await ensureSeeded();
    const body = (await c.req.json().catch(() => null)) as {
      itemSlug?: string;
      buyerAddress?: string;
      timestamp?: number;
      signature?: string;
    } | null;

    if (!body?.itemSlug || !body.buyerAddress || !body.timestamp || !body.signature) {
      return c.json({ error: "Missing recovery parameters" }, 400);
    }

    if (Math.abs(Date.now() - body.timestamp) > 5 * 60_000) {
      return c.json({ error: "Recovery challenge expired" }, 400);
    }

    const msg = new TextEncoder().encode(
      `ink402:recover:${body.itemSlug}:${body.buyerAddress}:${body.timestamp}`,
    );
    const valid = await verifyEd25519AuthEntrySignature(body.buyerAddress, msg, body.signature);
    if (!valid) {
      return c.json({ error: "Invalid ownership signature" }, 401);
    }

    const record = await store.getEntitlement(body.itemSlug, body.buyerAddress);
    if (!record) {
      return c.json({ error: "No prior purchase found for this wallet" }, 404);
    }

    const entitlementToken = createEntitlementToken(body.itemSlug, body.buyerAddress);
    return c.json({ entitlementToken, txHash: record.txHash, autographId: record.autographId });
  });

  router.get("/autographs/:autographId", async (c) => {
    await ensureSeeded();
    const record = await store.getAutograph(c.req.param("autographId"));
    if (!record) {
      return c.json({ verified: false, error: "Autograph ID not found" }, 404);
    }
    return c.json({
      verified: true,
      autograph: record,
      explorerUrl: getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash),
    });
  });

  router.post("/autographs/verify-image", async (c) => {
    await ensureSeeded();
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) {
      return c.json({ error: "Expected multipart form field 'file' with media" }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const nameLower = file.name.toLowerCase();
    const typeLower = file.type.toLowerCase();

    if (typeLower.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/.test(nameLower)) {
      const extracted = await verifyVideoAbWithSidecar(bytes, file.name);
      const record = extracted.autographId ? await store.getAutograph(extracted.autographId) : null;
      return c.json({
        mediaType: "video",
        detected: extracted.detected,
        autographId: extracted.autographId,
        confidence: extracted.confidence,
        crcValid: extracted.detected,
        blocksSampled: extracted.segmentsSampled,
        variantSequence: extracted.variantSequence,
        matchedPurchase: record,
        explorerUrl: record
          ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash)
          : null,
      });
    }

    if (typeLower.startsWith("audio/") || /\.(wav|mp3|m4a|ogg|flac|aac)$/.test(nameLower)) {
      const extracted = await verifyAudioWithSidecar(bytes, file.name);
      const record = extracted.autographId ? await store.getAutograph(extracted.autographId) : null;
      return c.json({
        mediaType: "audio",
        detected: extracted.detected,
        autographId: extracted.autographId,
        confidence: extracted.confidence,
        crcValid: extracted.crcValid,
        blocksSampled: extracted.framesSampled,
        matchedPurchase: record,
        explorerUrl: record
          ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash)
          : null,
      });
    }

    const extracted = await verifyImageWithSidecar(bytes, file.name);
    const record = extracted.autographId ? await store.getAutograph(extracted.autographId) : null;

    return c.json({
      mediaType: "image",
      detected: extracted.detected,
      autographId: extracted.autographId,
      confidence: extracted.confidence,
      crcValid: extracted.crcValid,
      blocksSampled: extracted.blocksSampled,
      matchedPurchase: record,
      explorerUrl: record ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash) : null,
    });
  });

  return router;
}
