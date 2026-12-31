import type { Platform } from "../platform.js";
import { settleAuction } from "../routes/auctions.js";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { SeededCatalogItem } from "../store.js";
import { SHOP_SLUGS } from "./shop.js";
import type { SqliteStore } from "./sqlite-store.js";

const ROUND_SECONDS = 10 * 60;
/** The bidders get to end the auction themselves. If nobody does, this does it. */
const GRACE_MS = 2 * 60_000;
const PREFIX = "summit-print-";

/**
 * Sells one print after another, so there is always an auction to bid in. It only works while
 * somebody is looking at the shop. Every round is a real auction in the contract.
 */
export class AuctionHouse {
  private working: Promise<void> | null = null;

  constructor(
    private readonly store: SqliteStore,
    private readonly relayer: StellarTestnetRelayer,
    private readonly platform: Platform,
  ) {}

  check(): Promise<void> {
    this.working ??= this.work()
      .catch((err) => console.warn("[auction] The check failed:", err))
      .finally(() => {
        this.working = null;
      });
    return this.working;
  }

  private async work() {
    const { store } = this;
    const all = await store.listItems({ includeArchived: true });
    const rounds = all.filter(({ slug, shelf }) => !shelf && slug.startsWith(PREFIX));
    const endOf = ({ pricing }: SeededCatalogItem) =>
      pricing.type === "english_auction" ? Date.parse(pricing.endsAtIso) : 0;

    const open = rounds.filter(({ archived }) => !archived);
    if (!open.some((item) => endOf(item) > Date.now())) await this.start(rounds.length + 1);
    for (const item of open) {
      if (endOf(item) + GRACE_MS < Date.now()) await this.finish(item);
    }
  }

  private async start(number: number) {
    const { relayer, store } = this;
    const slug = `${PREFIX}${number}`;
    const creatorAddress = await relayer.getStudioCreatorAddress(SHOP_SLUGS);
    const terms = { reservePriceUsdc: "1.00", minIncrementUsdc: "0.50" };
    // It may be in the contract already, if the server stopped before it could write that down.
    const existing = await relayer.getEnglishAuction(slug, SHOP_SLUGS);
    const auction = existing
      ? {
          contractId: existing.contractId,
          endsAtIso: new Date(existing.endTimestamp * 1000).toISOString(),
        }
      : await relayer.createEnglishAuction({
          ...terms,
          creatorAddress,
          itemSlug: slug,
          durationSeconds: ROUND_SECONDS,
          creatorSlugs: SHOP_SLUGS,
        });
    await store.createItem({
      id: slug,
      slug,
      title: `The summit, print no. ${number}`,
      creatorName: "syntaxval",
      creatorAddress,
      kind: "photo",
      accessMode: "unlock_once",
      pricing: {
        type: "english_auction",
        ...terms,
        endsAtIso: auction.endsAtIso,
        auctionContractId: auction.contractId,
      },
      summary:
        "The top of the Matterhorn, close up. One buyer per print, and the contract holds the highest bid. A new auction starts every 10 minutes.",
      mimeType: "image/png",
      autographTier: "perceptual",
      previewPayload: { previewDataUri: "/showcase/summit-preview.webp" },
      fullContent: "",
      originalSha256: "",
      master: "/showcase/summit.jpg",
    });
  }

  private async finish(item: SeededCatalogItem) {
    const { platform, relayer, store } = this;
    const auction = await relayer.getEnglishAuction(item.slug, SHOP_SLUGS);
    if (auction && auction.bidCount > 0 && !auction.settled) {
      await settleAuction({ store, relayer, platform, seededSlugs: SHOP_SLUGS }, item);
    }
    await store.updateItem(item.slug, { archived: true });
  }
}
