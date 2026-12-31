import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  stampAudioWithSidecar,
  stampImageWithSidecar,
  stitchVideoAbWithSidecar,
} from "./autograph-client.js";
import type { SeededCatalogItem } from "./store.js";
import { stampContentWithAutograph } from "./x402.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const AUTOGRAPH_CACHE_DIR = join(__dirname, "../../../.data/autographs");

export async function stampContentWithAutographAsync(
  item: SeededCatalogItem,
  buyerAddress: string,
  txHash: string,
  fixedAutographId?: string,
): Promise<{
  stampedContent: string;
  autographId: string;
  autographedSha256: string;
  psnrDb?: number;
  stitchMs?: number;
  variantSequence?: string;
}> {
  const autographId = fixedAutographId ?? randomBytes(8).toString("hex");

  // 1. 64-bit A/B Pre-Segmented Video: instant `-c copy` re-stitching + disk cache!
  if (item.kind === "video" && item.autographTier === "perceptual") {
    const cachePath = join(AUTOGRAPH_CACHE_DIR, `${autographId}.mp4`);
    if (fixedAutographId && existsSync(cachePath)) {
      const cachedBytes = readFileSync(cachePath);
      return {
        stampedContent: `data:video/mp4;base64,${cachedBytes.toString("base64")}`,
        autographId,
        autographedSha256: createHash("sha256").update(cachedBytes).digest("hex"),
      };
    }

    const res = await stitchVideoAbWithSidecar(item.slug, autographId);
    mkdirSync(AUTOGRAPH_CACHE_DIR, { recursive: true });
    writeFileSync(cachePath, Buffer.from(res.videoBase64, "base64"));
    return {
      stampedContent: `data:${res.mimeType};base64,${res.videoBase64}`,
      autographId: res.autographId,
      autographedSha256: res.autographedSha256,
      stitchMs: res.stitchMs,
      variantSequence: res.variantSequence,
    };
  }

  // 2. 64-bit FFT Perceptual Audio Watermarking (compact .m4a AAC 192k) + disk cache!
  if (item.kind === "audio" && item.binaryMaster && item.autographTier === "perceptual") {
    const cachePath = join(AUTOGRAPH_CACHE_DIR, `${autographId}.m4a`);
    if (fixedAutographId && existsSync(cachePath)) {
      const cachedBytes = readFileSync(cachePath);
      return {
        stampedContent: `data:audio/mp4;base64,${cachedBytes.toString("base64")}`,
        autographId,
        autographedSha256: createHash("sha256").update(cachedBytes).digest("hex"),
      };
    }

    const res = await stampAudioWithSidecar(item.binaryMaster, "master.bin", autographId);
    mkdirSync(AUTOGRAPH_CACHE_DIR, { recursive: true });
    writeFileSync(cachePath, Buffer.from(res.audioBase64, "base64"));
    return {
      stampedContent: `data:${res.mimeType};base64,${res.audioBase64}`,
      autographId: res.autographId,
      autographedSha256: res.autographedSha256,
    };
  }

  // 3. 64-bit DCT Perceptual Image Watermarking + disk cache!
  if (item.binaryMaster && item.autographTier === "perceptual") {
    const cachePath = join(AUTOGRAPH_CACHE_DIR, `${autographId}.png`);
    if (fixedAutographId && existsSync(cachePath)) {
      const cachedBytes = readFileSync(cachePath);
      return {
        stampedContent: `data:image/png;base64,${cachedBytes.toString("base64")}`,
        autographId,
        autographedSha256: createHash("sha256").update(cachedBytes).digest("hex"),
      };
    }

    try {
      const res = await stampImageWithSidecar(item.binaryMaster, autographId);
      mkdirSync(AUTOGRAPH_CACHE_DIR, { recursive: true });
      writeFileSync(cachePath, Buffer.from(res.imageBase64, "base64"));
      return {
        stampedContent: `data:${res.mimeType};base64,${res.imageBase64}`,
        autographId: res.autographId,
        autographedSha256: res.autographedSha256,
        psnrDb: res.psnrDb,
      };
    } catch (err) {
      console.warn(
        "[ink402-api] Autograph sidecar unavailable; falling back to unwatermarked master:",
        err instanceof Error ? err.message : err,
      );
    }
  }

  return stampContentWithAutograph(item, buyerAddress, txHash, autographId);
}
