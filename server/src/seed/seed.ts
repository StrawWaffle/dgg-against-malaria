// First start: load the saved AMF list (so the server doesn't have to read all
// 50 pages before it's useful) and rebuild the 2023 raffle as a closed
// campaign from the sheet export. Both only happen once; afterwards the
// scraper and the conductors own the data.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "../db/client.js";
import { campaigns, donations, draws, entries, fundraisers } from "../db/schema.js";
import { saveRows, saveTotals } from "../amf/sync.js";
import { withSeq } from "../amf/page.js";
import { amfDay, cents, whole } from "../shared/rules.js";
import { fundraiserUrl } from "../amf/client.js";

const SavedList = z.object({
  fetched: z.string(),
  subtotal: z.number(),
  giftAid: z.number(),
  nets: z.number(),
  sponsors: z.array(z.object({
    id: z.string(), cc: z.string(), place: z.string(), sponsor: z.string(), date: z.string(),
    location: z.string(), amount: z.string(), usd: z.string(), giftaid: z.string(), message: z.string(),
    distribution: z.string(), nets: z.string(), people: z.string(),
  })),
});

const Sheet2023 = z.array(z.object({
  date: z.string(),
  sponsor: z.string(),
  usd: z.number(),
  team: z.enum(["yee", "pepe"]).nullable(),
  raffled: z.boolean(),
  rolledAt: z.string().optional(),
  conductor: z.string().optional(),
}));

export const CAMPAIGN_2023 = {
  slug: "2023",
  name: "Summer 2023",
  cutoffDay: "2023-07-06",
  endDay: "2023-08-07",
} as const;

export function ensureFundraiser(db: Db, id: number, name: string) {
  db.insert(fundraisers).values({ id, name, url: fundraiserUrl(id) }).onConflictDoNothing().run();
}

/** Loads the saved list into an empty database. Returns how many rows it added. */
export function seedDonations(db: Db, fundraiserId: number, dir: string, log = console.log): number {
  const have = db.select({ n: count() }).from(donations).where(eq(donations.fundraiserId, fundraiserId)).get()!.n;
  const file = join(dir, "amf.json");
  if (have > 0 || !existsSync(file)) return 0;
  const saved = SavedList.parse(JSON.parse(readFileSync(file, "utf8")));
  const rows = saved.sponsors
    .filter((r) => r.date && r.id)
    .map((r) => ({
      amfId: r.id, country: r.cc, place: r.place, sponsor: r.sponsor, day: amfDay(r.date)!,
      location: r.location, amount: r.amount, usdCents: cents(r.usd), giftAidCents: cents(r.giftaid),
      message: r.message, distribution: r.distribution, nets: whole(r.nets), people: whole(r.people),
    }));
  const { added } = saveRows(db, fundraiserId, withSeq(rows), null);
  const at = Date.parse(`${saved.fetched}T00:00:00Z`);
  saveTotals(db, fundraiserId, {
    subtotalCents: Math.round(saved.subtotal * 100), giftAidCents: Math.round(saved.giftAid * 100), nets: saved.nets,
  }, rows.length, at);
  log(`Seeded ${added.length} donations from ${file} (saved ${saved.fetched})`);
  return added.length;
}

/**
 * The 2023 raffle as a closed campaign: teams (including the ones whispered
 * to the runners), what had been raffled, and each roll's time and conductor
 * where the sheet kept them.
 */
export function seed2023(db: Db, fundraiserId: number, dir: string, log = console.log): boolean {
  const file = join(dir, "raffle-2023.json");
  if (!existsSync(file)) return false;
  if (db.select().from(campaigns).where(eq(campaigns.slug, CAMPAIGN_2023.slug)).get()) return false;
  const sheet = Sheet2023.parse(JSON.parse(readFileSync(file, "utf8")));

  // Match by day, sponsor and amount, using each donation once.
  const pool = new Map<string, (typeof donations.$inferSelect)[]>();
  const rows = db.select().from(donations).where(eq(donations.fundraiserId, fundraiserId)).all();
  for (const d of rows) {
    const key = `${d.day}|${d.sponsor.trim().toLowerCase()}|${d.usdCents}`;
    pool.set(key, [...(pool.get(key) ?? []), d]);
  }

  db.transaction((tx) => {
    const at = Date.parse(`${CAMPAIGN_2023.endDay}T23:59:59Z`);
    const campaign = tx.insert(campaigns).values({
      ...CAMPAIGN_2023, fundraiserId, state: "closed", createdAt: at, createdBy: "2023 sheet",
    }).returning().get();
    let matched = 0;
    let played = 0;
    let rolled = 0;
    for (const s of sheet) {
      const key = `${amfDay(s.date)}|${s.sponsor.toLowerCase()}|${Math.round(s.usd * 100)}`;
      const d = pool.get(key)?.shift();
      if (!d) continue;
      matched++;
      const team = s.team === d.autoTeam ? null : (s.team ?? "none");
      if (team || s.raffled) {
        tx.insert(entries).values({
          campaignId: campaign.id, donationId: d.id, team, status: s.raffled ? "played" : "pool",
          updatedAt: at, updatedBy: "2023 sheet",
        }).run();
      }
      if (s.raffled) played++;
      if (s.rolledAt) {
        const when = Date.parse(s.rolledAt);
        tx.insert(draws).values({
          campaignId: campaign.id, donationId: d.id, at: when, byName: s.conductor || "unknown",
          outcome: "played", resolvedAt: when, resolvedBy: s.conductor || "unknown",
        }).run();
        rolled++;
      }
    }
    log(`Seeded campaign 2023: ${matched} of ${sheet.length} sheet rows matched, ${played} played, ${rolled} rolls`);
  });
  return true;
}

export function seed(db: Db, fundraiserId: number, name: string, dir: string, log = console.log) {
  ensureFundraiser(db, fundraiserId, name);
  seedDonations(db, fundraiserId, dir, log);
  seed2023(db, fundraiserId, dir, log);
}
