import { describe, expect, it } from "vitest";
import { SessionKeySigner, verifyEd25519AuthEntrySignature } from "./session-signer.js";

describe("SessionKeySigner", () => {
  it("generates a valid Stellar G-address and produces verifiable Ed25519 auth signatures", async () => {
    const signer = new SessionKeySigner();
    const address = await signer.getAddress();
    expect(address).toMatch(/^G[A-Z2-7]{55}$/);

    const payload = new TextEncoder().encode("ink402:banana-cake:5000000:nonce-1");
    const result = await signer.signAuthEntryPayload(payload);

    expect(result.address).toBe(address);
    expect(result.authEntryHashHex).toHaveLength(64);
    expect(await verifyEd25519AuthEntrySignature(address, payload, result.signatureBase64)).toBe(
      true,
    );

    // Tampered payload must fail verification
    const tampered = new TextEncoder().encode("ink402:banana-cake:1000000:nonce-1");
    expect(await verifyEd25519AuthEntrySignature(address, tampered, result.signatureBase64)).toBe(
      false,
    );
  });
});
