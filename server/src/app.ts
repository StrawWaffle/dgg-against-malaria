// The HTTP API. Reading is public; changes need a signed-in conductor.
import { Hono } from "hono";
import { cors } from "hono/cors";
import type { UpgradeWebSocket } from "hono/ws";
import type { Db } from "./db/client.js";
import type { ServerEnv } from "./env.js";
import { live } from "./live.js";
import {
  campaignBySlug, campaignStats, daily, donationsFor, drawsFor, featuredCampaign, publicCampaign, summary,
} from "./read.js";
import { campaigns } from "./db/schema.js";
import { desc, eq } from "drizzle-orm";
import { readAudit, record } from "./audit.js";
import { can } from "./auth/permissions.js";
import { authRoutes, requirePermission, sameSiteWrites, withViewer, type AppEnv } from "./routes/auth.js";
import { conductorRoutes } from "./routes/conductors.js";
import { raffleRoutes } from "./routes/raffle.js";
import { RaffleError } from "./raffle.js";

export interface AppOptions {
  upgradeWebSocket?: UpgradeWebSocket;
  /** Runs an AMF read now, for admins. Absent when reads are off. */
  readNow?: (kind: "head" | "full") => Promise<unknown>;
  /** For tests: what the server uses to reach destiny.gg. */
  http?: typeof fetch;
}

export function createApp(db: Db, env: ServerEnv, opts: AppOptions = {}) {
  const fid = env.FUNDRAISER_ID;
  const app = new Hono<AppEnv>();

  // Signed-in requests carry a cookie, so only the site's own origins get CORS, with credentials.
  const corsed = cors({ origin: env.CORS_ORIGINS, allowMethods: ["GET", "POST", "PATCH", "DELETE"], credentials: true, maxAge: 3600 });
  app.use("/api/*", corsed);
  app.use("/auth/*", corsed);
  app.use("*", sameSiteWrites(env));
  app.use("*", withViewer(db, env));
  app.route("/", authRoutes(db, env, opts.http));
  app.route("/", conductorRoutes(db, env));
  app.route("/", raffleRoutes(db, env));
  app.onError((err, c) => {
    if (err instanceof RaffleError) return c.json({ error: err.message }, err.status);
    console.error(err);
    return c.json({ error: "Something went wrong." }, 500);
  });

  app.get("/api/health", (c) => c.json({ ok: true, watching: live.count }));

  app.get("/api/summary", (c) => c.json(summary(db, fid)));

  app.get("/api/campaigns", (c) => {
    const list = db.select().from(campaigns).where(eq(campaigns.fundraiserId, fid)).orderBy(desc(campaigns.cutoffDay)).all();
    return c.json(list.map((camp) => ({ ...publicCampaign(camp), stats: campaignStats(donationsFor(db, fid, camp)) })));
  });

  app.get("/api/campaigns/:slug", (c) => {
    const camp = campaignBySlug(db, c.req.param("slug"));
    if (!camp || camp.fundraiserId !== fid) return c.json({ error: "No such campaign." }, 404);
    return c.json({ ...publicCampaign(camp), stats: campaignStats(donationsFor(db, fid, camp)), draws: drawsFor(db, camp, 50) });
  });

  app.get("/api/campaigns/:slug/draws", (c) => {
    const camp = campaignBySlug(db, c.req.param("slug"));
    if (!camp || camp.fundraiserId !== fid) return c.json({ error: "No such campaign." }, 404);
    const limit = Math.min(1000, Math.max(1, Number(c.req.query("limit")) || 100));
    return c.json(drawsFor(db, camp, limit));
  });

  /** Every donation, newest first. ?campaign=slug reads teams and status as that campaign has them. */
  app.get("/api/donations", (c) => {
    const slug = c.req.query("campaign");
    const camp = slug ? campaignBySlug(db, slug) : featuredCampaign(db, fid);
    if (slug && (!camp || camp.fundraiserId !== fid)) return c.json({ error: "No such campaign." }, 404);
    return c.json({ campaign: camp?.slug ?? null, donations: donationsFor(db, fid, camp) });
  });

  app.get("/api/daily", (c) => c.json(daily(db, fid, c.req.query("from"), c.req.query("to"))));

  /** Public entries for everyone; admins see the whole log. */
  app.get("/api/audit", (c) => {
    const limit = Math.min(1000, Math.max(1, Number(c.req.query("limit")) || 100));
    return c.json(readAudit(db, { full: can(c.get("viewer")?.role ?? null, "readFullAudit"), limit }));
  });

  app.post("/api/jobs/read-amf", requirePermission("runJobs"), async (c) => {
    if (!opts.readNow) return c.json({ error: "AMF reads are off on this server." }, 503);
    const kind = c.req.query("kind") === "full" ? "full" : "head";
    record(db, { actor: c.get("viewer")!.username, action: `amf.read.${kind}`, target: `fundraiser:${fid}`, public: false });
    // A full read takes minutes (4 s per page); answer at once and let it run.
    void opts.readNow(kind);
    return c.json({ started: kind }, 202);
  });

  if (opts.upgradeWebSocket) {
    app.get("/live", opts.upgradeWebSocket(() => ({
      onOpen: (_event, ws) => live.join(ws),
      onClose: (_event, ws) => live.leave(ws),
      onError: (_event, ws) => live.leave(ws),
    })));
  }

  app.notFound((c) => c.json({ error: "Not found." }, 404));
  return app;
}
