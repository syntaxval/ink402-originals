import { createHash } from "node:crypto";
import type { AccessMode, MediaKind, PricingRule } from "@ink402/shared";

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
  originalSha256: string;
}

function sha256(content: string): string {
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

const ALPINE_PHOTO_FULL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 750">
  <defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="45%" stop-color="#312e81"/>
      <stop offset="78%" stop-color="#f97316"/>
      <stop offset="100%" stop-color="#fde68a"/>
    </linearGradient>
    <linearGradient id="peakLit" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fff7ed"/>
      <stop offset="50%" stop-color="#fdba74"/>
      <stop offset="100%" stop-color="#9a3412"/>
    </linearGradient>
    <linearGradient id="peakShadow" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#312e81"/>
      <stop offset="100%" stop-color="#0f172a"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="750" fill="url(#sky)"/>
  <circle cx="930" cy="210" r="68" fill="#fef3c7" opacity="0.92"/>
  <polygon points="0,750 280,380 560,750" fill="#1e1b4b"/>
  <polygon points="290,750 610,165 960,750" fill="url(#peakShadow)"/>
  <polygon points="610,165 735,365 650,415 780,530 960,750" fill="url(#peakLit)"/>
  <polygon points="680,750 980,360 1200,660 1200,750" fill="#0f172a"/>
  <rect x="0" y="640" width="1200" height="110" fill="#020617" opacity="0.88"/>
  <text x="48" y="704" fill="#f8fafc" font-family="ui-monospace, monospace" font-size="22" letter-spacing="2">FIRST LIGHT OVER MATTERHORN — UNWATERMARKED EDITORIAL MASTER</text>
</svg>`;

const ALPINE_PHOTO_PREVIEW_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 375">
  <defs>
    <linearGradient id="skyP" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#1e293b"/>
      <stop offset="60%" stop-color="#4338ca"/>
      <stop offset="100%" stop-color="#fb923c"/>
    </linearGradient>
  </defs>
  <rect width="600" height="375" fill="url(#skyP)"/>
  <polygon points="145,375 305,85 480,375" fill="#1e1b4b" opacity="0.9"/>
  <polygon points="305,85 370,185 325,210 390,265 480,375" fill="#fdba74" opacity="0.65"/>
  <g opacity="0.28" transform="rotate(-20 300 187)">
    <text x="60" y="150" fill="#ffffff" font-family="sans-serif" font-weight="700" font-size="32">INK402 PREVIEW • LOCKED</text>
    <text x="100" y="235" fill="#ffffff" font-family="sans-serif" font-weight="700" font-size="32">PAY 0.50 USDC TO UNLOCK</text>
  </g>
</svg>`;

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
    title: "First Light Over Matterhorn (Editorial Master)",
    creatorName: "Lukas Novak — Photojournalist",
    creatorAddress: DEMO_CREATOR_PHOTO,
    kind: "photo",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.50" },
    summary:
      "Unwatermarked high-res editorial image stamped on unlock with a forensic buyer Autograph ID and dual SHA-256 provenance.",
    mimeType: "image/svg+xml",
    autographTier: "perceptual",
    previewPayload: {
      previewDataUri: `data:image/svg+xml;utf8,${encodeURIComponent(ALPINE_PHOTO_PREVIEW_SVG)}`,
      resolution: "1200x750 Master Vector / RAW",
      license: "Commercial & Editorial Single-Buyer License",
    },
    fullContent: ALPINE_PHOTO_FULL_SVG,
    originalSha256: sha256(ALPINE_PHOTO_FULL_SVG),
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
