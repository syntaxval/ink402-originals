import type {
  Ink402Store,
  ItemSalesStats,
  ItemUpdatePatch,
  SeededCatalogItem,
  SystemAccountRecord,
  UpsertUserProfileInput,
  UserProfileRecord,
  UserSessionRecord,
} from "../store.js";
import type { AutographRecord, EntitlementRecord } from "../x402.js";

type Value = string | number | null;

/** The part of a Durable Object's `storage.sql` that this uses. */
export interface Sql {
  exec(query: string, ...values: Value[]): { toArray(): Record<string, unknown>[] };
}

/**
 * Whole records are saved as JSON, next to the columns that are searched. Archived items are kept,
 * because people own copies of them.
 */
const TABLES = `
  CREATE TABLE IF NOT EXISTS items (
    slug TEXT PRIMARY KEY, record TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS entitlements (
    nonce TEXT PRIMARY KEY, slug TEXT NOT NULL, buyer TEXT NOT NULL, record TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS entitlements_by_buyer ON entitlements (buyer, slug);
  CREATE TABLE IF NOT EXISTS autographs (
    id TEXT PRIMARY KEY, slug TEXT NOT NULL, record TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS autographs_by_slug ON autographs (slug);
  CREATE TABLE IF NOT EXISTS profiles (
    wallet TEXT PRIMARY KEY, handle TEXT UNIQUE, record TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, expires_at TEXT NOT NULL, record TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS request_counts (
    key TEXT PRIMARY KEY, count INTEGER NOT NULL, resets_at INTEGER NOT NULL
  );
`;

/** The database of the public demo. */
export class SqliteStore implements Ink402Store {
  constructor(
    private readonly sql: Sql,
    private readonly shop: readonly SeededCatalogItem[],
    private readonly findSystemAccount: (role: string) => SystemAccountRecord | null,
  ) {
    sql.exec(TABLES);
  }

  private read<T>(query: string, ...values: Value[]): T[] {
    return this.sql
      .exec(query, ...values)
      .toArray()
      .map(({ record }) => JSON.parse(record as string) as T);
  }

  async seedDefaultsIfEmpty() {}

  async getSystemAccount(role: string) {
    return this.findSystemAccount(role);
  }

  async saveSystemAccount({ role }: SystemAccountRecord) {
    throw new Error(`${role} is missing. Run the set-up script again.`);
  }

  /** The shop's own items come from the code, so changing one there is enough. */
  async listItems(options?: { includeArchived?: boolean }) {
    const saved = this.read<SeededCatalogItem>("SELECT record FROM items ORDER BY created_at DESC");
    return [...saved, ...this.shop].filter((item) => options?.includeArchived || !item.archived);
  }

  async getItemBySlug(slug: string) {
    return (
      this.shop.find((item) => item.slug === slug) ??
      this.read<SeededCatalogItem>("SELECT record FROM items WHERE slug = ?", slug)[0] ??
      null
    );
  }

  async createItem(item: SeededCatalogItem) {
    this.sql.exec(
      "INSERT INTO items (slug, record, created_at) VALUES (?, ?, ?)",
      item.slug,
      JSON.stringify(item),
      Date.now(),
    );
    return item;
  }

  async updateItem(slug: string, patch: ItemUpdatePatch) {
    const [existing] = this.read<SeededCatalogItem>(
      "SELECT record FROM items WHERE slug = ?",
      slug,
    );
    if (!existing) return null;
    const updated: SeededCatalogItem = { ...existing, ...patch };
    this.sql.exec("UPDATE items SET record = ? WHERE slug = ?", JSON.stringify(updated), slug);
    return updated;
  }

  async getItemSalesStats() {
    const stats: Record<string, ItemSalesStats> = {};
    // Only what visitors published has a page with its sales.
    const sales = this.read<EntitlementRecord>(
      "SELECT record FROM entitlements WHERE slug IN (SELECT slug FROM items)",
    );
    for (const { itemSlug, amountUsdc, grantedAtIso } of sales) {
      const {
        salesCount = 0,
        totalRevenueUsdc = "0",
        lastSaleAtIso = null,
      } = stats[itemSlug] ?? {};
      stats[itemSlug] = {
        salesCount: salesCount + 1,
        totalRevenueUsdc: (Number(totalRevenueUsdc) + Number(amountUsdc)).toFixed(2),
        lastSaleAtIso: lastSaleAtIso && lastSaleAtIso > grantedAtIso ? lastSaleAtIso : grantedAtIso,
      };
    }
    return stats;
  }

  async hasNonce(nonce: string) {
    return this.sql.exec("SELECT 1 FROM entitlements WHERE nonce = ?", nonce).toArray().length > 0;
  }

  async getEntitlement(itemSlug: string, buyerAddress: string) {
    const [record] = this.read<EntitlementRecord>(
      "SELECT record FROM entitlements WHERE buyer = ? AND slug = ? ORDER BY rowid DESC LIMIT 1",
      buyerAddress,
      itemSlug,
    );
    return record ?? null;
  }

  async listUnlockedSlugs(buyerAddress: string) {
    return this.sql
      .exec("SELECT DISTINCT slug FROM entitlements WHERE buyer = ?", buyerAddress)
      .toArray()
      .map(({ slug }) => slug as string);
  }

  async saveEntitlement(record: EntitlementRecord) {
    this.sql.exec(
      "INSERT INTO entitlements (nonce, slug, buyer, record) VALUES (?, ?, ?, ?)",
      record.nonce,
      record.itemSlug,
      record.buyerAddress,
      JSON.stringify(record),
    );
  }

  async saveAutograph(record: AutographRecord) {
    this.sql.exec(
      "INSERT OR IGNORE INTO autographs (id, slug, record) VALUES (?, ?, ?)",
      record.autographId,
      record.itemSlug,
      JSON.stringify(record),
    );
  }

  async getAutograph(autographId: string) {
    const [record] = this.read<AutographRecord>(
      "SELECT record FROM autographs WHERE id = ?",
      autographId,
    );
    return record ?? null;
  }

  /** The IDs of everybody who bought this. */
  listAutographIds(slug: string): string[] {
    return this.sql
      .exec("SELECT id FROM autographs WHERE slug = ?", slug)
      .toArray()
      .map(({ id }) => id as string);
  }

  async getUserProfileByWallet(walletAddress: string) {
    const [profile] = this.read<UserProfileRecord>(
      "SELECT record FROM profiles WHERE wallet = ?",
      walletAddress,
    );
    return profile ?? null;
  }

  async getUserProfileByHandle(handle: string) {
    const [profile] = this.read<UserProfileRecord>(
      "SELECT record FROM profiles WHERE handle = ?",
      handle.toLowerCase(),
    );
    return profile ?? null;
  }

  async listAttestedProfiles() {
    const profiles = this.read<UserProfileRecord>(
      "SELECT record FROM profiles WHERE handle IS NOT NULL",
    );
    return Object.fromEntries(
      profiles
        .filter(({ attestationStatus }) => attestationStatus !== "unverified")
        .map((profile) => [profile.walletAddress, profile]),
    );
  }

  async upsertUserProfile(input: UpsertUserProfileInput) {
    const now = new Date().toISOString();
    const existing = await this.getUserProfileByWallet(input.walletAddress);
    const given = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
    const profile: UserProfileRecord = {
      handle: null,
      displayName: null,
      email: null,
      bio: null,
      credentialId: null,
      publicKeyHex: null,
      attestationMessage: null,
      attestationSignature: null,
      attestationStatus: "unverified",
      anchorTxHash: null,
      createdAtIso: now,
      ...existing,
      ...given,
      walletAddress: input.walletAddress,
      updatedAtIso: now,
    };
    this.sql.exec(
      `INSERT INTO profiles (wallet, handle, record) VALUES (?, ?, ?)
       ON CONFLICT (wallet) DO UPDATE SET handle = excluded.handle, record = excluded.record`,
      profile.walletAddress,
      profile.handle?.toLowerCase() ?? null,
      JSON.stringify(profile),
    );
    return profile;
  }

  async markProfileAnchored(walletAddress: string, anchorTxHash: string) {
    if (!(await this.getUserProfileByWallet(walletAddress))) return;
    await this.upsertUserProfile({ walletAddress, anchorTxHash, attestationStatus: "anchored" });
  }

  async createSession(record: UserSessionRecord) {
    this.sql.exec(
      "INSERT INTO sessions (token_hash, expires_at, record) VALUES (?, ?, ?)",
      record.tokenHash,
      record.expiresAtIso,
      JSON.stringify(record),
    );
  }

  async getSession(tokenHash: string) {
    const [session] = this.read<UserSessionRecord>(
      "SELECT record FROM sessions WHERE token_hash = ? AND expires_at > ?",
      tokenHash,
      new Date().toISOString(),
    );
    return session ?? null;
  }

  async deleteSession(tokenHash: string) {
    this.sql.exec("DELETE FROM sessions WHERE token_hash = ?", tokenHash);
  }

  /** Count something, and say how many seconds are left in the window if there were too many. */
  count(key: string, max: number, windowMs: number): number {
    const now = Date.now();
    const [row] = this.sql
      .exec(
        `INSERT INTO request_counts (key, count, resets_at) VALUES (?, 1, ?)
         ON CONFLICT (key) DO UPDATE SET
           count = CASE WHEN resets_at <= ? THEN 1 ELSE count + 1 END,
           resets_at = CASE WHEN resets_at <= ? THEN excluded.resets_at ELSE resets_at END
         RETURNING count, resets_at`,
        key,
        now + windowMs,
        now,
        now,
      )
      .toArray();
    if (!row || (row.count as number) <= max) return 0;
    return Math.ceil(((row.resets_at as number) - now) / 1000);
  }

  dropOld() {
    this.sql.exec("DELETE FROM request_counts WHERE resets_at <= ?", Date.now());
    this.sql.exec("DELETE FROM sessions WHERE expires_at <= ?", new Date().toISOString());
  }
}
