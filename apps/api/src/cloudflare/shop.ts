import { createHash } from "node:crypto";
import type { SeededCatalogItem } from "../store.js";
import { readFees } from "./fees.js";

const FEES = "stellar-fees";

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

const FIELD_NOTE = `# Frost before breakfast

How to photograph hoarfrost with the phone you have

Go after a clear, still night below freezing. Fog the evening before helps.
Be there at sunrise. An hour later it drips.

1. Keep the plant between you and the sun. The ice lights up from behind.
2. Hide half of the sun behind a stem. What is left turns into a star.
3. Tap the ice to focus, then slide the brightness down until it sparkles.
4. Find a dark background. White frost on a white sky is just a white sky.

The secret: hold your breath. It's warm, and it melts the ice.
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

export interface ShopItem extends SeededCatalogItem {
  /** The item whose creator gets the money, if this one has no account of its own. */
  paidLike?: string;
}

/**
 * What the public demo sells. `creatorAddress` is empty here, because `set-up-demo.ts` makes the
 * accounts that get the money.
 */
export const SHOP: readonly ShopItem[] = [
  {
    id: "promo",
    slug: "ink402-promo",
    title: "Tap in. Own it. (The ink402 film)",
    creatorName: "ink402",
    creatorAddress: "",
    kind: "video",
    accessMode: "unlock_once",
    pricing: {
      type: "dutch",
      startPriceUsdc: "1.00",
      floorPriceUsdc: "0.10",
      dropPerHourUsdc: "0.10",
      intervalSeconds: 60,
      repeatsEverySeconds: 600,
      startedAtIso: "2026-12-31T00:00:00.000Z",
    },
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
    id: "field-note",
    slug: "frost-field-note",
    paidLike: "matterhorn",
    title: "Frost before breakfast, a field note",
    creatorName: "Nora Winter",
    creatorAddress: "",
    kind: "essay",
    accessMode: "unlock_once",
    pricing: { type: "pwyw", minPriceUsdc: "0.05", suggestedPriceUsdc: "0.25" },
    summary:
      "How to photograph hoarfrost with a phone. One folded page with a drawing, four steps and a secret.",
    mimeType: "text/markdown",
    autographTier: "perceptual",
    previewPayload: {
      previewDataUri: "/showcase/field-note-preview.webp",
      paper: { cover: "/showcase/field-note-cover.webp", back: "#d9e2e4" },
    },
    fullContent: FIELD_NOTE,
    originalSha256: "",
    master: "/showcase/field-note-sheet.webp",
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
    id: "frost",
    slug: "frost",
    paidLike: "matterhorn",
    title: "Hoarfrost at sunrise",
    creatorName: "syntaxval",
    creatorAddress: "",
    kind: "photo",
    accessMode: "unlock_once",
    pricing: { type: "fixed", priceUsdc: "0.50" },
    summary:
      "The full picture without the blur. Your ID is hidden in its pixels, and stays there after a crop or a JPEG export.",
    mimeType: "image/png",
    autographTier: "perceptual",
    previewPayload: { previewDataUri: "/showcase/frost-preview.webp" },
    fullContent: "",
    originalSha256: "",
    master: "/showcase/frost.jpg",
  },
  {
    // No longer for sale, but whoever bought it can still open it.
    archived: true,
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
  {
    id: "stellar-fees",
    slug: FEES,
    paidLike: "stellar-dex-feed",
    title: "Stellar fees right now, for agents",
    creatorName: "Orbital Data Feeds",
    creatorAddress: "",
    kind: "dataset",
    accessMode: "pay_per_call",
    pricing: { type: "fixed", priceUsdc: "0.02" },
    summary:
      "What transactions on the test network just paid. These numbers are real, and every request reads them again.",
    mimeType: "application/json",
    autographTier: "metadata",
    previewPayload: {
      sampleSchema: {
        feed: "string",
        ledger: "number",
        baseFee: "number",
        paid: { p50: "number", p95: "number" },
      },
    },
    fullContent: "{}",
    originalSha256: "",
  },
];

/** The items with an account of their own. A new one needs another run of `set-up-demo.ts`. */
export const SHOP_SLUGS = SHOP.filter(({ paidLike }) => !paidLike).map(({ slug }) => slug);

/** Fill in what is different at every request. */
export async function readLive<Item extends SeededCatalogItem>(item: Item): Promise<Item> {
  if (item.slug !== FEES) return item;
  const fullContent = await readFees();
  return { ...item, fullContent, originalSha256: sha256(fullContent) };
}
