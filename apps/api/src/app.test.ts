import { type PaymentRequiredChallenge, X402_HEADERS } from "@ink402/shared";
import { SessionKeySigner } from "@ink402/signers";
import { describe, expect, it } from "vitest";
import { createApp } from "./app.js";
import { buildAuthChallengeMessage, decodeHeaderJson, encodeHeaderJson } from "./x402.js";

describe("ink402 x402 API flow", () => {
  it("completes 402 challenge -> signed unlock -> entitlement reuse -> replay block -> autograph verify", async () => {
    const app = createApp({ mode: "simulated" });

    // 1. Provision an ephemeral Testnet demo wallet (5.00 USDC)
    const demoRes = await app.request("/api/demo/account", { method: "POST" });
    expect(demoRes.status).toBe(201);
    const demo = (await demoRes.json()) as {
      address: string;
      secretKey: string;
      balanceUsdc: string;
    };
    expect(demo.balanceUsdc).toBe("5.00");

    // 2. Request paywalled Banana Cake Recipe without payment -> 402
    const unpaidRes = await app.request("/api/items/banana-cake");
    expect(unpaidRes.status).toBe(402);
    const challengeHeader = unpaidRes.headers.get(X402_HEADERS.paymentRequired);
    expect(challengeHeader).toBeTruthy();

    const challenge = decodeHeaderJson(challengeHeader ?? "") as PaymentRequiredChallenge;
    const req = challenge.accepts[0];
    if (!req) throw new Error("Expected at least one payment requirement");
    expect(req.amountUsdc).toBe("0.10");

    // 3. Sign the x402 challenge with SessionKeySigner
    const signer = new SessionKeySigner(demo.secretKey);
    const nonce = "nonce-banana-cake-001";
    const expirationLedger = 1234567;
    const msg = buildAuthChallengeMessage({
      network: req.network,
      asset: req.asset,
      payTo: req.payTo,
      amount: req.amount,
      itemSlug: "banana-cake",
      payer: demo.address,
      nonce,
      expirationLedger,
    });
    const signed = await signer.signAuthEntryPayload(msg);
    const paymentHeader = encodeHeaderJson({
      x402Version: 2,
      scheme: "exact",
      network: req.network,
      payer: demo.address,
      nonce,
      expirationLedger,
      signature: signed.signatureBase64,
      authEntryHash: signed.authEntryHashHex,
      mode: "testnet_simulated",
    });

    // 4. Retry with PAYMENT-SIGNATURE -> 200 OK + Autograph + Entitlement
    const paidRes = await app.request("/api/items/banana-cake", {
      headers: { [X402_HEADERS.paymentSignature]: paymentHeader },
    });
    expect(paidRes.status).toBe(200);
    const entitlementToken = paidRes.headers.get(X402_HEADERS.entitlementToken);
    expect(entitlementToken).toBeTruthy();

    const unlocked = (await paidRes.json()) as {
      content: string;
      autograph: { autographId: string; txHash: string };
    };
    expect(unlocked.content).toContain("Brown-Butter Banana Cake");
    expect(unlocked.autograph.autographId).toHaveLength(16);

    // 5. Verify balance was deducted (5.00 - 0.10 = 4.90)
    const walletRes = await app.request(`/api/demo/account/${demo.address}`);
    const walletJson = (await walletRes.json()) as { balanceUsdc: string };
    expect(walletJson.balanceUsdc).toBe("4.90");

    // 6. Re-access with X-Entitlement-Token -> 200 OK without paying twice
    const reuseRes = await app.request("/api/items/banana-cake", {
      headers: { [X402_HEADERS.entitlementToken]: entitlementToken ?? "" },
    });
    expect(reuseRes.status).toBe(200);
    const reused = (await reuseRes.json()) as { reusedEntitlement: boolean };
    expect(reused.reusedEntitlement).toBe(true);

    // 7. Replaying the same payment nonce must be blocked with 409 Conflict
    const replayRes = await app.request("/api/items/banana-cake", {
      headers: { [X402_HEADERS.paymentSignature]: paymentHeader },
    });
    expect(replayRes.status).toBe(409);

    // 8. Public Autograph verification endpoint resolves to buyer & txHash
    const verifyRes = await app.request(`/api/autographs/${unlocked.autograph.autographId}`);
    expect(verifyRes.status).toBe(200);
    const verified = (await verifyRes.json()) as {
      verified: boolean;
      autograph: { buyerAddress: string; txHash: string };
    };
    expect(verified.verified).toBe(true);
    expect(verified.autograph.buyerAddress).toBe(demo.address);
  });

  it("allows creators to publish a new paywalled item with Dutch auction pricing", async () => {
    const app = createApp({ mode: "simulated" });
    const form = new FormData();
    form.append("title", "Secret Sourdough Crumb Formula");
    form.append("creatorName", "Baker Alex");
    form.append("summary", "High-hydration country loaf guide.");
    form.append("kind", "recipe");
    form.append("accessMode", "unlock_once");
    form.append("pricingType", "dutch");
    form.append("priceUsdc", "2.00");
    form.append("floorPriceUsdc", "0.50");
    form.append("dropPerHourUsdc", "0.25");
    form.append("contentText", "# Sourdough\n80% hydration, 18h cold proof.");

    const createRes = await app.request("/api/items", {
      method: "POST",
      body: form,
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as {
      item: { slug: string; currentPriceUsdc: string };
    };
    expect(created.item.currentPriceUsdc).toBe("2.00");

    // Newly published item immediately responds with 402 Payment Required
    const paywallRes = await app.request(`/api/items/${created.item.slug}`);
    expect(paywallRes.status).toBe(402);
  });
});
