import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AccessMode, MediaKind, PricingRule } from "@ink402/shared";
import { and, desc, eq, sql } from "drizzle-orm";
import { DEMO_CATALOG, type SeededCatalogItem } from "./catalog.js";
import { createDbClient, type Ink402Db } from "./db/client.js";
import { autographs, entitlements, items, systemAccounts } from "./db/schema.js";
import type { AutographRecord, EntitlementRecord } from "./x402.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const UPLOADS_DIR = join(__dirname, "../../../.data/uploads");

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
}

/** Fast in-memory store used for offline Vitest unit tests. */
export class MemoryStore implements Ink402Store {
  private readonly accounts = new Map<string, SystemAccountRecord>();
  private readonly itemMap = new Map<string, SeededCatalogItem>();
  private readonly entitlementMap = new Map<string, EntitlementRecord>();
  private readonly autographMap = new Map<string, AutographRecord>();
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
}

/** Real PostgreSQL store backed by Drizzle ORM + local disk storage for binary masters. */
export class PostgresStore implements Ink402Store {
  private readonly db: Ink402Db;

  constructor(connectionString?: string) {
    this.db = createDbClient(connectionString).db;
  }

  private rowToCatalogItem(row: typeof items.$inferSelect): SeededCatalogItem {
    let binaryMaster: Uint8Array | undefined;
    let fullContent = row.contentText ?? "";

    if (row.storagePath) {
      try {
        const bytes = readFileSync(row.storagePath);
        binaryMaster = new Uint8Array(bytes);
        fullContent = `data:${row.mimeType};base64,${bytes.toString("base64")}`;
      } catch {
        // Fallback to seeded master if file moved
        const seeded = DEMO_CATALOG.find((s) => s.slug === row.slug);
        if (seeded?.binaryMaster) {
          binaryMaster = seeded.binaryMaster;
          fullContent = seeded.fullContent;
        }
      }
    }

    return {
      id: row.id,
      slug: row.slug,
      title: row.title,
      creatorName: row.creatorName,
      creatorAddress: row.creatorAddress,
      kind: row.kind as MediaKind,
      accessMode: row.accessMode as AccessMode,
      pricing: row.pricingJson as PricingRule,
      summary: row.summary,
      mimeType: row.mimeType,
      autographTier: row.autographTier as "metadata" | "perceptual",
      previewPayload: (row.previewPayloadJson ?? {}) as Record<string, unknown>,
      fullContent,
      binaryMaster,
      originalSha256: row.originalSha256,
      archived: row.archived,
    };
  }

  async seedDefaultsIfEmpty() {
    await this.db.execute(
      sql`ALTER TABLE items ADD COLUMN IF NOT EXISTS archived boolean NOT NULL DEFAULT false`,
    );
    mkdirSync(UPLOADS_DIR, { recursive: true });
    for (const item of DEMO_CATALOG) {
      const existing = await this.db
        .select({ slug: items.slug })
        .from(items)
        .where(eq(items.slug, item.slug))
        .limit(1);

      if (existing.length > 0) continue;

      let storagePath: string | null = null;
      if (item.binaryMaster) {
        storagePath = join(UPLOADS_DIR, `${item.slug}.png`);
        writeFileSync(storagePath, item.binaryMaster);
      }

      await this.db.insert(items).values({
        slug: item.slug,
        id: item.id,
        title: item.title,
        creatorName: item.creatorName,
        creatorAddress: item.creatorAddress,
        kind: item.kind,
        accessMode: item.accessMode,
        pricingJson: item.pricing,
        summary: item.summary,
        mimeType: item.mimeType,
        autographTier: item.autographTier,
        previewPayloadJson: item.previewPayload,
        originalSha256: item.originalSha256,
        contentText: item.binaryMaster ? null : item.fullContent,
        storagePath,
      });
    }
  }

  async getSystemAccount(role: string) {
    const rows = await this.db
      .select()
      .from(systemAccounts)
      .where(eq(systemAccounts.role, role))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      role: row.role,
      publicKey: row.publicKey,
      secretKey: row.secretKey,
      creationTxHash: row.creationTxHash,
    };
  }

  async saveSystemAccount(record: SystemAccountRecord) {
    await this.db
      .insert(systemAccounts)
      .values({
        role: record.role,
        publicKey: record.publicKey,
        secretKey: record.secretKey,
        creationTxHash: record.creationTxHash,
      })
      .onConflictDoUpdate({
        target: systemAccounts.role,
        set: {
          publicKey: record.publicKey,
          secretKey: record.secretKey,
          creationTxHash: record.creationTxHash,
        },
      });
  }

  async listItems(options?: { includeArchived?: boolean }) {
    const rows = options?.includeArchived
      ? await this.db.select().from(items).orderBy(desc(items.createdAt))
      : await this.db
          .select()
          .from(items)
          .where(eq(items.archived, false))
          .orderBy(desc(items.createdAt));
    return rows.map((r) => this.rowToCatalogItem(r));
  }

  async getItemBySlug(slug: string) {
    const rows = await this.db.select().from(items).where(eq(items.slug, slug)).limit(1);
    const row = rows[0];
    return row ? this.rowToCatalogItem(row) : null;
  }

  async updateItem(slug: string, patch: ItemUpdatePatch) {
    const setValues: Partial<typeof items.$inferInsert> = {};
    if (patch.title !== undefined) setValues.title = patch.title;
    if (patch.summary !== undefined) setValues.summary = patch.summary;
    if (patch.pricing !== undefined) setValues.pricingJson = patch.pricing;
    if (patch.archived !== undefined) setValues.archived = patch.archived;
    if (Object.keys(setValues).length === 0) {
      return this.getItemBySlug(slug);
    }
    const updatedRows = await this.db
      .update(items)
      .set(setValues)
      .where(eq(items.slug, slug))
      .returning();
    const row = updatedRows[0];
    return row ? this.rowToCatalogItem(row) : null;
  }

  async getItemSalesStats() {
    const rows = await this.db
      .select({
        itemSlug: entitlements.itemSlug,
        amountUsdc: entitlements.amountUsdc,
        grantedAt: entitlements.grantedAt,
      })
      .from(entitlements);
    const agg: Record<string, { count: number; total: number; last: string | null }> = {};
    for (const r of rows) {
      const entry = agg[r.itemSlug] ?? { count: 0, total: 0, last: null };
      entry.count += 1;
      entry.total += Number(r.amountUsdc) || 0;
      const iso = r.grantedAt.toISOString();
      if (!entry.last || iso > entry.last) {
        entry.last = iso;
      }
      agg[r.itemSlug] = entry;
    }
    const out: Record<string, ItemSalesStats> = {};
    for (const [slug, s] of Object.entries(agg)) {
      out[slug] = {
        salesCount: s.count,
        totalRevenueUsdc: s.total.toFixed(2),
        lastSaleAtIso: s.last,
      };
    }
    return out;
  }

  async createItem(item: SeededCatalogItem) {
    mkdirSync(UPLOADS_DIR, { recursive: true });
    let storagePath: string | null = null;
    if (item.binaryMaster) {
      const ext = item.mimeType === "image/jpeg" ? "jpg" : "png";
      storagePath = join(UPLOADS_DIR, `${item.slug}.${ext}`);
      writeFileSync(storagePath, item.binaryMaster);
    }

    await this.db.insert(items).values({
      slug: item.slug,
      id: item.id,
      title: item.title,
      creatorName: item.creatorName,
      creatorAddress: item.creatorAddress,
      kind: item.kind,
      accessMode: item.accessMode,
      pricingJson: item.pricing,
      summary: item.summary,
      mimeType: item.mimeType,
      autographTier: item.autographTier,
      previewPayloadJson: item.previewPayload,
      originalSha256: item.originalSha256,
      contentText: item.binaryMaster ? null : item.fullContent,
      storagePath,
    });

    return item;
  }

  async hasNonce(nonce: string) {
    const rows = await this.db
      .select({ id: entitlements.id })
      .from(entitlements)
      .where(eq(entitlements.nonce, nonce))
      .limit(1);
    return rows.length > 0;
  }

  async getEntitlement(itemSlug: string, buyerAddress: string) {
    const rows = await this.db
      .select()
      .from(entitlements)
      .where(and(eq(entitlements.itemSlug, itemSlug), eq(entitlements.buyerAddress, buyerAddress)))
      .orderBy(desc(entitlements.grantedAt))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      itemSlug: row.itemSlug,
      buyerAddress: row.buyerAddress,
      txHash: row.txHash,
      nonce: row.nonce,
      amountUsdc: row.amountUsdc,
      autographId: row.autographId,
      grantedAtIso: row.grantedAt.toISOString(),
    };
  }

  async listUnlockedSlugs(buyerAddress: string) {
    const rows = await this.db
      .select({ itemSlug: entitlements.itemSlug })
      .from(entitlements)
      .where(eq(entitlements.buyerAddress, buyerAddress));
    return Array.from(new Set(rows.map((r) => r.itemSlug)));
  }

  async saveEntitlement(record: EntitlementRecord) {
    await this.db.insert(entitlements).values({
      itemSlug: record.itemSlug,
      buyerAddress: record.buyerAddress,
      txHash: record.txHash,
      nonce: record.nonce,
      amountUsdc: record.amountUsdc,
      autographId: record.autographId,
    });
  }

  async saveAutograph(record: AutographRecord) {
    await this.db
      .insert(autographs)
      .values({
        autographId: record.autographId,
        itemSlug: record.itemSlug,
        creatorAddress: record.creatorAddress,
        buyerAddress: record.buyerAddress,
        txHash: record.txHash,
        originalSha256: record.originalSha256,
        autographedSha256: record.autographedSha256,
        tier: record.tier,
      })
      .onConflictDoNothing();
  }

  async getAutograph(autographId: string) {
    const rows = await this.db
      .select()
      .from(autographs)
      .where(eq(autographs.autographId, autographId))
      .limit(1);
    const row = rows[0];
    if (!row) return null;
    return {
      autographId: row.autographId,
      itemSlug: row.itemSlug,
      creatorAddress: row.creatorAddress,
      buyerAddress: row.buyerAddress,
      txHash: row.txHash,
      originalSha256: row.originalSha256,
      autographedSha256: row.autographedSha256,
      tier: row.tier as "metadata" | "perceptual",
      settledAtIso: row.settledAt.toISOString(),
    };
  }
}
