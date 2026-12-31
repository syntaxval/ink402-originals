import type { WalletMode } from "./format.js";
import type { ActivatedAgentSession, PasskeyWalletState } from "./x402-client.js";

export const STORAGE_KEYS = {
  activeWalletMode: "ink402_active_wallet_mode",
  passkeyWallet: "ink402_passkey_wallet",
  agentSession: "ink402_agent_session",
  ledgerMeta: "ink402_ledger_meta",
  entitlements: "ink402_entitlements",
  activeTab: "ink402_active_tab",
  studioSection: "ink402_studio_section",
  categoryFilter: "ink402_category_filter",
  theme: "ink402_theme",
} as const;

export interface PersistedLedgerMeta {
  address: string;
  productName: string | null;
}

export interface HydratedWalletState {
  passkeyWallet: PasskeyWalletState | null;
  agentSession: ActivatedAgentSession | null;
  ledgerMeta: PersistedLedgerMeta | null;
  activeWalletMode: WalletMode;
  entitlements: Record<string, string>;
}

const VALID_WALLET_MODES: ReadonlySet<string> = new Set<WalletMode>(["passkey", "ledger", "agent"]);

function readJson<T>(key: string, validate: (val: unknown) => val is T): T | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (validate(parsed)) return parsed;
    window.localStorage.removeItem(key);
    return null;
  } catch {
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore storage errors (e.g. private browsing restrictions)
    }
    return null;
  }
}

function isPasskeyWallet(val: unknown): val is PasskeyWalletState {
  if (!val || typeof val !== "object") return false;
  const candidate = val as Partial<PasskeyWalletState>;
  return (
    typeof candidate.contractId === "string" &&
    typeof candidate.credentialId === "string" &&
    // The first public demo made up accounts without a passkey.
    candidate.credentialId !== "demo"
  );
}

/** Every account has its own copy of an item, and its own token for it. */
export const entitlementKey = (address: string, slug: string) => `${address}:${slug}`;

function isAgentSession(val: unknown): val is ActivatedAgentSession {
  if (!val || typeof val !== "object") return false;
  const candidate = val as Partial<ActivatedAgentSession>;
  return typeof candidate.agentAddress === "string" && typeof candidate.agentSecretKey === "string";
}

function isLedgerMeta(val: unknown): val is PersistedLedgerMeta {
  if (!val || typeof val !== "object") return false;
  const candidate = val as Partial<PersistedLedgerMeta>;
  return typeof candidate.address === "string";
}

function isEntitlementsMap(val: unknown): val is Record<string, string> {
  if (!val || typeof val !== "object" || Array.isArray(val)) return false;
  return Object.values(val as Record<string, unknown>).every((v) => typeof v === "string");
}

export function readPersistedWalletMode(): WalletMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEYS.activeWalletMode);
    if (raw && VALID_WALLET_MODES.has(raw)) {
      return raw as WalletMode;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

export function persistWalletMode(mode: WalletMode): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.activeWalletMode, mode);
  } catch {
    // Ignore storage errors
  }
}

export function persistLedgerMeta(meta: PersistedLedgerMeta): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEYS.ledgerMeta, JSON.stringify(meta));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Synchronously hydrates all persisted account state from localStorage so the
 * very first React render already knows the active account, accent color, and
 * address — eliminating first-paint button/theme flashes and duplicate fetches.
 */
export function hydrateWalletState(): HydratedWalletState {
  if (typeof window !== "undefined") {
    try {
      // Left behind by the first public demo.
      window.localStorage.removeItem("ink402_showcase_purchases");
    } catch {
      // Ignore storage errors
    }
  }
  const passkeyWallet = readJson(STORAGE_KEYS.passkeyWallet, isPasskeyWallet);
  const agentSession = readJson(STORAGE_KEYS.agentSession, isAgentSession);
  const ledgerMeta = readJson(STORAGE_KEYS.ledgerMeta, isLedgerMeta);
  const entitlements = readJson(STORAGE_KEYS.entitlements, isEntitlementsMap) ?? {};
  const savedMode = readPersistedWalletMode();

  let activeWalletMode: WalletMode;
  if (savedMode === "passkey" && passkeyWallet) {
    activeWalletMode = "passkey";
  } else if (savedMode === "ledger" && ledgerMeta) {
    activeWalletMode = "ledger";
  } else if (savedMode === "agent" && agentSession) {
    activeWalletMode = "agent";
  } else if (passkeyWallet) {
    activeWalletMode = "passkey";
  } else if (agentSession) {
    activeWalletMode = "agent";
  } else {
    activeWalletMode = "passkey";
  }

  return {
    passkeyWallet,
    agentSession,
    ledgerMeta,
    activeWalletMode,
    entitlements,
  };
}
