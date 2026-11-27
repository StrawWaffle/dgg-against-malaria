// The raffle: the pool, weighted draws, played and void, teams, entry fixes,
// campaign settings, and who may do which through the API.
import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { openDb, type Db } from "../src/db/client.js";
import { getEnv } from "../src/env.js";
import { createApp } from "../src/app.js";
import { ensureFundraiser } from "../src/seed/seed.js";
import { campaigns, donations, roles, sessions, users } from "../src/db/schema.js";
import { sha256hex } from "../src/auth/dgg.js";
import { createCampaign, draw, poolOf, resolve, setExcluded, setTeam, updateCampaign } from "../src/raffle.js";
import { donationsFor } from "../src/read.js";

const SITE = "http://localhost:4321";
const env = getEnv({ SCRAPE: "off", SUPER_ADMINS: "StrawWaffle", CORS_ORIGINS: SITE, SITE_URL: `${SITE}/dgg-against-malaria/` });
let db: Db;

/** Four donations: $10, $30 and $60 in December, one $5 in November (before the cutoff). */
function setup() {
  db = openDb(":memory:");
  ensureFundraiser(db, 8960, "Test");
  const row = (amfId: string, day: string, usdCents: number, message = "") => ({
    fundraiserId: 8960, amfId, seq: 0, day, sponsor: `Donor ${amfId}`, location: "", country: "", place: "", amount: "",
    usdCents, giftAidCents: 0, message, distribution: "", nets: 0, people: 0, autoTeam: null,
  });
  db.insert(donations).values([
    row("1", "2026-12-01", 1000), row("2", "2026-12-02", 3000, "YEE"), row("3", "2026-12-03", 6000), row("0", "2026-11-20", 500),
  ]).run();
  return createCampaign(db, 8960, { slug: "winter", name: "Winter", cutoffDay: "2026-12-01", endDay: null, state: "open" }, "StrawWaffle");
}

const fresh = () => db.select().from(campaigns).where(eq(campaigns.slug, "winter")).get()!;
const idOf = (amfId: string) => db.select().from(donations).where(eq(donations.amfId, amfId)).get()!.id;

describe("the pool and draws", () => {
  beforeEach(setup);

  it("holds only donations from the cutoff on", () => {
    expect(poolOf(db, fresh()).map((p) => p.usdCents)).toEqual([1000, 3000, 6000]);
  });

  it("weights by dollars: the number lands in the running totals", () => {
    // Running totals 1000, 4000, 10000: 3999 cents falls in the $30 ticket.
    draw(db, fresh(), "ModOne", 1, () => 3999);
    const stats = donationsFor(db, 8960, fresh()).find((d) => d.id === idOf("2"))!;
    expect(stats.status).toBe("drawn");
    expect(poolOf(db, fresh()).map((p) => p.usdCents)).toEqual([1000, 6000]);
  });

  it("draws several without repeats, and stops when the pool runs out", () => {
    const made = draw(db, fresh(), "ModOne", 5, () => 0);
    expect(made).toHaveLength(3);
    expect(() => draw(db, fresh(), "ModOne")).toThrow(/empty/);
  });

  it("puts a voided ticket back, and keeps a played one out", () => {
    const [a, b] = draw(db, fresh(), "ModOne", 2, () => 0);
    resolve(db, a!, "ModOne", "played", null);
    expect(() => resolve(db, b!, "ModOne", "voided", null)).toThrow(/why/);
    resolve(db, b!, "ModOne", "voided", "streamer had to leave");
    expect(poolOf(db, fresh()).map((p) => p.usdCents)).toEqual([3000, 6000]);
    expect(() => resolve(db, b!, "ModOne", "played", null)).toThrow(/voided already/);
    // A played draw can still be voided if it turns out wrong.
    resolve(db, a!, "ModOne", "voided", "wrong movie");
    expect(poolOf(db, fresh())).toHaveLength(3);
  });

  it("draws only while open, and a closed campaign can't change", () => {
    const [a] = draw(db, fresh(), "ModOne");
    updateCampaign(db, fresh(), { state: "paused" }, "StrawWaffle", null);
    expect(() => draw(db, fresh(), "ModOne")).toThrow(/paused/);
    resolve(db, a!, "ModOne", "played", null);
    updateCampaign(db, fresh(), { state: "closed" }, "StrawWaffle", null);
    expect(() => setTeam(db, fresh(), idOf("1"), "pepe", "ModOne", null)).toThrow(/closed/);
  });
});

describe("entries", () => {
  beforeEach(setup);

  it("sets a team, and goes back to the message's", () => {
    setTeam(db, fresh(), idOf("1"), "pepe", "ModOne", "whispered");
    expect(donationsFor(db, 8960, fresh()).find((d) => d.id === idOf("1"))!.team).toBe("pepe");
    setTeam(db, fresh(), idOf("1"), "auto", "ModOne", null);
    expect(donationsFor(db, 8960, fresh()).find((d) => d.id === idOf("1"))!.team).toBeNull();
    expect(() => setTeam(db, fresh(), idOf("0"), "pepe", "ModOne", null)).toThrow(/isn't part/);
  });

  it("leaves a ticket out and puts it back, but not while drawn", () => {
    setExcluded(db, fresh(), idOf("1"), true, "AdminOne", "refunded");
    expect(poolOf(db, fresh())).toHaveLength(2);
    setExcluded(db, fresh(), idOf("1"), false, "AdminOne", "mistake");
    const [d] = draw(db, fresh(), "ModOne", 1, () => 0);
    expect(d).toBeDefined();
    expect(() => setExcluded(db, fresh(), idOf("1"), true, "AdminOne", "x")).toThrow(/void the draw/);
  });

  it("refuses an end day before the cutoff", () => {
    expect(() => updateCampaign(db, fresh(), { endDay: "2026-11-01" }, "StrawWaffle", null)).toThrow(/before the cutoff/);
  });
});

describe("the raffle API", () => {
  let app: ReturnType<typeof createApp>;

  /** A signed-in session for `username`, made directly in the database. */
  function cookieFor(username: string, role?: "admin" | "moderator") {
    const user = db.insert(users).values({ dggUserId: username, username, createdAt: 0, lastSeenAt: 0 }).returning().get();
    db.insert(sessions).values({ tokenHash: sha256hex(`t-${username}`), userId: user.id, createdAt: 0, expiresAt: Date.now() + 60_000 }).run();
    if (role) db.insert(roles).values({ username: username.toLowerCase(), role, grantedBy: "StrawWaffle", grantedAt: 0 }).run();
    return `raffle_session=t-${username}`;
  }
  const as = (cookie: string | null, method = "POST", body?: unknown) => ({
    method,
    headers: { origin: SITE, ...(cookie ? { cookie } : {}), "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  beforeEach(() => {
    setup();
    app = createApp(db, env);
  });

  it("lets a moderator draw and resolve, and logs it in public", async () => {
    const mod = cookieFor("ModOne", "moderator");
    const res = await app.request("/api/campaigns/winter/draws", as(mod, "POST", { count: 2 }));
    expect(res.status).toBe(201);
    const made = await res.json();
    expect(made).toHaveLength(2);
    expect(made[0]).toMatchObject({ campaign: "winter", byName: "ModOne", outcome: "pending", poolCount: 3, poolCents: 10000 });
    expect(made[1].poolCount).toBe(2);
    expect((await app.request(`/api/draws/${made[0].id}/played`, as(mod))).status).toBe(200);
    expect((await app.request(`/api/draws/${made[1].id}/void`, as(mod, "POST", {}))).status).toBe(400);
    expect((await app.request(`/api/draws/${made[1].id}/void`, as(mod, "POST", { reason: "no stream" }))).status).toBe(200);

    const log = await (await app.request("/api/audit")).json();
    expect(log.map((a: { action: string }) => a.action)).toEqual(["draw.void", "draw.played", "draw", "draw", "campaign.create"]);
    const camp = await (await app.request("/api/campaigns/winter")).json();
    expect(camp.stats).toMatchObject({ played: 1, drawn: 0, pool: { count: 2 } });
    expect(camp.draws.map((d: { outcome: string }) => d.outcome).sort()).toEqual(["played", "voided"]);
  });

  it("keeps campaign settings and entry fixes to admins", async () => {
    const mod = cookieFor("ModOne", "moderator");
    const admin = cookieFor("AdminOne", "admin");
    const id = idOf("1");
    expect((await app.request(`/api/campaigns/winter/entries/${id}/team`, as(mod, "POST", { team: "pepe" }))).status).toBe(200);
    expect((await app.request(`/api/campaigns/winter/entries/${id}/exclude`, as(mod, "POST", { reason: "x" }))).status).toBe(403);
    expect((await app.request(`/api/campaigns/winter/entries/${id}/exclude`, as(admin, "POST", {}))).status).toBe(400);
    expect((await app.request(`/api/campaigns/winter/entries/${id}/exclude`, as(admin, "POST", { reason: "refund" }))).status).toBe(200);

    const make = { slug: "Spring-27", name: "Spring", cutoffDay: "2027-03-01" };
    expect((await app.request("/api/campaigns", as(mod, "POST", make))).status).toBe(403);
    expect((await app.request("/api/campaigns", as(admin, "POST", make))).status).toBe(201);
    expect((await app.request("/api/campaigns", as(admin, "POST", make))).status).toBe(409);
    const spring = await (await app.request("/api/campaigns/spring-27")).json();
    expect(spring).toMatchObject({ state: "paused", endDay: null });
    expect((await app.request("/api/campaigns/spring-27", as(admin, "PATCH", { state: "open", reason: "go" }))).status).toBe(200);
    expect((await app.request("/api/campaigns/spring-27", as(admin, "PATCH", { cutoffDay: "2027-02-30" }))).status).toBe(400);
  });

  it("refuses viewers, strangers and other sites", async () => {
    const viewer = cookieFor("Viewer1");
    expect((await app.request("/api/campaigns/winter/draws", as(null))).status).toBe(401);
    expect((await app.request("/api/campaigns/winter/draws", as(viewer))).status).toBe(403);
    const mod = cookieFor("ModOne", "moderator");
    const elsewhere = await app.request("/api/campaigns/winter/draws", {
      method: "POST", headers: { origin: "https://evil.example", cookie: mod, "content-type": "application/json" }, body: "{}",
    });
    expect(elsewhere.status).toBe(403);
    expect((await app.request("/api/campaigns/nope/draws", as(mod))).status).toBe(404);
    expect((await app.request("/api/draws/abc/played", as(mod))).status).toBe(404);
  });
});
