import { randomUUID } from "node:crypto";
import {
  type AccessMode,
  atomicUnitsToUsdc,
  calculateCurrentPriceUsdc,
  getStellarExplorerTxUrl,
  type MediaKind,
  type PaymentReceipt,
  PaymentSignaturePayloadSchema,
  type PricingRule,
  PricingRuleSchema,
  recentPricesUsdc,
  STELLAR_NETWORKS,
  usdcToAtomicUnits,
  X402_HEADERS,
} from "@ink402/shared";
import { SessionKeySigner } from "@ink402/signers";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { resolveRequestRpId } from "./lib/rp-id.js";
import { isSignedIn, startSession } from "./lib/session.js";
import { type Platform, UploadRefused } from "./platform.js";
import { createAccountsRouter } from "./routes/accounts.js";
import { createAuctionsRouter } from "./routes/auctions.js";
import { createForensicsRouter } from "./routes/forensics.js";
import { createLedgerRouter } from "./routes/ledger.js";
import { createPairingRouter } from "./routes/pairing.js";
import { createPasskeyRouter } from "./routes/passkey.js";
import { createStudioRouter } from "./routes/studio.js";
import type { StellarTestnetRelayer } from "./stellar-testnet.js";
import type { Ink402Store, SeededCatalogItem } from "./store.js";
import {
  type AutographRecord,
  buildPaymentRequiredChallenge,
  createEntitlementToken,
  type DemoWalletState,
  decodeHeaderJson,
  encodeHeaderJson,
  verifyEntitlementToken,
  verifyPaymentHeaderAndSettle,
} from "./x402.js";

export interface CreateAppOptions {
  store: Ink402Store;
  platform: Platform;
  /** Settles on Stellar testnet. Null in simulated mode. */
  relayer: StellarTestnetRelayer | null;
}

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "item"}-${randomUUID().slice(0, 6)}`;
}

const describeItem = ({ slug, title, kind, mimeType, accessMode, master }: SeededCatalogItem) => ({
  slug,
  title,
  kind,
  mimeType,
  accessMode,
  master,
});

export function createApp({ store, platform, relayer }: CreateAppOptions) {
  const mode: "live" | "simulated" = relayer ? "live" : "simulated";
  const app = new Hono();
  const seededSlugs = platform.creatorSlugs;

  // Used only in offline simulated unit tests
  const simUsedNonces = new Set<string>();
  const simDemoWallets = new Map<string, DemoWalletState>();

  let seededPromise: Promise<void> | null = null;
  function ensureSeeded() {
    if (!seededPromise) {
      seededPromise = store.seedDefaultsIfEmpty().catch((err) => {
        seededPromise = null;
        throw err;
      });
    }
    return seededPromise;
  }

  /** What a visitor publishes on a public server is only for their own browser. */
  const canSee = (c: Context, item: SeededCatalogItem) =>
    !item.shelf || item.shelf === platform.shelfOf?.(c);

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        X402_HEADERS.paymentSignature,
        X402_HEADERS.entitlementToken,
        X402_HEADERS.payerAddress,
        X402_HEADERS.tipUsdc,
        X402_HEADERS.signerKind,
      ],
      exposeHeaders: [
        X402_HEADERS.paymentRequired,
        X402_HEADERS.paymentResponse,
        X402_HEADERS.entitlementToken,
      ],
    }),
  );

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "ink402-api",
      mode,
      persistence: platform.persistence,
      network: STELLAR_NETWORKS.testnet,
    }),
  );

  const routeDeps = { store, relayer, mode, seededSlugs, ensureSeeded, platform };

  app.route("/api/accounts", createAccountsRouter(routeDeps));
  app.route("/api/passkey/pairing", createPairingRouter());
  app.route("/api/passkey", createPasskeyRouter(routeDeps));
  app.route("/api", createLedgerRouter(routeDeps));
  app.route("/api/auctions", createAuctionsRouter(routeDeps));
  app.route("/api", createStudioRouter(routeDeps));
  app.route("/api", createForensicsRouter({ store, ensureSeeded }));
  platform.addRoutes?.(app, { store, ensureSeeded });

  app.get("/api/splitter", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ active: false, mode });
    }
    try {
      const splitter = await relayer.getSplitterInfo(seededSlugs);
      if (!splitter) {
        return c.json({ active: false, mode });
      }
      return c.json({ active: true, mode, splitter });
    } catch (err) {
      return c.json(
        {
          active: false,
          mode,
          error: err instanceof Error ? err.message : "Failed to read splitter state",
        },
        503,
      );
    }
  });

  app.post("/api/demo/account", async (c) => {
    await ensureSeeded();
    // Everybody who asks gets the same account with its key, so this isn't for a public server.
    if (platform.isPublic) return c.json({ error: "Make an account with a passkey instead" }, 404);
    const fresh = c.req.query("fresh") === "true";

    if (mode === "live" && relayer) {
      const liveAccount = await relayer.getOrCreateDemoBuyer(seededSlugs, {
        fresh,
        initialUsdc: "500.00",
      });
      return c.json(
        {
          address: liveAccount.address,
          secretKey: liveAccount.secretKey,
          balanceUsdc: liveAccount.balanceUsdc,
          network: STELLAR_NETWORKS.testnet,
          fundedBy: "friendbot_plus_treasury" as const,
          reused: liveAccount.reused,
          creationTxHash: liveAccount.creationTxHash || undefined,
          creationExplorerUrl: liveAccount.creationTxHash
            ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, liveAccount.creationTxHash)
            : undefined,
        },
        liveAccount.reused ? 200 : 201,
      );
    }

    const signer = new SessionKeySigner();
    const address = await signer.getAddress();
    const initialBalance = BigInt(usdcToAtomicUnits("5.00"));
    simDemoWallets.set(address, {
      address,
      balanceAtomic: initialBalance,
      createdAtIso: new Date().toISOString(),
    });

    return c.json(
      {
        address,
        secretKey: signer.getSecretKey(),
        balanceUsdc: atomicUnitsToUsdc(initialBalance),
        network: STELLAR_NETWORKS.testnet,
        fundedBy: "demo_sandbox" as const,
      },
      201,
    );
  });

  app.get("/api/demo/account/:address", async (c) => {
    await ensureSeeded();
    const address = c.req.param("address");
    const unlockedSlugs = await store.listUnlockedSlugs(address);

    if (mode === "live" && relayer) {
      try {
        const balanceUsdc = await relayer.getUsdcBalance(address, seededSlugs);
        return c.json({
          address,
          balanceUsdc,
          unlockedSlugs,
          network: STELLAR_NETWORKS.testnet,
        });
      } catch {
        return c.json({ error: "Demo wallet not found on Stellar Testnet" }, 404);
      }
    }

    let wallet = simDemoWallets.get(address);
    if (!wallet && process.env.INK402_SIM_PERSIST === "1") {
      // Auto-provision a $500 simulated balance for any existing Passkey or Demo address in `pnpm dev:sim`
      const provisioned: DemoWalletState = {
        address,
        balanceAtomic: BigInt(usdcToAtomicUnits("500.00")),
        createdAtIso: new Date().toISOString(),
      };
      simDemoWallets.set(address, provisioned);
      wallet = provisioned;
    }
    if (!wallet) {
      return c.json({ error: "Demo wallet not found" }, 404);
    }

    return c.json({
      address: wallet.address,
      balanceUsdc: atomicUnitsToUsdc(wallet.balanceAtomic),
      unlockedSlugs,
      network: STELLAR_NETWORKS.testnet,
    });
  });

  app.get("/llms.txt", async (c) => {
    await ensureSeeded();
    const allItems = (await store.listItems()).filter((item) => !item.shelf);
    const lines = [
      "# ink402: Permissionless HTTP 402 Paywalls & Forensic Autographs on Stellar",
      "",
      "> Machine-readable discovery index for AI agents and MCP clients.",
      "> Paywall protocol: HTTP 402 Payment Required (x402 v2) settled on Stellar / Soroban in USDC.",
      "",
      "## Endpoints",
      "- `GET /api/catalog?q=<query>`: Search available paywalled content & previews",
      "- `GET /api/items/:slug/preview`: Free public preview & current USDC price",
      "- `GET /api/items/:slug`: Paywalled content (pass `X-Payer-Address` + `X-Signer-Kind: agent-vault` for Ledger-governed BudgetVault spending)",
      "- `GET /api/budget/:agentAddress`: Check live on-chain Soroban BudgetVault caps & remaining USDC",
      "- `GET /api/splitter`: Inspect live on-chain Ink402Splitter fee & hard 5% cap",
      "",
      "## Available Catalog Items",
      ...allItems.map(
        (item) =>
          `- **${item.slug}** (${item.kind}, ${item.accessMode}, ${calculateCurrentPriceUsdc(item.pricing)} USDC): ${item.title}. ${item.summary}`,
      ),
      "",
    ];
    return c.text(lines.join("\n"));
  });

  app.get("/api/catalog", async (c) => {
    await ensureSeeded();
    const buyer = c.req.query("buyer");
    const q = c.req.query("q")?.trim().toLowerCase();
    const unlockedSet = new Set(buyer ? await store.listUnlockedSlugs(buyer) : []);
    // Include archived items ONLY for buyers who already own a lifetime license to them
    const [rawItems, attestedProfiles] = await Promise.all([
      store.listItems({ includeArchived: unlockedSet.size > 0 }),
      store.listAttestedProfiles(),
    ]);
    const visibleItems = rawItems.filter(
      (item) => (!item.archived || unlockedSet.has(item.slug)) && canSee(c, item),
    );
    platform.onVisit?.();
    const filtered = q
      ? visibleItems.filter(
          (item) =>
            item.title.toLowerCase().includes(q) ||
            item.summary.toLowerCase().includes(q) ||
            item.slug.toLowerCase().includes(q) ||
            item.kind.toLowerCase().includes(q) ||
            item.creatorName.toLowerCase().includes(q) ||
            (attestedProfiles[item.creatorAddress]?.handle?.toLowerCase().includes(q) ?? false),
        )
      : visibleItems;

    const items = filtered.map((item) => {
      const creatorProfile = attestedProfiles[item.creatorAddress];
      return {
        id: item.id,
        slug: item.slug,
        title: item.title,
        creatorName: item.creatorName,
        creatorAddress: item.creatorAddress,
        ...(creatorProfile?.handle
          ? {
              creatorHandle: creatorProfile.handle,
              creatorAttestationStatus: creatorProfile.attestationStatus,
              ...(creatorProfile.anchorTxHash
                ? {
                    creatorAnchorExplorerUrl: getStellarExplorerTxUrl(
                      STELLAR_NETWORKS.testnet,
                      creatorProfile.anchorTxHash,
                    ),
                  }
                : {}),
            }
          : {}),
        kind: item.kind,
        accessMode: item.accessMode,
        pricing: item.pricing,
        currentPriceUsdc: calculateCurrentPriceUsdc(item.pricing),
        summary: item.summary,
        previewPayload: item.previewPayload,
        autographTier: item.autographTier,
        unlocked: item.accessMode === "unlock_once" && unlockedSet.has(item.slug),
      };
    });

    return c.json({ items, mode });
  });

  /**
   * Creator Studio: Publish a new paywalled photo or text/recipe/essay with Fixed or Dutch pricing.
   */
  app.post("/api/items", async (c) => {
    await ensureSeeded();
    const body = await c.req.parseBody();

    const title = typeof body.title === "string" ? body.title.trim() : "";
    const creatorName =
      typeof body.creatorName === "string" && body.creatorName.trim()
        ? body.creatorName.trim()
        : "Independent Creator";
    const summary = typeof body.summary === "string" ? body.summary.trim() : "";
    const kind = (typeof body.kind === "string" ? body.kind : "recipe") as MediaKind;
    const accessMode = (
      typeof body.accessMode === "string" ? body.accessMode : "unlock_once"
    ) as AccessMode;
    const pricingType = typeof body.pricingType === "string" ? body.pricingType : "fixed";
    const priceUsdc = typeof body.priceUsdc === "string" ? body.priceUsdc.trim() : "0.25";

    if (!title || !summary) {
      return c.json({ error: "Title and summary are required" }, 400);
    }

    let pricing: PricingRule;
    if (pricingType === "dutch") {
      const floorPriceUsdc =
        typeof body.floorPriceUsdc === "string" ? body.floorPriceUsdc.trim() : "0.10";
      const dropPerHourUsdc =
        typeof body.dropPerHourUsdc === "string" ? body.dropPerHourUsdc.trim() : "0.10";
      const intervalSeconds =
        typeof body.intervalSeconds === "string" && Number(body.intervalSeconds) > 0
          ? Math.floor(Number(body.intervalSeconds))
          : 3600;
      const parsed = PricingRuleSchema.safeParse({
        type: "dutch",
        startPriceUsdc: priceUsdc,
        floorPriceUsdc,
        dropPerHourUsdc,
        intervalSeconds,
        startedAtIso: new Date().toISOString(),
      });
      if (!parsed.success) {
        return c.json({ error: `Invalid Dutch pricing: ${parsed.error.issues[0]?.message}` }, 400);
      }
      pricing = parsed.data;
    } else if (pricingType === "pwyw") {
      const suggestedPriceUsdc =
        typeof body.suggestedPriceUsdc === "string" && body.suggestedPriceUsdc.trim()
          ? body.suggestedPriceUsdc.trim()
          : priceUsdc;
      const parsed = PricingRuleSchema.safeParse({
        type: "pwyw",
        minPriceUsdc: priceUsdc,
        suggestedPriceUsdc,
      });
      if (!parsed.success) {
        return c.json({ error: `Invalid PWYW pricing: ${parsed.error.issues[0]?.message}` }, 400);
      }
      pricing = parsed.data;
    } else if (pricingType === "english_auction") {
      const minIncrementUsdc =
        typeof body.minIncrementUsdc === "string" && body.minIncrementUsdc.trim()
          ? body.minIncrementUsdc.trim()
          : "0.25";
      const durationSeconds =
        typeof body.auctionDurationSeconds === "string" && Number(body.auctionDurationSeconds) > 0
          ? Math.floor(Number(body.auctionDurationSeconds))
          : 60;
      const tempEndsAt = new Date(Date.now() + durationSeconds * 1000).toISOString();
      const parsed = PricingRuleSchema.safeParse({
        type: "english_auction",
        reservePriceUsdc: priceUsdc,
        minIncrementUsdc,
        endsAtIso: tempEndsAt,
      });
      if (!parsed.success) {
        return c.json(
          { error: `Invalid English Auction pricing: ${parsed.error.issues[0]?.message}` },
          400,
        );
      }
      pricing = parsed.data;
    } else {
      const parsed = PricingRuleSchema.safeParse({ type: "fixed", priceUsdc });
      if (!parsed.success) {
        return c.json({ error: `Invalid price: ${parsed.error.issues[0]?.message}` }, 400);
      }
      pricing = parsed.data;
    }

    const slug = slugify(title);
    const currentPrice = calculateCurrentPriceUsdc(pricing);
    const requestedCreatorAddress =
      typeof body.creatorAddress === "string" ? body.creatorAddress.trim() : "";
    const creatorAddress =
      requestedCreatorAddress &&
      (requestedCreatorAddress.startsWith("C") || requestedCreatorAddress.startsWith("G")) &&
      requestedCreatorAddress.length === 56
        ? requestedCreatorAddress
        : relayer
          ? await relayer.getStudioCreatorAddress(seededSlugs)
          : "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI";

    // Look at the content before the auction starts, because that can't be taken back.
    let upload: Awaited<ReturnType<Platform["prepareUpload"]>>;
    try {
      upload = await platform.prepareUpload({
        kind,
        file: body.file instanceof File ? body.file : null,
        text: typeof body.contentText === "string" ? body.contentText.trim() : "",
        slug,
        priceUsdc: currentPrice,
      });
    } catch (err) {
      if (err instanceof UploadRefused) return c.json({ error: err.message }, 400);
      throw err;
    }

    // If English Auction in live mode, register the auction on Soroban Ink402EnglishAuction!
    if (pricing.type === "english_auction" && mode === "live" && relayer) {
      const durationSeconds =
        typeof body.auctionDurationSeconds === "string" && Number(body.auctionDurationSeconds) > 0
          ? Math.floor(Number(body.auctionDurationSeconds))
          : 60;
      const createdAuction = await relayer.createEnglishAuction({
        creatorAddress,
        itemSlug: slug,
        reservePriceUsdc: pricing.reservePriceUsdc,
        minIncrementUsdc: pricing.minIncrementUsdc,
        durationSeconds,
        creatorSlugs: seededSlugs,
      });
      pricing = {
        ...pricing,
        endsAtIso: createdAuction.endsAtIso,
        auctionContractId: createdAuction.contractId,
      };
    }

    const newItem: SeededCatalogItem = {
      id: `item-${slug}`,
      slug,
      title,
      creatorName,
      creatorAddress,
      kind,
      accessMode,
      pricing,
      summary,
      shelf: platform.shelfOf?.(c, { create: true }),
      ...upload,
    };

    await store.createItem(newItem);

    return c.json(
      {
        item: {
          id: newItem.id,
          slug: newItem.slug,
          title: newItem.title,
          creatorName: newItem.creatorName,
          creatorAddress: newItem.creatorAddress,
          kind: newItem.kind,
          accessMode: newItem.accessMode,
          pricing: newItem.pricing,
          currentPriceUsdc: currentPrice,
          summary: newItem.summary,
          previewPayload: newItem.previewPayload,
          autographTier: newItem.autographTier,
          unlocked: false,
        },
      },
      201,
    );
  });

  app.get("/api/items/:slug/preview", async (c) => {
    await ensureSeeded();
    const item = await store.getItemBySlug(c.req.param("slug"));
    if (!item || !canSee(c, item)) {
      return c.json({ error: "Item not found" }, 404);
    }
    return c.json({
      id: item.id,
      slug: item.slug,
      title: item.title,
      creatorName: item.creatorName,
      creatorAddress: item.creatorAddress,
      kind: item.kind,
      accessMode: item.accessMode,
      pricing: item.pricing,
      currentPriceUsdc: calculateCurrentPriceUsdc(item.pricing),
      summary: item.summary,
      previewPayload: item.previewPayload,
      autographTier: item.autographTier,
    });
  });

  app.get("/api/items/:slug", async (c) => {
    await ensureSeeded();
    const item = await store.getItemBySlug(c.req.param("slug"));
    if (!item || !canSee(c, item)) {
      return c.json({ error: "Item not found" }, 404);
    }

    // 1. Buyers open what they own for free, if they show that the account is theirs: with the token
    // from the purchase, or by signing in. A copy names its buyer, so the address isn't enough.
    const payerHeader = c.req.header(X402_HEADERS.payerAddress);
    const entitlementHeader = c.req.header(X402_HEADERS.entitlementToken);
    const paymentHeader = c.req.header(X402_HEADERS.paymentSignature);
    if (item.accessMode === "unlock_once" && !paymentHeader) {
      const verified = entitlementHeader ? verifyEntitlementToken(entitlementHeader) : null;
      const buyer =
        verified?.itemSlug === item.slug && (!payerHeader || verified.buyerAddress === payerHeader)
          ? verified.buyerAddress
          : payerHeader;
      const record = buyer ? await store.getEntitlement(item.slug, buyer) : null;
      if (record && buyer) {
        if (buyer !== verified?.buyerAddress && !(await isSignedIn(c, store, buyer))) {
          return c.json({ error: "You own this. Sign in to open it.", owned: true }, 401);
        }
        const etag = `"ink402-${record.autographId}"`;
        c.header("ETag", etag);
        c.header("Cache-Control", "private, max-age=300, stale-while-revalidate=86400");
        c.header("Vary", `${X402_HEADERS.payerAddress}, ${X402_HEADERS.entitlementToken}, Cookie`);
        if (c.req.header("if-none-match") === etag) {
          return c.body(null, 304);
        }
        const existingAutograph = await store.getAutograph(record.autographId);
        const { stampedContent } = await platform.stamp(
          item,
          buyer,
          record.txHash,
          record.autographId,
        );
        const mediaUrl = platform.mediaUrl?.(item, record.autographId);
        return c.json({
          item: describeItem(item),
          content: mediaUrl ? "" : stampedContent,
          mediaUrl,
          reusedEntitlement: true,
          autograph: existingAutograph,
          entitlementToken: createEntitlementToken(item.slug, buyer),
        });
      }
    }

    // Block brand-new unpaid purchases on unpublished/archived drops while keeping existing buyers' access above
    if (item.archived) {
      return c.json(
        { error: "This drop has been unpublished by the creator and is no longer for sale." },
        410,
      );
    }

    // 2. No payment signature yet -> return HTTP 402 Payment Required + PAYMENT-REQUIRED header
    if (!paymentHeader) {
      const challenge = buildPaymentRequiredChallenge(item, c.req.url);
      const accept = challenge.accepts[0];

      const rawTip = c.req.header(X402_HEADERS.tipUsdc)?.trim();
      const tipUsdc = rawTip && /^\d+(\.\d{1,7})?$/.test(rawTip) ? rawTip : "0.00";

      if (mode === "live" && relayer && accept) {
        const payerAddress = c.req.header(X402_HEADERS.payerAddress);
        const signerKind = c.req.header(X402_HEADERS.signerKind);
        accept.extra.mode = "testnet_live";
        accept.extra.tipUsdc = tipUsdc;
        if (payerAddress?.startsWith("C")) {
          const built = await relayer.buildPasskeyAuthChallenge({
            smartAccountAddress: payerAddress,
            creatorSlug: item.slug,
            publisher: item.creatorAddress,
            amountUsdc: accept.amountUsdc,
            tipUsdc,
            creatorSlugs: seededSlugs,
          });
          accept.payTo = built.payTo;
          accept.asset = built.assetContractId;
          accept.extra.authScheme = "soroban_passkey_auth";
          accept.extra.authEntryXdr = built.authEntryXdr;
          accept.extra.authEntryHashHex = built.authEntryHashHex;
          accept.extra.signatureExpirationLedger = built.signatureExpirationLedger;
          accept.extra.rpId = resolveRequestRpId(c);
          accept.extra.splitterContractId = built.splitterContractId;
          accept.extra.treasuryAddress = built.treasuryAddress;
          accept.extra.feeBps = built.feeBps;
          accept.extra.creatorAmountUsdc = built.creatorAmountUsdc;
          accept.extra.feeAmountUsdc = built.feeAmountUsdc;
        } else if (payerAddress && signerKind === "agent-vault") {
          const built = await relayer.buildAgentVaultSpendTx({
            agentAddress: payerAddress,
            creatorSlug: item.slug,
            publisher: item.creatorAddress,
            amountUsdc: accept.amountUsdc,
            tipUsdc,
            creatorSlugs: seededSlugs,
          });
          accept.payTo = built.payTo;
          accept.asset = built.assetContractId;
          accept.extra.authScheme = "feebump_tx";
          accept.extra.networkPassphrase = built.networkPassphrase;
          accept.extra.budgetVaultContractId = built.budgetVaultContractId;
          accept.extra.splitterContractId = built.budgetVaultContractId;
          accept.extra.treasuryAddress = built.treasuryAddress;
          accept.extra.feeBps = built.feeBps;
          accept.extra.creatorAmountUsdc = built.creatorAmountUsdc;
          accept.extra.feeAmountUsdc = built.feeAmountUsdc;
          if (built.escalationReason) {
            accept.extra.escalationReason = built.escalationReason;
          } else if (built.innerTxXdr) {
            accept.extra.unsignedTransactionXdr = built.innerTxXdr;
          }
        } else if (payerAddress) {
          const built = await relayer.buildGaslessPaymentTxXdr({
            buyerAddress: payerAddress,
            creatorSlug: item.slug,
            publisher: item.creatorAddress,
            amountUsdc: accept.amountUsdc,
            tipUsdc,
            clearSignOnly: signerKind === "ledger-clear",
            creatorSlugs: seededSlugs,
          });
          accept.payTo = built.payTo;
          accept.asset = built.splitterContractId
            ? built.assetContractId
            : `${built.assetCode}:${built.assetIssuer}`;
          accept.extra.authScheme = "feebump_tx";
          accept.extra.unsignedTransactionXdr = built.innerTxXdr;
          accept.extra.networkPassphrase = built.networkPassphrase;
          if (built.splitterContractId) {
            accept.extra.splitterContractId = built.splitterContractId;
            accept.extra.treasuryAddress = built.treasuryAddress;
            accept.extra.feeBps = built.feeBps;
            accept.extra.creatorAmountUsdc = built.creatorAmountUsdc;
            accept.extra.feeAmountUsdc = built.feeAmountUsdc;
          }
        }
      } else if (accept) {
        accept.extra.mode = "testnet_simulated";
      }

      c.header(X402_HEADERS.paymentRequired, encodeHeaderJson(challenge));
      return c.json({ error: "Payment Required", challenge }, 402);
    }

    // 3. Live Stellar Testnet Gasless Fee-Bump Settlement (~5s real on-chain finality!)
    if (mode === "live" && relayer) {
      let parsedJson: unknown;
      try {
        parsedJson = decodeHeaderJson(paymentHeader);
      } catch {
        return c.json({ error: "Malformed base64 PAYMENT-SIGNATURE header" }, 400);
      }

      const parsed = PaymentSignaturePayloadSchema.safeParse(parsedJson);
      if (!parsed.success) {
        return c.json(
          { error: `Invalid PAYMENT-SIGNATURE: ${parsed.error.issues[0]?.message ?? "invalid"}` },
          400,
        );
      }

      const payload = parsed.data;
      if (await store.hasNonce(payload.nonce)) {
        return c.json({ error: "Payment nonce already settled (replay blocked)" }, 409);
      }
      const quotedUsdc = recentPricesUsdc(item.pricing);

      // Before any money moves, because nobody should pay for data that didn't arrive.
      let current = item;
      try {
        current = (await platform.readLive?.(item)) ?? item;
      } catch (err) {
        console.error("[ink402-api] The live data didn't arrive:", err);
        return c.json({ error: "The data isn't available now. You paid nothing." }, 503);
      }

      let settled: Awaited<ReturnType<StellarTestnetRelayer["settleGaslessPaymentXdr"]>>;
      try {
        if (payload.authEntryXdr && payload.webauthn && payload.payer.startsWith("C")) {
          settled = await relayer.settlePasskeyPayment({
            authEntryXdr: payload.authEntryXdr,
            webauthn: payload.webauthn,
            smartAccountAddress: payload.payer,
            creatorSlug: item.slug,
            publisher: item.creatorAddress,
            quotedUsdc,
            signatureExpirationLedger: payload.expirationLedger,
            creatorSlugs: seededSlugs,
          });
        } else if (payload.signedTransactionXdr) {
          settled = await relayer.settleGaslessPaymentXdr({
            signedInnerTxXdr: payload.signedTransactionXdr,
            creatorSlug: item.slug,
            publisher: item.creatorAddress,
            quotedUsdc,
            creatorSlugs: seededSlugs,
          });
        } else {
          return c.json(
            {
              error:
                "Missing signedTransactionXdr or WebAuthn passkey authEntryXdr for live Testnet settlement",
            },
            400,
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Stellar Testnet settlement failed";
        return c.json({ error: msg }, 402);
      }

      const { stampedContent, autographId, autographedSha256 } = await platform.stamp(
        current,
        settled.payer,
        settled.txHash,
      );

      const settledAtIso = new Date().toISOString();
      const autograph: AutographRecord = {
        autographId,
        itemSlug: item.slug,
        creatorAddress: settled.payTo,
        buyerAddress: settled.payer,
        txHash: settled.txHash,
        originalSha256: current.originalSha256,
        autographedSha256,
        tier: item.autographTier,
        settledAtIso,
      };
      await store.saveAutograph(autograph);

      await store.saveEntitlement({
        itemSlug: item.slug,
        buyerAddress: settled.payer,
        txHash: settled.txHash,
        nonce: payload.nonce,
        amountUsdc: settled.amountUsdc,
        autographId,
        grantedAtIso: settledAtIso,
      });

      // The payment was signed with the account's key, and that is as good as signing in.
      await startSession(c, store, settled.payer);

      const receipt: PaymentReceipt = {
        success: true,
        network: STELLAR_NETWORKS.testnet,
        txHash: settled.txHash,
        explorerUrl: getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, settled.txHash),
        payer: settled.payer,
        payTo: settled.payTo,
        amountUsdc: settled.amountUsdc,
        settledAtIso,
        settlementMs: settled.settlementMs,
        mode: "testnet_live",
        split: settled.split,
        autograph: {
          autographId,
          originalSha256: current.originalSha256,
          autographedSha256,
          tier: item.autographTier,
        },
      };

      let entitlementToken: string | undefined;
      if (item.accessMode === "unlock_once") {
        entitlementToken = createEntitlementToken(item.slug, settled.payer);
        c.header(X402_HEADERS.entitlementToken, entitlementToken);
      }

      c.header(X402_HEADERS.paymentResponse, encodeHeaderJson(receipt));

      const mediaUrl = platform.mediaUrl?.(item, autographId);
      return c.json({
        item: describeItem(item),
        content: mediaUrl ? "" : stampedContent,
        mediaUrl,
        reusedEntitlement: false,
        receipt,
        autograph,
        entitlementToken,
      });
    }

    // 4. Simulated offline sandbox mode (used in fast Vitest unit tests & `pnpm dev:sim` UI harness)
    const result = await verifyPaymentHeaderAndSettle({
      rawPaymentHeader: paymentHeader,
      item,
      usedNonces: simUsedNonces,
      demoWallets: simDemoWallets,
      stamp: process.env.INK402_SIM_PERSIST === "1" ? platform.stamp : undefined,
    });

    if (!result.ok) {
      return c.json({ error: result.error }, result.status);
    }

    const simSettleMs = Math.max(
      0,
      Number.parseInt(process.env.INK402_SIM_SETTLE_MS ?? "0", 10) || 0,
    );
    const mediaUrl = platform.mediaUrl?.(item, result.autograph.autographId);

    if (simSettleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, simSettleMs));
    }

    await store.saveAutograph(result.autograph);

    let entitlementToken: string | undefined;
    if (item.accessMode === "unlock_once") {
      await store.saveEntitlement({
        itemSlug: item.slug,
        buyerAddress: result.receipt.payer,
        txHash: result.receipt.txHash,
        nonce: result.autograph.autographId,
        amountUsdc: result.receipt.amountUsdc,
        autographId: result.autograph.autographId,
        grantedAtIso: result.receipt.settledAtIso,
      });
      entitlementToken = createEntitlementToken(item.slug, result.receipt.payer);
      c.header(X402_HEADERS.entitlementToken, entitlementToken);
    }

    const finalSimReceipt =
      simSettleMs > 0 ? { ...result.receipt, settlementMs: simSettleMs } : result.receipt;
    c.header(X402_HEADERS.paymentResponse, encodeHeaderJson(finalSimReceipt));

    return c.json({
      item: describeItem(item),
      content: mediaUrl ? "" : result.stampedContent,
      mediaUrl,
      reusedEntitlement: false,
      receipt: finalSimReceipt,
      autograph: result.autograph,
      entitlementToken,
    });
  });

  app.onError((err, c) => {
    console.error("[ink402-api] Unhandled error:", err);
    return c.json({ error: err.message || "Internal Server Error" }, 500);
  });

  return app;
}
