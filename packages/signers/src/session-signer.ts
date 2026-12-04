import { hash, Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import type { AppSigner, AuthEntrySignatureResult } from "./types.js";

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Ed25519 signer for ephemeral Testnet demo accounts and scoped AI Agent session keys.
 * Uses real Stellar SDK Ed25519 signatures over SHA-256 preimage digests.
 */
export class SessionKeySigner implements AppSigner {
  readonly kind = "session" as const;
  private readonly keypair: Keypair;

  constructor(secretKey?: string) {
    this.keypair = secretKey ? Keypair.fromSecret(secretKey) : Keypair.random();
  }

  getSecretKey(): string {
    return this.keypair.secret();
  }

  async getAddress(): Promise<string> {
    return this.keypair.publicKey();
  }

  async signAuthEntryPayload(payloadBytes: Uint8Array): Promise<AuthEntrySignatureResult> {
    const digest = hash(Buffer.from(payloadBytes));
    const sig = this.keypair.sign(digest);
    return {
      address: this.keypair.publicKey(),
      signatureBase64: bytesToBase64(sig),
      authEntryHashHex: bytesToHex(digest),
    };
  }

  async signTransactionXdr(txXdr: string, networkPassphrase: string): Promise<string> {
    const tx = TransactionBuilder.fromXDR(txXdr, networkPassphrase);
    tx.sign(this.keypair);
    return tx.toXDR();
  }
}

export function verifyEd25519AuthEntrySignature(
  address: string,
  payloadBytes: Uint8Array,
  signatureBase64: string,
): boolean {
  try {
    const keypair = Keypair.fromPublicKey(address);
    const digest = hash(Buffer.from(payloadBytes));
    const signature = Buffer.from(signatureBase64, "base64");
    return keypair.verify(digest, signature);
  } catch {
    return false;
  }
}
