// What the public API shows: donations, the page's totals, and each
// campaign's pool, teams and draws. All of it is public.
import { and, count, desc, eq, gte, isNotNull, lte, sql } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { campaigns, donations, draws, entries, fundraisers, pageTotals, scrapeRuns } from "./db/schema.js";
import type { Team } from "./shared/rules.js";

type Campaign = typeof campaigns.$inferSelect;
type DonationRow = typeof donations.$inferSelect;

/** A donation as the public sees it. Money in cents. */
export interface PublicDonation {
  id: number;
  day: string;
  sponsor: string;
  location: string;
  country: string;
  place: string;
  amount: string;
  usdCents: number;
  message: string;
  distribution: string;
  nets: number;
  /** In the chosen campaign: a conductor's choice, else the automatic one. */
  team: Team | null;
  /** In the chosen campaign; null when the donation is outside it. */
  status: "pool" | "drawn" | "played" | "excluded" | null;
  firstSeen: number | null;
}

export function toPublic(d: DonationRow, entry?: { team: string | null; status: string } | null, inCampaign = true): PublicDonation {
  const override = entry?.team;
  const team = override === "none" ? null : ((override as Team | null | undefined) ?? (d.autoTeam as Team | null));
  return {
    id: d.id, day: d.day, sponsor: d.sponsor, location: d.location, country: d.country, place: d.place,
    amount: d.amount, usdCents: d.usdCents, message: d.message, distribution: d.distribution, nets: d.nets,
    team, status: inCampaign ? ((entry?.status as PublicDonation["status"]) ?? "pool") : null, firstSeen: d.firstSeen,
  };
}

/** The campaign shown by default: the open one that started last, else the newest. */
export function featuredCampaign(db: Db, fundraiserId: number): Campaign | undefined {
  return db.select().from(campaigns).where(and(eq(campaigns.fundraiserId, fundraiserId), eq(campaigns.state, "open")))
    .orderBy(desc(campaigns.cutoffDay)).limit(1).get()
    ?? db.select().from(campaigns).where(eq(campaigns.fundraiserId, fundraiserId))
      .orderBy(desc(campaigns.createdAt)).limit(1).get();
}

export const campaignBySlug = (db: Db, slug: string) =>
  db.select().from(campaigns).where(eq(campaigns.slug, slug)).get();

const inRange = (c: Campaign) => (day: string) => day >= c.cutoffDay && (!c.endDay || day <= c.endDay);

/** Every donation on the page, with team and status as the campaign sees them. */
export function donationsFor(db: Db, fundraiserId: number, campaign?: Campaign): PublicDonation[] {
  const rows = db.select().from(donations).where(eq(donations.fundraiserId, fundraiserId))
    .orderBy(desc(donations.day), desc(donations.id)).all();
  if (!campaign) return rows.map((d) => toPublic(d, null, false));
  const byDonation = new Map(
    db.select().from(entries).where(eq(entries.campaignId, campaign.id)).all().map((e) => [e.donationId, e]),
  );
  const within = inRange(campaign);
  return rows.map((d) => toPublic(d, byDonation.get(d.id), within(d.day)));
}

export interface CampaignStats {
  donations: number;
  usdCents: number;
  pool: { count: number; usdCents: number };
  drawn: number;
  played: number;
  excluded: number;
  teams: Record<Team, { count: number; usdCents: number }>;
}

export function campaignStats(list: PublicDonation[]): CampaignStats {
  const stats: CampaignStats = {
    donations: 0, usdCents: 0, pool: { count: 0, usdCents: 0 }, drawn: 0, played: 0, excluded: 0,
    teams: { yee: { count: 0, usdCents: 0 }, pepe: { count: 0, usdCents: 0 } },
  };
  for (const d of list) {
    if (!d.status) continue;
    stats.donations++;
    stats.usdCents += d.usdCents;
    if (d.status === "pool" && d.usdCents > 0) {
      stats.pool.count++;
      stats.pool.usdCents += d.usdCents;
    }
    if (d.status === "drawn") stats.drawn++;
    if (d.status === "played") stats.played++;
    if (d.status === "excluded") stats.excluded++;
    if (d.team) {
      stats.teams[d.team].count++;
      stats.teams[d.team].usdCents += d.usdCents;
    }
  }
  return stats;
}

export function publicCampaign(c: Campaign) {
  return { slug: c.slug, name: c.name, cutoffDay: c.cutoffDay, endDay: c.endDay, state: c.state, createdAt: c.createdAt };
}

export function drawsFor(db: Db, campaign: Campaign, limit = 100) {
  return db.select({
    id: draws.id, at: draws.at, byName: draws.byName, poolCount: draws.poolCount, poolCents: draws.poolCents,
    number: draws.number, outcome: draws.outcome, reason: draws.reason, resolvedAt: draws.resolvedAt,
    resolvedBy: draws.resolvedBy, donation: donations,
  }).from(draws).innerJoin(donations, eq(draws.donationId, donations.id))
    .where(eq(draws.campaignId, campaign.id)).orderBy(desc(draws.at)).limit(limit).all()
    .map(({ donation, ...d }) => ({ ...d, donation: toPublic(donation, null, false) }));
}

export function summary(db: Db, fundraiserId: number) {
  const f = db.select().from(fundraisers).where(eq(fundraisers.id, fundraiserId)).get();
  const totals = db.select().from(pageTotals).where(eq(pageTotals.fundraiserId, fundraiserId))
    .orderBy(desc(pageTotals.fetchedAt)).limit(1).get();
  const rows = db.select({
    count: count(),
    usdCents: sql<number>`coalesce(sum(${donations.usdCents}), 0)`,
    nets: sql<number>`coalesce(sum(${donations.nets}), 0)`,
  }).from(donations).where(eq(donations.fundraiserId, fundraiserId)).get()!;
  const donors = db.select({ n: sql<number>`count(distinct lower(trim(${donations.sponsor})))` }).from(donations)
    .where(and(eq(donations.fundraiserId, fundraiserId), sql`lower(${donations.sponsor}) not like 'anon%'`)).get()!.n;
  const lastRun = db.select().from(scrapeRuns).where(and(eq(scrapeRuns.fundraiserId, fundraiserId), isNotNull(scrapeRuns.finishedAt)))
    .orderBy(desc(scrapeRuns.startedAt)).limit(1).get();
  const featured = featuredCampaign(db, fundraiserId);
  return {
    fundraiser: f ? { id: f.id, name: f.name, url: f.url } : null,
    totals: totals ? {
      subtotalCents: totals.subtotalCents, giftAidCents: totals.giftAidCents,
      raisedCents: totals.subtotalCents + totals.giftAidCents, nets: totals.nets, fetchedAt: totals.fetchedAt,
    } : null,
    rows: { ...rows, donors },
    lastScrape: lastRun ? { kind: lastRun.kind, at: lastRun.finishedAt, added: lastRun.added, error: lastRun.error } : null,
    featured: featured?.slug ?? null,
  };
}

/** Money per day over a span, for the running-total chart. */
export function daily(db: Db, fundraiserId: number, from?: string, to?: string) {
  const where = [eq(donations.fundraiserId, fundraiserId)];
  if (from) where.push(gte(donations.day, from));
  if (to) where.push(lte(donations.day, to));
  return db.select({ day: donations.day, count: count(), usdCents: sql<number>`sum(${donations.usdCents})` })
    .from(donations).where(and(...where)).groupBy(donations.day).orderBy(donations.day).all();
}
