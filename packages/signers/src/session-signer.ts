import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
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

function base64ToBytes(encoded: string): Uint8Array {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(encoded, "base64"));
  }
  const binary = atob(encoded);
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", copy);
  return new Uint8Array(digest);
}

/**
 * Ed25519 signer for ephemeral Testnet demo accounts and scoped AI Agent session keys.
 * Uses pure Web Crypto SHA-256 + Stellar SDK Ed25519 so it works identically in Node and browsers.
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
    const digest = await sha256(payloadBytes);
    // Stellar SDK accepts Uint8Array at runtime in both Node and browsers
    const sig = this.keypair.sign(digest as unknown as Buffer);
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

export async function verifyEd25519AuthEntrySignature(
  address: string,
  payloadBytes: Uint8Array,
  signatureBase64: string,
): Promise<boolean> {
  try {
    const keypair = Keypair.fromPublicKey(address);
    const digest = await sha256(payloadBytes);
    const signature = base64ToBytes(signatureBase64);
    return keypair.verify(digest as unknown as Buffer, signature as unknown as Buffer);
  } catch {
    return false;
  }
}
