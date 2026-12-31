import { DEMO_CATALOG } from "./catalog.js";
import type {
  Ink402Store,
  ItemSalesStats,
  ItemUpdatePatch,
  SeededCatalogItem,
  SystemAccountRecord,
  UpsertUserProfileInput,
  UserProfileRecord,
  UserSessionRecord,
} from "./store.js";
import type { AutographRecord, EntitlementRecord } from "./x402.js";

/** Fast in-memory store used for offline Vitest unit tests. */
export class MemoryStore implements Ink402Store {
  private readonly accounts = new Map<string, SystemAccountRecord>();
  private readonly itemMap = new Map<string, SeededCatalogItem>();
  private readonly entitlementMap = new Map<string, EntitlementRecord>();
  private readonly autographMap = new Map<string, AutographRecord>();
  private readonly profileMap = new Map<string, UserProfileRecord>();
  private readonly sessionMap = new Map<string, UserSessionRecord>();
  private readonly nonces = new Set<string>();

  constructor() {
    for (const item of DEMO_CATALOG) {
      this.itemMap.set(item.slug, item);
    }
  }

  async seedDefaultsIfEmpty() {}

  async getSystemAccount(role: string) {
    return this.accounts.get(role) ?? null;
  }

  async saveSystemAccount(record: SystemAccountRecord) {
    this.accounts.set(record.role, record);
  }

  async listItems(options?: { includeArchived?: boolean }) {
    const all = Array.from(this.itemMap.values());
    if (options?.includeArchived) return all;
    return all.filter((item) => !item.archived);
  }

  async getItemBySlug(slug: string) {
    return this.itemMap.get(slug) ?? null;
  }

  async createItem(item: SeededCatalogItem) {
    this.itemMap.set(item.slug, item);
    return item;
  }

  async updateItem(slug: string, patch: ItemUpdatePatch) {
    const existing = this.itemMap.get(slug);
    if (!existing) return null;
    const updated: SeededCatalogItem = {
      ...existing,
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.summary !== undefined ? { summary: patch.summary } : {}),
      ...(patch.pricing !== undefined ? { pricing: patch.pricing } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    };
    this.itemMap.set(slug, updated);
    return updated;
  }

  async getItemSalesStats() {
    const stats: Record<string, { count: number; total: number; last: string | null }> = {};
    for (const ent of this.entitlementMap.values()) {
      const entry = stats[ent.itemSlug] ?? { count: 0, total: 0, last: null };
      entry.count += 1;
      entry.total += Number(ent.amountUsdc) || 0;
      if (!entry.last || ent.grantedAtIso > entry.last) {
        entry.last = ent.grantedAtIso;
      }
      stats[ent.itemSlug] = entry;
    }
    const out: Record<string, ItemSalesStats> = {};
    for (const [slug, s] of Object.entries(stats)) {
      out[slug] = {
        salesCount: s.count,
        totalRevenueUsdc: s.total.toFixed(2),
        lastSaleAtIso: s.last,
      };
    }
    return out;
  }

  async hasNonce(nonce: string) {
    return this.nonces.has(nonce);
  }

  async getEntitlement(itemSlug: string, buyerAddress: string) {
    return this.entitlementMap.get(`${itemSlug}:${buyerAddress}`) ?? null;
  }

  async listUnlockedSlugs(buyerAddress: string) {
    return Array.from(this.entitlementMap.values())
      .filter((e) => e.buyerAddress === buyerAddress)
      .map((e) => e.itemSlug);
  }

  async saveEntitlement(record: EntitlementRecord) {
    this.nonces.add(record.nonce);
    this.entitlementMap.set(`${record.itemSlug}:${record.buyerAddress}`, record);
  }

  async saveAutograph(record: AutographRecord) {
    this.autographMap.set(record.autographId, record);
  }

  async getAutograph(autographId: string) {
    return this.autographMap.get(autographId) ?? null;
  }

  async getUserProfileByWallet(walletAddress: string) {
    return this.profileMap.get(walletAddress) ?? null;
  }

  async getUserProfileByHandle(handle: string) {
    const normalized = handle.toLowerCase();
    for (const profile of this.profileMap.values()) {
      if (profile.handle?.toLowerCase() === normalized) return profile;
    }
    return null;
  }

  async listAttestedProfiles() {
    const out: Record<string, UserProfileRecord> = {};
    for (const profile of this.profileMap.values()) {
      if (profile.handle && profile.attestationStatus !== "unverified") {
        out[profile.walletAddress] = profile;
      }
    }
    return out;
  }

  async upsertUserProfile(input: UpsertUserProfileInput) {
    const now = new Date().toISOString();
    const existing = this.profileMap.get(input.walletAddress);
    const next: UserProfileRecord = {
      walletAddress: input.walletAddress,
      handle: input.handle !== undefined ? input.handle : (existing?.handle ?? null),
      displayName:
        input.displayName !== undefined ? input.displayName : (existing?.displayName ?? null),
      email: input.email !== undefined ? input.email : (existing?.email ?? null),
      bio: input.bio !== undefined ? input.bio : (existing?.bio ?? null),
      credentialId:
        input.credentialId !== undefined ? input.credentialId : (existing?.credentialId ?? null),
      publicKeyHex:
        input.publicKeyHex !== undefined ? input.publicKeyHex : (existing?.publicKeyHex ?? null),
      attestationMessage:
        input.attestationMessage !== undefined
          ? input.attestationMessage
          : (existing?.attestationMessage ?? null),
      attestationSignature:
        input.attestationSignature !== undefined
          ? input.attestationSignature
          : (existing?.attestationSignature ?? null),
      attestationStatus: input.attestationStatus ?? existing?.attestationStatus ?? "unverified",
      anchorTxHash:
        input.anchorTxHash !== undefined ? input.anchorTxHash : (existing?.anchorTxHash ?? null),
      createdAtIso: existing?.createdAtIso ?? now,
      updatedAtIso: now,
    };
    this.profileMap.set(input.walletAddress, next);
    return next;
  }

  async markProfileAnchored(walletAddress: string, anchorTxHash: string) {
    const existing = this.profileMap.get(walletAddress);
    if (!existing) return;
    this.profileMap.set(walletAddress, {
      ...existing,
      attestationStatus: "anchored",
      anchorTxHash,
      updatedAtIso: new Date().toISOString(),
    });
  }

  async createSession(record: UserSessionRecord) {
    this.sessionMap.set(record.tokenHash, record);
  }

  async getSession(tokenHash: string) {
    const found = this.sessionMap.get(tokenHash);
    if (!found) return null;
    if (new Date(found.expiresAtIso).getTime() <= Date.now()) {
      this.sessionMap.delete(tokenHash);
      return null;
    }
    return found;
  }

  async deleteSession(tokenHash: string) {
    this.sessionMap.delete(tokenHash);
  }
}
