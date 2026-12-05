import {
  type CatalogItemPreview,
  type DemoAccountResponse,
  type PaymentReceipt,
  type PaymentRequiredChallenge,
  X402_HEADERS,
} from "@ink402/shared";
import { createPasskeyCredential, PasskeySigner, type SessionKeySigner } from "@ink402/signers";

export interface PasskeyWalletState {
  kind: "passkey";
  contractId: string;
  explorerUrl: string;
  credentialId: string;
  balanceUsdc: string;
  deployTxHash?: string;
  deployExplorerUrl?: string;
  rpId: string;
}

export async function provisionPasskeyWallet(): Promise<PasskeyWalletState> {
  const cfgRes = await fetch("/api/passkey/config");
  const cfg = (cfgRes.ok ? await cfgRes.json() : { rpId: "localhost", rpName: "ink402" }) as {
    rpId: string;
    rpName: string;
  };

  const created = await createPasskeyCredential({
    rpId: cfg.rpId,
    rpName: cfg.rpName,
    userName: `ink402-user-${Date.now().toString(36)}`,
    displayName: "ink402 Passkey Smart Account",
  });

  const res = await fetch("/api/passkey/account", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      credentialId: created.credentialIdBase64Url,
      publicKeyHex: created.publicKeyHex,
    }),
  });
  if (!res.ok) {
    const err = (await res
      .json()
      .catch(() => ({ error: "Failed to deploy Passkey Smart Account" }))) as {
      error?: string;
    };
    throw new Error(err.error ?? `Passkey deployment failed (${res.status})`);
  }

  const deployed = (await res.json()) as Omit<PasskeyWalletState, "kind">;
  return { kind: "passkey", ...deployed };
}

export interface SplitterStatus {
  active: boolean;
  mode: string;
  splitter?: {
    contractId: string;
    explorerUrl: string;
    usdcSacId: string;
    adminAddress: string;
    treasuryAddress: string;
    feeBps: number;
    maxFeeBps: number;
    totalVolumeUsdc: string;
    totalPayments: number;
  };
}

export async function fetchSplitterStatus(): Promise<SplitterStatus> {
  const res = await fetch("/api/splitter");
  if (!res.ok) return { active: false, mode: "unknown" };
  return (await res.json()) as SplitterStatus;
}

export interface HttpTraceEntry {
  id: string;
  timestamp: string;
  step: string;
  status: number;
  summary: string;
  explorerUrl?: string;
  headers?: Record<string, string>;
  payload?: unknown;
}

export interface UnlockResult {
  item: {
    slug: string;
    title: string;
    kind: string;
    mimeType: string;
    accessMode: string;
  };
  content: string;
  reusedEntitlement: boolean;
  receipt?: PaymentReceipt;
  autograph?: {
    autographId: string;
    originalSha256: string;
    autographedSha256: string;
    tier: string;
    txHash: string;
    buyerAddress: string;
  };
  entitlementToken?: string;
}

function encodeBase64Json(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

function decodeBase64Json<T>(raw: string): T {
  const binary = atob(raw);
  const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

function buildCanonicalChallenge(params: {
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  itemSlug: string;
  payer: string;
  nonce: string;
  expirationLedger: number;
}): Uint8Array {
  return new TextEncoder().encode(
    [
      "ink402:x402:v2",
      params.network,
      params.asset,
      params.payTo,
      params.amount,
      params.itemSlug,
      params.payer,
      params.nonce,
      String(params.expirationLedger),
    ].join("|"),
  );
}

export async function fetchCatalog(buyer?: string): Promise<CatalogItemPreview[]> {
  const query = buyer ? `?buyer=${encodeURIComponent(buyer)}` : "";
  const res = await fetch(`/api/catalog${query}`);
  if (!res.ok) throw new Error("Failed to load catalog");
  const json = (await res.json()) as { items: CatalogItemPreview[] };
  return json.items;
}

export async function provisionDemoAccount(fresh = false): Promise<DemoAccountResponse> {
  const res = await fetch(`/api/demo/account${fresh ? "?fresh=true" : ""}`, { method: "POST" });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ error: "Failed to provision demo account" }))) as {
      error?: string;
    };
    throw new Error(err.error ?? "Failed to provision demo account");
  }
  return (await res.json()) as DemoAccountResponse;
}

export async function publishCreatorItem(form: FormData): Promise<CatalogItemPreview> {
  const res = await fetch("/api/items", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ error: "Failed to publish item" }))) as {
      error?: string;
    };
    throw new Error(err.error ?? `Publish failed (${res.status})`);
  }
  const json = (await res.json()) as { item: CatalogItemPreview };
  return json.item;
}

export interface AutographVerifyResult {
  detected: boolean;
  autographId: string | null;
  confidence: number;
  crcValid: boolean;
  blocksSampled: number;
  matchedPurchase: {
    autographId: string;
    itemSlug: string;
    creatorAddress: string;
    buyerAddress: string;
    txHash: string;
    originalSha256: string;
    autographedSha256: string;
    settledAtIso: string;
  } | null;
  explorerUrl: string | null;
}

export async function verifyImageAutograph(file: File): Promise<AutographVerifyResult> {
  const form = new FormData();
  form.append("file", file);
  const res = await fetch("/api/autographs/verify-image", {
    method: "POST",
    body: form,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({ error: "Verification failed" }))) as {
      error?: string;
    };
    throw new Error(err.error ?? `Verification failed (${res.status})`);
  }
  return (await res.json()) as AutographVerifyResult;
}

export async function fetchDemoBalance(address: string): Promise<string> {
  const res = await fetch(`/api/demo/account/${encodeURIComponent(address)}`);
  if (!res.ok) throw new Error("Failed to fetch demo balance");
  const json = (await res.json()) as { balanceUsdc: string };
  return json.balanceUsdc;
}

export async function recoverEntitlementToken(params: {
  slug: string;
  signer: SessionKeySigner;
}): Promise<string | null> {
  const buyerAddress = await params.signer.getAddress();
  const timestamp = Date.now();
  const msg = new TextEncoder().encode(
    `ink402:recover:${params.slug}:${buyerAddress}:${timestamp}`,
  );
  const signed = await params.signer.signAuthEntryPayload(msg);

  const res = await fetch("/api/entitlements/recover", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      itemSlug: params.slug,
      buyerAddress,
      timestamp,
      signature: signed.signatureBase64,
    }),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { entitlementToken?: string };
  return json.entitlementToken ?? null;
}

export async function unlockItemWithX402(params: {
  slug: string;
  signer: SessionKeySigner | PasskeySigner;
  existingEntitlementToken?: string;
  knownOwned?: boolean;
  tipUsdc?: string;
  onTrace: (entry: HttpTraceEntry) => void;
}): Promise<UnlockResult> {
  const { slug, signer, knownOwned, tipUsdc, onTrace } = params;
  let existingEntitlementToken = params.existingEntitlementToken;
  const now = () => new Date().toLocaleTimeString();
  const payer = await signer.getAddress();

  // If Postgres says we already own this item but localStorage lacks the token, recover it for free!
  if (knownOwned && !existingEntitlementToken && !(signer instanceof PasskeySigner)) {
    const recovered = await recoverEntitlementToken({ slug, signer });
    if (recovered) {
      existingEntitlementToken = recovered;
      onTrace({
        id: crypto.randomUUID(),
        timestamp: now(),
        step: "POST /api/entitlements/recover",
        status: 200,
        summary: "Recovered Entitlement Token via wallet signature ($0.00 USDC)",
      });
    }
  }

  // 1. Initial GET (passes X-Payer-Address so server can prepare 0-fee inner tx on live Testnet)
  const initialHeaders: Record<string, string> = {
    [X402_HEADERS.payerAddress]: payer,
  };
  if (existingEntitlementToken) {
    initialHeaders[X402_HEADERS.entitlementToken] = existingEntitlementToken;
  }
  if (tipUsdc && Number(tipUsdc) > 0) {
    initialHeaders[X402_HEADERS.tipUsdc] = tipUsdc;
  }

  const firstRes = await fetch(`/api/items/${encodeURIComponent(slug)}`, {
    headers: initialHeaders,
  });

  if (firstRes.status === 200) {
    const data = (await firstRes.json()) as UnlockResult;
    if (existingEntitlementToken && !data.entitlementToken) {
      data.entitlementToken = existingEntitlementToken;
    }
    onTrace({
      id: crypto.randomUUID(),
      timestamp: now(),
      step: `GET /api/items/${slug} (Entitlement Reused)`,
      status: 200,
      summary: "Unlocked instantly via X-Entitlement-Token — zero double charge!",
    });
    return data;
  }

  if (firstRes.status !== 402) {
    const err = (await firstRes.json().catch(() => ({ error: "Request failed" }))) as {
      error?: string;
    };
    throw new Error(err.error ?? `Unexpected status ${firstRes.status}`);
  }

  const rawChallenge = firstRes.headers.get(X402_HEADERS.paymentRequired);
  if (!rawChallenge) {
    throw new Error("Server returned 402 without PAYMENT-REQUIRED header");
  }

  const challenge = decodeBase64Json<PaymentRequiredChallenge>(rawChallenge);
  const requirement = challenge.accepts[0];
  if (!requirement) {
    throw new Error("Empty payment requirements in 402 challenge");
  }

  const isPasskeyLive =
    requirement.extra.mode === "testnet_live" &&
    requirement.extra.authScheme === "soroban_passkey_auth" &&
    Boolean(requirement.extra.authEntryXdr) &&
    Boolean(requirement.extra.authEntryHashHex) &&
    signer instanceof PasskeySigner;

  const isLive =
    requirement.extra.mode === "testnet_live" &&
    Boolean(requirement.extra.unsignedTransactionXdr) &&
    Boolean(requirement.extra.networkPassphrase);

  const tipNote =
    requirement.extra.tipUsdc && Number(requirement.extra.tipUsdc) > 0
      ? ` + ${requirement.extra.tipUsdc} tip (0% fee)`
      : "";

  const splitNote =
    requirement.extra.splitterContractId &&
    requirement.extra.creatorAmountUsdc &&
    requirement.extra.feeAmountUsdc
      ? ` • Soroban Split: ${requirement.extra.creatorAmountUsdc} creator + ${requirement.extra.feeAmountUsdc} treasury (${((requirement.extra.feeBps ?? 0) / 100).toFixed(1)}%)`
      : "";

  onTrace({
    id: crypto.randomUUID(),
    timestamp: now(),
    step: `GET /api/items/${slug}`,
    status: 402,
    summary: isPasskeyLive
      ? `Payment Required: ${requirement.amountUsdc} USDC${tipNote}${splitNote} • Prompting Touch ID / Passkey (secp256r1)…`
      : isLive
        ? `Payment Required: ${requirement.amountUsdc} USDC${tipNote}${splitNote} • Signing gasless Soroban FeeBump…`
        : `Payment Required: ${requirement.amountUsdc} USDC (${requirement.network})`,
    headers: { [X402_HEADERS.paymentRequired]: `${rawChallenge.slice(0, 44)}...` },
    payload: challenge,
  });

  // 2. Sign via WebAuthn Passkey (secp256r1), FeeBump inner tx (Ed25519), or simulated auth
  const nonce = `ink402-${crypto.randomUUID()}`;
  const expirationLedger =
    requirement.extra.signatureExpirationLedger ?? Math.floor(Date.now() / 5000) + 18;

  let encodedSignature: string;
  if (
    isPasskeyLive &&
    signer instanceof PasskeySigner &&
    requirement.extra.authEntryXdr &&
    requirement.extra.authEntryHashHex
  ) {
    const webauthn = await signer.signSorobanAuthHash(
      requirement.extra.authEntryHashHex,
      requirement.extra.rpId ?? "localhost",
    );
    encodedSignature = encodeBase64Json({
      x402Version: 2 as const,
      scheme: "exact" as const,
      network: requirement.network,
      payer,
      nonce,
      expirationLedger,
      authEntryXdr: requirement.extra.authEntryXdr,
      webauthn,
      mode: "testnet_live" as const,
    });
  } else if (
    isLive &&
    !(signer instanceof PasskeySigner) &&
    requirement.extra.unsignedTransactionXdr &&
    requirement.extra.networkPassphrase
  ) {
    const signedTransactionXdr = await signer.signTransactionXdr(
      requirement.extra.unsignedTransactionXdr,
      requirement.extra.networkPassphrase,
    );
    encodedSignature = encodeBase64Json({
      x402Version: 2 as const,
      scheme: "exact" as const,
      network: requirement.network,
      payer,
      nonce,
      expirationLedger,
      signedTransactionXdr,
      mode: "testnet_live" as const,
    });
  } else if (!(signer instanceof PasskeySigner)) {
    const messageBytes = buildCanonicalChallenge({
      network: requirement.network,
      asset: requirement.asset,
      payTo: requirement.payTo,
      amount: requirement.amount,
      itemSlug: slug,
      payer,
      nonce,
      expirationLedger,
    });
    const signed = await signer.signAuthEntryPayload(messageBytes);
    encodedSignature = encodeBase64Json({
      x402Version: 2 as const,
      scheme: "exact" as const,
      network: requirement.network,
      payer,
      nonce,
      expirationLedger,
      signature: signed.signatureBase64,
      authEntryHash: signed.authEntryHashHex,
      mode: "testnet_simulated" as const,
    });
  } else {
    throw new Error("Passkey Smart Account requires live Stellar Testnet mode");
  }

  // 3. Retry with PAYMENT-SIGNATURE -> Relayer submits real FeeBumpTransaction (~5s on Testnet!)
  const secondRes = await fetch(`/api/items/${encodeURIComponent(slug)}`, {
    headers: {
      [X402_HEADERS.paymentSignature]: encodedSignature,
    },
  });

  if (!secondRes.ok) {
    const err = (await secondRes.json().catch(() => ({ error: "Settlement failed" }))) as {
      error?: string;
    };
    throw new Error(err.error ?? `Settlement failed (${secondRes.status})`);
  }

  const result = (await secondRes.json()) as UnlockResult;
  const secs = result.receipt ? (result.receipt.settlementMs / 1000).toFixed(1) : "0.0";
  const settledSplit = result.receipt?.split
    ? ` (Soroban split: ${result.receipt.split.creatorAmountUsdc} creator${Number(result.receipt.split.tipUsdc) > 0 ? ` incl. ${result.receipt.split.tipUsdc} tip` : ""} + ${result.receipt.split.feeAmountUsdc} treasury)`
    : " (FeeBump gasless)";
  onTrace({
    id: crypto.randomUUID(),
    timestamp: now(),
    step: `GET /api/items/${slug} (+ PAYMENT-SIGNATURE)`,
    status: 200,
    summary: `Settled ${requirement.amountUsdc} USDC on-chain in ${secs}s${settledSplit} • Autograph #${result.autograph?.autographId.slice(0, 10)}…`,
    explorerUrl: result.receipt?.explorerUrl,
    headers: {
      [X402_HEADERS.paymentSignature]: `${encodedSignature.slice(0, 44)}...`,
    },
    payload: result.receipt,
  });

  return result;
}
