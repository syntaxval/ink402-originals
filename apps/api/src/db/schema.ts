import {
  bigint,
  index,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const items = pgTable(
  "items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    creatorName: text("creator_name").notNull(),
    creatorAddress: text("creator_address").notNull(),
    kind: text("kind").notNull(),
    accessMode: text("access_mode").notNull(),
    pricingJson: jsonb("pricing_json").notNull(),
    summary: text("summary").notNull(),
    autographTier: text("autograph_tier").notNull(),
    originalSha256: text("original_sha256").notNull(),
    storageKey: text("storage_key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("items_slug_uidx").on(table.slug),
    index("items_creator_address_idx").on(table.creatorAddress),
  ],
);

export const entitlements = pgTable(
  "entitlements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    itemId: uuid("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    buyerAddress: text("buyer_address").notNull(),
    txHash: text("tx_hash").notNull(),
    nonce: text("nonce").notNull(),
    amountAtomicUnits: bigint("amount_atomic_units", { mode: "bigint" }).notNull(),
    grantedAt: timestamp("granted_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("entitlements_nonce_uidx").on(table.nonce),
    index("entitlements_item_buyer_idx").on(table.itemId, table.buyerAddress),
  ],
);

export const autographs = pgTable(
  "autographs",
  {
    autographId: text("autograph_id").primaryKey(),
    entitlementId: uuid("entitlement_id")
      .notNull()
      .references(() => entitlements.id, { onDelete: "cascade" }),
    itemSlug: text("item_slug").notNull(),
    creatorAddress: text("creator_address").notNull(),
    buyerAddress: text("buyer_address").notNull(),
    txHash: text("tx_hash").notNull(),
    originalSha256: text("original_sha256").notNull(),
    autographedSha256: text("autographed_sha256").notNull(),
    tier: text("tier").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("autographs_buyer_idx").on(table.buyerAddress),
    index("autographs_tx_hash_idx").on(table.txHash),
  ],
);
