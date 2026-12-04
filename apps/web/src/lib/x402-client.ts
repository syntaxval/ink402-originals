import {
  type CatalogItemPreview,
  type DemoAccountResponse,
  type PaymentReceipt,
  type PaymentRequiredChallenge,
  X402_HEADERS,
} from "@ink402/shared";
import type { SessionKeySigner } from "@ink402/signers";

export interface HttpTraceEntry {
  id: string;
  timestamp: string;
  step: string;
  status: number;
  summary: string;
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

export async function provisionDemoAccount(): Promise<DemoAccountResponse> {
  const res = await fetch("/api/demo/account", { method: "POST" });
  if (!res.ok) throw new Error("Failed to provision demo account");
  return (await res.json()) as DemoAccountResponse;
}

export async function fetchDemoBalance(address: string): Promise<string> {
  const res = await fetch(`/api/demo/account/${encodeURIComponent(address)}`);
  if (!res.ok) throw new Error("Failed to fetch demo balance");
  const json = (await res.json()) as { balanceUsdc: string };
  return json.balanceUsdc;
}

export async function unlockItemWithX402(params: {
  slug: string;
  signer: SessionKeySigner;
  existingEntitlementToken?: string;
  onTrace: (entry: HttpTraceEntry) => void;
}): Promise<UnlockResult> {
  const { slug, signer, existingEntitlementToken, onTrace } = params;
  const now = () => new Date().toLocaleTimeString();

  // 1. Initial GET (with entitlement token if we already unlocked it once)
  const initialHeaders: Record<string, string> = {};
  if (existingEntitlementToken) {
    initialHeaders[X402_HEADERS.entitlementToken] = existingEntitlementToken;
  }

  const firstRes = await fetch(`/api/items/${encodeURIComponent(slug)}`, {
    headers: initialHeaders,
  });

  if (firstRes.status === 200) {
    const data = (await firstRes.json()) as UnlockResult;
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

  onTrace({
    id: crypto.randomUUID(),
    timestamp: now(),
    step: `GET /api/items/${slug}`,
    status: 402,
    summary: `Payment Required: ${requirement.amountUsdc} USDC (gas sponsored on ${requirement.network})`,
    headers: { [X402_HEADERS.paymentRequired]: `${rawChallenge.slice(0, 44)}...` },
    payload: challenge,
  });

  // 2. Sign Soroban Auth Entry payload with the user's AppSigner
  const payer = await signer.getAddress();
  const nonce = `ink402-${crypto.randomUUID()}`;
  const expirationLedger = Math.floor(Date.now() / 5000) + 12;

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
  const signaturePayload = {
    x402Version: 2 as const,
    scheme: "exact" as const,
    network: requirement.network,
    payer,
    nonce,
    expirationLedger,
    signature: signed.signatureBase64,
    authEntryHash: signed.authEntryHashHex,
    mode: "testnet_simulated" as const,
  };

  const encodedSignature = encodeBase64Json(signaturePayload);

  // 3. Retry the exact same URL with PAYMENT-SIGNATURE header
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
  onTrace({
    id: crypto.randomUUID(),
    timestamp: now(),
    step: `GET /api/items/${slug} (+ PAYMENT-SIGNATURE)`,
    status: 200,
    summary: `Settled ${requirement.amountUsdc} USDC • Autograph #${result.autograph?.autographId.slice(0, 10)}...`,
    headers: {
      [X402_HEADERS.paymentSignature]: `${encodedSignature.slice(0, 44)}...`,
    },
    payload: result.receipt,
  });

  return result;
}
