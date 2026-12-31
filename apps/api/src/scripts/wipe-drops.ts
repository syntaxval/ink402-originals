import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, parse, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { inArray, notInArray } from "drizzle-orm";
import { DEMO_CATALOG } from "../catalog.js";
import { createDbClient } from "../db/client.js";
import {
  autographs,
  entitlements,
  items,
  systemAccounts,
  userProfiles,
  userSessions,
} from "../db/schema.js";
import { DEMO_SEED_STATE_ROLE } from "../postgres-store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const DATA_DIR = resolve(__dirname, "../../../../.data");
const UPLOADS_DIR = join(DATA_DIR, "uploads");
const AUTOGRAPHS_DIR = join(DATA_DIR, "autographs");
const VIDEO_AB_DIR = join(DATA_DIR, "video_ab");

interface CliOptions {
  dryRun: boolean;
  yes: boolean;
  includeDemo: boolean;
  resetDemoUnlocks: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const flags = new Set(argv.filter((arg) => arg !== "--"));
  const includeDemo = flags.has("--all") || flags.has("--include-demo");
  return {
    dryRun: flags.has("--dry-run") || flags.has("-n"),
    yes: flags.has("--yes") || flags.has("-y"),
    includeDemo,
    resetDemoUnlocks:
      includeDemo || flags.has("--reset-demo-unlocks") || flags.has("--all-unlocks"),
    help: flags.has("--help") || flags.has("-h"),
  };
}

function printHelp() {
  console.log(`Usage: pnpm wipe [options]

Clears user-published drops (or ALL drops including seeded demos with --all),
their cascaded entitlements and autographs, and associated media files
under .data/ (uploads, video_ab, autographs).

Always preserves:
  - system_accounts (relayer, treasury, deployed Soroban contracts & passkey WASM)
  - user_profiles (Passkey v2 smart wallets, handles, attestations)
  - user_sessions (active sessions)

Options:
  --all, --include-demo  Remove ALL drops including the seeded demo catalog (${DEMO_CATALOG.map((i) => i.slug).join(", ")})
                         and disable auto-seeding until you run \`pnpm seed:demo\`
  --reset-demo-unlocks   Also clear entitlements & autographs on the seeded demo items
  --dry-run, -n          Preview what would be deleted without modifying DB or disk
  --yes, -y              Skip the interactive confirmation prompt
  --help, -h             Show this help message`);
}

function getPathSizeBytes(targetPath: string): number {
  const stats = statSync(targetPath);
  if (!stats.isDirectory()) return stats.size;
  let total = 0;
  for (const entry of readdirSync(targetPath)) {
    total += getPathSizeBytes(join(targetPath, entry));
  }
  return total;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface DiskTarget {
  category: "uploads" | "video_ab" | "autographs";
  path: string;
  name: string;
  sizeBytes: number;
}

function collectDiskTargets(
  keptUploadPaths: Set<string>,
  keptSlugs: Set<string>,
  keptAutographIds: Set<string>,
): DiskTarget[] {
  const targets: DiskTarget[] = [];

  if (existsSync(UPLOADS_DIR)) {
    for (const entry of readdirSync(UPLOADS_DIR)) {
      const fullPath = resolve(UPLOADS_DIR, entry);
      if (!keptUploadPaths.has(fullPath)) {
        targets.push({
          category: "uploads",
          path: fullPath,
          name: entry,
          sizeBytes: getPathSizeBytes(fullPath),
        });
      }
    }
  }

  if (existsSync(VIDEO_AB_DIR)) {
    for (const entry of readdirSync(VIDEO_AB_DIR)) {
      const fullPath = resolve(VIDEO_AB_DIR, entry);
      if (!keptSlugs.has(entry)) {
        targets.push({
          category: "video_ab",
          path: fullPath,
          name: entry,
          sizeBytes: getPathSizeBytes(fullPath),
        });
      }
    }
  }

  if (existsSync(AUTOGRAPHS_DIR)) {
    for (const entry of readdirSync(AUTOGRAPHS_DIR)) {
      const fullPath = resolve(AUTOGRAPHS_DIR, entry);
      const autographId = parse(entry).name;
      if (!keptAutographIds.has(autographId)) {
        targets.push({
          category: "autographs",
          path: fullPath,
          name: entry,
          sizeBytes: getPathSizeBytes(fullPath),
        });
      }
    }
  }

  return targets;
}

async function confirmPrompt(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) {
    return false;
  }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const demoSlugs = DEMO_CATALOG.map((item) => item.slug);
  const demoSlugSet = new Set(demoSlugs);
  const { db, sql } = createDbClient();

  try {
    const [allItems, allEntitlements, allAutographs, accountRows, profileRows, sessionRows] =
      await Promise.all([
        db
          .select({
            slug: items.slug,
            title: items.title,
            kind: items.kind,
            archived: items.archived,
            storagePath: items.storagePath,
          })
          .from(items),
        db.select({ id: entitlements.id, itemSlug: entitlements.itemSlug }).from(entitlements),
        db
          .select({ autographId: autographs.autographId, itemSlug: autographs.itemSlug })
          .from(autographs),
        db.select({ role: systemAccounts.role }).from(systemAccounts),
        db.select({ walletAddress: userProfiles.walletAddress }).from(userProfiles),
        db.select({ tokenHash: userSessions.tokenHash }).from(userSessions),
      ]);

    const itemsToDelete = opts.includeDemo
      ? allItems
      : allItems.filter((row) => !demoSlugSet.has(row.slug));
    const keptItems = opts.includeDemo ? [] : allItems.filter((row) => demoSlugSet.has(row.slug));
    const deleteSlugSet = new Set(itemsToDelete.map((row) => row.slug));

    const entitlementsToDelete = allEntitlements.filter((row) =>
      opts.resetDemoUnlocks ? true : deleteSlugSet.has(row.itemSlug),
    );
    const autographsToDelete = allAutographs.filter((row) =>
      opts.resetDemoUnlocks ? true : deleteSlugSet.has(row.itemSlug),
    );
    const keptAutographIds = new Set(
      allAutographs
        .filter((row) => !(opts.resetDemoUnlocks ? true : deleteSlugSet.has(row.itemSlug)))
        .map((row) => row.autographId),
    );

    const keptSlugs = new Set(keptItems.map((row) => row.slug));
    const keptUploadPaths = new Set(
      keptItems
        .map((row) => (row.storagePath ? resolve(row.storagePath) : null))
        .filter((p): p is string => p !== null),
    );

    const diskTargets = collectDiskTargets(keptUploadPaths, keptSlugs, keptAutographIds);
    const totalDiskBytes = diskTargets.reduce((sum, t) => sum + t.sizeBytes, 0);

    const uploadsTargets = diskTargets.filter((t) => t.category === "uploads");
    const videoAbTargets = diskTargets.filter((t) => t.category === "video_ab");
    const autographTargets = diskTargets.filter((t) => t.category === "autographs");

    console.log(
      `\nink402 Drop Wipe${opts.includeDemo ? " (ALL DROPS)" : ""}${opts.dryRun ? " (DRY RUN)" : ""}`,
    );
    console.log("─".repeat(52));
    console.log("Will REMOVE:");
    console.log(
      `  • Drops (items):          ${itemsToDelete.length}${opts.includeDemo ? " (including seeded demos)" : " (user-published)"}`,
    );
    for (const item of itemsToDelete) {
      const tag = item.archived ? " [archived]" : "";
      const demoTag = demoSlugSet.has(item.slug) ? " [demo]" : "";
      console.log(`      - ${item.slug} (${item.kind})${demoTag}${tag}`);
    }
    console.log(
      `  • Entitlements:           ${entitlementsToDelete.length}${opts.resetDemoUnlocks ? " (including demo unlocks)" : " (cascaded from user drops)"}`,
    );
    console.log(
      `  • Autograph records:      ${autographsToDelete.length}${opts.resetDemoUnlocks ? " (including demo unlocks)" : " (cascaded from user drops)"}`,
    );
    console.log(
      `  • .data/uploads files:    ${uploadsTargets.length} (${formatBytes(uploadsTargets.reduce((s, t) => s + t.sizeBytes, 0))})`,
    );
    console.log(
      `  • .data/video_ab dirs:    ${videoAbTargets.length} (${formatBytes(videoAbTargets.reduce((s, t) => s + t.sizeBytes, 0))})`,
    );
    console.log(
      `  • .data/autographs files: ${autographTargets.length} (${formatBytes(autographTargets.reduce((s, t) => s + t.sizeBytes, 0))})`,
    );
    console.log(`  • Total disk reclaimed:   ${formatBytes(totalDiskBytes)}`);

    console.log("\nWill PRESERVE:");
    console.log(
      `  • Demo catalog items:     ${keptItems.length} (${keptItems.map((i) => i.slug).join(", ") || "none"})`,
    );
    console.log(
      `  • System accounts:        ${accountRows.length} (contracts, passkey WASM, relayer, treasury)`,
    );
    console.log(
      `  • User profiles:          ${profileRows.length} (Passkey v2 wallets & attestations)`,
    );
    console.log(`  • User sessions:          ${sessionRows.length}`);
    console.log("");

    const nothingToDo =
      itemsToDelete.length === 0 &&
      entitlementsToDelete.length === 0 &&
      autographsToDelete.length === 0 &&
      diskTargets.length === 0 &&
      !opts.includeDemo;

    if (nothingToDo) {
      console.log("Nothing to wipe — workspace is already clean.");
      return;
    }

    if (opts.dryRun) {
      console.log("Dry run complete. Re-run without --dry-run to apply.");
      return;
    }

    if (!opts.yes) {
      const confirmed = await confirmPrompt("Proceed with wipe? [y/N] ");
      if (!confirmed) {
        console.log("Aborted. No changes were made.");
        return;
      }
    }

    await db.transaction(async (tx) => {
      if (opts.includeDemo) {
        await tx.delete(items);
        await tx.delete(entitlements);
        await tx.delete(autographs);
        await tx
          .insert(systemAccounts)
          .values({
            role: DEMO_SEED_STATE_ROLE,
            publicKey: "cleared",
            secretKey: "n/a",
            creationTxHash: null,
          })
          .onConflictDoUpdate({
            target: systemAccounts.role,
            set: { publicKey: "cleared", secretKey: "n/a", creationTxHash: null },
          });
      } else {
        if (itemsToDelete.length > 0) {
          await tx.delete(items).where(notInArray(items.slug, demoSlugs));
        }
        if (opts.resetDemoUnlocks && demoSlugs.length > 0) {
          await tx.delete(entitlements).where(inArray(entitlements.itemSlug, demoSlugs));
          await tx.delete(autographs).where(inArray(autographs.itemSlug, demoSlugs));
        }
      }
    });

    for (const target of diskTargets) {
      rmSync(target.path, { recursive: true, force: true });
    }

    console.log(
      `Wipe complete: removed ${itemsToDelete.length} drop(s), ${entitlementsToDelete.length} entitlement(s), ${autographsToDelete.length} autograph(s), and ${diskTargets.length} disk artifact(s) (${formatBytes(totalDiskBytes)} reclaimed).`,
    );
    if (opts.includeDemo) {
      console.log(
        "Auto-seeding is now paused. Run `pnpm seed:demo` whenever you want the demo drops back.",
      );
    }
  } finally {
    await sql.end();
  }
}

main().catch((err) => {
  console.error("[wipe-drops] Failed:", err);
  process.exit(1);
});
