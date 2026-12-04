import { usdcToAtomicUnits } from "@ink402/shared";
import {
  Asset,
  Horizon,
  Keypair,
  Memo,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk";

const HORIZON_TESTNET_URL =
  process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";

export interface LiveDemoAccount {
  address: string;
  secretKey: string;
  balanceUsdc: string;
  creationTxHash: string;
  assetCode: string;
  assetIssuer: string;
}

export interface LiveSettlementResult {
  txHash: string;
  ledger: number;
  settlementMs: number;
  payer: string;
  payTo: string;
  amountUsdc: string;
}

interface InitializedRelayer {
  relayerKeypair: Keypair;
  testUsdc: Asset;
  creatorAddresses: Record<string, string>;
}

/**
 * Self-contained Stellar Testnet Relayer & Facilitator:
 * - Funds a Testnet Relayer/USDC-Issuer via Friendbot on first use.
 * - Creates 0-XLM Sponsored-Reserve accounts for creators & demo visitors in 1 atomic tx.
 * - Wraps buyer-signed 0-fee payment transactions in real Stellar FeeBumpTransactions (gasless UX).
 */
export class StellarTestnetRelayer {
  private readonly horizon: Horizon.Server;
  private initPromise: Promise<InitializedRelayer> | null = null;

  constructor(horizonUrl: string = HORIZON_TESTNET_URL) {
    this.horizon = new Horizon.Server(horizonUrl);
  }

  async ensureInitialized(creatorSlugs: string[]): Promise<InitializedRelayer> {
    if (!this.initPromise) {
      this.initPromise = this.initialize(creatorSlugs).catch((err) => {
        this.initPromise = null;
        throw err;
      });
    }
    return this.initPromise;
  }

  private async initialize(creatorSlugs: string[]): Promise<InitializedRelayer> {
    const relayerKeypair = process.env.STELLAR_RELAYER_SECRET
      ? Keypair.fromSecret(process.env.STELLAR_RELAYER_SECRET)
      : Keypair.random();

    const relayerPub = relayerKeypair.publicKey();
    console.log(`[ink402-testnet] Funding Testnet Relayer/Issuer ${relayerPub} via Friendbot...`);

    // Check if already funded (e.g. when STELLAR_RELAYER_SECRET is reused across restarts)
    let relayerAccount: Horizon.AccountResponse;
    try {
      relayerAccount = await this.horizon.loadAccount(relayerPub);
    } catch {
      const fbRes = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(relayerPub)}`);
      if (!fbRes.ok) {
        const body = await fbRes.text();
        throw new Error(`Friendbot failed (${fbRes.status}): ${body}`);
      }
      relayerAccount = await this.horizon.loadAccount(relayerPub);
    }

    const testUsdc = new Asset("USDC", relayerPub);

    // Create 0-XLM sponsored creator payout accounts with USDC trustlines in ONE atomic tx
    const creatorKeypairs = creatorSlugs.map((slug) => ({
      slug,
      keypair: Keypair.random(),
    }));

    const txBuilder = new TransactionBuilder(relayerAccount, {
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    });

    for (const { keypair } of creatorKeypairs) {
      const pub = keypair.publicKey();
      txBuilder
        .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: pub }))
        .addOperation(Operation.createAccount({ destination: pub, startingBalance: "0" }))
        .addOperation(Operation.changeTrust({ source: pub, asset: testUsdc }))
        .addOperation(Operation.endSponsoringFutureReserves({ source: pub }));
    }

    const setupTx = txBuilder.setTimeout(60).build();
    setupTx.sign(relayerKeypair, ...creatorKeypairs.map((c) => c.keypair));

    console.log(
      `[ink402-testnet] Creating ${creatorKeypairs.length} sponsored creator accounts on Testnet...`,
    );
    const setupResult = await this.horizon.submitTransaction(setupTx);
    console.log(`[ink402-testnet] Creator accounts ready! tx=${setupResult.hash}`);

    const creatorAddresses: Record<string, string> = {};
    for (const { slug, keypair } of creatorKeypairs) {
      creatorAddresses[slug] = keypair.publicKey();
    }

    return { relayerKeypair, testUsdc, creatorAddresses };
  }

  /**
   * Provisions a real Stellar Testnet buyer account with 0 XLM (sponsored reserves!)
   * and 5.00 real on-chain Testnet USDC in a single ~5-second atomic transaction.
   */
  async provisionDemoBuyer(creatorSlugs: string[], initialUsdc = "5.00"): Promise<LiveDemoAccount> {
    const { relayerKeypair, testUsdc } = await this.ensureInitialized(creatorSlugs);
    const buyerKeypair = Keypair.random();
    const buyerPub = buyerKeypair.publicKey();

    const relayerAccount = await this.horizon.loadAccount(relayerKeypair.publicKey());

    const tx = new TransactionBuilder(relayerAccount, {
      fee: "100000",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: buyerPub }))
      .addOperation(Operation.createAccount({ destination: buyerPub, startingBalance: "0" }))
      .addOperation(Operation.changeTrust({ source: buyerPub, asset: testUsdc }))
      .addOperation(
        Operation.payment({
          destination: buyerPub,
          asset: testUsdc,
          amount: initialUsdc,
        }),
      )
      .addOperation(Operation.endSponsoringFutureReserves({ source: buyerPub }))
      .addMemo(Memo.text("ink402 demo wallet"))
      .setTimeout(60)
      .build();

    tx.sign(relayerKeypair, buyerKeypair);
    const result = await this.horizon.submitTransaction(tx);

    return {
      address: buyerPub,
      secretKey: buyerKeypair.secret(),
      balanceUsdc: initialUsdc,
      creationTxHash: result.hash,
      assetCode: testUsdc.getCode(),
      assetIssuer: relayerKeypair.publicKey(),
    };
  }

  async getUsdcBalance(address: string, creatorSlugs: string[]): Promise<string> {
    const { testUsdc } = await this.ensureInitialized(creatorSlugs);
    const account = await this.horizon.loadAccount(address);
    const line = account.balances.find(
      (b) =>
        b.asset_type !== "native" &&
        b.asset_type !== "liquidity_pool_shares" &&
        b.asset_code === testUsdc.getCode() &&
        b.asset_issuer === testUsdc.getIssuer(),
    );
    if (!line || !("balance" in line)) return "0.00";
    const num = Number(line.balance);
    return Number.isFinite(num) ? num.toFixed(2) : "0.00";
  }

  /**
   * Builds an unsigned 0-fee inner Stellar payment transaction for the buyer to sign.
   * The buyer pays 0 XLM — the Relayer wraps this in a FeeBumpTransaction at settlement.
   */
  async buildGaslessPaymentTxXdr(params: {
    buyerAddress: string;
    creatorSlug: string;
    amountUsdc: string;
    creatorSlugs: string[];
  }): Promise<{
    innerTxXdr: string;
    networkPassphrase: string;
    payTo: string;
    assetCode: string;
    assetIssuer: string;
  }> {
    const { relayerKeypair, testUsdc, creatorAddresses } = await this.ensureInitialized(
      params.creatorSlugs,
    );
    const payTo = creatorAddresses[params.creatorSlug];
    if (!payTo) {
      throw new Error(`No Testnet creator address registered for ${params.creatorSlug}`);
    }

    const buyerAccount = await this.horizon.loadAccount(params.buyerAddress);
    const memoText = `ink402:${params.creatorSlug}`.slice(0, 28);

    const innerTx = new TransactionBuilder(buyerAccount, {
      fee: "0",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.payment({
          destination: payTo,
          asset: testUsdc,
          amount: params.amountUsdc,
        }),
      )
      .addMemo(Memo.text(memoText))
      .setTimeout(90)
      .build();

    return {
      innerTxXdr: innerTx.toXDR(),
      networkPassphrase: Networks.TESTNET,
      payTo,
      assetCode: testUsdc.getCode(),
      assetIssuer: relayerKeypair.publicKey(),
    };
  }

  /**
   * Verifies the buyer-signed inner transaction, wraps it in a gas-sponsored
   * Stellar FeeBumpTransaction, and submits it to Stellar Testnet (~5s finality).
   */
  async settleGaslessPaymentXdr(params: {
    signedInnerTxXdr: string;
    creatorSlug: string;
    expectedAmountUsdc: string;
    creatorSlugs: string[];
  }): Promise<LiveSettlementResult> {
    const startedAt = Date.now();
    const { relayerKeypair, testUsdc, creatorAddresses } = await this.ensureInitialized(
      params.creatorSlugs,
    );
    const expectedPayTo = creatorAddresses[params.creatorSlug];
    if (!expectedPayTo) {
      throw new Error(`Unknown creator slug: ${params.creatorSlug}`);
    }

    const parsed = TransactionBuilder.fromXDR(params.signedInnerTxXdr, Networks.TESTNET);
    if (!(parsed instanceof Transaction)) {
      throw new Error("Expected a standard inner Stellar Transaction XDR");
    }

    if (parsed.operations.length !== 1) {
      throw new Error("Payment transaction must contain exactly 1 operation");
    }

    const op = parsed.operations[0];
    if (op?.type !== "payment") {
      throw new Error("Transaction operation must be a payment");
    }

    if (op.destination !== expectedPayTo) {
      throw new Error("Payment destination does not match creator payTo address");
    }

    if (
      op.asset.getCode() !== testUsdc.getCode() ||
      op.asset.getIssuer() !== testUsdc.getIssuer()
    ) {
      throw new Error("Payment asset does not match Testnet USDC");
    }

    if (
      BigInt(usdcToAtomicUnits(op.amount)) !== BigInt(usdcToAtomicUnits(params.expectedAmountUsdc))
    ) {
      throw new Error("Payment amount does not match required 402 price");
    }

    const buyerKeypair = Keypair.fromPublicKey(parsed.source);
    const txHashBytes = parsed.hash();
    const hasValidBuyerSig = parsed.signatures.some((sig) =>
      buyerKeypair.verify(txHashBytes, sig.signature),
    );
    if (!hasValidBuyerSig) {
      throw new Error("Invalid or missing buyer Ed25519 signature on inner transaction");
    }

    // Wrap in a real gas-sponsored FeeBumpTransaction paid by the Relayer
    const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
      relayerKeypair,
      "200000",
      parsed,
      Networks.TESTNET,
    );
    feeBumpTx.sign(relayerKeypair);

    const submitted = await this.horizon.submitTransaction(feeBumpTx);

    return {
      txHash: submitted.hash,
      ledger: submitted.ledger,
      settlementMs: Date.now() - startedAt,
      payer: parsed.source,
      payTo: expectedPayTo,
      amountUsdc: params.expectedAmountUsdc,
    };
  }
}
