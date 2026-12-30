/**
 * The API of the public demo. It runs in the visitor's browser, so the site needs no server.
 *
 * Payments and accounts are pretend. The watermark is real: it is the same one the API uses, and
 * "Verify Leak" reads it from the pixels.
 */
import {
  type CatalogItemPreview,
  MediaKindSchema,
  type PaymentRequiredChallenge,
  STELLAR_NETWORKS,
  USDC_CONTRACT_ADDRESSES,
  usdcToAtomicUnits,
  X402_HEADERS,
} from "@ink402/shared";
import type { AutographVerifyResult, StudioItemSummary, UnlockResult } from "../lib/x402-client.js";
import { SHOP, type ShopItem } from "./catalog.js";
import { measurePicture, prepareForSale, signPicture, tracePicture } from "./pictures.js";
import { allPurchases, type Purchase, randomId, savePurchase } from "./purchases.js";
import { signVideo, traceVideo } from "./video.js";

const START_BALANCE = 500;
const FEE = 0.02;
const VISITOR = "You";

/** What the visitor published or edited. Gone after a reload. */
const items: ShopItem[] = SHOP.map((item) => ({ ...item }));
const sizes = [{ width: 1000, height: 1400 }];

const usdc = (amount: number) => amount.toFixed(4).replace(/0{1,2}$/, "");
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const answer = (body: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(body, { status, headers });
const refuse = (error: string, status = 501) => answer({ error }, status);

const encode = (value: unknown) =>
  btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))));

async function sha256(data: Blob | string): Promise<string> {
  const bytes =
    typeof data === "string" ? new TextEncoder().encode(data) : await data.arrayBuffer();
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function preview(item: ShopItem, buyer: string | null): CatalogItemPreview {
  const { mimeType: _, content: __, picture: ___, archived: ____, ...shown } = item;
  return { ...shown, unlocked: item.accessMode === "unlock_once" && !!findOwned(item.slug, buyer) };
}

const findOwned = (slug: string, buyer: string | null) =>
  buyer
    ? allPurchases().find((purchase) => purchase.slug === slug && purchase.buyer === buyer)
    : undefined;

/** The file that belongs to a purchase, always the same one. */
export function signedCopy(item: ShopItem, autographId: string): Promise<Blob> | null {
  if (item.kind === "video") return signVideo(autographId);
  return item.picture ? signPicture(item.picture, autographId) : null;
}

const delivered = new Map<string, Promise<UnlockResult>>();

async function makeDelivery(item: ShopItem, purchase: Purchase): Promise<UnlockResult> {
  const { slug, title, kind, mimeType, accessMode } = item;
  const [copy, original] = await Promise.all([
    signedCopy(item, purchase.autographId),
    item.picture ? fetch(item.picture).then((response) => response.blob()) : item.content,
  ]);
  return {
    item: { slug, title, kind, mimeType, accessMode },
    content: item.content,
    mediaUrl: copy ? URL.createObjectURL(copy) : undefined,
    reusedEntitlement: false,
    autograph: {
      autographId: purchase.autographId,
      originalSha256: kind === "video" ? "Two versions, never sold whole" : await sha256(original),
      autographedSha256: await sha256(copy ?? item.content),
      tier: item.autographTier,
      txHash: "",
      buyerAddress: purchase.buyer,
    },
    entitlementToken: purchase.autographId,
  };
}

function deliver(item: ShopItem, purchase: Purchase): Promise<UnlockResult> {
  let result = delivered.get(purchase.autographId);
  if (!result) {
    result = makeDelivery(item, purchase);
    delivered.set(purchase.autographId, result);
    result.catch(() => delivered.delete(purchase.autographId));
  }
  return result;
}

function balanceOf(buyer: string): number {
  return allPurchases()
    .filter((purchase) => purchase.buyer === buyer)
    .reduce(
      (left, { priceUsdc, tipUsdc }) => left - Number(priceUsdc) - Number(tipUsdc),
      START_BALANCE,
    );
}

function challenge(item: ShopItem, tip: number): Response {
  const price = Number(item.currentPriceUsdc);
  const amountUsdc = usdc(price + tip);
  const terms: PaymentRequiredChallenge = {
    x402Version: 2,
    resource: {
      url: `/api/items/${item.slug}`,
      description: item.title,
      mimeType: item.mimeType,
    },
    accepts: [
      {
        scheme: "exact",
        network: STELLAR_NETWORKS.testnet,
        asset: USDC_CONTRACT_ADDRESSES[STELLAR_NETWORKS.testnet],
        amount: usdcToAtomicUnits(amountUsdc),
        amountUsdc,
        payTo: item.creatorAddress,
        maxTimeoutSeconds: 60,
        extra: {
          areFeesSponsored: true,
          itemId: item.id,
          accessMode: item.accessMode,
          mode: "testnet_simulated",
          tipUsdc: usdc(tip),
        },
      },
    ],
  };
  return answer({ error: "Payment required" }, 402, {
    [X402_HEADERS.paymentRequired]: encode(terms),
  });
}

/** The tip is in the first request and the payment in the second, so it is kept in between. */
const tips = new Map<string, number>();

async function openItem(slug: string, headers: Headers): Promise<Response> {
  const item = items.find((candidate) => candidate.slug === slug);
  if (!item) return refuse("This item is not for sale", 404);

  const payment = headers.get(X402_HEADERS.paymentSignature);
  if (!payment) {
    const buyer = headers.get(X402_HEADERS.payerAddress);
    const owned = item.accessMode === "unlock_once" ? findOwned(slug, buyer) : undefined;
    if (owned) return answer({ ...(await deliver(item, owned)), reusedEntitlement: true });
    const tip = Number(headers.get(X402_HEADERS.tipUsdc) ?? 0);
    tips.set(slug, tip);
    await wait(350);
    return challenge(item, tip);
  }

  const started = performance.now();
  const { payer } = JSON.parse(atob(payment)) as { payer: string };
  const tip = tips.get(slug) ?? 0;
  const price = Number(item.currentPriceUsdc);
  if (balanceOf(payer) < price + tip) return refuse("Your pretend money is used up", 402);
  const purchase: Purchase = {
    autographId: randomId(),
    slug,
    title: item.title,
    buyer: payer,
    buyerName: VISITOR,
    priceUsdc: item.currentPriceUsdc,
    tipUsdc: usdc(tip),
    at: new Date().toISOString(),
  };
  // Signing first: if it fails, nothing was bought.
  const [result] = await Promise.all([deliver(item, purchase), wait(1600)]);
  savePurchase(purchase);
  const feeAmount = price * FEE;
  return answer({
    ...result,
    receipt: {
      success: true,
      network: STELLAR_NETWORKS.testnet,
      txHash: "",
      explorerUrl: "",
      payer,
      payTo: item.creatorAddress,
      amountUsdc: usdc(price + tip),
      settledAtIso: purchase.at,
      settlementMs: Math.round(performance.now() - started),
      mode: "testnet_simulated",
      split: {
        splitterContractId: "",
        splitterExplorerUrl: "",
        treasuryAddress: "",
        feeBps: FEE * 10_000,
        creatorAmountUsdc: usdc(price - feeAmount + tip),
        feeAmountUsdc: usdc(feeAmount),
        tipUsdc: usdc(tip),
      },
    },
  });
}

function studioItems(): StudioItemSummary[] {
  return items.map((item) => {
    const sales = allPurchases().filter(({ slug }) => slug === item.slug);
    const revenue = sales.reduce(
      (sum, { priceUsdc, tipUsdc }) => sum + Number(priceUsdc) * (1 - FEE) + Number(tipUsdc),
      0,
    );
    return {
      ...preview(item, null),
      archived: item.archived ?? false,
      salesCount: sales.length,
      totalRevenueUsdc: usdc(revenue),
      lastSaleAtIso: sales.at(-1)?.at ?? null,
    };
  });
}

async function publish(form: FormData): Promise<Response> {
  const text = (name: string) => String(form.get(name) ?? "").trim();
  const kind = MediaKindSchema.parse(text("kind"));
  if (kind === "video" || kind === "audio") {
    return refuse("The demo can sell your photos and texts. Video and audio need the full app.");
  }
  if (text("pricingType") !== "fixed") {
    return refuse("The demo only has fixed prices. Auctions need the full app.");
  }
  const price = Number(text("priceUsdc"));
  if (!(price > 0)) return refuse("Set a price above zero", 400);
  const item: ShopItem = {
    id: randomId(),
    slug: `yours-${randomId().slice(0, 6)}`,
    title: text("title"),
    creatorName: text("creatorName"),
    creatorAddress: text("creatorAddress") || "demo:you",
    kind,
    accessMode: text("accessMode") === "pay_per_call" ? "pay_per_call" : "unlock_once",
    pricing: { type: "fixed", priceUsdc: usdc(price) },
    currentPriceUsdc: usdc(price),
    summary: text("summary"),
    previewPayload: { teaser: `${text("contentText").slice(0, 90)}…` },
    autographTier: kind === "photo" ? "perceptual" : "metadata",
    mimeType: kind === "photo" ? "image/png" : "text/markdown",
    content: text("contentText"),
  };
  const file = form.get("file");
  if (kind === "photo") {
    if (!(file instanceof File)) return refuse("Choose a photo", 400);
    const ready = await prepareForSale(file, 2048).catch(() => null);
    if (!ready) return refuse("This browser can't open that picture", 400);
    const { width, height, master, preview: blurred } = ready;
    item.picture = URL.createObjectURL(master);
    item.previewPayload = { previewDataUri: URL.createObjectURL(blurred) };
    sizes.push({ width, height });
  }
  items.unshift(item);
  return answer({ item: preview(item, null) }, 201);
}

function edit(slug: string, patch: Record<string, unknown>): Response {
  const item = items.find((candidate) => candidate.slug === slug);
  if (!item) return refuse("This item is not for sale", 404);
  if (typeof patch.title === "string") item.title = patch.title;
  if (typeof patch.summary === "string") item.summary = patch.summary;
  if (typeof patch.archived === "boolean") item.archived = patch.archived;
  if (typeof patch.priceUsdc === "string" && Number(patch.priceUsdc) > 0) {
    const priceUsdc = usdc(Number(patch.priceUsdc));
    item.pricing = { type: "fixed", priceUsdc };
    item.currentPriceUsdc = priceUsdc;
  }
  return answer({ item: preview(item, null) });
}

let photoSize: Promise<void> | undefined;

async function verify(form: FormData): Promise<Response> {
  const file = form.get("file");
  if (!(file instanceof File)) return refuse("Choose a file", 400);
  if (file.type.startsWith("audio/"))
    return refuse("The demo can't trace audio. The full app can.");
  const isVideo = file.type.startsWith("video/");
  let purchase: Purchase | null = null;
  let result: Omit<AutographVerifyResult, "matchedPurchase" | "explorerUrl">;
  if (isVideo) {
    const sold = allPurchases().filter(({ slug }) => slug === "ink402-promo");
    const match = await traceVideo(file, sold);
    purchase = match.purchase;
    result = {
      mediaType: "video",
      detected: !!purchase,
      autographId: purchase?.autographId ?? null,
      confidence: match.confidence,
      crcValid: !!purchase,
      blocksSampled: 64,
      variantSequence: purchase ? match.sequence : undefined,
    };
  } else {
    photoSize ??= measurePicture("/showcase/photo.jpg").then((size) => {
      sizes.push(size);
    });
    await photoSize;
    const mark = await tracePicture(file, sizes).catch(() => null);
    if (!mark) return refuse("This browser can't open that picture", 400);
    purchase = allPurchases().find(({ autographId }) => autographId === mark.autographId) ?? null;
    result = {
      mediaType: "image",
      detected: !!mark.autographId,
      autographId: mark.autographId,
      confidence: mark.confidence,
      crcValid: !!mark.autographId,
      blocksSampled: mark.blocks,
    };
  }
  const item = items.find(({ slug }) => slug === purchase?.slug);
  return answer({
    ...result,
    matchedPurchase: purchase && {
      autographId: purchase.autographId,
      itemSlug: purchase.title,
      creatorAddress: item?.creatorAddress ?? "",
      buyerAddress: purchase.buyer,
      buyerName: purchase.buyerName,
      txHash: "",
      originalSha256: "",
      autographedSha256: "",
      settledAtIso: purchase.at,
    },
    explorerUrl: null,
  } satisfies AutographVerifyResult);
}

function newAccount(): Response {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const random = crypto.getRandomValues(new Uint8Array(51));
  const contractId = `DEMO${Array.from(random, (byte) => letters[byte % 32]).join("")}`;
  return answer(
    {
      contractId,
      explorerUrl: "",
      credentialId: "demo",
      balanceUsdc: usdc(START_BALANCE),
      rpId: location.hostname,
    },
    201,
  );
}

async function route(method: string, url: URL, request: Request): Promise<Response> {
  const [, , first = "", second = "", third = ""] = url.pathname.split("/").map(decodeURIComponent);
  switch (`${method} ${first}`) {
    case "GET catalog": {
      const buyer = url.searchParams.get("buyer");
      return answer({
        items: items.filter(({ archived }) => !archived).map((item) => preview(item, buyer)),
      });
    }
    case "GET items":
      return openItem(second, request.headers);
    case "POST items":
      return publish(await request.formData());
    case "PATCH items":
      return edit(second, await request.json());
    case "GET studio":
      return answer({ items: studioItems() });
    case "GET splitter":
      return answer({ active: false, mode: "showcase" });
    case "GET accounts":
      return answer({ profile: null });
    case "GET demo":
      return answer({ balanceUsdc: usdc(balanceOf(third)) });
    case "GET passkey":
      return answer({ rpId: location.hostname, rpName: "ink402", pretend: true });
    case "POST passkey":
      await wait(900);
      return newAccount();
    case "POST autographs":
      return verify(await request.formData());
    default:
      return refuse("This part needs the full app. The demo has no server.");
  }
}

export function startShowcase(): void {
  const online = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) {
      return online(input, init);
    }
    try {
      const request = new Request(input instanceof Request ? input : url, init);
      return await route(request.method, url, request);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : "Something went wrong", 500);
    }
  };
}
