/**
 * The public demo runs on a small server that has no room for films and can't run ffmpeg. The server
 * does the accounts, the payments and the buyers' IDs, all on Stellar testnet. The browser does the
 * pictures: it hides the ID in the buyer's copy, and reads it back from a leak.
 *
 * The rest of the app doesn't know about this. It calls the same API as the full app, and this file
 * sits in front of `fetch`.
 */
import type { CatalogItemPreview } from "@ink402/shared";
import type { AutographVerifyResult, UnlockResult } from "../lib/x402-client.js";
import { findPhoto, listPhotos, openPhotos, savePhoto } from "./own-photos.js";
import { measurePicture, prepareForSale, signPicture, tracePicture } from "./pictures.js";
import { REGULAR_COPIES, type Regular } from "./regulars.js";
import { closestCopy, readSlices, signVideo } from "./video.js";

const FILM = "ink402-promo";
const LARGEST_SIDE = 2048;
/** What the server says when the photo never left the seller's browser. */
const IN_BROWSER = "browser";
/** One of each size that was ever sold. The field note is as large as the recipe. */
const PICTURES = [
  "/showcase/recipe-sheet.webp",
  "/showcase/frost.jpg",
  "/showcase/photo.jpg",
  "/showcase/summit.jpg",
] as const;

const online = window.fetch.bind(window);
const answer = (body: unknown, status = 200) => Response.json(body, { status });
const refuse = (error: string, status = 400) => answer({ error }, status);

async function sha256(data: Blob): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", await data.arrayBuffer());
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function loadMaster(master: string, slug: string): Promise<Blob> {
  if (master === IN_BROWSER) {
    const photo = await findPhoto(slug);
    if (!photo) throw new Error("This photo is only in the browser that published it.");
    return photo.master;
  }
  const response = await online(master);
  if (!response.ok) throw new Error("The picture didn't load.");
  return response.blob();
}

interface SignedCopy {
  mediaUrl: string;
  originalSha256: string;
  autographedSha256: string;
}

async function sign(item: UnlockResult["item"], master: string, id: string): Promise<SignedCopy> {
  const original = item.kind === "video" ? null : await loadMaster(master, item.slug);
  const copy = await (original ? signPicture(original, id) : signVideo(id));
  return {
    mediaUrl: URL.createObjectURL(copy),
    originalSha256: original ? await sha256(original) : "Two versions, never sold whole",
    autographedSha256: await sha256(copy),
  };
}

const signed = new Map<string, Promise<SignedCopy>>();

function signOnce(item: UnlockResult["item"], master: string, id: string): Promise<SignedCopy> {
  let copy = signed.get(id);
  if (!copy) {
    copy = sign(item, master, id);
    signed.set(id, copy);
    copy.catch(() => signed.delete(id));
  }
  return copy;
}

async function openItem(request: Request): Promise<Response> {
  const response = await online(request);
  if (response.status !== 200) return response;
  const result = (await response.json()) as UnlockResult & { item: { master?: string } };
  const { item, autograph } = result;
  if (!item.master || !autograph) return answer(result);
  try {
    const { mediaUrl, ...hashes } = await signOnce(item, item.master, autograph.autographId);
    return answer({ ...result, mediaUrl, autograph: { ...autograph, ...hashes } });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Signing didn't work.";
    return refuse(`This is yours, but your copy couldn't be made here. ${reason}`, 500);
  }
}

async function publish(request: Request): Promise<Response> {
  const form = await request.clone().formData();
  const file = form.get("file");
  if (form.get("kind") !== "photo" || !(file instanceof File)) return online(request);
  // First everything that can fail here, because an auction can't be taken back.
  const ready = await prepareForSale(file, LARGEST_SIDE).catch(() => null);
  if (!ready) return refuse("This browser can't open that picture.");
  try {
    await openPhotos();
  } catch {
    return refuse("This browser can't store photos. A private window may be the reason.");
  }
  form.delete("file");
  const response = await online(request.url, { method: "POST", body: form });
  if (!response.ok) return response;
  const { item } = (await response.json()) as { item: CatalogItemPreview };
  await savePhoto({ slug: item.slug, ...ready });
  return answer({ item: await withPreview(item) }, response.status);
}

const previews = new Map<string, string>();

async function withPreview<Item extends CatalogItemPreview>(item: Item): Promise<Item> {
  if (item.kind !== "photo" || item.previewPayload.previewDataUri) return item;
  let url = previews.get(item.slug);
  if (!url) {
    const photo = await findPhoto(item.slug).catch(() => undefined);
    if (!photo) return item;
    url = URL.createObjectURL(photo.preview);
    previews.set(item.slug, url);
  }
  return { ...item, previewPayload: { ...item.previewPayload, previewDataUri: url } };
}

async function listItems(request: Request): Promise<Response> {
  const response = await online(request);
  if (!response.ok) return response;
  const body = (await response.json()) as { items: CatalogItemPreview[] };
  return answer({ ...body, items: await Promise.all(body.items.map(withPreview)) });
}

type Match = Pick<AutographVerifyResult, "matchedPurchase" | "explorerUrl">;

const regularMatch = ({ autographId, slug, name }: Regular): Match => ({
  matchedPurchase: {
    autographId,
    itemSlug: slug,
    creatorAddress: "",
    buyerAddress: "",
    buyerName: name,
    txHash: "",
    originalSha256: "",
    autographedSha256: "",
    settledAtIso: "",
  },
  explorerUrl: null,
});

async function whoBought(autographId: string): Promise<Match> {
  const regular = REGULAR_COPIES.find((copy) => copy.autographId === autographId);
  if (regular) return regularMatch(regular);
  const response = await online(`/api/autographs/${autographId}`);
  if (response.status === 404) return { matchedPurchase: null, explorerUrl: null };
  if (!response.ok) throw new Error("The server didn't answer. Try again.");
  const { autograph, explorerUrl } = await response.json();
  return { matchedPurchase: autograph, explorerUrl };
}

async function traceFilm(file: Blob): Promise<AutographVerifyResult> {
  const bits = await readSlices(file);
  const found = (match: Match, confidence: number): AutographVerifyResult => ({
    mediaType: "video",
    detected: !!match.matchedPurchase,
    autographId: match.matchedPurchase?.autographId ?? null,
    confidence,
    crcValid: !!match.matchedPurchase,
    blocksSampled: 64,
    variantSequence: match.matchedPurchase
      ? bits?.replaceAll("0", "A").replaceAll("1", "B")
      : undefined,
    ...match,
  });
  const nobody: Match = { matchedPurchase: null, explorerUrl: null };
  if (!bits) return found(nobody, 0);

  const regular = closestCopy(
    bits,
    REGULAR_COPIES.filter(({ slug }) => slug === FILM),
  );
  if (regular.copy) return found(regularMatch(regular.copy), regular.confidence);
  const response = await online("/api/autographs/match-film", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug: FILM, bits }),
  });
  if (!response.ok) throw new Error("The server didn't answer. Try again.");
  const { autograph, confidence, explorerUrl } = await response.json();
  return found({ matchedPurchase: autograph, explorerUrl }, confidence);
}

let shopSizes: Promise<{ width: number; height: number }[]> | undefined;

async function tracePhoto(file: Blob): Promise<AutographVerifyResult> {
  shopSizes ??= Promise.all(PICTURES.map((picture) => measurePicture(picture)));
  shopSizes.catch(() => {
    shopSizes = undefined;
  });
  const sizes = [...(await shopSizes), ...(await listPhotos().catch(() => []))];
  const mark = await tracePicture(
    file,
    sizes.map(({ width, height }) => ({ width, height })),
  ).catch(() => {
    throw new Error("This browser can't open that picture.");
  });
  const match = mark.autographId
    ? await whoBought(mark.autographId)
    : { matchedPurchase: null, explorerUrl: null };
  return {
    mediaType: "image",
    detected: !!mark.autographId,
    autographId: mark.autographId,
    confidence: mark.confidence,
    crcValid: !!mark.autographId,
    blocksSampled: mark.blocks,
    ...match,
  };
}

async function verify(request: Request): Promise<Response> {
  const file = (await request.formData()).get("file");
  if (!(file instanceof File)) return refuse("Choose a file.");
  if (file.type.startsWith("audio/")) {
    return refuse("The demo can't trace audio. The full app can.");
  }
  return answer(await (file.type.startsWith("video/") ? traceFilm(file) : tracePhoto(file)));
}

function route(request: Request, path: string): Promise<Response> {
  if (request.method === "GET") {
    if (path === "/api/catalog" || path === "/api/studio/items") return listItems(request);
    if (/^\/api\/items\/[^/]+$/.test(path)) return openItem(request);
  }
  if (request.method === "POST") {
    if (path === "/api/items") return publish(request);
    if (path === "/api/autographs/verify-image") return verify(request);
  }
  return online(request);
}

export function signInBrowser(): void {
  window.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) {
      return online(input, init);
    }
    try {
      return await route(new Request(input instanceof Request ? input : url, init), url.pathname);
    } catch (error) {
      return refuse(error instanceof Error ? error.message : "Something went wrong.", 500);
    }
  };
}
