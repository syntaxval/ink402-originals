import { PostgresStore } from "../postgres-store.js";

async function main() {
  const store = new PostgresStore();

  try {
    const { inserted, existing } = await store.seedDemoCatalog();
    console.log("\nink402 Demo Catalog Seed");
    console.log("─".repeat(52));
    if (inserted.length > 0) {
      console.log(`  • Seeded demo drops:  ${inserted.length} (${inserted.join(", ")})`);
    } else {
      console.log("  • Seeded demo drops:  0 (all demo drops already exist)");
    }
    if (existing.length > 0) {
      console.log(`  • Already present:    ${existing.length} (${existing.join(", ")})`);
    }
    console.log("  • Auto-seed state:    seeded\n");
  } finally {
    await store.close();
  }
}

main().catch((err) => {
  console.error("[seed-demo] Failed:", err);
  process.exit(1);
});
