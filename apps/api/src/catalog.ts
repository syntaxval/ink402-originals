import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AccessMode, MediaKind, PricingRule } from "@ink402/shared";

const __dirname = dirname(fileURLToPath(import.meta.url));
const MATTERHORN_MASTER_BYTES = readFileSync(join(__dirname, "../assets/matterhorn-master.png"));
const MATTERHORN_PREVIEW_BYTES = readFileSync(join(__dirname, "../assets/matterhorn-preview.png"));

export interface SeededCatalogItem {
  id: string;
  slug: string;
  title: string;
  creatorName: string;
  creatorAddress: string;
  kind: MediaKind;
  accessMode: AccessMode;
  pricing: PricingRule;
  summary: string;
  mimeType: string;
  autographTier: "metadata" | "perceptual";
  previewPayload: Record<string, unknown>;
  fullContent: string;
  binaryMaster?: Uint8Array;
  originalSha256: string;
  archived?: boolean;
}

function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

const BANANA_CAKE_CONTENT = `# The Legendary Brown-Butter Banana Cake

**Prep:** 15 min | **Bake:** 38 min | **Yield:** 12 slices

## Secret Technique
1. **Brown 115g unsalted butter** until nutty amber and cool for 8 minutes before mixing.
2. **Roast 4 overripe bananas** (in peels!) at 180°C for 12 minutes to caramelize their sugars before mashing.
3. Fold in **120g full-fat sour cream**, **150g dark brown sugar**, **2 room-temp eggs**, **2 tsp vanilla paste**, and **1 tsp espresso powder** (you won't taste coffee — it deepens the caramel!).
4. Whisk dry: **240g AP flour**, **1 tsp baking soda**, **¾ tsp kosher salt**, **½ tsp freshly grated nutmeg**. Fold gently just until no streaks remain.
5. Bake at **175°C** in a buttered 9x13 pan for 35–38 minutes.
6. Top with **Whipped Maple Cream Cheese Frosting** (225g cream cheese, 60g browned butter, 3 tbsp pure maple syrup, 180g powdered sugar, pinch of flaky sea salt).

*Licensed via ink402 on Stellar — happy baking!*
`;

const STELLAR_DEX_DATASET = JSON.stringify(
  {
    feed: "stellar-dex-liquidity-snapshot",
    network: "stellar:pubnet",
    capturedAt: "2026-12-04T18:00:00.000Z",
    pairs: [
      { pair: "XLM/USDC", midPrice: "0.4182", spreadBps: 4.2, depth1PctUsd: 482500 },
      { pair: "EURC/USDC", midPrice: "1.0841", spreadBps: 1.8, depth1PctUsd: 912000 },
      { pair: "AQUA/USDC", midPrice: "0.00492", spreadBps: 11.5, depth1PctUsd: 124300 },
    ],
    agentNotice: "Pay-per-call snapshot delivered via HTTP 402 on Stellar.",
  },
  null,
  2,
);

// Valid Stellar Testnet G-addresses used as demo creator payout destinations
const DEMO_CREATOR_RECIPE = "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";
const DEMO_CREATOR_PHOTO = "GCEZWKCA5VLDNRLN3RPRJMRZOX3Z6G5CHCGSNFHEYVXM3XOJMDS674JZ";
const DEMO_CREATOR_DATA = "GDQOE23CFSUMSVQK4Y5JHPPYK73VYCNHZHA7ENKCV37P6SUEO6XQBKPP";

export const DEMO_CATALOG: SeededCatalogItem[] = [
  {
    id: "item-banana-cake",
    slug: "banana-cake",
    title: "The Legendary Brown-Butter Banana Cake",
    creatorName: "Chef Marta",
    creatorAddress: DEMO_CREATOR_RECIPE,
    kind: "recipe",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.10" },
    summary:
      "Roasted bananas, browned butter, and a secret espresso-maple cream cheese frosting. Unlock once, keep forever.",
    mimeType: "text/markdown",
    autographTier: "metadata",
    previewPayload: {
      teaser:
        "Most banana cakes are either soggy or bland. The secret is roasting whole bananas in their peels and browning the butter first...",
      prepTime: "15 min",
      bakeTime: "38 min",
      ingredientsCount: 11,
    },
    fullContent: BANANA_CAKE_CONTENT,
    originalSha256: sha256(BANANA_CAKE_CONTENT),
  },
  {
    id: "item-alpine-dawn",
    slug: "alpine-dawn-photo",
    title: "First Light Over Matterhorn (Editorial Master PNG)",
    creatorName: "Lukas Novak — Photojournalist",
    creatorAddress: DEMO_CREATOR_PHOTO,
    kind: "photo",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.50" },
    summary:
      "Unwatermarked 960×600 raster PNG stamped on unlock with an invisible 64-bit DCT perceptual Autograph that survives JPEG compression & metadata stripping.",
    mimeType: "image/png",
    autographTier: "perceptual",
    previewPayload: {
      previewDataUri: `data:image/png;base64,${MATTERHORN_PREVIEW_BYTES.toString("base64")}`,
      resolution: "960×600 Lossless PNG Master",
      license: "Commercial & Editorial Single-Buyer License",
    },
    fullContent: `data:image/png;base64,${MATTERHORN_MASTER_BYTES.toString("base64")}`,
    binaryMaster: MATTERHORN_MASTER_BYTES,
    originalSha256: sha256(MATTERHORN_MASTER_BYTES),
  },
  {
    id: "item-stellar-dex",
    slug: "stellar-dex-feed",
    title: "Stellar DEX Liquidity & Spread Snapshot (Agent API)",
    creatorName: "Orbital Data Feeds",
    creatorAddress: DEMO_CREATOR_DATA,
    kind: "dataset",
    accessMode: "pay_per_call",
    pricing: { type: "fixed", priceUsdc: "1.00" },
    summary:
      "Structured JSON market-depth snapshot designed for autonomous AI agents. Pay-per-call via HTTP 402 with zero API keys.",
    mimeType: "application/json",
    autographTier: "metadata",
    previewPayload: {
      sampleSchema: {
        feed: "string",
        pairs: [
          { pair: "XLM/USDC", midPrice: "string", spreadBps: "number", depth1PctUsd: "number" },
        ],
      },
      pairCount: 3,
      refreshInterval: "5s (per Stellar ledger close)",
    },
    fullContent: STELLAR_DEX_DATASET,
    originalSha256: sha256(STELLAR_DEX_DATASET),
  },
];

export function findCatalogItemBySlug(slug: string): SeededCatalogItem | undefined {
  return DEMO_CATALOG.find((item) => item.slug === slug);
}
