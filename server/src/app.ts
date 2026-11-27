// The HTTP API. Step 1 is read-only and public: no sign-in yet.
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

export function createApp(db: Db, env: ServerEnv, upgradeWebSocket?: UpgradeWebSocket) {
  const fid = env.FUNDRAISER_ID;
  const app = new Hono();

  app.use("/api/*", cors({ origin: env.CORS_ORIGINS, allowMethods: ["GET"], maxAge: 3600 }));
  app.onError((err, c) => {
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

  if (upgradeWebSocket) {
    app.get("/live", upgradeWebSocket(() => ({
      onOpen: (_event, ws) => live.join(ws),
      onClose: (_event, ws) => live.leave(ws),
      onError: (_event, ws) => live.leave(ws),
    })));
  }

  app.notFound((c) => c.json({ error: "Not found." }, 404));
  return app;
}
