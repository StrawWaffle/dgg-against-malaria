// Keeps the donations table in step with the AMF page.
//
// - head: page 1 only (newest first), going on while a page is all new rows.
//   Runs every few minutes and catches new donations.
// - full: every page, 4 s apart, once a night. Catches edits and anything the
//   head missed, and records the page's own totals.
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "../db/client.js";
import { donations, pageTotals, scrapeRuns } from "../db/schema.js";
import { teamOf } from "../shared/rules.js";
import { walk, type WalkOptions } from "./client.js";
import { withSeq, type Page, type Row } from "./page.js";

type SeqRow = Row & { seq: number };
export type Donation = typeof donations.$inferSelect;

export interface SyncResult {
  kind: "head" | "full";
  pages: number;
  added: Donation[];
  changed: number;
  skipped: number;
  totals: Page["totals"];
}

/** At most this many pages on a head read, in case the database fell far behind. */
const HEAD_MAX_PAGES = 10;

const FIELDS = ["day", "sponsor", "location", "country", "place", "amount", "usdCents", "giftAidCents",
  "message", "distribution", "nets", "people"] as const;

/** Inserts new rows and updates changed ones. Returns what was added and how many changed. */
export function saveRows(db: Db, fundraiserId: number, rows: SeqRow[], seenAt: number | null) {
  const added: Donation[] = [];
  let changed = 0;
  db.transaction((tx) => {
    for (const r of rows) {
      const found = tx.select().from(donations)
        .where(and(eq(donations.fundraiserId, fundraiserId), eq(donations.amfId, r.amfId), eq(donations.seq, r.seq)))
        .get();
      const values = {
        day: r.day, sponsor: r.sponsor, location: r.location, country: r.country, place: r.place,
        amount: r.amount, usdCents: r.usdCents, giftAidCents: r.giftAidCents, message: r.message,
        distribution: r.distribution, nets: r.nets, people: r.people,
        autoTeam: teamOf(`${r.message} ${r.sponsor} ${r.location}`),
      };
      if (!found) {
        const row = tx.insert(donations)
          .values({ fundraiserId, amfId: r.amfId, seq: r.seq, ...values, firstSeen: seenAt, lastSeen: seenAt })
          .returning().get();
        added.push(row);
      } else {
        const differs = FIELDS.some((f) => found[f] !== values[f]);
        if (differs) changed++;
        tx.update(donations)
          .set(differs ? { ...values, lastSeen: seenAt ?? found.lastSeen } : { lastSeen: seenAt ?? found.lastSeen })
          .where(eq(donations.id, found.id)).run();
      }
    }
  });
  return { added, changed };
}

/** Keeps the page's totals when they moved since the last ones stored. */
export function saveTotals(db: Db, fundraiserId: number, totals: NonNullable<Page["totals"]>, sponsorCount: number, at: number) {
  const last = db.select().from(pageTotals).where(eq(pageTotals.fundraiserId, fundraiserId))
    .orderBy(desc(pageTotals.fetchedAt)).limit(1).get();
  if (last && last.subtotalCents === totals.subtotalCents && last.giftAidCents === totals.giftAidCents
    && last.nets === totals.nets && last.sponsorCount === sponsorCount) return false;
  db.insert(pageTotals).values({ fundraiserId, fetchedAt: at, sponsorCount, ...totals }).run();
  return true;
}

export interface SyncOptions {
  delayMs: number;
  fetch?: WalkOptions["fetch"];
  sleep?: WalkOptions["sleep"];
  now?: () => number;
  log?: (message: string) => void;
}

export async function sync(db: Db, fundraiserId: number, kind: "head" | "full", opts: SyncOptions): Promise<SyncResult> {
  const now = opts.now ?? Date.now;
  const log = opts.log ?? console.log;
  const started = now();
  const run = db.insert(scrapeRuns).values({ fundraiserId, kind, startedAt: started }).returning().get();
  const seen: Row[] = [];
  const added: Donation[] = [];
  let changed = 0;
  let skipped = 0;
  let first: Page | undefined;

  try {
    const pages = await walk(fundraiserId, {
      delayMs: opts.delayMs,
      fetch: opts.fetch,
      sleep: opts.sleep,
      onPage: (page, index) => {
        first ??= page;
        for (const r of page.rejected) log(`AMF row skipped (${r.problem}): ${r.cells.slice(1, 6).join(" | ")}`);
        skipped += page.rejected.length;
        const before = seen.length;
        seen.push(...page.rows);
        // Number the whole list read so far, so split donations keep their order across pages.
        const result = saveRows(db, fundraiserId, withSeq(seen).slice(before), now());
        added.push(...result.added);
        changed += result.changed;
        if (kind === "full") return true;
        return result.added.length === page.rows.length && page.rows.length > 0 && index + 1 < HEAD_MAX_PAGES;
      },
    });
    if (first?.totals && first.position) saveTotals(db, fundraiserId, first.totals, first.position.of, now());
    db.update(scrapeRuns).set({ finishedAt: now(), pages, added: added.length, changed, skipped })
      .where(eq(scrapeRuns.id, run.id)).run();
    return { kind, pages, added, changed, skipped, totals: first?.totals ?? null };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    db.update(scrapeRuns).set({ finishedAt: now(), added: added.length, changed, skipped, error })
      .where(eq(scrapeRuns.id, run.id)).run();
    throw e;
  }
}
