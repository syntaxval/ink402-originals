export type SignerKind = "session" | "passkey" | "ledger" | "freighter";

export interface AuthEntrySignatureResult {
  address: string;
  signatureBase64: string;
  authEntryHashHex: string;
}

/**
 * Unified signing interface across all ink402 buyer/creator modes:
 * - SessionKeySigner (ephemeral Testnet demo & AI agent session keys)
 * - PasskeySigner (OpenZeppelin Soroban Smart Accounts — Milestone 2)
 * - LedgerDmkSigner (custom Ledger DMK + WebHID APDU wrapper — Milestone 2)
 * - FreighterSigner (optional BYO Stellar browser wallet)
 */
export interface AppSigner {
  readonly kind: SignerKind;
  getAddress(): Promise<string>;
  signAuthEntryPayload(payloadBytes: Uint8Array): Promise<AuthEntrySignatureResult>;
  signTransactionXdr(txXdr: string, networkPassphrase: string): Promise<string>;
  disconnect?(): Promise<void>;
}
