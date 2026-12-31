import { randomBytes } from "node:crypto";
import { getStellarExplorerTxUrl, STELLAR_NETWORKS } from "@ink402/shared";
import { getCookie, setCookie } from "hono/cookie";
import { isHttps } from "../lib/session.js";
import { type Platform, UploadRefused } from "../platform.js";
import { prepareText } from "../text-upload.js";
import { stampContentWithAutograph } from "../x402.js";
import { readLive, SHOP_SLUGS } from "./shop.js";
import type { SqliteStore } from "./sqlite-store.js";

const SHELF_COOKIE = "ink402_shelf";
const YEAR = 60 * 60 * 24 * 365;
const SLICES = 64;
/** An unrelated film agrees with a given buyer this often once in several million tries. */
const ENOUGH_SLICES = 52;

const bitsOf = (autographId: string) =>
  BigInt(`0x${autographId}`).toString(2).padStart(SLICES, "0");

/** The buyer whose order of slices is closest to what was measured. */
export function matchFilm(measured: string, autographIds: readonly string[]) {
  let best: { autographId: string | null; agree: number } = { autographId: null, agree: 0 };
  for (const autographId of autographIds) {
    const bits = bitsOf(autographId);
    let agree = 0;
    for (let i = 0; i < SLICES; i++) if (bits[i] === measured[i]) agree++;
    if (agree > best.agree) best = { autographId, agree };
  }
  return best.agree >= ENOUGH_SLICES ? best : { autographId: null, agree: best.agree };
}

/**
 * The public demo. There is no room for films and no way to run ffmpeg here, so the server only picks
 * the buyer's ID, and the browser hides it in the copy.
 */
export function cloudflarePlatform(options: {
  store: SqliteStore;
  later: (work: Promise<unknown>) => void;
  onVisit: () => void;
}): Platform {
  const { store, later, onVisit } = options;
  return {
    persistence: "durable-object",
    isPublic: true,
    creatorSlugs: SHOP_SLUGS,
    later,
    onVisit,
    readLive,

    async stamp(item, buyerAddress, txHash, fixedAutographId) {
      if (item.autographTier === "metadata") {
        return stampContentWithAutograph(item, buyerAddress, txHash, fixedAutographId);
      }
      return {
        stampedContent: item.fullContent,
        autographId: fixedAutographId ?? randomBytes(8).toString("hex"),
        // Only the browser sees the finished copy.
        autographedSha256: "",
      };
    },

    async prepareUpload({ kind, text }) {
      if (kind === "video" || kind === "audio") {
        throw new UploadRefused(
          "The demo can sell your photos and texts. Video and audio need the full app.",
        );
      }
      if (kind !== "photo") return prepareText(kind, text);
      // The photo stays in the visitor's browser. This site doesn't publish pictures from strangers.
      return {
        mimeType: "image/png",
        autographTier: "perceptual",
        previewPayload: {},
        fullContent: "",
        originalSha256: "",
        master: "browser",
      };
    },

    shelfOf(c, { create } = { create: false }) {
      const existing = getCookie(c, SHELF_COOKIE);
      if (existing && /^[\w-]{32}$/.test(existing)) return existing;
      if (!create) return undefined;
      const shelf = randomBytes(24).toString("base64url");
      setCookie(c, SHELF_COOKIE, shelf, {
        httpOnly: true,
        secure: isHttps(c),
        sameSite: "Lax",
        path: "/",
        maxAge: YEAR,
      });
      return shelf;
    },

    addRoutes(app) {
      // The browser measured the slices of a film. It gets the buyer, and not everybody's IDs.
      app.post("/api/autographs/match-film", async (c) => {
        const body = (await c.req.json().catch(() => null)) as {
          slug?: unknown;
          bits?: unknown;
        } | null;
        if (typeof body?.slug !== "string" || !/^[01]{64}$/.test(String(body.bits))) {
          return c.json({ error: "Send the slug and 64 bits" }, 400);
        }
        const ids = store.listAutographIds(body.slug);
        const { autographId, agree } = matchFilm(String(body.bits), ids);
        const autograph = autographId ? await store.getAutograph(autographId) : null;
        return c.json({
          autograph,
          confidence: agree / SLICES,
          explorerUrl:
            autograph && getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, autograph.txHash),
        });
      });
    },
  };
}
