// destiny.gg sign-in, the same flow as dgg-radio and dgg-awards. destiny.gg's
// code challenge is not PKCE: base64(sha256hex(verifier + sha256hex(secret))),
// where the outer Base64 encodes the hex characters themselves.
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lt } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { oauthStates, roles, sessions, users } from "../db/schema.js";
import type { ServerEnv } from "../env.js";
import type { Role } from "./permissions.js";

export const SESSION_COOKIE = "raffle_session";
const LOGIN_TTL_MS = 5 * 60_000;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

export class SignInError extends Error {}

const TokenResponse = z.object({ access_token: z.string().min(1) });
const UserInfo = z.object({
  username: z.string().min(1),
  userId: z.union([z.number(), z.string()]).transform(String),
});

export const sha256hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");
const token = (bytes = 32) => randomBytes(bytes).toString("base64url");

export function codeChallenge(verifier: string, secret: string) {
  return Buffer.from(sha256hex(verifier + sha256hex(secret)), "utf8").toString("base64");
}

export const signInEnabled = (env: ServerEnv) => Boolean(env.DGG_CLIENT_ID && env.DGG_CLIENT_SECRET);

/**
 * Where to go after signing in: a path on the site, or the site's front page.
 * Anything that could lead off the site ("//evil.example", "https://…") is
 * refused, so `next` can't be used for an open redirect.
 */
export function safeNext(next: string | undefined | null): string {
  if (!next || next.length > 512) return "";
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "";
  if (/[\u0000-\u001f\\]/.test(next)) return "";
  return next;
}

/** The URL to send the browser to, and the state it will bring back. */
export function startSignIn(db: Db, env: ServerEnv, next: string, now = Date.now()) {
  const state = token();
  const verifier = token(48);
  db.delete(oauthStates).where(lt(oauthStates.expiresAt, now)).run();
  db.insert(oauthStates).values({ stateHash: sha256hex(state), verifier, next: safeNext(next), expiresAt: now + LOGIN_TTL_MS }).run();
  const url = new URL("/oauth/authorize", env.DGG_AUTHORIZE_ORIGIN ?? env.DGG_ORIGIN);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", env.DGG_CLIENT_ID);
  url.searchParams.set("redirect_uri", env.DGG_REDIRECT_URI);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge(verifier, env.DGG_CLIENT_SECRET));
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

/**
 * Finishes a sign-in: checks the state, trades the code for a token, asks
 * destiny.gg who it is, and starts a session. Returns the session token
 * (only its hash is stored) and where to go next.
 */
export async function finishSignIn(db: Db, env: ServerEnv, code: string, state: string, http: typeof fetch = fetch, now = Date.now()) {
  const pending = db.delete(oauthStates)
    .where(and(eq(oauthStates.stateHash, sha256hex(state)), gt(oauthStates.expiresAt, now)))
    .returning().get();
  if (!pending) throw new SignInError("This sign-in expired or was already used. Please try again.");

  const tokenUrl = new URL("/oauth/token", env.DGG_ORIGIN);
  tokenUrl.searchParams.set("grant_type", "authorization_code");
  tokenUrl.searchParams.set("code", code);
  tokenUrl.searchParams.set("client_id", env.DGG_CLIENT_ID);
  tokenUrl.searchParams.set("redirect_uri", env.DGG_REDIRECT_URI);
  tokenUrl.searchParams.set("code_verifier", pending.verifier);
  const tokenRes = await http(tokenUrl, { signal: AbortSignal.timeout(8_000) });
  const tok = TokenResponse.safeParse(await tokenRes.json().catch(() => null));
  if (!tokenRes.ok || !tok.success) throw new SignInError("destiny.gg couldn't complete the sign-in.");

  const infoUrl = new URL("/api/userinfo", env.DGG_ORIGIN);
  infoUrl.searchParams.set("token", tok.data.access_token);
  const infoRes = await http(infoUrl, { signal: AbortSignal.timeout(8_000) });
  const info = UserInfo.safeParse(await infoRes.json().catch(() => null));
  if (!infoRes.ok || !info.success) throw new SignInError("destiny.gg sent back a profile this site can't read.");

  const user = db.insert(users)
    .values({ dggUserId: info.data.userId, username: info.data.username, createdAt: now, lastSeenAt: now })
    .onConflictDoUpdate({ target: users.dggUserId, set: { username: info.data.username, lastSeenAt: now } })
    .returning().get();

  const sessionToken = token();
  db.delete(sessions).where(lt(sessions.expiresAt, now)).run();
  db.insert(sessions).values({ tokenHash: sha256hex(sessionToken), userId: user.id, createdAt: now, expiresAt: now + SESSION_TTL_MS }).run();
  return { sessionToken, next: pending.next, username: user.username };
}

export interface Viewer {
  userId: number;
  username: string;
  role: Role | null;
}

/** Who a session token belongs to, and their role right now. */
export function viewerFor(db: Db, env: ServerEnv, sessionToken: string | undefined, now = Date.now()): Viewer | null {
  if (!sessionToken) return null;
  const row = db.select({ userId: users.id, username: users.username }).from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, sha256hex(sessionToken)), gt(sessions.expiresAt, now))).get();
  if (!row) return null;
  return { ...row, role: roleOf(db, env, row.username) };
}

/** A super admin from the settings, else the conductor role in the database. Changes apply at once. */
export function roleOf(db: Db, env: ServerEnv, username: string): Role | null {
  const name = username.toLowerCase();
  if (env.SUPER_ADMINS.some((s) => s.toLowerCase() === name)) return "super";
  return db.select().from(roles).where(eq(roles.username, name)).get()?.role ?? null;
}

export function endSession(db: Db, sessionToken: string | undefined) {
  if (sessionToken) db.delete(sessions).where(eq(sessions.tokenHash, sha256hex(sessionToken))).run();
}
