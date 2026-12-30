import { SHOP } from "./catalog.js";

/** One sale. The ID in the signed file leads back to this. */
export interface Purchase {
  autographId: string;
  slug: string;
  title: string;
  buyer: string;
  buyerName: string;
  priceUsdc: string;
  tipUsdc: string;
  at: string;
}

const KEY = "ink402_showcase_purchases";

export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** Buyers who were here before the visitor, so there is somebody to suspect. */
export const REGULARS = ["Alice", "Bob", "Carol"] as const;

const REGULAR_IDS: Record<string, readonly string[]> = {
  "ink402-promo": ["a11ce0f3916d2b58", "b0b5ca4e1eaf0402", "ca401c3b72d95e16"],
  "banana-cake": ["a11ce7258b0de49c", "b0b2f61d93ac5e70", "ca4018e6f5273bd4"],
  matterhorn: ["a11ce49bd2067fe1", "b0b9831ce57fa24d", "ca401da70b8c6f39"],
};

const EARLIER: readonly Purchase[] = SHOP.flatMap(({ slug, title, currentPriceUsdc }) =>
  (REGULAR_IDS[slug] ?? []).map((autographId, i) => ({
    autographId,
    slug,
    title,
    buyer: `demo:${REGULARS[i]?.toLowerCase()}`,
    buyerName: REGULARS[i] ?? "",
    priceUsdc: currentPriceUsdc,
    tipUsdc: "0",
    at: `2026-12-0${i + 1}T09:00:00.000Z`,
  })),
);

function own(): Purchase[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export const allPurchases = (): Purchase[] => [...EARLIER, ...own()];

export function savePurchase(purchase: Purchase): void {
  localStorage.setItem(KEY, JSON.stringify([...own(), purchase]));
}

export function regularsCopy(slug: string, name: string): Purchase | undefined {
  return EARLIER.find((purchase) => purchase.slug === slug && purchase.buyerName === name);
}
