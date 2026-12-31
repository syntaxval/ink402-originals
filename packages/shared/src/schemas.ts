import { z } from "zod";
import { STELLAR_TOKEN_DECIMALS } from "./constants.js";

export const MediaKindSchema = z.enum(["recipe", "photo", "dataset", "audio", "video", "essay"]);
export type MediaKind = z.infer<typeof MediaKindSchema>;

export const AccessModeSchema = z.enum(["unlock_once", "pay_per_call"]);
export type AccessMode = z.infer<typeof AccessModeSchema>;

export const PricingRuleSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("fixed"),
    priceUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/, "Invalid USDC amount"),
  }),
  z.object({
    type: z.literal("dutch"),
    startPriceUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/),
    floorPriceUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/),
    dropPerHourUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/),
    intervalSeconds: z.number().int().positive().optional(),
    /** The price goes back to the start this often. */
    repeatsEverySeconds: z.number().int().positive().optional(),
    startedAtIso: z.string().datetime(),
  }),
  z.object({
    type: z.literal("pwyw"),
    minPriceUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/, "Invalid minimum USDC amount"),
    suggestedPriceUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/, "Invalid suggested USDC amount"),
  }),
  z.object({
    type: z.literal("english_auction"),
    reservePriceUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/, "Invalid reserve USDC amount"),
    minIncrementUsdc: z.string().regex(/^\d+(\.\d{1,7})?$/, "Invalid increment USDC amount"),
    endsAtIso: z.string().datetime(),
    auctionContractId: z.string().optional(),
  }),
]);
export type PricingRule = z.infer<typeof PricingRuleSchema>;

export const CatalogItemPreviewSchema = z.object({
  id: z.string().min(1),
  slug: z.string().min(1),
  title: z.string().min(1),
  creatorName: z.string().min(1),
  creatorAddress: z.string().min(1),
  creatorHandle: z.string().optional(),
  creatorAttestationStatus: z.enum(["unverified", "attested", "anchored"]).optional(),
  creatorAnchorExplorerUrl: z.string().url().optional(),
  kind: MediaKindSchema,
  accessMode: AccessModeSchema,
  pricing: PricingRuleSchema,
  currentPriceUsdc: z.string(),
  summary: z.string(),
  previewPayload: z.record(z.string(), z.unknown()),
  autographTier: z.enum(["metadata", "perceptual"]),
  unlocked: z.boolean().default(false),
});
export type CatalogItemPreview = z.infer<typeof CatalogItemPreviewSchema>;

export const PaymentRequirementSchema = z.object({
  scheme: z.literal("exact"),
  network: z.enum(["stellar:testnet", "stellar:pubnet"]),
  asset: z.string().min(1),
  amount: z.string().regex(/^\d+$/, "Atomic token units must be an integer string"),
  amountUsdc: z.string(),
  payTo: z.string().min(1),
  maxTimeoutSeconds: z.number().int().positive(),
  extra: z.object({
    areFeesSponsored: z.boolean(),
    itemId: z.string(),
    accessMode: AccessModeSchema,
    mode: z.enum(["testnet_live", "testnet_simulated"]).optional(),
    unsignedTransactionXdr: z.string().optional(),
    networkPassphrase: z.string().optional(),
    splitterContractId: z.string().optional(),
    treasuryAddress: z.string().optional(),
    feeBps: z.number().int().nonnegative().optional(),
    creatorAmountUsdc: z.string().optional(),
    feeAmountUsdc: z.string().optional(),
    tipUsdc: z.string().optional(),
    authScheme: z.enum(["feebump_tx", "soroban_passkey_auth"]).optional(),
    authEntryXdr: z.string().optional(),
    authEntryHashHex: z.string().optional(),
    signatureExpirationLedger: z.number().int().positive().optional(),
    rpId: z.string().optional(),
    budgetVaultContractId: z.string().optional(),
    escalationReason: z.string().optional(),
  }),
});
export type PaymentRequirement = z.infer<typeof PaymentRequirementSchema>;

export const PaymentRequiredChallengeSchema = z.object({
  x402Version: z.literal(2),
  resource: z.object({
    url: z.string(),
    description: z.string(),
    mimeType: z.string(),
  }),
  accepts: z.array(PaymentRequirementSchema).min(1),
});
export type PaymentRequiredChallenge = z.infer<typeof PaymentRequiredChallengeSchema>;

export const PaymentSignaturePayloadSchema = z.object({
  x402Version: z.literal(2),
  scheme: z.literal("exact"),
  network: z.enum(["stellar:testnet", "stellar:pubnet"]),
  payer: z.string().min(1),
  nonce: z.string().min(1),
  expirationLedger: z.number().int().positive(),
  signature: z.string().optional(),
  authEntryHash: z.string().optional(),
  signedTransactionXdr: z.string().optional(),
  authEntryXdr: z.string().optional(),
  webauthn: z
    .object({
      credentialId: z.string().min(1).optional(),
      signatureBase64: z.string().min(1),
      authenticatorDataBase64: z.string().min(1),
      clientDataJsonBase64: z.string().min(1),
    })
    .optional(),
  mode: z.enum(["testnet_live", "testnet_simulated"]),
});
export type PaymentSignaturePayload = z.infer<typeof PaymentSignaturePayloadSchema>;

export const PaymentReceiptSchema = z.object({
  success: z.boolean(),
  network: z.enum(["stellar:testnet", "stellar:pubnet"]),
  txHash: z.string().min(1),
  explorerUrl: z.string().url(),
  payer: z.string().min(1),
  payTo: z.string().min(1),
  amountUsdc: z.string(),
  settledAtIso: z.string().datetime(),
  settlementMs: z.number().int().nonnegative(),
  mode: z.enum(["testnet_live", "testnet_simulated"]),
  split: z
    .object({
      splitterContractId: z.string().min(1),
      splitterExplorerUrl: z.string().url(),
      treasuryAddress: z.string().min(1),
      feeBps: z.number().int().nonnegative(),
      creatorAmountUsdc: z.string(),
      feeAmountUsdc: z.string(),
      tipUsdc: z.string(),
    })
    .optional(),
  autograph: z.object({
    autographId: z.string().min(1),
    originalSha256: z.string().min(1),
    autographedSha256: z.string().min(1),
    tier: z.enum(["metadata", "perceptual"]),
  }),
});
export type PaymentReceipt = z.infer<typeof PaymentReceiptSchema>;

export const DemoAccountResponseSchema = z.object({
  address: z.string().min(1),
  secretKey: z.string().min(1),
  balanceUsdc: z.string(),
  network: z.literal("stellar:testnet"),
  fundedBy: z.enum(["friendbot_plus_treasury", "demo_sandbox"]),
  creationTxHash: z.string().optional(),
  creationExplorerUrl: z.string().url().optional(),
});
export type DemoAccountResponse = z.infer<typeof DemoAccountResponseSchema>;

/**
 * Convert a decimal USDC string (e.g. "0.50") to 7-decimal Stellar atomic units ("5000000").
 */
export function usdcToAtomicUnits(amountUsdc: string): string {
  const [whole = "0", frac = ""] = amountUsdc.trim().split(".");
  const paddedFrac = frac.padEnd(STELLAR_TOKEN_DECIMALS, "0").slice(0, STELLAR_TOKEN_DECIMALS);
  const raw = BigInt(whole) * 10n ** BigInt(STELLAR_TOKEN_DECIMALS) + BigInt(paddedFrac);
  return raw.toString();
}

/**
 * Convert 7-decimal Stellar atomic units back to a trimmed USDC string (minimum 2 decimal places).
 */
export function atomicUnitsToUsdc(units: bigint | string): string {
  const value = typeof units === "string" ? BigInt(units) : units;
  const scale = 10n ** BigInt(STELLAR_TOKEN_DECIMALS);
  const whole = value / scale;
  const frac = (value % scale).toString().padStart(STELLAR_TOKEN_DECIMALS, "0");
  const trimmed = frac.replace(/0+$/, "");
  const displayFrac = trimmed.length < 2 ? frac.slice(0, 2) : trimmed;
  return `${whole.toString()}.${displayFrac}`;
}

/**
 * Compute current USDC price for either fixed or Dutch-auction pricing rules.
 */
export function calculateCurrentPriceUsdc(rule: PricingRule, now: Date = new Date()): string {
  if (rule.type === "fixed") {
    return atomicUnitsToUsdc(usdcToAtomicUnits(rule.priceUsdc));
  }
  if (rule.type === "pwyw") {
    return atomicUnitsToUsdc(usdcToAtomicUnits(rule.minPriceUsdc));
  }
  if (rule.type === "english_auction") {
    return atomicUnitsToUsdc(usdcToAtomicUnits(rule.reservePriceUsdc));
  }

  const startUnits = BigInt(usdcToAtomicUnits(rule.startPriceUsdc));
  const floorUnits = BigInt(usdcToAtomicUnits(rule.floorPriceUsdc));
  const dropPerIntervalUnits = BigInt(usdcToAtomicUnits(rule.dropPerHourUsdc));
  const intervalMs = (rule.intervalSeconds ?? 3600) * 1000;

  const sinceStartMs = Math.max(0, now.getTime() - new Date(rule.startedAtIso).getTime());
  const elapsedMs = rule.repeatsEverySeconds
    ? sinceStartMs % (rule.repeatsEverySeconds * 1000)
    : sinceStartMs;
  const elapsedSteps = BigInt(Math.floor(elapsedMs / intervalMs));
  const totalDrop = elapsedSteps * dropPerIntervalUnits;
  const current = startUnits > totalDrop ? startUnits - totalDrop : 0n;
  const clamped = current < floorUnits ? floorUnits : current;

  return atomicUnitsToUsdc(clamped);
}

const QUOTE_LASTS_MS = 120_000;
const QUOTE_STEP_MS = 5_000;

/**
 * Every price of the last two minutes, the current one first. Approving a payment takes a while, and
 * a price that was quoted has to be good even if it changed in the meantime.
 */
export function recentPricesUsdc(rule: PricingRule, now: Date = new Date()): string[] {
  const prices = new Set<string>();
  for (let ago = 0; ago <= QUOTE_LASTS_MS; ago += QUOTE_STEP_MS) {
    prices.add(calculateCurrentPriceUsdc(rule, new Date(now.getTime() - ago)));
  }
  return [...prices];
}
