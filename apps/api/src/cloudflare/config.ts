import { Keypair, StrKey } from "@stellar/stellar-sdk";
import type { SystemAccountRecord } from "../store.js";

/** What `set-up.ts` creates. On Cloudflare these are secrets of the Worker. */
export interface Config {
  /** Pays the network fees and gives out the test money. The only account that needs its key here. */
  relayer: Keypair;
  /** Addresses of the contracts, the creators and the treasury, by role. */
  accounts: Record<string, string>;
  /** Signs the tokens that open purchases. */
  tokenSecret: string;
}

export const REQUIRED_ACCOUNTS = [
  "treasury",
  "contract:splitter",
  "contract:budget_vault",
  "contract:auction",
  "wasm:passkey_account",
  "creator:studio",
];

export function readConfig(env: Record<string, unknown>): Config {
  const read = (name: string) => {
    const value = env[name];
    if (typeof value !== "string" || !value) {
      throw new Error(`${name} is missing. Run the set-up script first.`);
    }
    return value;
  };
  const accounts = JSON.parse(read("INK402_ACCOUNTS")) as Record<string, string>;
  for (const role of REQUIRED_ACCOUNTS) {
    if (!accounts[role]) throw new Error(`INK402_ACCOUNTS has no ${role}`);
  }
  if (!StrKey.isValidContract(accounts["contract:splitter"] ?? "")) {
    throw new Error("contract:splitter isn't a contract");
  }
  const tokenSecret = read("ENTITLEMENT_SECRET");
  if (tokenSecret.length < 32) throw new Error("ENTITLEMENT_SECRET is too short");
  return { relayer: Keypair.fromSecret(read("INK402_RELAYER_SECRET")), accounts, tokenSecret };
}

/** The part of every sale that goes to the treasury, in hundredths of a percent. */
export const FEE_BPS = 200;

/** The relayer code asks for these one at a time, the way they are in the Postgres table. */
export function systemAccount(config: Config, role: string): SystemAccountRecord | null {
  if (role === "relayer") {
    return {
      role,
      publicKey: config.relayer.publicKey(),
      secretKey: config.relayer.secret(),
      creationTxHash: null,
    };
  }
  const publicKey = config.accounts[role];
  if (!publicKey) return null;
  const secretKey = role === "contract:splitter" ? String(FEE_BPS) : "";
  return { role, publicKey, secretKey, creationTxHash: null };
}
