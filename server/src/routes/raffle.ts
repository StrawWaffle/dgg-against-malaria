// Conductors run the raffle here: draws, played or void, teams, entry fixes
// and campaign settings. Reading all of it is public (see app.ts).
import { Hono, type Context } from "hono";
import { z } from "zod";
import type { Db } from "../db/client.js";
import type { ServerEnv } from "../env.js";
import { live } from "../live.js";
import { campaignBySlug } from "../read.js";
import {
  createCampaign, draw, publicDraw, RaffleError, resolve, setExcluded, setTeam, updateCampaign,
} from "../raffle.js";
import { requirePermission, type AppEnv } from "./auth.js";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Days look like 2026-12-01.")
  .refine((s) => { const t = Date.parse(`${s}T00:00:00Z`); return !Number.isNaN(t) && new Date(t).toISOString().startsWith(s); }, "Not a real day.");
const Reason = z.string().trim().max(300);
const State = z.enum(["open", "paused", "closed"]);

const NewCampaign = z.object({
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,39}$/, "Short names use letters, digits and dashes."),
  name: z.string().trim().min(1).max(80),
  cutoffDay: Day,
  endDay: Day.nullable().default(null),
  state: State.default("paused"),
}).refine((c) => !c.endDay || c.endDay >= c.cutoffDay, { message: "The end day is before the cutoff.", path: ["endDay"] });

const CampaignChange = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  cutoffDay: Day.optional(),
  endDay: Day.nullable().optional(),
  state: State.optional(),
  reason: Reason.optional(),
});

const DrawRequest = z.object({ count: z.number().int().min(1).max(10).default(1) });
const VoidRequest = z.object({ reason: Reason.min(1, "Say why it's void.") });
const TeamRequest = z.object({ team: z.enum(["yee", "pepe", "none", "auto"]), reason: Reason.optional() });
const FixRequest = z.object({ reason: Reason.min(1, "Give a reason.") });

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const parsed = schema.safeParse(await c.req.json().catch(() => ({})));
  if (!parsed.success) throw new RaffleError(parsed.error.issues[0]?.message ?? "Bad request.", 400);
  return parsed.data;
}

const Id = z.coerce.number().int().positive();

export function raffleRoutes(db: Db, env: ServerEnv) {
  const campaign = (c: Context) => {
    const camp = campaignBySlug(db, c.req.param("slug") ?? "");
    if (!camp || camp.fundraiserId !== env.FUNDRAISER_ID) throw new RaffleError("No such campaign.", 404);
    return camp;
  };
  const id = (c: Context, name: string) => {
    const parsed = Id.safeParse(c.req.param(name));
    if (!parsed.success) throw new RaffleError("Not found.", 404);
    return parsed.data;
  };
  /** Tells every open page that a campaign's numbers moved. */
  const changed = (slug: string) => live.send({ type: "campaign", campaign: slug });

  const app = new Hono<AppEnv>();

  app.post("/api/campaigns", requirePermission("manageCampaigns"), async (c) => {
    const input = await body(c, NewCampaign);
    const camp = createCampaign(db, env.FUNDRAISER_ID, input, c.get("viewer")!.username);
    changed(camp.slug);
    return c.json({ slug: camp.slug }, 201);
  });

  app.patch("/api/campaigns/:slug", requirePermission("manageCampaigns"), async (c) => {
    const camp = campaign(c);
    const { reason, ...change } = await body(c, CampaignChange);
    const updated = updateCampaign(db, camp, change, c.get("viewer")!.username, reason || null);
    changed(updated.slug);
    return c.json({ slug: updated.slug, state: updated.state });
  });

  app.post("/api/campaigns/:slug/draws", requirePermission("conduct"), async (c) => {
    const camp = campaign(c);
    const { count } = await body(c, DrawRequest);
    const made = draw(db, camp, c.get("viewer")!.username, count).map((d) => publicDraw(db, d)!);
    live.send({ type: "draws", campaign: camp.slug, draws: made });
    changed(camp.slug);
    return c.json(made, 201);
  });

  app.post("/api/draws/:id/played", requirePermission("conduct"), (c) => {
    const drawId = id(c, "id");
    const camp = resolve(db, drawId, c.get("viewer")!.username, "played", null);
    changed(camp.slug);
    return c.json(publicDraw(db, drawId));
  });

  app.post("/api/draws/:id/void", requirePermission("conduct"), async (c) => {
    const drawId = id(c, "id");
    const { reason } = await body(c, VoidRequest);
    const camp = resolve(db, drawId, c.get("viewer")!.username, "voided", reason);
    changed(camp.slug);
    return c.json(publicDraw(db, drawId));
  });

  app.post("/api/campaigns/:slug/entries/:donation/team", requirePermission("conduct"), async (c) => {
    const camp = campaign(c);
    const { team, reason } = await body(c, TeamRequest);
    setTeam(db, camp, id(c, "donation"), team, c.get("viewer")!.username, reason || null);
    changed(camp.slug);
    return c.json({ ok: true });
  });

  for (const [path, exclude] of [["exclude", true], ["restore", false]] as const) {
    app.post(`/api/campaigns/:slug/entries/:donation/${path}`, requirePermission("fixEntries"), async (c) => {
      const camp = campaign(c);
      const { reason } = await body(c, FixRequest);
      setExcluded(db, camp, id(c, "donation"), exclude, c.get("viewer")!.username, reason);
      changed(camp.slug);
      return c.json({ ok: true });
    });
  }

  return app;
}
