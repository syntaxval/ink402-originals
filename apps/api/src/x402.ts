import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  calculateCurrentPriceUsdc,
  getStellarExplorerTxUrl,
  type PaymentReceipt,
  type PaymentRequiredChallenge,
  PaymentSignaturePayloadSchema,
  STELLAR_NETWORKS,
  USDC_CONTRACT_ADDRESSES,
  usdcToAtomicUnits,
} from "@ink402/shared";
import { verifyEd25519AuthEntrySignature } from "@ink402/signers";
import {
  stampAudioWithSidecar,
  stampImageWithSidecar,
  stitchVideoAbWithSidecar,
} from "./autograph-client.js";
import type { SeededCatalogItem } from "./catalog.js";

const ENTITLEMENT_SECRET = process.env.ENTITLEMENT_SECRET ?? "ink402-dev-entitlement-secret";
const __dirname = dirname(fileURLToPath(import.meta.url));
const AUTOGRAPH_CACHE_DIR = join(__dirname, "../../../.data/autographs");

export interface AutographRecord {
  autographId: string;
  itemSlug: string;
  creatorAddress: string;
  buyerAddress: string;
  txHash: string;
  originalSha256: string;
  autographedSha256: string;
  tier: "metadata" | "perceptual";
  settledAtIso: string;
}

export interface EntitlementRecord {
  itemSlug: string;
  buyerAddress: string;
  txHash: string;
  nonce: string;
  amountUsdc: string;
  autographId: string;
  grantedAtIso: string;
}

export interface DemoWalletState {
  address: string;
  balanceAtomic: bigint;
  createdAtIso: string;
}

/**
 * Build the canonical message bytes signed by the buyer's AppSigner.
 * Keeps client & server verification deterministic across browsers, CLI, and MCP agents.
 */
export function buildAuthChallengeMessage(params: {
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  itemSlug: string;
  payer: string;
  nonce: string;
  expirationLedger: number;
}): Uint8Array {
  const canonical = [
    "ink402:x402:v2",
    params.network,
    params.asset,
    params.payTo,
    params.amount,
    params.itemSlug,
    params.payer,
    params.nonce,
    String(params.expirationLedger),
  ].join("|");
  return new TextEncoder().encode(canonical);
}

export function buildPaymentRequiredChallenge(
  item: SeededCatalogItem,
  requestUrl: string,
): PaymentRequiredChallenge {
  const network = STELLAR_NETWORKS.testnet;
  const amountUsdc = calculateCurrentPriceUsdc(item.pricing);
  return {
    x402Version: 2,
    resource: {
      url: requestUrl,
      description: item.title,
      mimeType: item.mimeType,
    },
    accepts: [
      {
        scheme: "exact",
        network,
        asset: USDC_CONTRACT_ADDRESSES[network],
        amount: usdcToAtomicUnits(amountUsdc),
        amountUsdc,
        payTo: item.creatorAddress,
        maxTimeoutSeconds: 60,
        extra: {
          areFeesSponsored: true,
          itemId: item.id,
          accessMode: item.accessMode,
        },
      },
    ],
  };
}

export function encodeHeaderJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value), "utf8").toString("base64");
}

export function decodeHeaderJson(headerValue: string): unknown {
  const decoded = Buffer.from(headerValue, "base64").toString("utf8");
  return JSON.parse(decoded);
}

export function createEntitlementToken(itemSlug: string, buyerAddress: string): string {
  const payload = Buffer.from(JSON.stringify({ itemSlug, buyerAddress }), "utf8").toString(
    "base64url",
  );
  const sig = createHmac("sha256", ENTITLEMENT_SECRET).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyEntitlementToken(
  token: string,
): { itemSlug: string; buyerAddress: string } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  if (!payload || !sig) return null;

  const expected = createHmac("sha256", ENTITLEMENT_SECRET).update(payload).digest("base64url");
  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expected);
  if (sigBuf.length !== expectedBuf.length || !timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      itemSlug?: unknown;
      buyerAddress?: unknown;
    };
    if (typeof parsed.itemSlug === "string" && typeof parsed.buyerAddress === "string") {
      return { itemSlug: parsed.itemSlug, buyerAddress: parsed.buyerAddress };
    }
    return null;
  } catch {
    return null;
  }
}

export function stampContentWithAutograph(
  item: SeededCatalogItem,
  buyerAddress: string,
  txHash: string,
  fixedAutographId?: string,
): { stampedContent: string; autographId: string; autographedSha256: string } {
  // Compact 64-bit (16 hex char) forensic autograph ID — fits perceptual DCT/neural watermarks
  const autographId = fixedAutographId ?? randomBytes(8).toString("hex");

  let stampedContent: string;
  if (item.mimeType.startsWith("image/") && item.fullContent.startsWith("data:")) {
    // Never append text comments to binary base64 data URIs
    stampedContent = item.fullContent;
  } else if (item.mimeType === "image/svg+xml") {
    const metadataComment = `<!-- ink402-autograph id=${autographId} buyer=${buyerAddress} tx=${txHash} -->`;
    stampedContent = item.fullContent.replace("</svg>", `${metadataComment}\n</svg>`);
  } else if (item.mimeType === "application/json") {
    const parsed = JSON.parse(item.fullContent) as Record<string, unknown>;
    stampedContent = JSON.stringify(
      {
        ...parsed,
        _ink402Autograph: { autographId, buyerAddress, txHash },
      },
      null,
      2,
    );
  } else {
    stampedContent = `${item.fullContent}\n\n---\n<!-- ink402-autograph: ${autographId} | buyer: ${buyerAddress} | tx: ${txHash} -->\n`;
  }

  const autographedSha256 = createHash("sha256").update(stampedContent).digest("hex");
  return { stampedContent, autographId, autographedSha256 };
}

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

export async function verifyPaymentHeaderAndSettle(params: {
  rawPaymentHeader: string;
  item: SeededCatalogItem;
  usedNonces: Set<string>;
  demoWallets: Map<string, DemoWalletState>;
  useSidecar?: boolean;
}): Promise<
  | { ok: true; receipt: PaymentReceipt; stampedContent: string; autograph: AutographRecord }
  | { ok: false; status: 400 | 402 | 409; error: string }
> {
  const startedAt = Date.now();
  let parsedJson: unknown;
  try {
    parsedJson = decodeHeaderJson(params.rawPaymentHeader);
  } catch {
    return { ok: false, status: 400, error: "Malformed base64 PAYMENT-SIGNATURE header" };
  }

  const parsed = PaymentSignaturePayloadSchema.safeParse(parsedJson);
  if (!parsed.success) {
    return {
      ok: false,
      status: 400,
      error: `Invalid PAYMENT-SIGNATURE payload: ${parsed.error.issues[0]?.message ?? "schema error"}`,
    };
  }

  const sigPayload = parsed.data;
  if (params.usedNonces.has(sigPayload.nonce)) {
    return {
      ok: false,
      status: 409,
      error: "Payment nonce has already been settled (replay blocked)",
    };
  }
  if (!sigPayload.signature || !sigPayload.authEntryHash) {
    return {
      ok: false,
      status: 400,
      error: "Missing signature or authEntryHash for simulated mode",
    };
  }

  const network = STELLAR_NETWORKS.testnet;
  const amountUsdc = calculateCurrentPriceUsdc(params.item.pricing);
  const amountAtomic = usdcToAtomicUnits(amountUsdc);
  const asset = USDC_CONTRACT_ADDRESSES[network];

  const messageBytes = buildAuthChallengeMessage({
    network,
    asset,
    payTo: params.item.creatorAddress,
    amount: amountAtomic,
    itemSlug: params.item.slug,
    payer: sigPayload.payer,
    nonce: sigPayload.nonce,
    expirationLedger: sigPayload.expirationLedger,
  });

  const isSimulatedPasskey =
    sigPayload.payer.startsWith("C") && sigPayload.mode === "testnet_simulated";
  if (!isSimulatedPasskey) {
    const validSig = await verifyEd25519AuthEntrySignature(
      sigPayload.payer,
      messageBytes,
      sigPayload.signature,
    );
    if (!validSig) {
      return { ok: false, status: 402, error: "Invalid Ed25519 signature for payment challenge" };
    }
  }

  // If paying from a provisioned Demo Sandbox wallet, enforce & deduct balance
  const demoWallet = params.demoWallets.get(sigPayload.payer);
  const costAtomic = BigInt(amountAtomic);
  if (demoWallet) {
    if (demoWallet.balanceAtomic < costAtomic) {
      return { ok: false, status: 402, error: "Insufficient Testnet demo USDC balance" };
    }
    demoWallet.balanceAtomic -= costAtomic;
  }

  params.usedNonces.add(sigPayload.nonce);

  const txHash = createHash("sha256")
    .update(`${sigPayload.authEntryHash}:${sigPayload.nonce}:${Date.now()}`)
    .digest("hex");

  const { stampedContent, autographId, autographedSha256 } = params.useSidecar
    ? await stampContentWithAutographAsync(params.item, sigPayload.payer, txHash)
    : stampContentWithAutograph(params.item, sigPayload.payer, txHash);

  const settledAtIso = new Date().toISOString();
  const autograph: AutographRecord = {
    autographId,
    itemSlug: params.item.slug,
    creatorAddress: params.item.creatorAddress,
    buyerAddress: sigPayload.payer,
    txHash,
    originalSha256: params.item.originalSha256,
    autographedSha256,
    tier: params.item.autographTier,
    settledAtIso,
  };

  const receipt: PaymentReceipt = {
    success: true,
    network,
    txHash,
    explorerUrl: getStellarExplorerTxUrl(network, txHash),
    payer: sigPayload.payer,
    payTo: params.item.creatorAddress,
    amountUsdc,
    settledAtIso,
    settlementMs: Math.max(1, Date.now() - startedAt),
    mode: sigPayload.mode,
    autograph: {
      autographId,
      originalSha256: params.item.originalSha256,
      autographedSha256,
      tier: params.item.autographTier,
    },
  };

  return { ok: true, receipt, stampedContent, autograph };
}
