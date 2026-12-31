import { createHash, randomBytes } from "node:crypto";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Ink402Store, UserSessionRecord } from "../store.js";

const COOKIE = "ink402_session";
const SESSION_SECONDS = 60 * 60 * 24 * 30;

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export const isHttps = (c: Context) => new URL(c.req.url).protocol === "https:";

/** Only call this after the person has proven that the account is theirs. */
export async function startSession(
  c: Context,
  store: Ink402Store,
  walletAddress: string,
  credentialId: string | null = null,
): Promise<void> {
  if (await isSignedIn(c, store, walletAddress)) return;
  const token = randomBytes(32).toString("base64url");
  const expiresAtIso = new Date(Date.now() + SESSION_SECONDS * 1000).toISOString();
  await store.createSession({ tokenHash: hash(token), walletAddress, credentialId, expiresAtIso });
  setCookie(c, COOKIE, token, {
    httpOnly: true,
    secure: isHttps(c),
    sameSite: "Lax",
    path: "/",
    maxAge: SESSION_SECONDS,
  });
}

export async function readSession(
  c: Context,
  store: Ink402Store,
): Promise<UserSessionRecord | null> {
  const token = getCookie(c, COOKIE);
  return token ? store.getSession(hash(token)) : null;
}

export const isSignedIn = async (c: Context, store: Ink402Store, walletAddress: string) =>
  (await readSession(c, store))?.walletAddress === walletAddress;

export async function endSession(c: Context, store: Ink402Store): Promise<void> {
  const token = getCookie(c, COOKIE);
  if (token) await store.deleteSession(hash(token));
  deleteCookie(c, COOKIE, { path: "/" });
}
