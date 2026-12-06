import { createHash, createPublicKey, randomBytes, verify as verifyCrypto } from "node:crypto";
import { getStellarExplorerTxUrl, STELLAR_NETWORKS } from "@ink402/shared";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { type Context, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { resolveRequestRpId } from "../lib/rp-id.js";
import type { StellarTestnetRelayer } from "../stellar-testnet.js";
import type { Ink402Store, UserProfileRecord } from "../store.js";

const SESSION_COOKIE_NAME = "ink402_session";
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const CHALLENGE_TTL_MS = 2 * 60 * 1000; // 2 minutes
const HANDLE_REGEX = /^[a-z0-9_]{3,24}$/;

// Standard 26-byte SPKI DER prefix for uncompressed NIST P-256 (secp256r1) public keys
const P256_SPKI_PREFIX = Buffer.from("3059301306072a8648ce3d020106082a8648ce3d030107034200", "hex");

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

function verifyWebAuthnAssertion(params: {
  publicKeyHex: string;
  challengeBytes: Buffer;
  signatureBase64: string;
  authenticatorDataBase64: string;
  clientDataJsonBase64: string;
}): boolean {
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
  const spkiDer = Buffer.concat([P256_SPKI_PREFIX, pubBytes]);
  const keyObj = createPublicKey({ key: spkiDer, format: "der", type: "spki" });

  return verifyCrypto("sha256", signedData, { key: keyObj, dsaEncoding: "ieee-p1363" }, sigBytes);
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
}) {
  const { store, relayer, mode, seededSlugs, ensureSeeded } = deps;
  const router = new Hono();
  const challenges = new Map<string, PendingChallenge>();

  function pruneExpiredChallenges() {
    const now = Date.now();
    for (const [k, v] of challenges.entries()) {
      if (v.expiresAtMs <= now) challenges.delete(k);
    }
  }

  async function resolvePublicKeyHexForWallet(
    walletAddress: string,
    credentialId?: string,
  ): Promise<string | null> {
    const existing = await store.getUserProfileByWallet(walletAddress);
    if (existing?.publicKeyHex && (!credentialId || existing.credentialId === credentialId)) {
      return existing.publicKeyHex;
    }
    if (mode === "live" && relayer && StrKey.isValidContract(walletAddress)) {
      try {
        const signers = await relayer.listPasskeySigners(walletAddress, seededSlugs);
        const match = credentialId
          ? signers.find((s) => s.kind === "webauthn" && s.signerId === credentialId)
          : signers.find((s) => s.kind === "webauthn");
        if (match) return match.publicKeyHex;
      } catch {
        return existing?.publicKeyHex ?? null;
      }
    }
    return existing?.publicKeyHex ?? null;
  }

  async function issueSessionCookie(
    c: Context,
    walletAddress: string,
    credentialId: string | null,
  ) {
    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = sha256Hex(rawToken);
    const expiresAtIso = new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString();
    await store.createSession({ tokenHash, walletAddress, credentialId, expiresAtIso });
    setCookie(c, SESSION_COOKIE_NAME, rawToken, {
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
      maxAge: SESSION_TTL_SECONDS,
    });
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
      publicKeyHex?: unknown;
      webauthn?: {
        credentialId?: string;
        signatureBase64: string;
        authenticatorDataBase64: string;
        clientDataJsonBase64: string;
      };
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

    const challengeBytes = Buffer.from(challengeHex, "hex");
    let verified = false;
    let attestationSignature = "";
    let credentialId: string | null = null;
    let resolvedPubKeyHex: string | null = null;

    if (StrKey.isValidContract(walletAddress)) {
      if (!body?.webauthn?.signatureBase64) {
        return c.json({ error: "Passkey WebAuthn assertion is required for C... wallets" }, 400);
      }
      credentialId = body.webauthn.credentialId ?? null;
      resolvedPubKeyHex =
        (await resolvePublicKeyHexForWallet(walletAddress, credentialId ?? undefined)) ??
        (typeof body.publicKeyHex === "string" && /^04[0-9a-f]{128}$/i.test(body.publicKeyHex)
          ? body.publicKeyHex
          : null);
      if (!resolvedPubKeyHex) {
        return c.json(
          { error: "Could not resolve registered P-256 public key for this Passkey Smart Account" },
          400,
        );
      }
      verified = verifyWebAuthnAssertion({
        publicKeyHex: resolvedPubKeyHex,
        challengeBytes,
        signatureBase64: body.webauthn.signatureBase64,
        authenticatorDataBase64: body.webauthn.authenticatorDataBase64,
        clientDataJsonBase64: body.webauthn.clientDataJsonBase64,
      });
      attestationSignature = body.webauthn.signatureBase64;
    } else if (StrKey.isValidEd25519PublicKey(walletAddress)) {
      const sigB64 =
        typeof body?.ed25519SignatureBase64 === "string" ? body.ed25519SignatureBase64.trim() : "";
      if (!sigB64) {
        return c.json({ error: "ed25519SignatureBase64 is required for G... wallets" }, 400);
      }
      try {
        const kp = Keypair.fromPublicKey(walletAddress);
        verified = kp.verify(challengeBytes, Buffer.from(sigB64, "base64"));
        attestationSignature = sigB64;
      } catch {
        verified = false;
      }
    }

    if (!verified) {
      return c.json({ error: "Cryptographic signature verification failed" }, 401);
    }

    const displayName =
      typeof body?.displayName === "string" && body.displayName.trim().length > 0
        ? body.displayName.trim().slice(0, 64)
        : `@${handle}`;
    const email =
      typeof body?.email === "string" && body.email.trim().length > 0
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
      credentialId,
      publicKeyHex: resolvedPubKeyHex,
      attestationMessage: pending.statement,
      attestationSignature,
      attestationStatus: "attested",
      anchorTxHash: null,
    });

    await issueSessionCookie(c, walletAddress, credentialId);

    // 2. Background (~5s): anchor handle commitment on Stellar Testnet with $0 gas
    if (mode === "live" && relayer) {
      void relayer
        .anchorHandleAttestation(handle, walletAddress, seededSlugs)
        .then(({ txHash }) => store.markProfileAnchored(walletAddress, txHash))
        .catch((err) => {
          console.warn(`[accounts] Background handle anchor failed for @${handle}:`, err);
        });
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

  /** Read current authenticated profile (from HttpOnly session cookie or ?wallet= lookup). */
  router.get("/me", async (c) => {
    await ensureSeeded();
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (rawCookie) {
      const session = await store.getSession(sha256Hex(rawCookie));
      if (session) {
        const profile = await store.getUserProfileByWallet(session.walletAddress);
        return c.json({
          authenticated: true,
          walletAddress: session.walletAddress,
          profile: profile ? formatPublicProfile(profile, true) : null,
        });
      }
    }

    const walletParam = c.req.query("wallet")?.trim();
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
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (!rawCookie) return c.json({ error: "Authentication required" }, 401);
    const session = await store.getSession(sha256Hex(rawCookie));
    if (!session) return c.json({ error: "Session expired" }, 401);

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
      ...(typeof body?.email === "string"
        ? { email: body.email.trim().toLowerCase().slice(0, 120) || null }
        : {}),
      ...(typeof body?.bio === "string" ? { bio: body.bio.trim().slice(0, 240) || null } : {}),
    });

    return c.json({ profile: formatPublicProfile(updated, true) });
  });

  router.post("/logout", async (c) => {
    const rawCookie = getCookie(c, SESSION_COOKIE_NAME);
    if (rawCookie) {
      await store.deleteSession(sha256Hex(rawCookie));
    }
    deleteCookie(c, SESSION_COOKIE_NAME, { path: "/" });
    return c.json({ ok: true });
  });

  return router;
}
