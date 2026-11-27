import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { Db } from "../db/client.js";
import type { ServerEnv } from "../env.js";
import {
  endSession, finishSignIn, SESSION_COOKIE, SESSION_TTL_MS, SignInError, signInEnabled, startSignIn, viewerFor, type Viewer,
} from "../auth/dgg.js";
import { can, permissionsOf, ROLE_NAMES, type Permission } from "../auth/permissions.js";

export type AppEnv = { Variables: { viewer: Viewer | null } };

/** Reads the session cookie on every request. */
export const withViewer = (db: Db, env: ServerEnv) =>
  createMiddleware<AppEnv>(async (c, next) => {
    c.set("viewer", viewerFor(db, env, getCookie(c, SESSION_COOKIE)));
    await next();
  });

/** 401 when signed out, 403 without the permission. */
export const requirePermission = (permission: Permission) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const viewer = c.get("viewer");
    if (!viewer) return c.json({ error: "Sign in first." }, 401);
    if (!can(viewer.role, permission)) return c.json({ error: "You don't have permission to do that." }, 403);
    await next();
  });

/**
 * Changes only from the site itself. Browsers always send Origin on POST and
 * DELETE, so a page elsewhere can't act with a conductor's cookie.
 */
export const sameSiteWrites = (env: ServerEnv) =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.method !== "OPTIONS") {
      const origin = c.req.header("origin");
      if (!origin || !env.CORS_ORIGINS.includes(origin)) return c.json({ error: "Not from this site." }, 403);
    }
    await next();
  });

export function authRoutes(db: Db, env: ServerEnv, http: typeof fetch = fetch) {
  const site = new URL(env.SITE_URL);
  const secure = env.DGG_REDIRECT_URI.startsWith("https://");
  /** Back to the site: the page that sent you, else the front page. */
  const back = (next: string, params: Record<string, string> = {}) => {
    const url = new URL(next || site.pathname, site.origin);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    return url.toString();
  };

  return new Hono<AppEnv>()
    .get("/auth/signin", (c) => {
      if (!signInEnabled(env)) return c.json({ error: "Sign-in isn't set up on this server." }, 503);
      return c.redirect(startSignIn(db, env, c.req.query("next") ?? ""), 302);
    })

    .get("/auth/callback", async (c) => {
      const code = c.req.query("code");
      const state = c.req.query("state");
      if (!code || !state) return c.redirect(back("", { signin: "cancelled" }), 302);
      try {
        const done = await finishSignIn(db, env, code, state, http);
        setCookie(c, SESSION_COOKIE, done.sessionToken, {
          httpOnly: true, secure, sameSite: "Lax", path: "/", maxAge: SESSION_TTL_MS / 1000,
        });
        return c.redirect(back(done.next), 302);
      } catch (e) {
        if (!(e instanceof SignInError)) console.error("Sign-in failed:", e);
        const message = e instanceof SignInError ? e.message : "Sign-in failed. Please try again.";
        return c.redirect(back("", { signin: "failed", reason: message }), 302);
      }
    })

    .post("/auth/signout", (c) => {
      endSession(db, getCookie(c, SESSION_COOKIE));
      deleteCookie(c, SESSION_COOKIE, { path: "/", secure });
      return c.json({ ok: true });
    })

    .get("/api/me", (c) => {
      const viewer = c.get("viewer");
      return c.json({
        signInEnabled: signInEnabled(env),
        user: viewer ? { username: viewer.username } : null,
        role: viewer?.role ?? null,
        roleName: viewer?.role ? ROLE_NAMES[viewer.role] : null,
        permissions: permissionsOf(viewer?.role ?? null),
      });
    });
}
