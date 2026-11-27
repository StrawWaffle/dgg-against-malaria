// The raffle itself: campaigns, the pool, draws, and what conductors change
// on an entry. Every change is one transaction with its public log entry.
import { randomInt } from "node:crypto";
import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import type { Db } from "./db/client.js";
import { campaigns, donations, draws, entries } from "./db/schema.js";
import { record } from "./audit.js";
import { toPublic } from "./read.js";

type Campaign = typeof campaigns.$inferSelect;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type TeamChoice = "yee" | "pepe" | "none" | "auto";

/** A refusal the conductor should see, with its HTTP status. */
export class RaffleError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 = 409) {
    super(message);
  }
}

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;

/** The donations a campaign covers, by its cutoff and end days. */
const inCampaign = (c: Campaign) => and(
  eq(donations.fundraiserId, c.fundraiserId),
  gte(donations.day, c.cutoffDay),
  ...(c.endDay ? [lte(donations.day, c.endDay)] : []),
);

/**
 * Tickets that can still be drawn: in the campaign's dates, worth more than
 * nothing, and not drawn, played or left out. Oldest first, so the order a
 * number maps to is stable and anyone with the list can check a draw.
 */
export function poolOf(db: Db | Tx, c: Campaign) {
  return db.select({ id: donations.id, usdCents: donations.usdCents, sponsor: donations.sponsor }).from(donations)
    .leftJoin(entries, and(eq(entries.donationId, donations.id), eq(entries.campaignId, c.id)))
    .where(and(inCampaign(c), sql`${donations.usdCents} > 0`, sql`coalesce(${entries.status}, 'pool') = 'pool'`))
    .orderBy(asc(donations.id)).all();
}

function setEntry(tx: Tx, c: Campaign, donationId: number, change: { status?: "pool" | "drawn" | "played" | "excluded"; team?: "yee" | "pepe" | "none" | null }, by: string, at: number) {
  tx.insert(entries).values({ campaignId: c.id, donationId, status: change.status ?? "pool", team: change.team ?? null, updatedAt: at, updatedBy: by })
    .onConflictDoUpdate({ target: [entries.campaignId, entries.donationId], set: { ...change, updatedAt: at, updatedBy: by } }).run();
}

function donationIn(db: Db | Tx, c: Campaign, donationId: number) {
  const d = db.select().from(donations).where(and(inCampaign(c), eq(donations.id, donationId))).get();
  if (!d) throw new RaffleError("That donation isn't part of this campaign.", 404);
  const entry = db.select().from(entries).where(and(eq(entries.campaignId, c.id), eq(entries.donationId, donationId))).get();
  return { d, entry };
}

const notClosed = (c: Campaign) => {
  if (c.state === "closed") throw new RaffleError(`${c.name} is closed. It's kept as it ended.`);
};

/* ------------------------------------------------------------------ */
/* Draws */

/**
 * Draws `count` tickets without repeats. Each pick is a cryptographic random
 * number of cents below the pool's total; the ticket whose running total
 * passes it wins and leaves the pool before the next pick.
 */
export function draw(db: Db, c: Campaign, by: string, count = 1, pick: (max: number) => number = (max) => randomInt(0, max), at = Date.now()) {
  if (c.state !== "open") throw new RaffleError(`${c.name} is ${c.state}. Draws need an open campaign.`);
  return db.transaction((tx) => {
    const pool = poolOf(tx, c);
    const made: number[] = [];
    for (let i = 0; i < count; i++) {
      const total = pool.reduce((t, p) => t + p.usdCents, 0);
      if (!pool.length || total <= 0) {
        if (!made.length) throw new RaffleError("The pool is empty.");
        break;
      }
      const number = pick(total);
      let running = 0;
      const index = pool.findIndex((p) => (running += p.usdCents) > number);
      const winner = pool[index]!;
      const row = tx.insert(draws).values({
        campaignId: c.id, donationId: winner.id, at, byName: by, poolCount: pool.length, poolCents: total, number, outcome: "pending",
      }).returning().get();
      setEntry(tx, c, winner.id, { status: "drawn" }, by, at);
      record(tx, {
        actor: by, action: "draw", target: `draw:${row.id}`, public: true,
        detail: { campaign: c.slug, donationId: winner.id, sponsor: winner.sponsor, amount: usd(winner.usdCents), number, poolCount: pool.length, poolCents: total },
      }, at);
      made.push(row.id);
      pool.splice(index, 1);
    }
    return made;
  });
}

/** Marks a pending draw played, or voids it: back in the pool, with a reason. */
export function resolve(db: Db, drawId: number, by: string, outcome: "played" | "voided", reason: string | null, at = Date.now()) {
  return db.transaction((tx) => {
    const row = tx.select().from(draws).where(eq(draws.id, drawId)).get();
    if (!row) throw new RaffleError("No such draw.", 404);
    const c = tx.select().from(campaigns).where(eq(campaigns.id, row.campaignId)).get()!;
    notClosed(c);
    if (row.outcome === "voided") throw new RaffleError("That draw was voided already.");
    if (outcome === "played" && row.outcome === "played") throw new RaffleError("That draw is marked played already.");
    if (outcome === "voided" && !reason) throw new RaffleError("Say why it's void.", 400);
    tx.update(draws).set({ outcome, reason, resolvedAt: at, resolvedBy: by }).where(eq(draws.id, drawId)).run();
    const d = tx.select().from(donations).where(eq(donations.id, row.donationId)).get()!;
    setEntry(tx, c, row.donationId, { status: outcome === "played" ? "played" : "pool" }, by, at);
    record(tx, {
      actor: by, action: outcome === "played" ? "draw.played" : "draw.void", target: `draw:${drawId}`, public: true, reason,
      detail: { campaign: c.slug, donationId: row.donationId, sponsor: d.sponsor, amount: usd(d.usdCents), was: row.outcome },
    }, at);
    return c;
  });
}

/* ------------------------------------------------------------------ */
/* Entries */

/** A conductor's YEE or PEPE on a donation. "auto" goes back to what the message says. */
export function setTeam(db: Db, c: Campaign, donationId: number, team: TeamChoice, by: string, reason: string | null, at = Date.now()) {
  notClosed(c);
  db.transaction((tx) => {
    const { d, entry } = donationIn(tx, c, donationId);
    const from = entry?.team ?? null;
    const to = team === "auto" ? null : team;
    if (from === to) throw new RaffleError("It has that team already.");
    setEntry(tx, c, donationId, { team: to }, by, at);
    record(tx, {
      actor: by, action: "entry.team", target: `donation:${donationId}`, public: true, reason,
      detail: { campaign: c.slug, sponsor: d.sponsor, amount: usd(d.usdCents), from: from ?? "auto", to: team },
    }, at);
  });
}

/** Leaves a ticket out of the pool, or puts it back. Admins only, always with a reason. */
export function setExcluded(db: Db, c: Campaign, donationId: number, exclude: boolean, by: string, reason: string, at = Date.now()) {
  notClosed(c);
  db.transaction((tx) => {
    const { d, entry } = donationIn(tx, c, donationId);
    const status = entry?.status ?? "pool";
    if (exclude && status !== "pool") {
      throw new RaffleError(status === "excluded" ? "It's left out already." : `It's ${status}; void the draw first.`);
    }
    if (!exclude && status !== "excluded") throw new RaffleError("It isn't left out.");
    setEntry(tx, c, donationId, { status: exclude ? "excluded" : "pool" }, by, at);
    record(tx, {
      actor: by, action: exclude ? "entry.exclude" : "entry.restore", target: `donation:${donationId}`, public: true, reason,
      detail: { campaign: c.slug, sponsor: d.sponsor, amount: usd(d.usdCents) },
    }, at);
  });
}

/* ------------------------------------------------------------------ */
/* Campaigns */

export interface CampaignInput {
  slug: string;
  name: string;
  cutoffDay: string;
  endDay: string | null;
  state: "open" | "paused" | "closed";
}

export function createCampaign(db: Db, fundraiserId: number, input: CampaignInput, by: string, at = Date.now()) {
  return db.transaction((tx) => {
    if (tx.select().from(campaigns).where(eq(campaigns.slug, input.slug)).get()) throw new RaffleError("That short name is taken.");
    const c = tx.insert(campaigns).values({ ...input, fundraiserId, createdAt: at, createdBy: by }).returning().get();
    record(tx, { actor: by, action: "campaign.create", target: `campaign:${c.slug}`, public: true, detail: input }, at);
    return c;
  });
}

export function updateCampaign(db: Db, c: Campaign, change: Partial<Omit<CampaignInput, "slug">>, by: string, reason: string | null, at = Date.now()) {
  const next = { ...c, ...change };
  if (next.endDay && next.endDay < next.cutoffDay) throw new RaffleError("The end day is before the cutoff.", 400);
  const diff: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of ["name", "cutoffDay", "endDay", "state"] as const) {
    if (key in change && change[key] !== c[key]) diff[key] = { from: c[key], to: change[key] };
  }
  if (!Object.keys(diff).length) throw new RaffleError("Nothing changed.");
  return db.transaction((tx) => {
    const updated = tx.update(campaigns).set(change).where(eq(campaigns.id, c.id)).returning().get();
    record(tx, { actor: by, action: "campaign.update", target: `campaign:${c.slug}`, public: true, reason, detail: diff }, at);
    return updated;
  });
}

/* ------------------------------------------------------------------ */

/** One draw as the public sees it, for the live feed. */
export function publicDraw(db: Db, drawId: number) {
  const row = db.select({ draw: draws, donation: donations, slug: campaigns.slug }).from(draws)
    .innerJoin(donations, eq(draws.donationId, donations.id))
    .innerJoin(campaigns, eq(draws.campaignId, campaigns.id))
    .where(eq(draws.id, drawId)).get();
  if (!row) return null;
  const { campaignId: _c, donationId: _d, ...d } = row.draw;
  return { ...d, campaign: row.slug, donation: toPublic(row.donation, null, false) };
}
