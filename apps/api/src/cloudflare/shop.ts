import { createHash } from "node:crypto";
import type { SeededCatalogItem } from "../store.js";

const RECIPE = `# Brown-butter banana cake

4 overripe bananas
115 g butter
150 g dark brown sugar
2 eggs
120 g sour cream
240 g flour
1 tsp baking soda
Salt, nutmeg, vanilla

1. Roast the bananas in their peels, 180 C for 12 min. Mash them.
2. Brown the butter until it smells of hazelnuts. Let it cool.
3. Stir in sugar, eggs, sour cream.
4. Fold in the dry things. Stop early.
5. Bake at 175 C for 35 min.

The secret: 1 tsp espresso powder. Tell nobody.
`;

const MARKET = JSON.stringify(
  {
    feed: "stellar-dex",
    note: "Made-up numbers for the demo",
    pairs: [
      { pair: "XLM/USDC", midPrice: "0.1184", spreadBps: 4, depth1PctUsd: 412000 },
      { pair: "EURC/USDC", midPrice: "1.0862", spreadBps: 3, depth1PctUsd: 268000 },
      { pair: "AQUA/XLM", midPrice: "0.0047", spreadBps: 21, depth1PctUsd: 38000 },
    ],
  },
  null,
  2,
);

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * What the public demo sells. `creatorAddress` is empty here, because `set-up.ts` makes the accounts
 * that get the money.
 */
export const SHOP: readonly SeededCatalogItem[] = [
  {
    id: "promo",
    slug: "ink402-promo",
    title: "Tap in. Own it. (The ink402 film)",
    creatorName: "ink402",
    creatorAddress: "",
    kind: "video",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.25" },
    summary:
      "26 seconds about signed copies, and a signed copy itself. It comes in 64 slices with two versions of each, and the order names you.",
    mimeType: "video/mp4",
    autographTier: "perceptual",
    previewPayload: { previewDataUri: "/showcase/promo-poster.webp" },
    fullContent: "",
    originalSha256: "",
    master: "/showcase/promo.json",
  },
  {
    id: "banana-cake",
    slug: "banana-cake",
    title: "Brown-butter banana cake",
    creatorName: "Chef Marta",
    creatorAddress: "",
    kind: "recipe",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.10" },
    summary:
      "Written by hand and folded like a letter. Roasted bananas, browned butter and one secret ingredient.",
    mimeType: "text/markdown",
    autographTier: "perceptual",
    previewPayload: { previewDataUri: "/showcase/recipe-preview.webp" },
    fullContent: RECIPE,
    originalSha256: "",
    master: "/showcase/recipe-sheet.webp",
  },
  {
    id: "matterhorn",
    slug: "matterhorn",
    title: "The Matterhorn in early summer",
    creatorName: "syntaxval",
    creatorAddress: "",
    kind: "photo",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.50" },
    summary:
      "The full picture without the blur. Your ID is hidden in its pixels, and stays there after a crop or a JPEG export.",
    mimeType: "image/png",
    autographTier: "perceptual",
    previewPayload: { previewDataUri: "/showcase/photo-preview.webp" },
    fullContent: "",
    originalSha256: "",
    master: "/showcase/photo.jpg",
  },
  {
    id: "dex-feed",
    slug: "stellar-dex-feed",
    title: "Stellar DEX snapshot for agents",
    creatorName: "Orbital Data Feeds",
    creatorAddress: "",
    kind: "dataset",
    accessMode: "pay_per_call",
    pricing: { type: "fixed", priceUsdc: "0.05" },
    summary:
      "JSON that a program can buy one request at a time, without an API key. The numbers in this demo are made up.",
    mimeType: "application/json",
    autographTier: "metadata",
    previewPayload: {
      sampleSchema: {
        feed: "string",
        pairs: [{ pair: "XLM/USDC", midPrice: "string", spreadBps: "number" }],
      },
    },
    fullContent: MARKET,
    originalSha256: sha256(MARKET),
  },
];

export const SHOP_SLUGS = SHOP.map(({ slug }) => slug);
