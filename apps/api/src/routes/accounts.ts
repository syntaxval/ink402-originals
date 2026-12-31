import { createHash, randomBytes } from "node:crypto";
import { getStellarExplorerTxUrl, STELLAR_NETWORKS } from "@ink402/shared";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { Hono } from "hono";
import { resolveRequestRpId } from "../lib/rp-id.js";
import { endSession, readSession, startSession } from "../lib/session.js";
import type { Platform } from "../platform.js";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { Ink402Store, UserProfileRecord } from "../store.js";

const CHALLENGE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const HANDLE_REGEX = /^[a-z0-9_]{3,24}$/;

interface WebAuthnProof {
  credentialId?: string;
  signatureBase64: string;
  authenticatorDataBase64: string;
  clientDataJsonBase64: string;
}

interface PendingChallenge {
  walletAddress: string;
  action: "signin" | "claim_handle";
  handle?: string;
  statement: string;
  expiresAtMs: number;
}

function sha256Hex(input: string | Buffer): string {
  return createHash("sha256").update(input).digest("hex");
}

function isValidStellarWallet(address: string): boolean {
  return StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address);
}

function normalizeHandle(raw: string): string {
  return raw.trim().replace(/^@/, "").toLowerCase();
}

async function verifyWebAuthnAssertion(params: {
  publicKeyHex: string;
  challengeBytes: Buffer;
  signatureBase64: string;
  authenticatorDataBase64: string;
  clientDataJsonBase64: string;
}): Promise<boolean> {
  const pubBytes = Buffer.from(params.publicKeyHex, "hex");
  if (pubBytes.length !== 65 || pubBytes[0] !== 0x04) return false;

  const sigBytes = Buffer.from(params.signatureBase64, "base64");
  const authData = Buffer.from(params.authenticatorDataBase64, "base64");
  const clientData = Buffer.from(params.clientDataJsonBase64, "base64");
  if (sigBytes.length !== 64 || authData.length < 37) return false;

  // Check User Present (UP) flag
  if (((authData[32] ?? 0) & 0x01) === 0) return false;

  // Check clientDataJSON binds this exact challenge as base64url
  const expectedChallengeB64Url = params.challengeBytes.toString("base64url");
  const clientDataStr = clientData.toString("utf8");
  if (!clientDataStr.includes(`"challenge":"${expectedChallengeB64Url}"`)) {
    return false;
  }

  const clientDataHash = createHash("sha256").update(clientData).digest();
  const signedData = Buffer.concat([authData, clientDataHash]);
  // WebCrypto, because Cloudflare's version of node:crypto can't check this kind of signature.
  const curve = { name: "ECDSA", namedCurve: "P-256" };
  const key = await crypto.subtle.importKey("raw", pubBytes, curve, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, sigBytes, signedData);
}

function formatPublicProfile(profile: UserProfileRecord, includePrivate = false) {
  return {
    walletAddress: profile.walletAddress,
    handle: profile.handle,
    displayName: profile.displayName,
    bio: profile.bio,
    ...(includePrivate ? { email: profile.email } : {}),
    attestationStatus: profile.attestationStatus,
    anchorTxHash: profile.anchorTxHash,
    anchorExplorerUrl: profile.anchorTxHash
      ? getStellarExplorerTxUrl(STELLAR_NETWORKS.testnet, profile.anchorTxHash)
      : null,
    updatedAtIso: profile.updatedAtIso,
  };
}

export function createAccountsRouter(deps: {
  store: Ink402Store;
  relayer: StellarTestnetRelayer | null;
  mode: "live" | "simulated";
  seededSlugs: string[];
  ensureSeeded: () => Promise<void>;
  platform: Platform;
}) {
  const { store, relayer, mode, seededSlugs, ensureSeeded, platform } = deps;
  const router = new Hono();
  const challenges = new Map<string, PendingChallenge>();

  function pruneExpiredChallenges() {
    const now = Date.now();
    for (const [k, v] of challenges.entries()) {
      if (v.expiresAtMs <= now) challenges.delete(k);
    }
  }

  /** The contract knows which devices may sign. A device that was removed there can't sign in. */
  async function findPublicKey(walletAddress: string, credentialId: string) {
    if (relayer) {
      const signers = await relayer.listPasskeySigners(walletAddress, seededSlugs).catch(() => []);
      const signer = signers.find(
        ({ kind, signerId }) => kind === "webauthn" && signerId === credentialId,
      );
      return signer?.publicKeyHex ?? null;
    }
    const profile = await store.getUserProfileByWallet(walletAddress);
    return profile?.credentialId === credentialId ? profile.publicKeyHex : null;
  }

  /** Check that the owner of the account signed this challenge. Null if not. */
  async function checkSignature(
    walletAddress: string,
    challengeHex: string,
    proof: { webauthn?: WebAuthnProof; ed25519SignatureBase64?: unknown } | null,
  ): Promise<{
    signature: string;
    credentialId: string | null;
    publicKeyHex: string | null;
  } | null> {
    const challengeBytes = Buffer.from(challengeHex, "hex");
    if (StrKey.isValidContract(walletAddress)) {
      const webauthn = proof?.webauthn;
      if (!webauthn?.signatureBase64 || !webauthn.credentialId) return null;
      const publicKeyHex = await findPublicKey(walletAddress, webauthn.credentialId);
      if (!publicKeyHex) return null;
      const isValid = await verifyWebAuthnAssertion({ ...webauthn, publicKeyHex, challengeBytes });
      return isValid
        ? {
            signature: webauthn.signatureBase64,
            credentialId: webauthn.credentialId,
            publicKeyHex,
          }
        : null;
    }
    const signature = proof?.ed25519SignatureBase64;
    if (typeof signature !== "string") return null;
    try {
      const key = Keypair.fromPublicKey(walletAddress);
      const isValid = key.verify(challengeBytes, Buffer.from(signature, "base64"));
      return isValid ? { signature, credentialId: null, publicKeyHex: null } : null;
    } catch {
      return null;
    }
  }

  /** Step 1: Request a one-time cryptographic challenge for Sign-In or Handle Attestation. */
  router.post("/challenge", async (c) => {
    await ensureSeeded();
    pruneExpiredChallenges();

    const body = (await c.req.json().catch(() => null)) as {
      walletAddress?: unknown;
      action?: unknown;
      handle?: unknown;
    } | null;

    const walletAddress = typeof body?.walletAddress === "string" ? body.walletAddress.trim() : "";
    const action = body?.action === "signin" ? "signin" : "claim_handle";
    if (!isValidStellarWallet(walletAddress)) {
      return c.json({ error: "Valid Stellar wallet address (C... or G...) is required" }, 400);
    }

    let normalizedHandle: string | undefined;
    if (action === "claim_handle") {
      normalizedHandle = typeof body?.handle === "string" ? normalizeHandle(body.handle) : "";
      if (!HANDLE_REGEX.test(normalizedHandle)) {
        return c.json(
          { error: "Handle must be 3–24 lowercase letters, numbers, or underscores" },
          400,
        );
      }
      const taken = await store.getUserProfileByHandle(normalizedHandle);
      if (taken && taken.walletAddress !== walletAddress) {
        return c.json({ error: `@${normalizedHandle} is already claimed by another wallet` }, 409);
      }
    }

    const nonce = randomBytes(16).toString("hex");
    const statement =
      action === "claim_handle"
        ? `ink402:claim:@${normalizedHandle}:${walletAddress}:${nonce}`
        : `ink402:signin:${walletAddress}:${nonce}`;
    const challengeHex = sha256Hex(statement);

    challenges.set(challengeHex, {
      walletAddress,
      action,
      handle: normalizedHandle,
      statement,
      expiresAtMs: Date.now() + CHALLENGE_TTL_MS,
    });

    const rpId = resolveRequestRpId(c);
    return c.json({ challengeHex, statement, rpId });
  });

  /**
   * Step 2: Verify cryptographic signature (WebAuthn secp256r1 OR Stellar Ed25519),
   * claim @handle instantly in Postgres, set HttpOnly session cookie, and anchor on Stellar in the background!
   */
  router.post("/claim-handle", async (c) => {
    await ensureSeeded();
    pruneExpiredChallenges();

    const body = (await c.req.json().catch(() => null)) as {
      walletAddress?: unknown;
      handle?: unknown;
      displayName?: unknown;
      email?: unknown;
      bio?: unknown;
      challengeHex?: unknown;
      webauthn?: WebAuthnProof;
      ed25519SignatureBase64?: unknown;
    } | null;

    const walletAddress = typeof body?.walletAddress === "string" ? body.walletAddress.trim() : "";
    const handle = typeof body?.handle === "string" ? normalizeHandle(body.handle) : "";
    const challengeHex = typeof body?.challengeHex === "string" ? body.challengeHex.trim() : "";

    if (!isValidStellarWallet(walletAddress) || !HANDLE_REGEX.test(handle) || !challengeHex) {
      return c.json({ error: "walletAddress, valid handle, and challengeHex are required" }, 400);
    }

    const pending = challenges.get(challengeHex);
    if (
      !pending ||
      pending.expiresAtMs <= Date.now() ||
      pending.walletAddress !== walletAddress ||
      pending.action !== "claim_handle" ||
      pending.handle !== handle
    ) {
      return c.json({ error: "Challenge expired or invalid. Please try again." }, 400);
    }
    challenges.delete(challengeHex);

    const taken = await store.getUserProfileByHandle(handle);
    if (taken && taken.walletAddress !== walletAddress) {
      return c.json({ error: `@${handle} is already claimed by another wallet` }, 409);
    }

    const signed = await checkSignature(walletAddress, challengeHex, body);
    if (!signed) {
      return c.json({ error: "Cryptographic signature verification failed" }, 401);
    }

    const displayName =
      typeof body?.displayName === "string" && body.displayName.trim().length > 0
        ? body.displayName.trim().slice(0, 64)
        : `@${handle}`;
    const email =
      // A public demo has no use for the addresses of strangers.
      !platform.isPublic && typeof body?.email === "string" && body.email.trim().length > 0
        ? body.email.trim().toLowerCase().slice(0, 120)
        : null;
    const bio =
      typeof body?.bio === "string" && body.bio.trim().length > 0
        ? body.bio.trim().slice(0, 240)
        : null;

    // 1. Instant (~0.5s): persist cryptographically attested handle in Postgres
    const profile = await store.upsertUserProfile({
      walletAddress,
      handle,
      displayName,
      email,
      bio,
      ...(signed.credentialId
        ? { credentialId: signed.credentialId, publicKeyHex: signed.publicKeyHex }
        : {}),
      attestationMessage: pending.statement,
      attestationSignature: signed.signature,
      attestationStatus: "attested",
      anchorTxHash: null,
    });

    await startSession(c, store, walletAddress, signed.credentialId);

    // 2. Background (~5s): anchor handle commitment on Stellar Testnet with $0 gas
    if (mode === "live" && relayer) {
      platform.later(
        relayer
          .anchorHandleAttestation(handle, walletAddress, seededSlugs)
          .then(({ txHash }) => store.markProfileAnchored(walletAddress, txHash))
          .catch((err) => {
            console.warn(`[accounts] Background handle anchor failed for @${handle}:`, err);
          }),
      );
    }

    return c.json(
      {
        verified: true,
        anchoringInBackground: mode === "live" && Boolean(relayer),
        profile: formatPublicProfile(profile, true),
      },
      201,
    );
  });

  /** Show that an account is yours, for example to open what it bought on another device. */
  router.post("/signin", async (c) => {
    pruneExpiredChallenges();
    const body = (await c.req.json().catch(() => null)) as {
      challengeHex?: unknown;
      webauthn?: WebAuthnProof;
      ed25519SignatureBase64?: unknown;
    } | null;
    const challengeHex = typeof body?.challengeHex === "string" ? body.challengeHex : "";
    const pending = challenges.get(challengeHex);
    if (pending?.action !== "signin") {
      return c.json({ error: "Challenge expired or invalid. Please try again." }, 400);
    }
    challenges.delete(challengeHex);
    const signed = await checkSignature(pending.walletAddress, challengeHex, body);
    if (!signed) return c.json({ error: "That signature doesn't fit this account" }, 401);
    await startSession(c, store, pending.walletAddress, signed.credentialId);
    return c.json({ walletAddress: pending.walletAddress });
  });

  /** Read current authenticated profile (from HttpOnly session cookie or ?wallet= lookup). */
  router.get("/me", async (c) => {
    await ensureSeeded();
    const session = await readSession(c, store);
    const walletParam = c.req.query("wallet")?.trim();
    // Signed in as one account, but looking at another one.
    if (session && (!walletParam || walletParam === session.walletAddress)) {
      const profile = await store.getUserProfileByWallet(session.walletAddress);
      return c.json({
        authenticated: true,
        walletAddress: session.walletAddress,
        profile: profile ? formatPublicProfile(profile, true) : null,
      });
    }

    if (walletParam && isValidStellarWallet(walletParam)) {
      const profile = await store.getUserProfileByWallet(walletParam);
      return c.json({
        authenticated: false,
        walletAddress: walletParam,
        profile: profile ? formatPublicProfile(profile, false) : null,
      });
    }

    return c.json({ authenticated: false, walletAddress: null, profile: null });
  });

  /** Cygnus-style Bidirectional Resolver: @handle ↔ C.../G... wallet address! */
  router.get("/resolve/:query", async (c) => {
    await ensureSeeded();
    const raw = c.req.param("query").trim();
    if (!raw) return c.json({ found: false }, 400);

    const profile = isValidStellarWallet(raw)
      ? await store.getUserProfileByWallet(raw)
      : await store.getUserProfileByHandle(normalizeHandle(raw));

    if (!profile?.handle) {
      return c.json({ found: false }, 404);
    }

    return c.json({
      found: true,
      profile: formatPublicProfile(profile, false),
    });
  });

  /** Update optional profile metadata (displayName, email, bio) for the signed-in session. */
  router.patch("/profile", async (c) => {
    await ensureSeeded();
    const session = await readSession(c, store);
    if (!session) return c.json({ error: "Authentication required" }, 401);

    const body = (await c.req.json().catch(() => null)) as {
      displayName?: unknown;
      email?: unknown;
      bio?: unknown;
    } | null;

    const updated = await store.upsertUserProfile({
      walletAddress: session.walletAddress,
      ...(typeof body?.displayName === "string"
        ? { displayName: body.displayName.trim().slice(0, 64) || null }
        : {}),
      ...(typeof body?.email === "string" && !platform.isPublic
        ? { email: body.email.trim().toLowerCase().slice(0, 120) || null }
        : {}),
      ...(typeof body?.bio === "string" ? { bio: body.bio.trim().slice(0, 240) || null } : {}),
    });

    return c.json({ profile: formatPublicProfile(updated, true) });
  });

  router.post("/logout", async (c) => {
    await endSession(c, store);
    return c.json({ ok: true });
  });

  return router;
}
