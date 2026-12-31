import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Asset,
  Horizon,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk";
import { FEE_BPS } from "../cloudflare/config.js";
import { SHOP_SLUGS } from "../cloudflare/shop.js";
import { MemoryStore } from "../memory-store.js";
import { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { SystemAccountRecord } from "../store.js";

/**
 * Create the accounts and contracts of the public demo on testnet. It's safe to run again, because
 * it only makes what is missing. Run `stellar contract build` in `contracts/` first.
 *
 *   pnpm --filter @ink402/api set-up:demo local
 *   pnpm --filter @ink402/api set-up:demo production
 */
const [name] = process.argv.slice(2);
if (!name || !/^[a-z-]+$/.test(name)) throw new Error("Name it, for example: set-up:demo local");

/** Outside the project folder, so it can't end up in a commit. */
const FOLDER = process.env.INK402_KEYS_FOLDER ?? join(homedir(), ".ink402-originals");
/** Every key, also the ones that the server doesn't need. */
const KEYS_FILE = join(FOLDER, `${name}.keys.json`);
/** What the server gets. */
const SERVER_FILE = join(FOLDER, `${name}.env`);

mkdirSync(FOLDER, { recursive: true, mode: 0o700 });
const saved: { tokenSecret: string; accounts: Record<string, SystemAccountRecord> } = existsSync(
  KEYS_FILE,
)
  ? JSON.parse(readFileSync(KEYS_FILE, "utf8"))
  : { tokenSecret: randomBytes(32).toString("base64url"), accounts: {} };

/** Saves every step, so that nothing is lost if a later one fails. */
class FileStore extends MemoryStore {
  override async getSystemAccount(role: string) {
    return saved.accounts[role] ?? null;
  }
  override async saveSystemAccount(record: SystemAccountRecord) {
    saved.accounts[record.role] = record;
    writeFileSync(KEYS_FILE, JSON.stringify(saved, null, 2), { mode: 0o600 });
  }
}

const store = new FileStore();
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");

const exists = (address: string) =>
  horizon.loadAccount(address).then(
    () => true,
    (err: { response?: { status?: number } }) => {
      // Any other failure says nothing, and then this must not make a new account.
      if (err.response?.status === 404) return false;
      throw err;
    },
  );

const oldRelayer = saved.accounts.relayer;
if (oldRelayer && !(await exists(oldRelayer.publicKey))) {
  // Testnet is wiped about four times a year. The contracts are gone too.
  console.log("Testnet was wiped. Starting again.");
  saved.accounts = {};
}

await new StellarTestnetRelayer(store).ensureInitialized(SHOP_SLUGS);
const relayer = Keypair.fromSecret(saved.accounts.relayer?.secretKey ?? "");
console.log(`Relayer: ${relayer.publicKey()}`);

function stellar([command = "", ...args]: string[]): string {
  return execFileSync("stellar", ["contract", command, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    // The key goes in through the environment, so other programs can't see it.
    env: { ...process.env, STELLAR_ACCOUNT: relayer.secret(), STELLAR_NETWORK: "testnet" },
  }).trim();
}

const usdc = new Asset("USDC", relayer.publicKey());
if (!saved.accounts.treasury) {
  const treasury = Keypair.random();
  const sponsoredId = treasury.publicKey();
  const transaction = new TransactionBuilder(await horizon.loadAccount(relayer.publicKey()), {
    fee: "100000",
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId }))
    .addOperation(Operation.createAccount({ destination: sponsoredId, startingBalance: "0" }))
    .addOperation(Operation.changeTrust({ source: sponsoredId, asset: usdc }))
    .addOperation(Operation.endSponsoringFutureReserves({ source: sponsoredId }))
    .setTimeout(60)
    .build();
  transaction.sign(relayer, treasury);
  const { hash } = await horizon.submitTransaction(transaction);
  await store.saveSystemAccount({
    role: "treasury",
    publicKey: sponsoredId,
    secretKey: treasury.secret(),
    creationTxHash: hash,
  });
}
const treasury = saved.accounts.treasury?.publicKey ?? "";
console.log(`Treasury: ${treasury}`);

try {
  stellar(["asset", "deploy", "--asset", `USDC:${relayer.publicKey()}`]);
} catch (err) {
  const reason = String((err as { stderr?: string }).stderr ?? err);
  if (!/already exists|ExistingValue/.test(reason)) throw new Error(reason);
}
console.log(`Test USDC: ${usdc.contractId(Networks.TESTNET)}`);

const wasm = (contract: string) =>
  fileURLToPath(
    new URL(
      `../../../../contracts/target/wasm32v1-none/release/ink402_${contract}.wasm`,
      import.meta.url,
    ),
  );

const CONTRACTS = {
  "contract:splitter": "splitter",
  "contract:budget_vault": "budget_vault",
  "contract:auction": "english_auction",
};
for (const [role, contract] of Object.entries(CONTRACTS)) {
  if (!saved.accounts[role]) {
    const answer = stellar([
      ...["deploy", "--wasm", wasm(contract)],
      ...["--", "--admin", relayer.publicKey(), "--treasury", treasury],
      ...["--fee_bps", String(FEE_BPS)],
    ]);
    const publicKey = answer.split(/\s+/).pop();
    if (!publicKey?.startsWith("C")) throw new Error(`Unexpected answer: ${answer}`);
    const secretKey = String(FEE_BPS);
    await store.saveSystemAccount({ role, publicKey, secretKey, creationTxHash: null });
  }
  console.log(`${contract}: ${saved.accounts[role]?.publicKey}`);
}
if (!saved.accounts["wasm:passkey_account"]) {
  const publicKey =
    stellar(["upload", "--wasm", wasm("passkey_account")])
      .split(/\s+/)
      .pop() ?? "";
  if (!/^[0-9a-f]{64}$/.test(publicKey)) throw new Error(`Unexpected answer: ${publicKey}`);
  await store.saveSystemAccount({
    role: "wasm:passkey_account",
    publicKey,
    secretKey: "",
    creationTxHash: null,
  });
}
console.log(`Passkey account code: ${saved.accounts["wasm:passkey_account"]?.publicKey}`);

const addresses = Object.fromEntries(
  Object.values(saved.accounts)
    .filter(({ role }) => role !== "relayer")
    .map(({ role, publicKey }) => [role, publicKey]),
);
const settings = {
  INK402_RELAYER_SECRET: relayer.secret(),
  INK402_ACCOUNTS: JSON.stringify(addresses),
  ENTITLEMENT_SECRET: saved.tokenSecret,
};
writeFileSync(
  SERVER_FILE,
  Object.entries(settings)
    .map(([key, value]) => `${key}=${value}\n`)
    .join(""),
  { mode: 0o600 },
);
console.log(`\nSaved in ${FOLDER}. Back up this folder, and keep it private.`);
