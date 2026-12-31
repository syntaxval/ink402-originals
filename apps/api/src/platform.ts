import type { MediaKind } from "@ink402/shared";
import type { Context, Hono } from "hono";
import type { Ink402Store, SeededCatalogItem } from "./store.js";

/** Makes the buyer's copy of an item. */
export type Stamp = (
  item: SeededCatalogItem,
  buyerAddress: string,
  txHash: string,
  fixedAutographId?: string,
) => Promise<{ stampedContent: string; autographId: string; autographedSha256: string }>;

export type UploadedContent = Pick<
  SeededCatalogItem,
  | "mimeType"
  | "autographTier"
  | "previewPayload"
  | "fullContent"
  | "binaryMaster"
  | "originalSha256"
  | "master"
>;

/** The person can do something about this one, so they get to read it. */
export class UploadRefused extends Error {}

/**
 * What differs between the two places where the server runs. `node-platform.ts` has files, ffmpeg and
 * the Python watermark service. On Cloudflare there is none of that, so the browser signs the copies.
 */
export interface Platform {
  persistence: string;
  /** Strangers use this server, and one of them may be up to no good. */
  isPublic: boolean;
  /** Items with a payout account of their own. The rest names one in `creatorAddress`. */
  creatorSlugs: string[];
  stamp: Stamp;
  /** Gets the newest content of an item that changes. It runs before the payment, so it may fail. */
  readLive?(item: SeededCatalogItem): Promise<SeededCatalogItem>;
  mediaUrl?(item: SeededCatalogItem, autographId: string): string | undefined;
  prepareUpload(upload: {
    kind: MediaKind;
    file: File | null;
    text: string;
    slug: string;
    priceUsdc: string;
  }): Promise<UploadedContent>;
  addRoutes?(app: Hono, deps: { store: Ink402Store; ensureSeeded: () => Promise<void> }): void;
  /** The secret name of this browser, for the things it published. */
  shelfOf?(c: Context, options?: { create: boolean }): string | undefined;
  /** Somebody is looking at the shop. */
  onVisit?(): void;
  /** Keep working on something after the answer was sent. */
  later(work: Promise<unknown>): void;
}
