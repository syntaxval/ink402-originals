import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Keypair } from "@stellar/stellar-sdk";
import { PostgresStore } from "../postgres-store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WASM_PATH = join(
  __dirname,
  "../../../../contracts/target/wasm32v1-none/release/ink402_budget_vault.wasm",
);
const DEFAULT_FEE_BPS = Number(process.env.INK402_FEE_BPS ?? "200");

async function main() {
  if (!existsSync(WASM_PATH)) {
    throw new Error(
      `Missing compiled WASM at ${WASM_PATH}. Run "cd contracts && stellar contract build --package ink402-budget-vault" first.`,
    );
  }

  const store = new PostgresStore();
  const relayerRecord = await store.getSystemAccount("relayer");
  const treasuryRecord = await store.getSystemAccount("treasury");
  if (!relayerRecord || !treasuryRecord) {
    throw new Error(
      "Missing persisted relayer or treasury in Postgres. Run deploy-splitter first.",
    );
  }

  const relayerKeypair = Keypair.fromSecret(relayerRecord.secretKey);
  const relayerPub = relayerKeypair.publicKey();

  console.log(
    `[deploy-budget-vault] Deploying Ink402BudgetVault (fee_bps=${DEFAULT_FEE_BPS}, treasury=${treasuryRecord.publicKey})...`,
  );

  const contractId = execFileSync(
    "stellar",
    [
      "contract",
      "deploy",
      "--wasm",
      WASM_PATH,
      "--network",
      "testnet",
      "--source-account",
      relayerKeypair.secret(),
      "--",
      "--admin",
      relayerPub,
      "--treasury",
      treasuryRecord.publicKey,
      "--fee_bps",
      String(DEFAULT_FEE_BPS),
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  )
    .trim()
    .split(/\s+/)
    .pop();

  if (!contractId?.startsWith("C")) {
    throw new Error(`Unexpected contract ID from stellar deploy: "${contractId}"`);
  }

  await store.saveSystemAccount({
    role: "contract:budget_vault",
    publicKey: contractId,
    secretKey: String(DEFAULT_FEE_BPS),
    creationTxHash: null,
  });

  console.log(`[deploy-budget-vault] Deployed Ink402BudgetVault: ${contractId}`);
  console.log(
    `[deploy-budget-vault] Explorer: https://stellar.expert/explorer/testnet/contract/${contractId}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("[deploy-budget-vault] Error:", err);
  process.exit(1);
});
