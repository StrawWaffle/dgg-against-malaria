// Sign-in end to end against dev/dgg-oauth (the destiny.gg stand-in), then
// what each role may do with conductors and the audit log.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { openDb, type Db } from "../src/db/client.js";
import { getEnv } from "../src/env.js";
import { createApp } from "../src/app.js";
import { ensureFundraiser } from "../src/seed/seed.js";
import { codeChallenge, safeNext } from "../src/auth/dgg.js";

const PORT = 18789;
const STANDIN = `http://127.0.0.1:${PORT}`;
const SITE = "http://localhost:4321";
let standin: ChildProcess;
let db: Db;
let app: ReturnType<typeof createApp>;

const env = getEnv({
  SCRAPE: "off",
  DGG_CLIENT_ID: "dev-client",
  DGG_CLIENT_SECRET: "dev-secret",
  DGG_ORIGIN: STANDIN,
  DGG_REDIRECT_URI: "http://localhost:8790/auth/callback",
  SUPER_ADMINS: "StrawWaffle",
  SITE_URL: `${SITE}/dgg-against-malaria/`,
  CORS_ORIGINS: SITE,
});

beforeAll(async () => {
  standin = spawn(process.execPath, [fileURLToPath(new URL("../../dev/dgg-oauth/server.mjs", import.meta.url))], {
    env: { ...process.env, PORT: String(PORT), DGG_CLIENT_ID: "dev-client", DGG_CLIENT_SECRET: "dev-secret" },
    stdio: "ignore",
  });
  for (let i = 0; i < 50; i++) {
    if (await fetch(`${STANDIN}/health`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  db = openDb(":memory:");
  ensureFundraiser(db, 8960, "Test");
  app = createApp(db, env);
});

afterAll(() => standin?.kill());

/** Signs in as `username` through the stand-in. Returns the session cookie. */
async function signIn(username: string, next = "/dgg-against-malaria/conduct/") {
  const start = await app.request(`/auth/signin?next=${encodeURIComponent(next)}`);
  expect(start.status).toBe(302);
  const authorize = new URL(start.headers.get("location")!);
  expect(authorize.origin).toBe(STANDIN);
  const form = new URLSearchParams(authorize.searchParams);
  form.set("username", username);
  form.set("roles", "USER");
  const granted = await fetch(`${STANDIN}/oauth/authorize`, { method: "POST", body: form, redirect: "manual" });
  const back = new URL(granted.headers.get("location")!);
  const done = await app.request(`/auth/callback${back.search}`);
  expect(done.status).toBe(302);
  expect(done.headers.get("location")).toBe(`${SITE}${next}`);
  const cookie = done.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/i);
  return cookie.split(";")[0]!;
}

const as = (cookie: string | null, method = "GET", body?: unknown) => ({
  method,
  headers: { origin: SITE, ...(cookie ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}) },
  body: body ? JSON.stringify(body) : undefined,
});

describe("sign-in", () => {
  it("matches destiny.gg's code challenge", () => {
    // base64 of the hex digest's characters, not of its bytes
    expect(codeChallenge("v", "s")).toMatch(/^[A-Za-z0-9+/]+=*$/);
    expect(Buffer.from(codeChallenge("v", "s"), "base64").toString()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses redirects off the site", () => {
    expect(safeNext("//evil.example")).toBe("");
    expect(safeNext("https://evil.example")).toBe("");
    expect(safeNext("/\\evil")).toBe("");
    expect(safeNext("/dgg-against-malaria/conduct/")).toBe("/dgg-against-malaria/conduct/");
  });

  it("signs the super admin in and says who they are", async () => {
    const cookie = await signIn("StrawWaffle");
    const me = await (await app.request("/api/me", as(cookie))).json();
    expect(me).toMatchObject({ user: { username: "StrawWaffle" }, role: "super", roleName: "Super admin" });
    expect(me.permissions).toContain("manageAdmins");
  });

  it("uses a state only once", async () => {
    const start = await app.request("/auth/signin");
    const authorize = new URL(start.headers.get("location")!);
    const form = new URLSearchParams(authorize.searchParams);
    form.set("username", "Somebody");
    const back = new URL((await fetch(`${STANDIN}/oauth/authorize`, { method: "POST", body: form, redirect: "manual" })).headers.get("location")!);
    await app.request(`/auth/callback${back.search}`);
    const again = await app.request(`/auth/callback${back.search}`);
    expect(again.headers.get("location")).toContain("signin=failed");
  });

  it("treats a stranger as a viewer and signs out", async () => {
    const cookie = await signIn("Viewer1");
    expect((await (await app.request("/api/me", as(cookie))).json()).role).toBeNull();
    expect((await app.request("/auth/signout", as(cookie, "POST"))).status).toBe(200);
    expect((await (await app.request("/api/me", as(cookie))).json()).user).toBeNull();
  });
});

describe("settings", () => {
  it("refuses a fake destiny.gg once the API is served over https", () => {
    expect(() => getEnv({ DGG_REDIRECT_URI: "https://raffle-api.strawwaffle.dev/auth/callback", DGG_ORIGIN: "http://dgg-oauth:8789" }))
      .toThrow(/www\.destiny\.gg/);
    expect(getEnv({ DGG_REDIRECT_URI: "https://raffle-api.strawwaffle.dev/auth/callback" }).DGG_ORIGIN).toBe("https://www.destiny.gg");
  });
});

describe("conductors", () => {
  let superCookie: string;
  let adminCookie: string;
  let modCookie: string;

  beforeAll(async () => {
    superCookie = await signIn("StrawWaffle");
    adminCookie = await signIn("AdminOne");
    modCookie = await signIn("ModOne");
  });

  it("lets the super admin add an admin, and the admin add a moderator", async () => {
    expect((await app.request("/api/conductors", as(superCookie, "POST", { username: "AdminOne", role: "admin" }))).status).toBe(201);
    expect((await (await app.request("/api/me", as(adminCookie))).json()).role).toBe("admin");
    expect((await app.request("/api/conductors", as(adminCookie, "POST", { username: "ModOne", role: "moderator" }))).status).toBe(201);
    expect((await (await app.request("/api/me", as(modCookie))).json()).permissions).toEqual(["conduct"]);
  });

  it("stops admins from making or removing admins", async () => {
    const res = await app.request("/api/conductors", as(adminCookie, "POST", { username: "Another", role: "admin" }));
    expect(res.status).toBe(403);
    expect((await app.request("/api/conductors/adminone", as(adminCookie, "DELETE"))).status).toBe(403);
    // Nor demote an admin to moderator.
    expect((await app.request("/api/conductors", as(adminCookie, "POST", { username: "AdminOne", role: "moderator" }))).status).toBe(403);
  });

  it("stops moderators from managing anyone", async () => {
    expect((await app.request("/api/conductors", as(modCookie))).status).toBe(403);
    expect((await app.request("/api/conductors", as(modCookie, "POST", { username: "Pal", role: "moderator" }))).status).toBe(403);
  });

  it("keeps super admins out of the database", async () => {
    expect((await app.request("/api/conductors", as(superCookie, "POST", { username: "strawwaffle", role: "admin" }))).status).toBe(409);
    expect((await app.request("/api/conductors/strawwaffle", as(superCookie, "DELETE"))).status).toBe(403);
  });

  it("checks usernames", async () => {
    const res = await app.request("/api/conductors", as(superCookie, "POST", { username: "no spaces!", role: "moderator" }));
    expect(res.status).toBe(400);
  });

  it("lists conductors for admins, and removing a moderator takes effect at once", async () => {
    const list = await (await app.request("/api/conductors", as(adminCookie))).json();
    expect(list.map((r: { username: string; role: string }) => `${r.username}:${r.role}`)).toEqual(
      ["StrawWaffle:super", "AdminOne:admin", "ModOne:moderator"],
    );
    expect((await app.request("/api/conductors/ModOne", as(adminCookie, "DELETE"))).status).toBe(200);
    expect((await (await app.request("/api/me", as(modCookie))).json()).role).toBeNull();
  });

  it("logs every change, shown only to admins", async () => {
    const full = await (await app.request("/api/audit", as(adminCookie))).json();
    expect(full.map((a: { action: string }) => a.action)).toEqual(["conductor.remove", "conductor.add", "conductor.add"]);
    expect(full[2]).toMatchObject({ actor: "StrawWaffle", target: "conductor:adminone", detail: { from: null, to: "admin" } });
    const open = await (await app.request("/api/audit")).json();
    expect(open).toEqual([]);
  });

  it("refuses changes from other sites and without signing in", async () => {
    const elsewhere = await app.request("/api/conductors", {
      method: "POST", headers: { origin: "https://evil.example", cookie: superCookie, "content-type": "application/json" },
      body: JSON.stringify({ username: "Mallory", role: "admin" }),
    });
    expect(elsewhere.status).toBe(403);
    expect((await app.request("/api/conductors", as(null, "POST", { username: "Mallory", role: "admin" }))).status).toBe(401);
  });
});
