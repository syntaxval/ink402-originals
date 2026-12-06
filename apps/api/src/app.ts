import { createHash, randomUUID } from "node:crypto";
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
  STELLAR_NETWORKS,
  usdcToAtomicUnits,
  X402_HEADERS,
} from "@ink402/shared";
import { SessionKeySigner, verifyEd25519AuthEntrySignature } from "@ink402/signers";
import { Hono } from "hono";
import { cors } from "hono/cors";
import {
  generateImagePreviewWithSidecar,
  ingestVideoAbWithSidecar,
  verifyAudioWithSidecar,
  verifyImageWithSidecar,
  verifyVideoAbWithSidecar,
} from "./autograph-client.js";
import { DEMO_CATALOG, type SeededCatalogItem } from "./catalog.js";
import { createAccountsRouter } from "./routes/accounts.js";
import { createPairingRouter } from "./routes/pairing.js";
import { StellarTestnetRelayer } from "./stellar-testnet.js";
import { type Ink402Store, MemoryStore, PostgresStore } from "./store.js";
import {
  type AutographRecord,
  buildPaymentRequiredChallenge,
  createEntitlementToken,
  type DemoWalletState,
  decodeHeaderJson,
  encodeHeaderJson,
  stampContentWithAutographAsync,
  verifyEntitlementToken,
  verifyPaymentHeaderAndSettle,
} from "./x402.js";

export interface CreateAppOptions {
  mode?: "live" | "simulated";
  store?: Ink402Store;
}

function slugify(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return `${base || "item"}-${randomUUID().slice(0, 6)}`;
}

export function createApp(options: CreateAppOptions = {}) {
  const mode: "live" | "simulated" =
    options.mode ?? (process.env.INK402_MODE === "simulated" ? "simulated" : "live");

  const store: Ink402Store =
    options.store ?? (mode === "live" ? new PostgresStore() : new MemoryStore());

  const app = new Hono();
  const relayer = mode === "live" ? new StellarTestnetRelayer(store) : null;
  const seededSlugs = DEMO_CATALOG.map((i) => i.slug);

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
      persistence: mode === "live" ? "postgresql" : "memory",
      network: STELLAR_NETWORKS.testnet,
    }),
  );

  app.route(
    "/api/accounts",
    createAccountsRouter({
      store,
      relayer,
      mode,
      seededSlugs,
      ensureSeeded,
    }),
  );

  app.route("/api/passkey/pairing", createPairingRouter({ relayer }));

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

  app.get("/api/passkey/config", (c) => {
    const rpId = relayer ? relayer.getPasskeyConfig().rpId : "localhost";
    return c.json({ rpId, rpName: "ink402", mode });
  });

  app.post("/api/passkey/account", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Passkey Smart Accounts require live Stellar Testnet mode" }, 400);
    }

    const body = (await c.req.json().catch(() => null)) as {
      credentialId?: unknown;
      publicKeyHex?: unknown;
    } | null;

    const credentialId = typeof body?.credentialId === "string" ? body.credentialId.trim() : "";
    const publicKeyHex = typeof body?.publicKeyHex === "string" ? body.publicKeyHex.trim() : "";
    if (!credentialId || !/^04[0-9a-f]{128}$/i.test(publicKeyHex)) {
      return c.json(
        {
          error: "Valid credentialId and 65-byte uncompressed P-256 publicKeyHex (04...) required",
        },
        400,
      );
    }

    try {
      const account = await relayer.deployPasskeyAccount({
        credentialId,
        publicKeyHex,
        creatorSlugs: seededSlugs,
        initialUsdc: "500.00",
      });
      await store.upsertUserProfile({
        walletAddress: account.contractId,
        credentialId,
        publicKeyHex,
      });
      return c.json(account, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to deploy Passkey Smart Account" },
        500,
      );
    }
  });

  app.get("/api/passkey/account/:contractId/signers", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Passkey Smart Accounts require live Stellar Testnet mode" }, 400);
    }
    try {
      const signers = await relayer.listPasskeySigners(c.req.param("contractId"), seededSlugs);
      return c.json({ contractId: c.req.param("contractId"), signers });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to list passkey signers" },
        500,
      );
    }
  });

  app.post("/api/passkey/account/:contractId/signers/prepare-add", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Passkey Smart Accounts require live Stellar Testnet mode" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      signerId?: unknown;
      signerKind?: unknown;
      publicKeyHex?: unknown;
      label?: unknown;
    } | null;

    const signerId = typeof body?.signerId === "string" ? body.signerId.trim() : "";
    const signerKind = body?.signerKind === "ed25519" ? "ed25519" : "webauthn";
    const publicKeyHex = typeof body?.publicKeyHex === "string" ? body.publicKeyHex.trim() : "";
    const validKey =
      signerKind === "ed25519"
        ? /^[0-9a-f]{64}$/i.test(publicKeyHex)
        : /^04[0-9a-f]{128}$/i.test(publicKeyHex);
    if (!signerId || !validKey) {
      return c.json(
        {
          error:
            signerKind === "ed25519"
              ? "Valid signerId and 32-byte Ed25519 publicKeyHex required"
              : "Valid signerId and 65-byte uncompressed P-256 publicKeyHex (04...) required",
        },
        400,
      );
    }

    // Privacy-first: keep custom device names off-chain; store only generic opaque tag on-chain
    const onChainTag = signerKind === "ed25519" ? "recovery" : "passkey";
    try {
      const challenge = await relayer.preparePasskeyAddSigner({
        contractId: c.req.param("contractId"),
        signerId,
        signerKind,
        publicKeyHex,
        label: onChainTag,
        creatorSlugs: seededSlugs,
      });
      return c.json(challenge);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to prepare add_signer" },
        500,
      );
    }
  });

  app.post("/api/passkey/account/:contractId/signers/prepare-remove", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Passkey Smart Accounts require live Stellar Testnet mode" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as { signerId?: unknown } | null;
    const signerId = typeof body?.signerId === "string" ? body.signerId.trim() : "";
    if (!signerId) {
      return c.json({ error: "signerId is required" }, 400);
    }
    try {
      const challenge = await relayer.preparePasskeyRemoveSigner({
        contractId: c.req.param("contractId"),
        signerId,
        creatorSlugs: seededSlugs,
      });
      return c.json(challenge);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to prepare remove_signer" },
        500,
      );
    }
  });

  app.post("/api/passkey/account/:contractId/signers/submit", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Passkey Smart Accounts require live Stellar Testnet mode" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      authEntryXdr?: unknown;
      signatureExpirationLedger?: unknown;
      webauthn?: {
        credentialId?: string;
        signatureBase64: string;
        authenticatorDataBase64: string;
        clientDataJsonBase64: string;
      };
      ed25519?: {
        signerId: string;
        signatureBase64: string;
      };
    } | null;

    const hasWebAuthn = Boolean(body?.webauthn?.signatureBase64);
    const hasEd25519 = Boolean(body?.ed25519?.signerId && body?.ed25519?.signatureBase64);
    if (
      typeof body?.authEntryXdr !== "string" ||
      typeof body?.signatureExpirationLedger !== "number" ||
      (!hasWebAuthn && !hasEd25519)
    ) {
      return c.json(
        {
          error:
            "authEntryXdr, signatureExpirationLedger, and webauthn or ed25519 recovery signature are required",
        },
        400,
      );
    }

    try {
      const result = await relayer.submitPasskeyManagementTx({
        contractId: c.req.param("contractId"),
        authEntryXdr: body.authEntryXdr,
        signatureExpirationLedger: body.signatureExpirationLedger,
        webauthn: hasWebAuthn ? body.webauthn : undefined,
        ed25519: hasEd25519 ? body.ed25519 : undefined,
        creatorSlugs: seededSlugs,
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to submit passkey signer update" },
        500,
      );
    }
  });

  app.get("/api/ledger/status/:address", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Ledger mode requires live Stellar Testnet" }, 400);
    }
    const status = await relayer.getLedgerStatus(c.req.param("address"), seededSlugs);
    return c.json(status);
  });

  app.post("/api/ledger/prepare-trustline", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Ledger mode requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as { address?: unknown } | null;
    const address = typeof body?.address === "string" ? body.address.trim() : "";
    if (!address.startsWith("G")) {
      return c.json({ error: "Valid Stellar G... Ledger address required" }, 400);
    }
    try {
      const prepared = await relayer.prepareLedgerTrustline(address, seededSlugs);
      return c.json(prepared);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to prepare trustline" },
        500,
      );
    }
  });

  app.post("/api/ledger/complete-trustline", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "Ledger mode requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      address?: unknown;
      signedTxXdr?: unknown;
    } | null;
    const address = typeof body?.address === "string" ? body.address.trim() : "";
    const signedTxXdr = typeof body?.signedTxXdr === "string" ? body.signedTxXdr.trim() : "";
    if (!address.startsWith("G") || !signedTxXdr) {
      return c.json({ error: "address and signedTxXdr are required" }, 400);
    }
    try {
      const result = await relayer.completeLedgerTrustline({
        address,
        signedTxXdr,
        creatorSlugs: seededSlugs,
        initialUsdc: "500.00",
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to complete trustline" },
        500,
      );
    }
  });

  app.post("/api/budget/prepare", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "BudgetVault requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      ledgerAddress?: unknown;
      totalCapUsdc?: unknown;
      perTxCapUsdc?: unknown;
    } | null;
    const ledgerAddress = typeof body?.ledgerAddress === "string" ? body.ledgerAddress.trim() : "";
    const totalCapUsdc = typeof body?.totalCapUsdc === "string" ? body.totalCapUsdc.trim() : "";
    const perTxCapUsdc = typeof body?.perTxCapUsdc === "string" ? body.perTxCapUsdc.trim() : "";
    if (
      !ledgerAddress.startsWith("G") ||
      !/^\d+(\.\d{1,7})?$/.test(totalCapUsdc) ||
      !/^\d+(\.\d{1,7})?$/.test(perTxCapUsdc)
    ) {
      return c.json({ error: "Valid ledgerAddress, totalCapUsdc, and perTxCapUsdc required" }, 400);
    }
    try {
      const prepared = await relayer.prepareBudgetApprovalTx({
        ledgerAddress,
        totalCapUsdc,
        perTxCapUsdc,
        creatorSlugs: seededSlugs,
      });
      return c.json(prepared);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to prepare budget approval" },
        500,
      );
    }
  });

  app.post("/api/budget/activate", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "BudgetVault requires live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      signedApprovalTxXdr?: unknown;
      ledgerAddress?: unknown;
      totalCapUsdc?: unknown;
      perTxCapUsdc?: unknown;
      durationHours?: unknown;
    } | null;
    const signedApprovalTxXdr =
      typeof body?.signedApprovalTxXdr === "string" ? body.signedApprovalTxXdr.trim() : "";
    const ledgerAddress = typeof body?.ledgerAddress === "string" ? body.ledgerAddress.trim() : "";
    const totalCapUsdc = typeof body?.totalCapUsdc === "string" ? body.totalCapUsdc.trim() : "";
    const perTxCapUsdc = typeof body?.perTxCapUsdc === "string" ? body.perTxCapUsdc.trim() : "";
    const durationHours =
      typeof body?.durationHours === "number" && body.durationHours > 0 ? body.durationHours : 24;

    if (!signedApprovalTxXdr || !ledgerAddress.startsWith("G")) {
      return c.json({ error: "signedApprovalTxXdr and ledgerAddress are required" }, 400);
    }
    try {
      const activated = await relayer.activateBudgetVault({
        signedApprovalTxXdr,
        ledgerAddress,
        totalCapUsdc,
        perTxCapUsdc,
        durationHours,
        creatorSlugs: seededSlugs,
      });
      return c.json(activated, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to activate BudgetVault" },
        500,
      );
    }
  });

  app.get("/api/budget/:agentAddress", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ active: false });
    }
    const policy = await relayer.getBudgetPolicy(c.req.param("agentAddress"), seededSlugs);
    if (!policy) return c.json({ active: false }, 404);
    return c.json({ active: policy.active, policy });
  });

  app.get("/api/auctions/:slug", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ active: false });
    }
    const auction = await relayer.getEnglishAuction(c.req.param("slug"), seededSlugs);
    if (!auction) return c.json({ active: false }, 404);
    return c.json({ active: true, auction });
  });

  app.post("/api/auctions/:slug/bid/prepare", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      bidderAddress?: unknown;
      amountUsdc?: unknown;
    } | null;
    const bidderAddress = typeof body?.bidderAddress === "string" ? body.bidderAddress.trim() : "";
    const amountUsdc = typeof body?.amountUsdc === "string" ? body.amountUsdc.trim() : "";
    if (!bidderAddress || !/^\d+(\.\d{1,7})?$/.test(amountUsdc)) {
      return c.json({ error: "Valid bidderAddress and amountUsdc required" }, 400);
    }
    try {
      const prepared = await relayer.prepareEnglishBid({
        bidderAddress,
        itemSlug: c.req.param("slug"),
        amountUsdc,
        creatorSlugs: seededSlugs,
      });
      return c.json(prepared);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to prepare bid" }, 400);
    }
  });

  app.post("/api/auctions/:slug/bid/submit", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const body = (await c.req.json().catch(() => null)) as {
      bidderAddress?: string;
      signedTransactionXdr?: string;
      authEntryXdr?: string;
      webauthn?: {
        signatureBase64: string;
        authenticatorDataBase64: string;
        clientDataJsonBase64: string;
      };
      signatureExpirationLedger?: number;
    } | null;
    if (!body?.bidderAddress) {
      return c.json({ error: "bidderAddress is required" }, 400);
    }
    try {
      const result = await relayer.submitEnglishBid({
        bidderAddress: body.bidderAddress,
        itemSlug: c.req.param("slug"),
        signedTransactionXdr: body.signedTransactionXdr,
        authEntryXdr: body.authEntryXdr,
        webauthn: body.webauthn,
        signatureExpirationLedger: body.signatureExpirationLedger,
        creatorSlugs: seededSlugs,
      });
      return c.json(result, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to submit bid" }, 400);
    }
  });

  app.post("/api/auctions/:slug/settle", async (c) => {
    await ensureSeeded();
    if (mode !== "live" || !relayer) {
      return c.json({ error: "English Auctions require live Stellar Testnet" }, 400);
    }
    const slug = c.req.param("slug");
    const item = await store.getItemBySlug(slug);
    if (!item) return c.json({ error: "Item not found" }, 404);

    try {
      const settled = await relayer.settleEnglishAuction(slug, seededSlugs);
      let entitlementToken: string | undefined;
      let autograph: AutographRecord | undefined;

      if (settled.winner) {
        const stamped = await stampContentWithAutographAsync(item, settled.winner, settled.txHash);
        const settledAtIso = new Date().toISOString();
        autograph = {
          autographId: stamped.autographId,
          itemSlug: slug,
          creatorAddress: item.creatorAddress,
          buyerAddress: settled.winner,
          txHash: settled.txHash,
          originalSha256: item.originalSha256,
          autographedSha256: stamped.autographedSha256,
          tier: item.autographTier,
          settledAtIso,
        };
        await store.saveAutograph(autograph);
        await store.saveEntitlement({
          itemSlug: slug,
          buyerAddress: settled.winner,
          txHash: settled.txHash,
          nonce: `auction-${slug}-${settled.txHash.slice(0, 12)}`,
          amountUsdc: settled.winningBidUsdc,
          autographId: stamped.autographId,
          grantedAtIso: settledAtIso,
        });
        entitlementToken = createEntitlementToken(slug, settled.winner);
      }

      return c.json({
        settled,
        autograph,
        entitlementToken,
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to settle auction" },
        400,
      );
    }
  });

  app.post("/api/demo/account", async (c) => {
    await ensureSeeded();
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

    const wallet = simDemoWallets.get(address);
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
    const allItems = await store.listItems();
    const lines = [
      "# ink402 — Permissionless HTTP 402 Paywalls & Forensic Autographs on Stellar",
      "",
      "> Machine-readable discovery index for AI agents and MCP clients.",
      "> Paywall protocol: HTTP 402 Payment Required (x402 v2) settled on Stellar / Soroban in USDC.",
      "",
      "## Endpoints",
      "- `GET /api/catalog?q=<query>` — Search available paywalled content & previews",
      "- `GET /api/items/:slug/preview` — Free public preview & current USDC price",
      "- `GET /api/items/:slug` — Paywalled content (pass `X-Payer-Address` + `X-Signer-Kind: agent-vault` for Ledger-governed BudgetVault spending)",
      "- `GET /api/budget/:agentAddress` — Check live on-chain Soroban BudgetVault caps & remaining USDC",
      "- `GET /api/splitter` — Inspect live on-chain Ink402Splitter fee & hard 5% cap",
      "",
      "## Available Catalog Items",
      ...allItems.map(
        (item) =>
          `- **${item.slug}** (${item.kind}, ${item.accessMode}, ${calculateCurrentPriceUsdc(item.pricing)} USDC): ${item.title} — ${item.summary}`,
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
    const visibleItems = rawItems.filter((item) => !item.archived || unlockedSet.has(item.slug));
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
   * Creator Studio: List all items (including archived) with private Postgres sales analytics.
   */
  app.get("/api/studio/items", async (c) => {
    await ensureSeeded();
    const [allItems, stats] = await Promise.all([
      store.listItems({ includeArchived: true }),
      store.getItemSalesStats(),
    ]);
    const studioItems = allItems.map((item) => {
      const s = stats[item.slug] ?? {
        salesCount: 0,
        totalRevenueUsdc: "0.00",
        lastSaleAtIso: null,
      };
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
        archived: Boolean(item.archived),
        salesCount: s.salesCount,
        totalRevenueUsdc: s.totalRevenueUsdc,
        lastSaleAtIso: s.lastSaleAtIso,
      };
    });
    return c.json({ items: studioItems });
  });

  /**
   * Creator Studio: Safe Commerce metadata/price edit & soft-unpublish (archive).
   * Never deletes master files or revokes existing buyers' entitlements.
   */
  app.patch("/api/items/:slug", async (c) => {
    await ensureSeeded();
    const slug = c.req.param("slug");
    const existing = await store.getItemBySlug(slug);
    if (!existing) {
      return c.json({ error: "Item not found" }, 404);
    }
    const body = (await c.req.json().catch(() => null)) as {
      title?: unknown;
      summary?: unknown;
      priceUsdc?: unknown;
      archived?: unknown;
    } | null;
    if (!body) {
      return c.json({ error: "Invalid JSON body" }, 400);
    }

    const patch: {
      title?: string;
      summary?: string;
      pricing?: PricingRule;
      archived?: boolean;
    } = {};

    if (typeof body.title === "string" && body.title.trim()) {
      patch.title = body.title.trim();
    }
    if (typeof body.summary === "string" && body.summary.trim()) {
      patch.summary = body.summary.trim();
    }
    if (typeof body.archived === "boolean") {
      // Anti-rug-pull guard: never archive an active 1-of-1 English auction that has bids
      if (
        body.archived &&
        existing.pricing.type === "english_auction" &&
        mode === "live" &&
        relayer
      ) {
        try {
          const liveAuction = await relayer.getEnglishAuction(slug, seededSlugs);
          if (liveAuction && liveAuction.bidCount > 0 && !liveAuction.settled) {
            return c.json(
              {
                error:
                  "Cannot unpublish an active 1-of-1 auction with live bids (anti-rug-pull protection).",
              },
              409,
            );
          }
        } catch {
          // Ignore RPC lookup failure if auction wasn't initialized on-chain
        }
      }
      patch.archived = body.archived;
    }
    if (typeof body.priceUsdc === "string" && body.priceUsdc.trim()) {
      const nextPrice = body.priceUsdc.trim();
      if (!/^\d+(\.\d{1,7})?$/.test(nextPrice) || Number(nextPrice) <= 0) {
        return c.json({ error: "Valid positive USD price is required" }, 400);
      }
      if (existing.pricing.type === "fixed") {
        patch.pricing = { type: "fixed", priceUsdc: nextPrice };
      } else if (existing.pricing.type === "pwyw") {
        patch.pricing = {
          ...existing.pricing,
          minPriceUsdc: nextPrice,
        };
      } else {
        return c.json({ error: "Live auction pricing cannot be edited after launch." }, 409);
      }
    }

    const updated = await store.updateItem(slug, patch);
    if (!updated) {
      return c.json({ error: "Failed to update item" }, 500);
    }
    return c.json({
      id: updated.id,
      slug: updated.slug,
      title: updated.title,
      summary: updated.summary,
      pricing: updated.pricing,
      currentPriceUsdc: calculateCurrentPriceUsdc(updated.pricing),
      archived: Boolean(updated.archived),
    });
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
        : mode === "live" && relayer
          ? await relayer.getStudioCreatorAddress(seededSlugs)
          : (DEMO_CATALOG[0]?.creatorAddress ??
            "GBZXN7PIRZGNMHGA7MUUUF4GWPY5AYPV6LY4UV2GL6VJGIQRXFDNMADI");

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

    const file = body.file;
    let newItem: SeededCatalogItem;

    if (kind === "video" && file instanceof File) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) {
        return c.json({ error: "Uploaded video file is empty" }, 400);
      }
      const ingested = await ingestVideoAbWithSidecar(bytes, file.name, slug, currentPrice);
      newItem = {
        id: `item-${slug}`,
        slug,
        title,
        creatorName,
        creatorAddress,
        kind: "video",
        accessMode,
        pricing,
        summary,
        mimeType: "video/mp4",
        autographTier: "perceptual",
        previewPayload: {
          previewDataUri: ingested.previewDataUri,
          resolution: `${ingested.width}×${ingested.height} • ${ingested.durationSec}s (64-bit A/B Pre-Segmented)`,
          license: "Creator Studio 64-Bit A/B Forensic Video",
        },
        fullContent: "",
        originalSha256: ingested.originalSha256,
      };
    } else if (kind === "audio" && file instanceof File) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) {
        return c.json({ error: "Uploaded audio file is empty" }, 400);
      }
      newItem = {
        id: `item-${slug}`,
        slug,
        title,
        creatorName,
        creatorAddress,
        kind: "audio",
        accessMode,
        pricing,
        summary,
        mimeType: "audio/mp4",
        autographTier: "perceptual",
        previewPayload: {
          teaser: `Audio Master (${(bytes.byteLength / 1024).toFixed(0)} KB) • 64-bit FFT Perceptual Autograph (.m4a AAC) embedded on unlock.`,
        },
        fullContent: `data:audio/mp4;base64,${Buffer.from(bytes).toString("base64")}`,
        binaryMaster: bytes,
        originalSha256: createHash("sha256").update(bytes).digest("hex"),
      };
    } else if (kind === "photo" && file instanceof File) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes.byteLength === 0) {
        return c.json({ error: "Uploaded image file is empty" }, 400);
      }
      const preview = await generateImagePreviewWithSidecar(bytes, file.name, currentPrice);
      const mimeType = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
      newItem = {
        id: `item-${slug}`,
        slug,
        title,
        creatorName,
        creatorAddress,
        kind: "photo",
        accessMode,
        pricing,
        summary,
        mimeType,
        autographTier: "perceptual",
        previewPayload: {
          previewDataUri: preview.previewDataUri,
          resolution: `${preview.width}×${preview.height} Master`,
          license: "Creator Studio Single-Buyer License",
        },
        fullContent: `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`,
        binaryMaster: bytes,
        originalSha256: createHash("sha256").update(bytes).digest("hex"),
      };
    } else {
      const textContent = typeof body.contentText === "string" ? body.contentText.trim() : "";
      if (!textContent) {
        return c.json(
          { error: kind === "photo" ? "Please upload an image file" : "Content body is required" },
          400,
        );
      }
      const teaser = `${textContent.slice(0, 140)}${textContent.length > 140 ? "…" : ""}`;
      newItem = {
        id: `item-${slug}`,
        slug,
        title,
        creatorName,
        creatorAddress,
        kind,
        accessMode,
        pricing,
        summary,
        mimeType: kind === "dataset" ? "application/json" : "text/markdown",
        autographTier: "metadata",
        previewPayload: { teaser },
        fullContent: textContent,
        originalSha256: createHash("sha256").update(textContent).digest("hex"),
      };
    }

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
    await ensureSeeded();
    const item = await store.getItemBySlug(c.req.param("slug"));
    if (!item) {
      return c.json({ error: "Item not found" }, 404);
    }

    // 1. Check Unlock-Once Entitlement Token (or persisted DB entitlement via X-Payer-Address)
    const entitlementHeader = c.req.header(X402_HEADERS.entitlementToken);
    if (item.accessMode === "unlock_once" && entitlementHeader) {
      const verified = verifyEntitlementToken(entitlementHeader);
      if (verified && verified.itemSlug === item.slug) {
        const record = await store.getEntitlement(item.slug, verified.buyerAddress);
        if (record) {
          const existingAutograph = await store.getAutograph(record.autographId);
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
            autograph: existingAutograph,
          });
        }
      }
    }

    // Also honor persisted DB entitlement by X-Payer-Address (so buyers keep access even across devices)
    const payerHeader = c.req.header(X402_HEADERS.payerAddress);
    if (item.accessMode === "unlock_once" && payerHeader) {
      const record = await store.getEntitlement(item.slug, payerHeader);
      if (record) {
        const existingAutograph = await store.getAutograph(record.autographId);
        const { stampedContent } = await stampContentWithAutographAsync(
          item,
          payerHeader,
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
          autograph: existingAutograph,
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
    const paymentHeader = c.req.header(X402_HEADERS.paymentSignature);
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
          accept.extra.rpId = built.rpId;
          accept.extra.splitterContractId = built.splitterContractId;
          accept.extra.treasuryAddress = built.treasuryAddress;
          accept.extra.feeBps = built.feeBps;
          accept.extra.creatorAmountUsdc = built.creatorAmountUsdc;
          accept.extra.feeAmountUsdc = built.feeAmountUsdc;
        } else if (payerAddress && signerKind === "agent-vault") {
          const built = await relayer.buildAgentVaultSpendTx({
            agentAddress: payerAddress,
            creatorSlug: item.slug,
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
      const expectedAmountUsdc = calculateCurrentPriceUsdc(item.pricing);
      let settled: Awaited<ReturnType<StellarTestnetRelayer["settleGaslessPaymentXdr"]>>;
      try {
        if (payload.authEntryXdr && payload.webauthn && payload.payer.startsWith("C")) {
          settled = await relayer.settlePasskeyPayment({
            authEntryXdr: payload.authEntryXdr,
            webauthn: payload.webauthn,
            smartAccountAddress: payload.payer,
            creatorSlug: item.slug,
            expectedAmountUsdc,
            signatureExpirationLedger: payload.expirationLedger,
            creatorSlugs: seededSlugs,
          });
        } else if (payload.signedTransactionXdr) {
          settled = await relayer.settleGaslessPaymentXdr({
            signedInnerTxXdr: payload.signedTransactionXdr,
            creatorSlug: item.slug,
            expectedAmountUsdc,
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
          originalSha256: item.originalSha256,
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
      usedNonces: simUsedNonces,
      demoWallets: simDemoWallets,
    });

    if (!result.ok) {
      return c.json({ error: result.error }, result.status);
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

  /**
   * Free cross-device / post-refresh entitlement recovery:
   * Buyer signs a short challenge proving ownership of buyerAddress; server checks Postgres
   * and re-issues an X-Entitlement-Token for $0.00 USDC.
   */
  app.post("/api/entitlements/recover", async (c) => {
    await ensureSeeded();
    const body = (await c.req.json().catch(() => null)) as {
      itemSlug?: string;
      buyerAddress?: string;
      timestamp?: number;
      signature?: string;
    } | null;

    if (!body?.itemSlug || !body.buyerAddress || !body.timestamp || !body.signature) {
      return c.json({ error: "Missing recovery parameters" }, 400);
    }

    if (Math.abs(Date.now() - body.timestamp) > 5 * 60_000) {
      return c.json({ error: "Recovery challenge expired" }, 400);
    }

    const msg = new TextEncoder().encode(
      `ink402:recover:${body.itemSlug}:${body.buyerAddress}:${body.timestamp}`,
    );
    const valid = await verifyEd25519AuthEntrySignature(body.buyerAddress, msg, body.signature);
    if (!valid) {
      return c.json({ error: "Invalid ownership signature" }, 401);
    }

    const record = await store.getEntitlement(body.itemSlug, body.buyerAddress);
    if (!record) {
      return c.json({ error: "No prior purchase found for this wallet" }, 404);
    }

    const entitlementToken = createEntitlementToken(body.itemSlug, body.buyerAddress);
    return c.json({ entitlementToken, txHash: record.txHash, autographId: record.autographId });
  });

  app.get("/api/autographs/:autographId", async (c) => {
    await ensureSeeded();
    const record = await store.getAutograph(c.req.param("autographId"));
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
    await ensureSeeded();
    const body = await c.req.parseBody();
    const file = body.file;
    if (!(file instanceof File)) {
      return c.json({ error: "Expected multipart form field 'file' with media" }, 400);
    }

    const bytes = new Uint8Array(await file.arrayBuffer());
    const nameLower = file.name.toLowerCase();
    const typeLower = file.type.toLowerCase();

    if (typeLower.startsWith("video/") || /\.(mp4|mov|webm|mkv|m4v)$/.test(nameLower)) {
      const extracted = await verifyVideoAbWithSidecar(bytes, file.name);
      const record = extracted.autographId ? await store.getAutograph(extracted.autographId) : null;
      return c.json({
        mediaType: "video",
        detected: extracted.detected,
        autographId: extracted.autographId,
        confidence: extracted.confidence,
        crcValid: extracted.detected,
        blocksSampled: extracted.segmentsSampled,
        variantSequence: extracted.variantSequence,
        matchedPurchase: record,
        explorerUrl: record
          ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash)
          : null,
      });
    }

    if (typeLower.startsWith("audio/") || /\.(wav|mp3|m4a|ogg|flac|aac)$/.test(nameLower)) {
      const extracted = await verifyAudioWithSidecar(bytes, file.name);
      const record = extracted.autographId ? await store.getAutograph(extracted.autographId) : null;
      return c.json({
        mediaType: "audio",
        detected: extracted.detected,
        autographId: extracted.autographId,
        confidence: extracted.confidence,
        crcValid: extracted.crcValid,
        blocksSampled: extracted.framesSampled,
        matchedPurchase: record,
        explorerUrl: record
          ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, record.txHash)
          : null,
      });
    }

    const extracted = await verifyImageWithSidecar(bytes, file.name);
    const record = extracted.autographId ? await store.getAutograph(extracted.autographId) : null;

    return c.json({
      mediaType: "image",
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
