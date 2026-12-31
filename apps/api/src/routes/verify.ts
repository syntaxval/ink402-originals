import { getStellarExplorerTxUrl, STELLAR_NETWORKS } from "@ink402/shared";
import { Hono } from "hono";
import {
  verifyAudioWithSidecar,
  verifyImageWithSidecar,
  verifyVideoAbWithSidecar,
} from "../autograph-client.js";
import type { Ink402Store } from "../store.js";

/** Reads the hidden ID from an uploaded file, with the watermark service. */
export function createVerifyRouter(deps: {
  store: Ink402Store;
  ensureSeeded: () => Promise<void>;
}) {
  const { store, ensureSeeded } = deps;
  const router = new Hono();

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
