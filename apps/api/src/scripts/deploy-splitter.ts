import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { PostgresStore } from "../postgres-store.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const WASM_PATH = join(
  __dirname,
  "../../../../contracts/target/wasm32v1-none/release/ink402_splitter.wasm",
);
const HORIZON_URL = process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const DEFAULT_FEE_BPS = Number(process.env.INK402_FEE_BPS ?? "200");

async function main() {
  if (!existsSync(WASM_PATH)) {
    throw new Error(
      `Missing compiled WASM at ${WASM_PATH}. Run "cd contracts && stellar contract build" first.`,
    );
  }

  const store = new PostgresStore();
  const horizon = new Horizon.Server(HORIZON_URL);

  const relayerRecord = await store.getSystemAccount("relayer");
  if (!relayerRecord) {
    throw new Error("No persisted 'relayer' account found in Postgres. Start apps/api once first.");
  }

  const relayerKeypair = Keypair.fromSecret(relayerRecord.secretKey);
  const relayerPub = relayerKeypair.publicKey();
  const testUsdc = new Asset("USDC", relayerPub);

  // 1. Ensure dedicated ink402 Treasury account exists on Testnet with a USDC trustline
  let treasuryRecord = await store.getSystemAccount("treasury");
  let treasuryExistsOnChain = false;
  if (treasuryRecord) {
    try {
      await horizon.loadAccount(treasuryRecord.publicKey);
      treasuryExistsOnChain = true;
    } catch {
      treasuryExistsOnChain = false;
    }
  }

  if (!treasuryRecord || !treasuryExistsOnChain) {
    const treasuryKeypair = Keypair.random();
    const treasuryPub = treasuryKeypair.publicKey();
    const relayerAccount = await horizon.loadAccount(relayerPub);

    const tx = new TransactionBuilder(relayerAccount, {
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: treasuryPub }))
      .addOperation(Operation.createAccount({ destination: treasuryPub, startingBalance: "0" }))
      .addOperation(Operation.changeTrust({ source: treasuryPub, asset: testUsdc }))
      .addOperation(Operation.endSponsoringFutureReserves({ source: treasuryPub }))
      .setTimeout(60)
      .build();

    tx.sign(relayerKeypair, treasuryKeypair);
    const res = await horizon.submitTransaction(tx);

    treasuryRecord = {
      role: "treasury",
      publicKey: treasuryPub,
      secretKey: treasuryKeypair.secret(),
      creationTxHash: res.hash,
    };
    await store.saveSystemAccount(treasuryRecord);
    console.log(`[deploy-splitter] Created sponsored Treasury account ${treasuryPub}`);
  } else {
    console.log(`[deploy-splitter] Reusing Treasury account ${treasuryRecord.publicKey}`);
  }

  const stellarEnv = {
    ...process.env,
    STELLAR_SECRET_KEY: relayerKeypair.secret(),
  };

  // 2. Deploy Stellar Asset Contract (SAC) for USDC:<relayer> (idempotent)
  const expectedSacId = testUsdc.contractId(Networks.TESTNET);
  console.log(`[deploy-splitter] Ensuring USDC SAC ${expectedSacId} is deployed on Testnet...`);
  try {
    const sacOut = execFileSync(
      "stellar",
      [
        "contract",
        "asset",
        "deploy",
        "--asset",
        `USDC:${relayerPub}`,
        "--network",
        "testnet",
        "--source-account",
        relayerKeypair.secret(),
      ],
      { encoding: "utf8", env: stellarEnv, stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
    console.log(`[deploy-splitter] USDC SAC ready: ${sacOut || expectedSacId}`);
  } catch (err) {
    const stderr = err instanceof Error && "stderr" in err ? String(err.stderr) : String(err);
    if (stderr.includes("already exists") || stderr.includes("ExistingValue")) {
      console.log(`[deploy-splitter] USDC SAC already deployed: ${expectedSacId}`);
    } else {
      throw new Error(`Failed to deploy USDC SAC: ${stderr}`);
    }
  }

  // 3. Deploy & initialize Ink402Splitter via __constructor
  console.log(
    `[deploy-splitter] Deploying Ink402Splitter (fee_bps=${DEFAULT_FEE_BPS}, treasury=${treasuryRecord.publicKey})...`,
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
    { encoding: "utf8", env: stellarEnv, stdio: ["ignore", "pipe", "pipe"] },
  )
    .trim()
    .split(/\s+/)
    .pop();

  if (!contractId?.startsWith("C")) {
    throw new Error(`Unexpected contract ID from stellar deploy: "${contractId}"`);
  }

  await store.saveSystemAccount({
    role: "contract:splitter",
    publicKey: contractId,
    secretKey: String(DEFAULT_FEE_BPS),
    creationTxHash: expectedSacId,
  });

  // 4. Verify live on-chain config via read-only simulation
  const configJson = execFileSync(
    "stellar",
    [
      "contract",
      "invoke",
      "--id",
      contractId,
      "--network",
      "testnet",
      "--source-account",
      relayerKeypair.secret(),
      "--",
      "get_config",
    ],
    { encoding: "utf8", env: stellarEnv, stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

  console.log(`[deploy-splitter] Deployed Ink402Splitter: ${contractId}`);
  console.log(`[deploy-splitter] On-chain get_config(): ${configJson}`);
  console.log(
    `[deploy-splitter] Explorer: https://stellar.expert/explorer/testnet/contract/${contractId}`,
  );
  process.exit(0);
}

main().catch((err) => {
  console.error("[deploy-splitter] Error:", err);
  process.exit(1);
});
