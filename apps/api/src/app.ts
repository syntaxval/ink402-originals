import {
  atomicUnitsToUsdc,
  calculateCurrentPriceUsdc,
  usdcToAtomicUnits,
  X402_HEADERS,
} from "@ink402/shared";
import { SessionKeySigner } from "@ink402/signers";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { DEMO_CATALOG, findCatalogItemBySlug } from "./catalog.js";
import {
  type AutographRecord,
  buildPaymentRequiredChallenge,
  createEntitlementToken,
  type DemoWalletState,
  type EntitlementRecord,
  encodeHeaderJson,
  stampContentWithAutograph,
  verifyEntitlementToken,
  verifyPaymentHeaderAndSettle,
} from "./x402.js";

export function createApp() {
  const app = new Hono();

  const usedNonces = new Set<string>();
  const demoWallets = new Map<string, DemoWalletState>();
  const entitlements = new Map<string, EntitlementRecord>();
  const autographs = new Map<string, AutographRecord>();

  app.use(
    "*",
    cors({
      origin: "*",
      allowMethods: ["GET", "POST", "OPTIONS"],
      allowHeaders: ["Content-Type", X402_HEADERS.paymentSignature, X402_HEADERS.entitlementToken],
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
      network: "stellar:testnet",
      facilitatorUrl: process.env.FACILITATOR_URL ?? "local-testnet-sandbox",
    }),
  );

  app.post("/api/demo/account", async (c) => {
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
        network: "stellar:testnet" as const,
        fundedBy: "demo_sandbox" as const,
      },
      201,
    );
  });

  app.get("/api/demo/account/:address", (c) => {
    const address = c.req.param("address");
    const wallet = demoWallets.get(address);
    if (!wallet) {
      return c.json({ error: "Demo wallet not found" }, 404);
    }

    const unlockedSlugs = Array.from(entitlements.values())
      .filter((e) => e.buyerAddress === address)
      .map((e) => e.itemSlug);

    return c.json({
      address: wallet.address,
      balanceUsdc: atomicUnitsToUsdc(wallet.balanceAtomic),
      unlockedSlugs,
      network: "stellar:testnet" as const,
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

    return c.json({ items });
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
          const { stampedContent } = stampContentWithAutograph(
            item,
            verified.buyerAddress,
            record.txHash,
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
      c.header(X402_HEADERS.paymentRequired, encodeHeaderJson(challenge));
      return c.json(
        {
          error: "Payment Required",
          challenge,
        },
        402,
      );
    }

    // 3. Verify signature, enforce replay protection & balance, settle, stamp Autograph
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
    });
  });

  app.onError((err, c) => {
    console.error("[ink402-api] Unhandled error:", err);
    return c.json({ error: "Internal Server Error" }, 500);
  });

  return app;
}
