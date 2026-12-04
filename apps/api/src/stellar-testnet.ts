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
import type { Ink402Store } from "./store.js";

const HORIZON_TESTNET_URL =
  process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const STUDIO_CREATOR_ROLE = "creator:studio";
const DEMO_BUYER_ROLE = "demo_buyer";

export interface LiveDemoAccount {
  address: string;
  secretKey: string;
  balanceUsdc: string;
  creationTxHash: string;
  assetCode: string;
  assetIssuer: string;
  reused: boolean;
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
  studioCreatorAddress: string;
}

/**
 * Self-contained Stellar Testnet Relayer & Facilitator backed by Ink402Store (PostgreSQL):
 * - Persists Relayer/USDC-Issuer, Creator payout accounts, and a 500 USDC Demo Buyer wallet
 *   so Friendbot only runs ONCE (0-second restarts and zero Testnet account pollution!).
 * - Wraps buyer-signed 0-fee payment transactions in real Stellar FeeBumpTransactions.
 */
export class StellarTestnetRelayer {
  private readonly horizon: Horizon.Server;
  private readonly store: Ink402Store;
  private initPromise: Promise<InitializedRelayer> | null = null;

  constructor(store: Ink402Store, horizonUrl: string = HORIZON_TESTNET_URL) {
    this.store = store;
    this.horizon = new Horizon.Server(horizonUrl);
  }

  private async accountExistsOnChain(publicKey: string): Promise<boolean> {
    try {
      await this.horizon.loadAccount(publicKey);
      return true;
    } catch {
      return false;
    }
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
    // 1. Load persisted Relayer from Postgres (or env), or mint & fund once via Friendbot
    let relayerKeypair: Keypair;
    const savedRelayer = await this.store.getSystemAccount("relayer");
    if (savedRelayer && (await this.accountExistsOnChain(savedRelayer.publicKey))) {
      relayerKeypair = Keypair.fromSecret(savedRelayer.secretKey);
      console.log(`[ink402-testnet] Reusing persisted Relayer ${relayerKeypair.publicKey()}`);
    } else {
      relayerKeypair = process.env.STELLAR_RELAYER_SECRET
        ? Keypair.fromSecret(process.env.STELLAR_RELAYER_SECRET)
        : Keypair.random();
      const relayerPub = relayerKeypair.publicKey();

      if (!(await this.accountExistsOnChain(relayerPub))) {
        console.log(`[ink402-testnet] Funding Testnet Relayer ${relayerPub} via Friendbot...`);
        const fbRes = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(relayerPub)}`);
        if (!fbRes.ok) {
          throw new Error(`Friendbot failed (${fbRes.status}): ${await fbRes.text()}`);
        }
      }

      await this.store.saveSystemAccount({
        role: "relayer",
        publicKey: relayerPub,
        secretKey: relayerKeypair.secret(),
        creationTxHash: null,
      });
    }

    const relayerPub = relayerKeypair.publicKey();
    const testUsdc = new Asset("USDC", relayerPub);

    // 2. Load or create persisted creator accounts (3 demo creators + 1 shared studio creator)
    const rolesToEnsure = [...creatorSlugs.map((s) => `creator:${s}`), STUDIO_CREATOR_ROLE];
    const creatorAddresses: Record<string, string> = {};
    const missingRoles: Array<{ role: string; keypair: Keypair }> = [];

    for (const role of rolesToEnsure) {
      const saved = await this.store.getSystemAccount(role);
      if (saved && (await this.accountExistsOnChain(saved.publicKey))) {
        creatorAddresses[role] = saved.publicKey;
      } else {
        missingRoles.push({ role, keypair: Keypair.random() });
      }
    }

    if (missingRoles.length > 0) {
      const relayerAccount = await this.horizon.loadAccount(relayerPub);
      const txBuilder = new TransactionBuilder(relayerAccount, {
        fee: "100000",
        networkPassphrase: Networks.TESTNET,
      });

      for (const { keypair } of missingRoles) {
        const pub = keypair.publicKey();
        txBuilder
          .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: pub }))
          .addOperation(Operation.createAccount({ destination: pub, startingBalance: "0" }))
          .addOperation(Operation.changeTrust({ source: pub, asset: testUsdc }))
          .addOperation(Operation.endSponsoringFutureReserves({ source: pub }));
      }

      const setupTx = txBuilder.setTimeout(60).build();
      setupTx.sign(relayerKeypair, ...missingRoles.map((m) => m.keypair));

      console.log(
        `[ink402-testnet] Creating ${missingRoles.length} sponsored creator accounts (one-time)...`,
      );
      const setupResult = await this.horizon.submitTransaction(setupTx);

      for (const { role, keypair } of missingRoles) {
        creatorAddresses[role] = keypair.publicKey();
        await this.store.saveSystemAccount({
          role,
          publicKey: keypair.publicKey(),
          secretKey: keypair.secret(),
          creationTxHash: setupResult.hash,
        });
      }
    }

    const bySlug: Record<string, string> = {};
    for (const slug of creatorSlugs) {
      const addr = creatorAddresses[`creator:${slug}`];
      if (addr) bySlug[slug] = addr;
    }

    const studioCreatorAddress = creatorAddresses[STUDIO_CREATOR_ROLE] ?? relayerPub;
    return { relayerKeypair, testUsdc, creatorAddresses: bySlug, studioCreatorAddress };
  }

  /**
   * Returns the persisted 500.00 USDC Testnet Demo Buyer wallet (instant!),
   * or creates a brand-new 0-XLM Sponsored-Reserve account once if none exists (or fresh=true).
   */
  async getOrCreateDemoBuyer(
    creatorSlugs: string[],
    options: { fresh?: boolean; initialUsdc?: string } = {},
  ): Promise<LiveDemoAccount> {
    const initialUsdc = options.initialUsdc ?? "500.00";
    const { relayerKeypair, testUsdc } = await this.ensureInitialized(creatorSlugs);

    if (!options.fresh) {
      const saved = await this.store.getSystemAccount(DEMO_BUYER_ROLE);
      if (saved && (await this.accountExistsOnChain(saved.publicKey))) {
        const balanceUsdc = await this.getUsdcBalance(saved.publicKey, creatorSlugs);
        return {
          address: saved.publicKey,
          secretKey: saved.secretKey,
          balanceUsdc,
          creationTxHash: saved.creationTxHash ?? "",
          assetCode: testUsdc.getCode(),
          assetIssuer: relayerKeypair.publicKey(),
          reused: true,
        };
      }
    }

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

    await this.store.saveSystemAccount({
      role: DEMO_BUYER_ROLE,
      publicKey: buyerPub,
      secretKey: buyerKeypair.secret(),
      creationTxHash: result.hash,
    });

    return {
      address: buyerPub,
      secretKey: buyerKeypair.secret(),
      balanceUsdc: initialUsdc,
      creationTxHash: result.hash,
      assetCode: testUsdc.getCode(),
      assetIssuer: relayerKeypair.publicKey(),
      reused: false,
    };
  }

  async getStudioCreatorAddress(creatorSlugs: string[]): Promise<string> {
    const { studioCreatorAddress } = await this.ensureInitialized(creatorSlugs);
    return studioCreatorAddress;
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

  async resolvePayTo(creatorSlug: string, creatorSlugs: string[]): Promise<string> {
    const { creatorAddresses, studioCreatorAddress } = await this.ensureInitialized(creatorSlugs);
    return creatorAddresses[creatorSlug] ?? studioCreatorAddress;
  }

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
    const { relayerKeypair, testUsdc } = await this.ensureInitialized(params.creatorSlugs);
    const payTo = await this.resolvePayTo(params.creatorSlug, params.creatorSlugs);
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

  async settleGaslessPaymentXdr(params: {
    signedInnerTxXdr: string;
    creatorSlug: string;
    expectedAmountUsdc: string;
    creatorSlugs: string[];
  }): Promise<LiveSettlementResult> {
    const startedAt = Date.now();
    const { relayerKeypair, testUsdc } = await this.ensureInitialized(params.creatorSlugs);
    const expectedPayTo = await this.resolvePayTo(params.creatorSlug, params.creatorSlugs);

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
