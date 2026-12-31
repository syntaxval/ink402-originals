import type { AccessMode, MediaKind, PricingRule } from "@ink402/shared";
import type { AutographRecord, EntitlementRecord } from "./x402.js";

export interface SeededCatalogItem {
  id: string;
  slug: string;
  title: string;
  creatorName: string;
  creatorAddress: string;
  kind: MediaKind;
  accessMode: AccessMode;
  pricing: PricingRule;
  summary: string;
  mimeType: string;
  autographTier: "metadata" | "perceptual";
  previewPayload: Record<string, unknown>;
  fullContent: string;
  binaryMaster?: Uint8Array;
  originalSha256: string;
  archived?: boolean;
  /** Where the browser gets the original, if it hides the buyer's ID in the copy itself. */
  master?: string;
  /** Set if only the browser that published this may see it. */
  shelf?: string;
}

export interface SystemAccountRecord {
  role: string;
  publicKey: string;
  secretKey: string;
  creationTxHash: string | null;
}

export interface ItemSalesStats {
  salesCount: number;
  totalRevenueUsdc: string;
  lastSaleAtIso: string | null;
}

export interface ItemUpdatePatch {
  title?: string;
  summary?: string;
  pricing?: PricingRule;
  archived?: boolean;
}

export type AttestationStatus = "unverified" | "attested" | "anchored";

export interface UserProfileRecord {
  walletAddress: string;
  handle: string | null;
  displayName: string | null;
  email: string | null;
  bio: string | null;
  credentialId: string | null;
  publicKeyHex: string | null;
  attestationMessage: string | null;
  attestationSignature: string | null;
  attestationStatus: AttestationStatus;
  anchorTxHash: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface UpsertUserProfileInput {
  walletAddress: string;
  handle?: string | null;
  displayName?: string | null;
  email?: string | null;
  bio?: string | null;
  credentialId?: string | null;
  publicKeyHex?: string | null;
  attestationMessage?: string | null;
  attestationSignature?: string | null;
  attestationStatus?: AttestationStatus;
  anchorTxHash?: string | null;
}

export interface UserSessionRecord {
  tokenHash: string;
  walletAddress: string;
  credentialId: string | null;
  expiresAtIso: string;
}

export interface Ink402Store {
  seedDefaultsIfEmpty(): Promise<void>;
  getSystemAccount(role: string): Promise<SystemAccountRecord | null>;
  saveSystemAccount(record: SystemAccountRecord): Promise<void>;
  listItems(options?: { includeArchived?: boolean }): Promise<SeededCatalogItem[]>;
  getItemBySlug(slug: string): Promise<SeededCatalogItem | null>;
  createItem(item: SeededCatalogItem): Promise<SeededCatalogItem>;
  updateItem(slug: string, patch: ItemUpdatePatch): Promise<SeededCatalogItem | null>;
  getItemSalesStats(): Promise<Record<string, ItemSalesStats>>;
  hasNonce(nonce: string): Promise<boolean>;
  getEntitlement(itemSlug: string, buyerAddress: string): Promise<EntitlementRecord | null>;
  listUnlockedSlugs(buyerAddress: string): Promise<string[]>;
  saveEntitlement(record: EntitlementRecord): Promise<void>;
  saveAutograph(record: AutographRecord): Promise<void>;
  getAutograph(autographId: string): Promise<AutographRecord | null>;
  getUserProfileByWallet(walletAddress: string): Promise<UserProfileRecord | null>;
  getUserProfileByHandle(handle: string): Promise<UserProfileRecord | null>;
  listAttestedProfiles(): Promise<Record<string, UserProfileRecord>>;
  upsertUserProfile(input: UpsertUserProfileInput): Promise<UserProfileRecord>;
  markProfileAnchored(walletAddress: string, anchorTxHash: string): Promise<void>;
  createSession(record: UserSessionRecord): Promise<void>;
  getSession(tokenHash: string): Promise<UserSessionRecord | null>;
  deleteSession(tokenHash: string): Promise<void>;
}
