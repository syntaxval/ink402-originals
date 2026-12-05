import { createHash } from "node:crypto";
import {
  atomicUnitsToUsdc,
  getStellarExplorerContractUrl,
  getStellarExplorerTxUrl,
  STELLAR_NETWORKS,
  usdcToAtomicUnits,
} from "@ink402/shared";
import {
  Address,
  Asset,
  authorizeEntry,
  Contract,
  Horizon,
  Keypair,
  Memo,
  Networks,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";
import type { Ink402Store } from "./store.js";

const HORIZON_TESTNET_URL =
  process.env.STELLAR_HORIZON_URL ?? "https://horizon-testnet.stellar.org";
const SOROBAN_RPC_TESTNET_URL =
  process.env.STELLAR_SOROBAN_RPC_URL ?? "https://soroban-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const STUDIO_CREATOR_ROLE = "creator:studio";
const DEMO_BUYER_ROLE = "demo_buyer";
const TREASURY_ROLE = "treasury";
const SPLITTER_CONTRACT_ROLE = "contract:splitter";
const PASSKEY_WASM_ROLE = "wasm:passkey_account";
const WEBAUTHN_RP_ID = process.env.WEBAUTHN_RP_ID ?? "localhost";
const BPS_DENOMINATOR = 10_000n;

export interface LiveDemoAccount {
  address: string;
  secretKey: string;
  balanceUsdc: string;
  creationTxHash: string;
  assetCode: string;
  assetIssuer: string;
  reused: boolean;
}

export interface LiveSplitSummary {
  splitterContractId: string;
  splitterExplorerUrl: string;
  treasuryAddress: string;
  feeBps: number;
  creatorAmountUsdc: string;
  feeAmountUsdc: string;
  tipUsdc: string;
}

export interface LiveSettlementResult {
  txHash: string;
  ledger: number;
  settlementMs: number;
  payer: string;
  payTo: string;
  amountUsdc: string;
  split?: LiveSplitSummary;
}

export interface SplitterStatusInfo {
  contractId: string;
  explorerUrl: string;
  usdcSacId: string;
  adminAddress: string;
  treasuryAddress: string;
  feeBps: number;
  maxFeeBps: number;
  totalVolumeUsdc: string;
  totalPayments: number;
}

export interface PasskeyAccountResult {
  contractId: string;
  explorerUrl: string;
  credentialId: string;
  balanceUsdc: string;
  deployTxHash: string;
  deployExplorerUrl: string;
  mintTxHash: string;
  rpId: string;
}

export interface PasskeyAuthChallengeResult {
  authEntryXdr: string;
  authEntryHashHex: string;
  signatureExpirationLedger: number;
  rpId: string;
  payTo: string;
  assetContractId: string;
  splitterContractId: string;
  treasuryAddress: string;
  feeBps: number;
  creatorAmountUsdc: string;
  feeAmountUsdc: string;
}

interface InitializedRelayer {
  relayerKeypair: Keypair;
  testUsdc: Asset;
  usdcSacId: string;
  creatorAddresses: Record<string, string>;
  studioCreatorAddress: string;
  treasuryAddress: string | null;
  splitterContractId: string | null;
  splitterFeeBps: number;
  passkeyWasmHash: string | null;
}

/**
 * Self-contained Stellar Testnet Relayer & Facilitator backed by Ink402Store (PostgreSQL):
 * - Persists Relayer/USDC-Issuer, Creator payout accounts, and a 500 USDC Demo Buyer wallet
 *   so Friendbot only runs ONCE (0-second restarts and zero Testnet account pollution!).
 * - Wraps buyer-signed 0-fee payment transactions in real Stellar FeeBumpTransactions.
 */
export class StellarTestnetRelayer {
  private readonly horizon: Horizon.Server;
  private readonly sorobanRpc: rpc.Server;
  private readonly store: Ink402Store;
  private initPromise: Promise<InitializedRelayer> | null = null;

  constructor(
    store: Ink402Store,
    horizonUrl: string = HORIZON_TESTNET_URL,
    sorobanRpcUrl: string = SOROBAN_RPC_TESTNET_URL,
  ) {
    this.store = store;
    this.horizon = new Horizon.Server(horizonUrl);
    this.sorobanRpc = new rpc.Server(sorobanRpcUrl);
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
    const usdcSacId = testUsdc.contractId(Networks.TESTNET);

    // 3. Load persisted Soroban Ink402Splitter contract & treasury (if deployed)
    const savedTreasury = await this.store.getSystemAccount(TREASURY_ROLE);
    const savedSplitter = await this.store.getSystemAccount(SPLITTER_CONTRACT_ROLE);
    const savedPasskeyWasm = await this.store.getSystemAccount(PASSKEY_WASM_ROLE);
    const splitterContractId =
      process.env.INK402_SPLITTER_CONTRACT_ID ?? savedSplitter?.publicKey ?? null;
    const splitterFeeBps = savedSplitter ? Number(savedSplitter.secretKey) || 200 : 200;
    const passkeyWasmHash =
      process.env.INK402_PASSKEY_WASM_HASH ?? savedPasskeyWasm?.publicKey ?? null;

    if (splitterContractId) {
      console.log(
        `[ink402-testnet] Soroban Ink402Splitter active: ${splitterContractId} (${(splitterFeeBps / 100).toFixed(2)}% fee)`,
      );
    }

    return {
      relayerKeypair,
      testUsdc,
      usdcSacId,
      creatorAddresses: bySlug,
      studioCreatorAddress,
      treasuryAddress: savedTreasury?.publicKey ?? null,
      splitterContractId,
      splitterFeeBps,
      passkeyWasmHash,
    };
  }

  private computeLocalSplit(
    amountAtomic: bigint,
    tipAtomic: bigint,
    feeBps: number,
  ): { creatorAtomic: bigint; feeAtomic: bigint; totalAtomic: bigint } {
    const feeAtomic = (amountAtomic * BigInt(feeBps)) / BPS_DENOMINATOR;
    const creatorAtomic = amountAtomic - feeAtomic + tipAtomic;
    return {
      creatorAtomic,
      feeAtomic,
      totalAtomic: amountAtomic + tipAtomic,
    };
  }

  /**
   * Read live on-chain Ink402Splitter configuration & cumulative volume stats via Soroban RPC.
   */
  async getSplitterInfo(creatorSlugs: string[]): Promise<SplitterStatusInfo | null> {
    const init = await this.ensureInitialized(creatorSlugs);
    if (!init.splitterContractId) return null;

    const relayerAccount = await this.horizon.loadAccount(init.relayerKeypair.publicKey());
    const contract = new Contract(init.splitterContractId);
    const simTx = new TransactionBuilder(relayerAccount, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(contract.call("get_config"))
      .setTimeout(30)
      .build();

    const sim = await this.sorobanRpc.simulateTransaction(simTx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
      throw new Error("Failed to read Ink402Splitter config from Soroban RPC");
    }

    const cfg = scValToNative(sim.result.retval) as {
      admin: string;
      treasury: string;
      fee_bps: number;
      max_fee_bps: number;
      total_volume: bigint;
      total_payments: bigint;
    };

    return {
      contractId: init.splitterContractId,
      explorerUrl: getStellarExplorerContractUrl(STELLAR_NETWORKS.testnet, init.splitterContractId),
      usdcSacId: init.usdcSacId,
      adminAddress: cfg.admin,
      treasuryAddress: cfg.treasury,
      feeBps: Number(cfg.fee_bps),
      maxFeeBps: Number(cfg.max_fee_bps),
      totalVolumeUsdc: atomicUnitsToUsdc(BigInt(cfg.total_volume)),
      totalPayments: Number(cfg.total_payments),
    };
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
    const { relayerKeypair, testUsdc, usdcSacId } = await this.ensureInitialized(creatorSlugs);

    // Soroban Smart Account (C...) holds USDC directly via the Stellar Asset Contract (SAC)
    if (address.startsWith("C")) {
      const relayerAccount = await this.horizon.loadAccount(relayerKeypair.publicKey());
      const sac = new Contract(usdcSacId);
      const simTx = new TransactionBuilder(relayerAccount, {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(sac.call("balance", new Address(address).toScVal()))
        .setTimeout(30)
        .build();
      const sim = await this.sorobanRpc.simulateTransaction(simTx);
      if (!rpc.Api.isSimulationSuccess(sim) || !sim.result) {
        return "0.00";
      }
      const atomic = BigInt(scValToNative(sim.result.retval));
      return atomicUnitsToUsdc(atomic);
    }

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
    tipUsdc?: string;
    creatorSlugs: string[];
  }): Promise<{
    innerTxXdr: string;
    networkPassphrase: string;
    payTo: string;
    assetCode: string;
    assetIssuer: string;
    assetContractId: string;
    splitterContractId?: string;
    treasuryAddress?: string;
    feeBps?: number;
    creatorAmountUsdc?: string;
    feeAmountUsdc?: string;
  }> {
    const init = await this.ensureInitialized(params.creatorSlugs);
    const { relayerKeypair, testUsdc, usdcSacId, splitterContractId, treasuryAddress } = init;
    const payTo = await this.resolvePayTo(params.creatorSlug, params.creatorSlugs);
    const buyerAccount = await this.horizon.loadAccount(params.buyerAddress);

    // Prefer Soroban Ink402Splitter for atomic non-custodial creator + treasury split
    if (splitterContractId && treasuryAddress) {
      const amountAtomic = BigInt(usdcToAtomicUnits(params.amountUsdc));
      const tipAtomic = BigInt(usdcToAtomicUnits(params.tipUsdc ?? "0"));
      const { creatorAtomic, feeAtomic } = this.computeLocalSplit(
        amountAtomic,
        tipAtomic,
        init.splitterFeeBps,
      );

      const contract = new Contract(splitterContractId);
      const rawTx = new TransactionBuilder(buyerAccount, {
        fee: "100",
        networkPassphrase: Networks.TESTNET,
      })
        .addOperation(
          contract.call(
            "pay",
            new Address(params.buyerAddress).toScVal(),
            new Address(payTo).toScVal(),
            new Address(usdcSacId).toScVal(),
            nativeToScVal(amountAtomic, { type: "i128" }),
            nativeToScVal(tipAtomic, { type: "i128" }),
            nativeToScVal(params.creatorSlug, { type: "string" }),
          ),
        )
        .setTimeout(90)
        .build();

      const preparedTx = await this.sorobanRpc.prepareTransaction(rawTx);

      return {
        innerTxXdr: preparedTx.toXDR(),
        networkPassphrase: Networks.TESTNET,
        payTo,
        assetCode: testUsdc.getCode(),
        assetIssuer: relayerKeypair.publicKey(),
        assetContractId: usdcSacId,
        splitterContractId,
        treasuryAddress,
        feeBps: init.splitterFeeBps,
        creatorAmountUsdc: atomicUnitsToUsdc(creatorAtomic),
        feeAmountUsdc: atomicUnitsToUsdc(feeAtomic),
      };
    }

    // Fallback: classic Stellar payment if no Soroban splitter is deployed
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
      assetContractId: usdcSacId,
    };
  }

  private async submitSorobanTx(
    tx: Transaction | ReturnType<typeof TransactionBuilder.buildFeeBumpTransaction>,
  ): Promise<{ txHash: string; ledger: number; returnValue?: xdr.ScVal }> {
    const sendRes = await this.sorobanRpc.sendTransaction(tx);
    if (sendRes.status === "ERROR") {
      throw new Error(
        `Soroban RPC rejected transaction: ${sendRes.errorResult?.toXDR("base64") ?? sendRes.status}`,
      );
    }

    const txHash = sendRes.hash;
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const txStatus = await this.sorobanRpc.getTransaction(txHash);
      if (txStatus.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { txHash, ledger: txStatus.ledger, returnValue: txStatus.returnValue };
      }
      if (txStatus.status === rpc.Api.GetTransactionStatus.FAILED) {
        throw new Error(`Soroban transaction failed on-chain (hash=${txHash})`);
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    throw new Error(`Timed out waiting for Soroban transaction finality (hash=${txHash})`);
  }

  getPasskeyConfig(): { rpId: string } {
    return { rpId: WEBAUTHN_RP_ID };
  }

  /**
   * Deploy a fresh Soroban PasskeyAccount (secp256r1 __check_auth) smart account on Testnet
   * and mint initial Testnet USDC directly to its C... contract address (0 XLM needed!).
   */
  async deployPasskeyAccount(params: {
    credentialId: string;
    publicKeyHex: string;
    creatorSlugs: string[];
    initialUsdc?: string;
  }): Promise<PasskeyAccountResult> {
    const init = await this.ensureInitialized(params.creatorSlugs);
    if (!init.passkeyWasmHash) {
      throw new Error("PasskeyAccount WASM hash is not configured. Run upload-passkey-wasm.ts.");
    }

    const pubKeyBytes = Buffer.from(params.publicKeyHex, "hex");
    if (pubKeyBytes.length !== 65 || pubKeyBytes[0] !== 0x04) {
      throw new Error("Expected 65-byte uncompressed secp256r1 public key (0x04 || x || y)");
    }

    const relayerPub = init.relayerKeypair.publicKey();
    const salt = createHash("sha256").update(params.credentialId).digest();

    // 1. Deploy PasskeyAccount instance with constructor(public_key, credential_id)
    const relayerAccount1 = await this.horizon.loadAccount(relayerPub);
    const deployRaw = new TransactionBuilder(relayerAccount1, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        Operation.createCustomContract({
          address: Address.fromString(relayerPub),
          wasmHash: Buffer.from(init.passkeyWasmHash, "hex"),
          salt,
          constructorArgs: [
            nativeToScVal(pubKeyBytes, { type: "bytes" }),
            nativeToScVal(Buffer.from(params.credentialId, "utf8"), { type: "bytes" }),
          ],
        }),
      )
      .setTimeout(60)
      .build();

    const deployPrepared = await this.sorobanRpc.prepareTransaction(deployRaw);
    deployPrepared.sign(init.relayerKeypair);
    const deployResult = await this.submitSorobanTx(deployPrepared);

    if (!deployResult.returnValue) {
      throw new Error("PasskeyAccount deployment did not return contract address");
    }
    const contractId = Address.fromScVal(deployResult.returnValue).toString();

    // 2. Mint initial Testnet USDC directly to the new C... Smart Account via USDC SAC
    const initialUsdc = params.initialUsdc ?? "500.00";
    const initialAtomic = BigInt(usdcToAtomicUnits(initialUsdc));
    const relayerAccount2 = await this.horizon.loadAccount(relayerPub);
    const sac = new Contract(init.usdcSacId);
    const mintRaw = new TransactionBuilder(relayerAccount2, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        sac.call(
          "mint",
          new Address(contractId).toScVal(),
          nativeToScVal(initialAtomic, { type: "i128" }),
        ),
      )
      .setTimeout(60)
      .build();

    const mintPrepared = await this.sorobanRpc.prepareTransaction(mintRaw);
    mintPrepared.sign(init.relayerKeypair);
    const mintResult = await this.submitSorobanTx(mintPrepared);

    return {
      contractId,
      explorerUrl: getStellarExplorerContractUrl(STELLAR_NETWORKS.testnet, contractId),
      credentialId: params.credentialId,
      balanceUsdc: initialUsdc,
      deployTxHash: deployResult.txHash,
      deployExplorerUrl: getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, deployResult.txHash),
      mintTxHash: mintResult.txHash,
      rpId: WEBAUTHN_RP_ID,
    };
  }

  /**
   * Simulate Ink402Splitter.pay() for a C... Passkey Smart Account and return the exact
   * unsigned SorobanAuthorizationEntry + 32-byte preimage hash for Touch ID / WebAuthn signing.
   */
  async buildPasskeyAuthChallenge(params: {
    smartAccountAddress: string;
    creatorSlug: string;
    amountUsdc: string;
    tipUsdc?: string;
    creatorSlugs: string[];
  }): Promise<PasskeyAuthChallengeResult> {
    const init = await this.ensureInitialized(params.creatorSlugs);
    if (!init.splitterContractId || !init.treasuryAddress) {
      throw new Error("Soroban Ink402Splitter is not configured on this server");
    }

    const payTo = await this.resolvePayTo(params.creatorSlug, params.creatorSlugs);
    const amountAtomic = BigInt(usdcToAtomicUnits(params.amountUsdc));
    const tipAtomic = BigInt(usdcToAtomicUnits(params.tipUsdc ?? "0"));
    const { creatorAtomic, feeAtomic } = this.computeLocalSplit(
      amountAtomic,
      tipAtomic,
      init.splitterFeeBps,
    );

    const relayerAccount = await this.horizon.loadAccount(init.relayerKeypair.publicKey());
    const splitter = new Contract(init.splitterContractId);
    const simTx = new TransactionBuilder(relayerAccount, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        splitter.call(
          "pay",
          new Address(params.smartAccountAddress).toScVal(),
          new Address(payTo).toScVal(),
          new Address(init.usdcSacId).toScVal(),
          nativeToScVal(amountAtomic, { type: "i128" }),
          nativeToScVal(tipAtomic, { type: "i128" }),
          nativeToScVal(params.creatorSlug, { type: "string" }),
        ),
      )
      .setTimeout(90)
      .build();

    const sim = await this.sorobanRpc.simulateTransaction(simTx);
    if (!rpc.Api.isSimulationSuccess(sim) || !sim.result?.auth?.length) {
      throw new Error(
        `Passkey simulation failed: ${"error" in sim ? sim.error : "no auth entries returned"}`,
      );
    }

    const rawEntry = sim.result.auth[0];
    if (!rawEntry) {
      throw new Error("Missing SorobanAuthorizationEntry from simulation");
    }

    const signatureExpirationLedger = sim.latestLedger + 30;
    let capturedHashHex = "";
    const preparedEntry = await authorizeEntry(
      rawEntry,
      async (_preimage, payload) => {
        capturedHashHex = Buffer.from(payload).toString("hex");
        return { signatureScVal: xdr.ScVal.scvVoid() };
      },
      signatureExpirationLedger,
      Networks.TESTNET,
    );

    if (!capturedHashHex) {
      throw new Error("Failed to derive Soroban authorization preimage hash");
    }

    return {
      authEntryXdr: preparedEntry.toXDR("base64"),
      authEntryHashHex: capturedHashHex,
      signatureExpirationLedger,
      rpId: WEBAUTHN_RP_ID,
      payTo,
      assetContractId: init.usdcSacId,
      splitterContractId: init.splitterContractId,
      treasuryAddress: init.treasuryAddress,
      feeBps: init.splitterFeeBps,
      creatorAmountUsdc: atomicUnitsToUsdc(creatorAtomic),
      feeAmountUsdc: atomicUnitsToUsdc(feeAtomic),
    };
  }

  /**
   * Attach a browser WebAuthn secp256r1 assertion to the SorobanAuthorizationEntry,
   * verify it on-chain via PasskeyAccount.__check_auth, and settle Ink402Splitter.pay() gaslessly!
   */
  async settlePasskeyPayment(params: {
    authEntryXdr: string;
    webauthn: {
      signatureBase64: string;
      authenticatorDataBase64: string;
      clientDataJsonBase64: string;
    };
    smartAccountAddress: string;
    creatorSlug: string;
    expectedAmountUsdc: string;
    signatureExpirationLedger: number;
    creatorSlugs: string[];
  }): Promise<LiveSettlementResult> {
    const startedAt = Date.now();
    const init = await this.ensureInitialized(params.creatorSlugs);
    if (!init.splitterContractId || !init.treasuryAddress) {
      throw new Error("Soroban Ink402Splitter is not configured on this server");
    }

    const expectedPayTo = await this.resolvePayTo(params.creatorSlug, params.creatorSlugs);
    const entry = xdr.SorobanAuthorizationEntry.fromXDR(params.authEntryXdr, "base64");

    // Verify rootInvocation targets Ink402Splitter.pay with exact expected payment parameters
    const rootFn = entry.rootInvocation.function;
    if (rootFn.type !== "sorobanAuthorizedFunctionTypeContractFn") {
      throw new Error("Authorization entry must invoke a Soroban contract function");
    }
    const invokeArgs = rootFn.contractFn;
    const targetContract = Address.fromScAddress(invokeArgs.contractAddress).toString();
    if (targetContract !== init.splitterContractId) {
      throw new Error("Authorization entry does not target Ink402Splitter");
    }
    if (invokeArgs.functionName.toString() !== "pay") {
      throw new Error("Authorization entry must call Ink402Splitter.pay");
    }
    const [buyerSc, creatorSc, tokenSc, amountSc, tipSc] = invokeArgs.args;
    if (invokeArgs.args.length !== 6 || !buyerSc || !creatorSc || !tokenSc || !amountSc || !tipSc) {
      throw new Error("Expected 6 arguments in Ink402Splitter.pay authorization");
    }

    const buyerArg = String(scValToNative(buyerSc));
    const creatorArg = String(scValToNative(creatorSc));
    const tokenArg = String(scValToNative(tokenSc));
    const amountAtomic = BigInt(scValToNative(amountSc));
    const tipAtomic = BigInt(scValToNative(tipSc));

    if (buyerArg !== params.smartAccountAddress) {
      throw new Error("Authorization buyer does not match Passkey Smart Account");
    }
    if (creatorArg !== expectedPayTo) {
      throw new Error("Authorization creator does not match item payTo");
    }
    if (tokenArg !== init.usdcSacId) {
      throw new Error("Authorization token does not match Testnet USDC SAC");
    }
    if (amountAtomic !== BigInt(usdcToAtomicUnits(params.expectedAmountUsdc))) {
      throw new Error("Authorization amount does not match required 402 price");
    }
    if (tipAtomic < 0n) {
      throw new Error("Tip amount cannot be negative");
    }

    // Build WebAuthnSigData Soroban ScVal map (keys sorted alphabetically as required by Soroban)
    const sigBytes = Buffer.from(params.webauthn.signatureBase64, "base64");
    const authDataBytes = Buffer.from(params.webauthn.authenticatorDataBase64, "base64");
    const clientDataBytes = Buffer.from(params.webauthn.clientDataJsonBase64, "base64");
    if (sigBytes.length !== 64) {
      throw new Error(`Expected 64-byte compact secp256r1 signature, got ${sigBytes.length}`);
    }

    const webAuthnSigScVal = xdr.ScVal.scvMap([
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("authenticator_data"),
        val: xdr.ScVal.scvBytes(authDataBytes),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("client_data_json"),
        val: xdr.ScVal.scvBytes(clientDataBytes),
      }),
      new xdr.ScMapEntry({
        key: xdr.ScVal.scvSymbol("signature"),
        val: xdr.ScVal.scvBytes(sigBytes),
      }),
    ]);

    const signedEntry = await authorizeEntry(
      entry,
      async () => ({ signatureScVal: webAuthnSigScVal }),
      params.signatureExpirationLedger,
      Networks.TESTNET,
    );

    const relayerAccount = await this.horizon.loadAccount(init.relayerKeypair.publicKey());
    const invokeOp = Operation.invokeHostFunction({
      func: xdr.HostFunction.hostFunctionTypeInvokeContract(invokeArgs),
      auth: [signedEntry],
    });

    const rawTx = new TransactionBuilder(relayerAccount, {
      fee: "100",
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(invokeOp)
      .setTimeout(90)
      .build();

    // prepareTransaction simulates the full PasskeyAccount.__check_auth + secp256r1_verify!
    const preparedTx = await this.sorobanRpc.prepareTransaction(rawTx);
    preparedTx.sign(init.relayerKeypair);

    const submitted = await this.submitSorobanTx(preparedTx);
    const { creatorAtomic, feeAtomic } = this.computeLocalSplit(
      amountAtomic,
      tipAtomic,
      init.splitterFeeBps,
    );

    return {
      txHash: submitted.txHash,
      ledger: submitted.ledger,
      settlementMs: Date.now() - startedAt,
      payer: params.smartAccountAddress,
      payTo: expectedPayTo,
      amountUsdc: params.expectedAmountUsdc,
      split: {
        splitterContractId: init.splitterContractId,
        splitterExplorerUrl: getStellarExplorerContractUrl(
          STELLAR_NETWORKS.testnet,
          init.splitterContractId,
        ),
        treasuryAddress: init.treasuryAddress,
        feeBps: init.splitterFeeBps,
        creatorAmountUsdc: atomicUnitsToUsdc(creatorAtomic),
        feeAmountUsdc: atomicUnitsToUsdc(feeAtomic),
        tipUsdc: atomicUnitsToUsdc(tipAtomic),
      },
    };
  }

  private async submitFeeBumpViaSorobanRpc(
    feeBumpTx: ReturnType<typeof TransactionBuilder.buildFeeBumpTransaction>,
  ): Promise<{ txHash: string; ledger: number }> {
    const res = await this.submitSorobanTx(feeBumpTx);
    return { txHash: res.txHash, ledger: res.ledger };
  }

  async settleGaslessPaymentXdr(params: {
    signedInnerTxXdr: string;
    creatorSlug: string;
    expectedAmountUsdc: string;
    creatorSlugs: string[];
  }): Promise<LiveSettlementResult> {
    const startedAt = Date.now();
    const init = await this.ensureInitialized(params.creatorSlugs);
    const { relayerKeypair, testUsdc, usdcSacId, splitterContractId, treasuryAddress } = init;
    const expectedPayTo = await this.resolvePayTo(params.creatorSlug, params.creatorSlugs);

    const parsed = TransactionBuilder.fromXDR(params.signedInnerTxXdr, Networks.TESTNET);
    if (!(parsed instanceof Transaction)) {
      throw new Error("Expected a standard inner Stellar Transaction XDR");
    }

    if (parsed.operations.length !== 1) {
      throw new Error("Payment transaction must contain exactly 1 operation");
    }

    const buyerKeypair = Keypair.fromPublicKey(parsed.source);
    const txHashBytes = parsed.hash();
    const hasValidBuyerSig = parsed.signatures.some((sig) =>
      buyerKeypair.verify(txHashBytes, sig.signature),
    );
    if (!hasValidBuyerSig) {
      throw new Error("Invalid or missing buyer Ed25519 signature on inner transaction");
    }

    const op = parsed.operations[0];

    // Path A: Soroban Ink402Splitter atomic split invocation
    if (op?.type === "invokeHostFunction") {
      if (!splitterContractId || !treasuryAddress) {
        throw new Error("Soroban Ink402Splitter is not configured on this server");
      }
      if (op.func.type !== "hostFunctionTypeInvokeContract") {
        throw new Error("Expected Soroban invokeContract host function");
      }

      const invokeArgs = op.func.invokeContract;
      const targetContract = Address.fromScAddress(invokeArgs.contractAddress).toString();
      if (targetContract !== splitterContractId) {
        throw new Error("Contract invocation does not target Ink402Splitter");
      }

      const fnName = invokeArgs.functionName.toString();
      if (fnName !== "pay") {
        throw new Error(`Unexpected splitter function "${fnName}" (expected "pay")`);
      }

      const [buyerSc, creatorSc, tokenSc, amountSc, tipSc] = invokeArgs.args;
      if (
        invokeArgs.args.length !== 6 ||
        !buyerSc ||
        !creatorSc ||
        !tokenSc ||
        !amountSc ||
        !tipSc
      ) {
        throw new Error("Expected 6 arguments for Ink402Splitter.pay");
      }

      const buyerArg = String(scValToNative(buyerSc));
      const creatorArg = String(scValToNative(creatorSc));
      const tokenArg = String(scValToNative(tokenSc));
      const amountAtomic = BigInt(scValToNative(amountSc));
      const tipAtomic = BigInt(scValToNative(tipSc));

      if (buyerArg !== parsed.source) {
        throw new Error("Splitter buyer argument does not match transaction source");
      }
      if (creatorArg !== expectedPayTo) {
        throw new Error("Splitter creator argument does not match item payTo address");
      }
      if (tokenArg !== usdcSacId) {
        throw new Error("Splitter token argument does not match Testnet USDC SAC");
      }

      const expectedAtomic = BigInt(usdcToAtomicUnits(params.expectedAmountUsdc));
      if (amountAtomic !== expectedAtomic) {
        throw new Error("Splitter amount does not match required 402 price");
      }
      if (tipAtomic < 0n) {
        throw new Error("Tip amount cannot be negative");
      }

      const outerFee = (BigInt(parsed.fee) + 200_000n).toString();
      const feeBumpTx = TransactionBuilder.buildFeeBumpTransaction(
        relayerKeypair,
        outerFee,
        parsed,
        Networks.TESTNET,
      );
      feeBumpTx.sign(relayerKeypair);

      const submitted = await this.submitFeeBumpViaSorobanRpc(feeBumpTx);
      const { creatorAtomic, feeAtomic } = this.computeLocalSplit(
        amountAtomic,
        tipAtomic,
        init.splitterFeeBps,
      );

      return {
        txHash: submitted.txHash,
        ledger: submitted.ledger,
        settlementMs: Date.now() - startedAt,
        payer: parsed.source,
        payTo: expectedPayTo,
        amountUsdc: params.expectedAmountUsdc,
        split: {
          splitterContractId,
          splitterExplorerUrl: getStellarExplorerContractUrl(
            STELLAR_NETWORKS.testnet,
            splitterContractId,
          ),
          treasuryAddress,
          feeBps: init.splitterFeeBps,
          creatorAmountUsdc: atomicUnitsToUsdc(creatorAtomic),
          feeAmountUsdc: atomicUnitsToUsdc(feeAtomic),
          tipUsdc: atomicUnitsToUsdc(tipAtomic),
        },
      };
    }

    // Path B: Legacy classic Stellar payment fallback
    if (op?.type !== "payment") {
      throw new Error("Transaction operation must be a Soroban splitter call or payment");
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
