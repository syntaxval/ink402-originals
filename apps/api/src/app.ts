import {
  atomicUnitsToUsdc,
  calculateCurrentPriceUsdc,
  getStellarExplorerTxUrl,
  type PaymentReceipt,
  PaymentSignaturePayloadSchema,
  STELLAR_NETWORKS,
  usdcToAtomicUnits,
  X402_HEADERS,
} from "@ink402/shared";
import { SessionKeySigner } from "@ink402/signers";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { verifyImageWithSidecar } from "./autograph-client.js";
import { DEMO_CATALOG, findCatalogItemBySlug } from "./catalog.js";
import { StellarTestnetRelayer } from "./stellar-testnet.js";
import {
  type AutographRecord,
  buildPaymentRequiredChallenge,
  createEntitlementToken,
  type DemoWalletState,
  decodeHeaderJson,
  type EntitlementRecord,
  encodeHeaderJson,
  stampContentWithAutographAsync,
  verifyEntitlementToken,
  verifyPaymentHeaderAndSettle,
} from "./x402.js";

export interface CreateAppOptions {
  mode?: "live" | "simulated";
}

export function createApp(options: CreateAppOptions = {}) {
  const mode: "live" | "simulated" =
    options.mode ?? (process.env.INK402_MODE === "simulated" ? "simulated" : "live");

  const app = new Hono();
  const relayer = mode === "live" ? new StellarTestnetRelayer() : null;
  const creatorSlugs = DEMO_CATALOG.map((i) => i.slug);

  const usedNonces = new Set<string>();
  const demoWallets = new Map<string, DemoWalletState>();
  const entitlements = new Map<string, EntitlementRecord>();
  const autographs = new Map<string, AutographRecord>();

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: [
        "Content-Type",
        X402_HEADERS.paymentSignature,
        X402_HEADERS.entitlementToken,
        X402_HEADERS.payerAddress,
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
      network: STELLAR_NETWORKS.testnet,
      facilitatorUrl:
        process.env.FACILITATOR_URL ??
        (mode === "live" ? "self-hosted-stellar-testnet-relayer" : "local-testnet-sandbox"),
    }),
  );

  app.post("/api/demo/account", async (c) => {
    if (mode === "live" && relayer) {
      const liveAccount = await relayer.provisionDemoBuyer(creatorSlugs, "5.00");
      return c.json(
        {
          address: liveAccount.address,
          secretKey: liveAccount.secretKey,
          balanceUsdc: liveAccount.balanceUsdc,
          network: STELLAR_NETWORKS.testnet,
          fundedBy: "friendbot_plus_treasury" as const,
          creationTxHash: liveAccount.creationTxHash,
          creationExplorerUrl: getStellarExplorerTxUrl(
            STELLAR_NETWORKS.testnet,
            liveAccount.creationTxHash,
          ),
        },
        201,
      );
    }

    const signer = new SessionKeySigner();
    const address = await signer.getAddress();
    const initialBalance = BigInt(usdcToAtomicUnits("5.00"));
    demoWallets.set(address, {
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
    const address = c.req.param("address");
    const unlockedSlugs = Array.from(entitlements.values())
      .filter((e) => e.buyerAddress === address)
      .map((e) => e.itemSlug);

    if (mode === "live" && relayer) {
      try {
        const balanceUsdc = await relayer.getUsdcBalance(address, creatorSlugs);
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

    const wallet = demoWallets.get(address);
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

  app.get("/api/catalog", (c) => {
    const buyer = c.req.query("buyer");
    const items = DEMO_CATALOG.map((item) => {
      const unlocked =
        item.accessMode === "unlock_once" && buyer
          ? entitlements.has(`${item.slug}:${buyer}`)
          : false;
      return {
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
        unlocked,
      };
    });

    return c.json({ items, mode });
  });

  app.get("/api/items/:slug/preview", (c) => {
    const item = findCatalogItemBySlug(c.req.param("slug"));
    if (!item) {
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
    const item = findCatalogItemBySlug(c.req.param("slug"));
    if (!item) {
      return c.json({ error: "Item not found" }, 404);
    }

    // 1. Check Unlock-Once Entitlement Token first so buyers never pay twice
    const entitlementHeader = c.req.header(X402_HEADERS.entitlementToken);
    if (item.accessMode === "unlock_once" && entitlementHeader) {
      const verified = verifyEntitlementToken(entitlementHeader);
      if (verified && verified.itemSlug === item.slug) {
        const record = entitlements.get(`${item.slug}:${verified.buyerAddress}`);
        if (record) {
          const existingAutograph = autographs.get(record.autographId);
          const { stampedContent } = await stampContentWithAutographAsync(
            item,
            verified.buyerAddress,
            record.txHash,
            record.autographId,
          );
          return c.json({
            item: {
              slug: item.slug,
              title: item.title,
              kind: item.kind,
              mimeType: item.mimeType,
              accessMode: item.accessMode,
            },
            content: stampedContent,
            reusedEntitlement: true,
            autograph: existingAutograph ?? null,
          });
        }
      }
    }

    // 2. No payment signature yet -> return HTTP 402 Payment Required + PAYMENT-REQUIRED header
    const paymentHeader = c.req.header(X402_HEADERS.paymentSignature);
    if (!paymentHeader) {
      const challenge = buildPaymentRequiredChallenge(item, c.req.url);
      const accept = challenge.accepts[0];

      if (mode === "live" && relayer && accept) {
        const payerAddress = c.req.header(X402_HEADERS.payerAddress);
        accept.extra.mode = "testnet_live";
        if (payerAddress) {
          const built = await relayer.buildGaslessPaymentTxXdr({
            buyerAddress: payerAddress,
            creatorSlug: item.slug,
            amountUsdc: accept.amountUsdc,
            creatorSlugs,
          });
          accept.payTo = built.payTo;
          accept.asset = `${built.assetCode}:${built.assetIssuer}`;
          accept.extra.unsignedTransactionXdr = built.innerTxXdr;
          accept.extra.networkPassphrase = built.networkPassphrase;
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
      if (usedNonces.has(payload.nonce)) {
        return c.json({ error: "Payment nonce already settled (replay blocked)" }, 409);
      }
      if (!payload.signedTransactionXdr) {
        return c.json({ error: "Missing signedTransactionXdr for live Testnet settlement" }, 400);
      }

      const expectedAmountUsdc = calculateCurrentPriceUsdc(item.pricing);
      let settled: Awaited<ReturnType<StellarTestnetRelayer["settleGaslessPaymentXdr"]>>;
      try {
        settled = await relayer.settleGaslessPaymentXdr({
          signedInnerTxXdr: payload.signedTransactionXdr,
          creatorSlug: item.slug,
          expectedAmountUsdc,
          creatorSlugs,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Stellar Testnet settlement failed";
        return c.json({ error: msg }, 402);
      }

      usedNonces.add(payload.nonce);
      const { stampedContent, autographId, autographedSha256 } =
        await stampContentWithAutographAsync(item, settled.payer, settled.txHash);

      const settledAtIso = new Date().toISOString();
      const autograph: AutographRecord = {
        autographId,
        itemSlug: item.slug,
        creatorAddress: settled.payTo,
        buyerAddress: settled.payer,
        txHash: settled.txHash,
        originalSha256: item.originalSha256,
        autographedSha256,
        tier: item.autographTier,
        settledAtIso,
      };
      autographs.set(autographId, autograph);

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
        autograph: {
          autographId,
          originalSha256: item.originalSha256,
          autographedSha256,
          tier: item.autographTier,
        },
      };

      let entitlementToken: string | undefined;
      if (item.accessMode === "unlock_once") {
        entitlements.set(`${item.slug}:${settled.payer}`, {
          itemSlug: item.slug,
          buyerAddress: settled.payer,
          txHash: settled.txHash,
          nonce: payload.nonce,
          amountUsdc: settled.amountUsdc,
          autographId,
          grantedAtIso: settledAtIso,
        });
        entitlementToken = createEntitlementToken(item.slug, settled.payer);
        c.header(X402_HEADERS.entitlementToken, entitlementToken);
      }

      c.header(X402_HEADERS.paymentResponse, encodeHeaderJson(receipt));

      return c.json({
        item: {
          slug: item.slug,
          title: item.title,
          kind: item.kind,
          mimeType: item.mimeType,
          accessMode: item.accessMode,
        },
        content: stampedContent,
        reusedEntitlement: false,
        receipt,
        autograph,
        entitlementToken,
      });
    }

    // 4. Simulated offline sandbox mode (used in fast Vitest unit tests)
    const result = await verifyPaymentHeaderAndSettle({
      rawPaymentHeader: paymentHeader,
      item,
      usedNonces,
      demoWallets,
    });

    if (!result.ok) {
      return c.json({ error: result.error }, result.status);
    }

    autographs.set(result.autograph.autographId, result.autograph);

    let entitlementToken: string | undefined;
    if (item.accessMode === "unlock_once") {
      entitlements.set(`${item.slug}:${result.receipt.payer}`, {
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

    c.header(X402_HEADERS.paymentResponse, encodeHeaderJson(result.receipt));

    return c.json({
      item: {
        slug: item.slug,
        title: item.title,
        kind: item.kind,
        mimeType: item.mimeType,
        accessMode: item.accessMode,
      },
      content: result.stampedContent,
      reusedEntitlement: false,
      receipt: result.receipt,
      autograph: result.autograph,
      entitlementToken,
    });
  });

  app.get("/api/autographs/:autographId", (c) => {
    const record = autographs.get(c.req.param("autographId"));
    if (!record) {
      return c.json({ verified: false, error: "Autograph ID not found" }, 404);
    }
    return c.json({
      verified: true,
      autograph: record,
      explorerUrl: getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash),
    });
  });

  app.post("/api/autographs/verify-image", async (c) => {
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) {
      return c.json({ error: "Expected multipart form field 'file' with an image" }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const extracted = await verifyImageWithSidecar(bytes, file.name);
    const record = extracted.autographId ? (autographs.get(extracted.autographId) ?? null) : null;

    return c.json({
      detected: extracted.detected,
      autographId: extracted.autographId,
      confidence: extracted.confidence,
      crcValid: extracted.crcValid,
      blocksSampled: extracted.blocksSampled,
      matchedPurchase: record,
      explorerUrl: record ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash) : null,
    });
  });

  app.onError((err, c) => {
    console.error("[ink402-api] Unhandled error:", err);
    return c.json({ error: err.message || "Internal Server Error" }, 500);
  });

  return app;
}
