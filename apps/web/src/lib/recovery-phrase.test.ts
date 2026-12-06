import { describe, expect, it } from "vitest";
import {
  deriveKeypairFromRecoveryPhrase,
  generateRecoveryPhrase,
  isValidRecoveryPhrase,
  resolveRecoveryInput,
} from "./recovery-phrase.js";

describe("BIP-39 / SEP-0005 Recovery Phrase", () => {
  it("matches the official SEP-0005 test vector 1 (m/44'/148'/0')", async () => {
    const mnemonic = "illness spike retreat truth genius clock brain pass fit cave bargain toe";
    const derived = await deriveKeypairFromRecoveryPhrase(mnemonic, 0);
    expect(derived.publicKey).toBe("GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ6");
    expect(derived.secretKey).toBe("SBGWSG6BTNCKCOB3DIFBGCVMUPQFYPA2G4O34RMTB343OYPXU5DJDVMN");
  });

  it("generates a valid 12-word phrase and resolves both phrase and raw secret key", async () => {
    const phrase = generateRecoveryPhrase();
    expect(phrase.split(" ")).toHaveLength(12);
    expect(isValidRecoveryPhrase(phrase)).toBe(true);

    const fromPhrase = await resolveRecoveryInput(`  ${phrase.toUpperCase()}  `);
    expect(fromPhrase?.kind).toBe("phrase");
    expect(fromPhrase?.secretKey.startsWith("S")).toBe(true);

    const fromSecret = await resolveRecoveryInput(fromPhrase?.secretKey ?? "");
    expect(fromSecret?.kind).toBe("secret_key");
    expect(fromSecret?.publicKey).toBe(fromPhrase?.publicKey);
  });

  it("rejects invalid phrases and keys", async () => {
    expect(isValidRecoveryPhrase("not a real recovery phrase at all")).toBe(false);
    expect(await resolveRecoveryInput("invalid input")).toBeNull();
  });
});
