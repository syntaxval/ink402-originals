import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, type KeyObject, sign } from "node:crypto";
import { type PaymentReceipt, type PaymentRequiredChallenge, X402_HEADERS } from "@ink402/shared";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { decodeHeaderJson, encodeHeaderJson } from "../x402.js";

/**
 * Plays visitors against a running demo server, with real transactions on testnet. A key in memory
 * stands in for Touch ID, and another one for the Ledger.
 *
 *   pnpm --filter @ink402/api dev:demo
 *   pnpm --filter @ink402/api check:demo
 */
const SERVER = process.argv[2] ?? "http://localhost:4020";
const HALF_ORDER = 0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8n;
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

const started = Date.now();
const log = (who: string, what: string) =>
  console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(5)}s  ${who}: ${what}`);

/** A browser with its own cookies. */
class Visitor {
  private cookies = new Map<string, string>();

  async call(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await fetch(`${SERVER}${path}`, { ...init, headers });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/.exec(cookie) ?? [];
      this.cookies.set(name, value);
    }
    // biome-ignore lint/suspicious/noExplicitAny: the checks below say what they expect
    const body = (await response.json().catch(() => null)) as any;
    return { status: response.status, headers: response.headers, body };
  }

  post(path: string, body: unknown) {
    return this.call(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async expect(status: number, answer: ReturnType<Visitor["call"]>) {
    const result = await answer;
    assert.equal(result.status, status, JSON.stringify(result.body));
    return result.body;
  }
}

class Passkey {
  readonly credentialId = createHash("sha256").update(String(Math.random())).digest("base64url");
  readonly publicKeyHex: string;
  private readonly key: KeyObject;

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.key = privateKey;
    const spki = publicKey.export({ format: "der", type: "spki" });
    this.publicKeyHex = spki.subarray(-65).toString("hex");
  }

  sign(challengeHex: string) {
    const clientData = Buffer.from(
      JSON.stringify({
        type: "webauthn.get",
        challenge: Buffer.from(challengeHex, "hex").toString("base64url"),
        origin: "http://localhost:5173",
        crossOrigin: false,
      }),
    );
    const authData = Buffer.concat([
      createHash("sha256").update("localhost").digest(),
      Buffer.from([0x05, 0, 0, 0, 1]),
    ]);
    const signed = Buffer.concat([authData, createHash("sha256").update(clientData).digest()]);
    const signature = sign("sha256", signed, { key: this.key, dsaEncoding: "ieee-p1363" });
    const s = BigInt(`0x${signature.subarray(32).toString("hex")}`);
    if (s > HALF_ORDER) {
      Buffer.from((ORDER - s).toString(16).padStart(64, "0"), "hex").copy(signature, 32);
    }
    return {
      credentialId: this.credentialId,
      signatureBase64: signature.toString("base64"),
      authenticatorDataBase64: authData.toString("base64"),
      clientDataJsonBase64: clientData.toString("base64"),
    };
  }
}

async function askPrice(visitor: Visitor, slug: string, payer: string, signerKind?: string) {
  const { status, headers, body } = await visitor.call(`/api/items/${slug}`, {
    headers: {
      [X402_HEADERS.payerAddress]: payer,
      ...(signerKind ? { [X402_HEADERS.signerKind]: signerKind } : {}),
    },
  });
  assert.equal(status, 402, JSON.stringify(body));
  const challenge = decodeHeaderJson(
    headers.get(X402_HEADERS.paymentRequired) ?? "",
  ) as PaymentRequiredChallenge;
  const [terms] = challenge.accepts;
  assert(terms);
  return terms;
}

const pay = (visitor: Visitor, slug: string, payment: Record<string, unknown>) =>
  visitor.call(`/api/items/${slug}`, {
    headers: {
      [X402_HEADERS.paymentSignature]: encodeHeaderJson({
        x402Version: 2,
        scheme: "exact",
        network: "stellar:testnet",
        nonce: crypto.randomUUID(),
        expirationLedger: 1,
        mode: "testnet_live",
        ...payment,
      }),
    },
  });

async function newAccount(visitor: Visitor, who: string) {
  const passkey = new Passkey();
  const { credentialId, publicKeyHex } = passkey;
  const account = await visitor.expect(
    201,
    visitor.post("/api/passkey/account", { credentialId, publicKeyHex }),
  );
  log(who, `account ${account.contractId}`);
  return { passkey, address: account.contractId as string };
}

async function passkeyPayment(visitor: Visitor, slug: string, payer: string, passkey: Passkey) {
  const { extra } = await askPrice(visitor, slug, payer);
  return {
    payer,
    expirationLedger: extra.signatureExpirationLedger,
    authEntryXdr: extra.authEntryXdr,
    webauthn: passkey.sign(extra.authEntryHashHex ?? ""),
  };
}

function signTransaction(key: Keypair, transactionXdr: string, networkPassphrase: string) {
  const transaction = TransactionBuilder.fromXDR(transactionXdr, networkPassphrase);
  transaction.sign(key);
  return transaction.toXDR();
}

async function checkPasskeys() {
  const who = "Touch ID";
  const visitor = new Visitor();
  const { passkey, address } = await newAccount(visitor, who);

  const wrong = await passkeyPayment(visitor, "banana-cake", address, new Passkey());
  await visitor.expect(402, pay(visitor, "banana-cake", wrong));

  const payment = await passkeyPayment(visitor, "banana-cake", address, passkey);
  const bought = await visitor.expect(200, pay(visitor, "banana-cake", payment));
  const receipt = bought.receipt as PaymentReceipt;
  assert.match(bought.content, /espresso/);
  assert.match(receipt.autograph?.autographId ?? "", /^[0-9a-f]{16}$/);
  log(who, `bought a recipe in ${receipt.settlementMs} ms, ${receipt.explorerUrl}`);
  await visitor.expect(402, pay(visitor, "frost", payment));
  await visitor.expect(402, pay(visitor, "banana-cake", payment));
  const { balanceUsdc } = await visitor.expect(200, visitor.call(`/api/demo/account/${address}`));
  assert.equal(balanceUsdc, "499.90");

  // Knowing the address of a buyer isn't enough to get their copy.
  const stranger = new Visitor();
  const asBuyer = { headers: { [X402_HEADERS.payerAddress]: address } };
  await stranger.expect(401, stranger.call("/api/items/banana-cake", asBuyer));
  const signIn = async (browser: Visitor, key: Passkey, status: number) => {
    const { challengeHex } = await browser.expect(
      200,
      browser.post("/api/accounts/challenge", { walletAddress: address, action: "signin" }),
    );
    const webauthn = key.sign(challengeHex);
    await browser.expect(status, browser.post("/api/accounts/signin", { challengeHex, webauthn }));
  };
  await signIn(stranger, new Passkey(), 401);
  await stranger.expect(401, stranger.call("/api/items/banana-cake", asBuyer));
  await signIn(stranger, passkey, 200);
  const again = await stranger.expect(200, stranger.call("/api/items/banana-cake", asBuyer));
  assert.equal(again.autograph.autographId, receipt.autograph?.autographId);
  log(who, "signed in on another device and opened the same copy");

  // The 12 words become an Ed25519 key. Add it, lose the device, and get back in with it.
  const words = Keypair.random();
  const recoveryId = "recovery-test";
  const changeDevice = async (path: string, change: unknown, by: Passkey | Keypair) => {
    const base = `/api/passkey/account/${address}/signers`;
    const { authEntryXdr, authEntryHashHex, signatureExpirationLedger } = await visitor.expect(
      200,
      visitor.post(`${base}/${path}`, change),
    );
    const signature = Buffer.from(authEntryHashHex, "hex");
    return visitor.post(`${base}/submit`, {
      authEntryXdr,
      signatureExpirationLedger,
      ...(by instanceof Passkey
        ? { webauthn: by.sign(authEntryHashHex) }
        : {
            ed25519: {
              signerId: recoveryId,
              signatureBase64: Buffer.from(by.sign(signature)).toString("base64"),
            },
          }),
    });
  };
  await visitor.expect(
    201,
    changeDevice(
      "prepare-add",
      {
        signerId: recoveryId,
        signerKind: "ed25519",
        publicKeyHex: Buffer.from(words.rawPublicKey()).toString("hex"),
      },
      passkey,
    ),
  );
  log(who, "added the recovery words");
  const newDevice = new Passkey();
  const added = {
    signerId: newDevice.credentialId,
    signerKind: "webauthn",
    publicKeyHex: newDevice.publicKeyHex,
  };
  const refused = await changeDevice("prepare-add", added, Keypair.random());
  assert.notEqual(refused.status, 201);
  await visitor.expect(201, changeDevice("prepare-add", added, words));
  const { signers } = await visitor.expect(
    201,
    changeDevice("prepare-remove", { signerId: passkey.credentialId }, newDevice),
  );
  assert.equal(signers.length, 2);
  await signIn(new Visitor(), passkey, 401);
  await signIn(new Visitor(), newDevice, 200);
  log(who, "recovered with the words and removed the lost device");
}

async function checkLedger() {
  const who = "Ledger";
  const visitor = new Visitor();
  const ledger = Keypair.random();
  const address = ledger.publicKey();
  const trustline = await visitor.expect(
    200,
    visitor.post("/api/ledger/prepare-trustline", { address }),
  );
  const signedTxXdr = signTransaction(ledger, trustline.unsignedTxXdr, trustline.networkPassphrase);
  const funded = await visitor.expect(
    201,
    visitor.post("/api/ledger/complete-trustline", { address, signedTxXdr }),
  );
  assert.equal(funded.balanceUsdc, "500.00");
  log(who, `got test money at ${address}`);

  const { extra } = await askPrice(visitor, "frost", address, "ledger-clear");
  const payment = {
    payer: address,
    signedTransactionXdr: signTransaction(
      ledger,
      extra.unsignedTransactionXdr ?? "",
      extra.networkPassphrase ?? "",
    ),
  };
  // The same signed payment twice at once must only count once.
  const [one, two] = await Promise.all([
    pay(visitor, "frost", payment),
    pay(visitor, "frost", payment),
  ]);
  assert.deepEqual([one.status, two.status].sort(), [200, 402]);
  const { receipt } = one.status === 200 ? one.body : two.body;
  log(who, `bought the photo in ${receipt.settlementMs} ms, ${receipt.explorerUrl}`);

  const terms = { ledgerAddress: address, totalCapUsdc: "1.00", perTxCapUsdc: "0.30" };
  const approval = await visitor.expect(200, visitor.post("/api/budget/prepare", terms));
  const signedApprovalTxXdr = signTransaction(
    ledger,
    approval.unsignedTxXdr,
    approval.networkPassphrase,
  );
  const activation = { ...terms, signedApprovalTxXdr, durationHours: 24 };
  const budget = await visitor.expect(201, visitor.post("/api/budget/activate", activation));
  const replay = await visitor.post("/api/budget/activate", activation);
  assert.notEqual(replay.status, 201);
  log(who, `gave an agent 1.00 USDC, ${budget.createExplorerUrl}`);

  const agent = Keypair.fromSecret(budget.agentSecretKey);
  const tooMuch = await askPrice(visitor, "frost", agent.publicKey(), "agent-vault");
  assert.match(tooMuch.extra.escalationReason ?? "", /exceeds/);
  const buyData = async (slug: string) => {
    const offer = await askPrice(visitor, slug, agent.publicKey(), "agent-vault");
    const signedTransactionXdr = signTransaction(
      agent,
      offer.extra.unsignedTransactionXdr ?? "",
      offer.extra.networkPassphrase ?? "",
    );
    const payment = { payer: agent.publicKey(), signedTransactionXdr };
    const { content, receipt } = await visitor.expect(200, pay(visitor, slug, payment));
    assert.match(content, /_ink402Autograph/);
    log("Agent", `bought ${slug} by itself, ${receipt.explorerUrl}`);
    return JSON.parse(content);
  };
  await buyData("stellar-dex-feed");
  const fees = await buyData("stellar-fees");
  assert(fees.baseFee >= 100 && Date.now() - Date.parse(fees.readAt) < 60_000);
  const { policy } = await visitor.expect(200, visitor.call(`/api/budget/${agent.publicKey()}`));
  assert.equal(policy.spentUsdc, "0.07");
}

/** Pays the old price after it has changed, like somebody who takes a minute to approve. */
async function checkPriceDrop() {
  const who = "Price drop";
  const visitor = new Visitor();
  const { passkey, address } = await newAccount(visitor, who);
  const payment = await passkeyPayment(visitor, "ink402-promo", address, passkey);
  const priceNow = async () => {
    const { currentPriceUsdc } = await visitor.expect(
      200,
      visitor.call("/api/items/ink402-promo/preview"),
    );
    return currentPriceUsdc as string;
  };
  const before = await priceNow();
  while ((await priceNow()) === before) await new Promise((resolve) => setTimeout(resolve, 2000));
  const { receipt } = await visitor.expect(200, pay(visitor, "ink402-promo", payment));
  assert.equal(receipt.amountUsdc, before);
  log(who, `paid ${before} after it changed to ${await priceNow()}, ${receipt.explorerUrl}`);
}

async function checkAuctions() {
  const who = "Auction";
  const [seller, rival] = [new Visitor(), new Visitor()];
  const form = new FormData();
  const fields = {
    title: "My only poem",
    summary: "Sold once",
    kind: "essay",
    pricingType: "english_auction",
    priceUsdc: "1.00",
    minIncrementUsdc: "0.50",
    auctionDurationSeconds: "35",
    contentText: "Roses are red, ledgers are closed.",
  };
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  const [first, second, published] = await Promise.all([
    newAccount(seller, who),
    newAccount(rival, who),
    seller.expect(201, seller.call("/api/items", { method: "POST", body: form })),
  ]);
  const { slug } = published.item;
  log(who, `started ${slug}`);

  const isListed = async (visitor: Visitor) =>
    (await visitor.expect(200, visitor.call("/api/catalog"))).items.some(
      (item: { slug: string }) => item.slug === slug,
    );
  assert.equal(await isListed(seller), true);
  assert.equal(await isListed(rival), false);
  await rival.expect(404, rival.post(`/api/auctions/${slug}/cancel`, {}));
  await rival.expect(
    404,
    rival.call(`/api/items/${slug}`, { method: "PATCH", body: JSON.stringify({ title: "Mine" }) }),
  );

  const bid = async (visitor: Visitor, { passkey, address }: typeof first, amountUsdc: string) => {
    const path = `/api/auctions/${slug}/bid`;
    const { authEntryXdr, authEntryHashHex, signatureExpirationLedger } = await visitor.expect(
      200,
      visitor.post(`${path}/prepare`, { bidderAddress: address, amountUsdc }),
    );
    const { explorerUrl } = await visitor.expect(
      201,
      visitor.post(`${path}/submit`, {
        bidderAddress: address,
        authEntryXdr,
        signatureExpirationLedger,
        webauthn: passkey.sign(authEntryHashHex),
      }),
    );
    log(who, `bid ${amountUsdc}, ${explorerUrl}`);
  };
  await bid(seller, first, "1.00");
  await bid(rival, second, "1.50");
  const { balanceUsdc } = await seller.expect(
    200,
    seller.call(`/api/demo/account/${first.address}`),
  );
  assert.equal(balanceUsdc, "500.00", "the lower bid goes back");

  const { auction } = await seller.expect(200, seller.call(`/api/auctions/${slug}`));
  const left = auction.endTimestamp * 1000 - Date.now();
  await new Promise((resolve) => setTimeout(resolve, Math.max(0, left) + 6000));
  const ended = await seller.expect(200, seller.post(`/api/auctions/${slug}/settle`, {}));
  assert.equal(ended.settled.winner, second.address);
  assert.equal(ended.entitlementToken, undefined, "only the winner gets the token");
  log(who, `settled, ${ended.settled.explorerUrl}`);
}

const results = await Promise.allSettled([
  checkPasskeys(),
  checkLedger(),
  checkAuctions(),
  checkPriceDrop(),
]);
for (const result of results) if (result.status === "rejected") console.error(result.reason);
if (results.some(({ status }) => status === "rejected")) process.exit(1);
console.log("Everything works.");
