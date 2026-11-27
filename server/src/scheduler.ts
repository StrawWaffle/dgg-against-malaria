// Runs the AMF reads on their timers, one at a time, and tells the live
// page about anything new.
import type { Db } from "./db/client.js";
import type { ServerEnv } from "./env.js";
import { live } from "./live.js";
import { featuredCampaign, summary, toPublic } from "./read.js";
import { sync, type SyncOptions, type SyncResult } from "./amf/sync.js";
import { entries } from "./db/schema.js";
import { and, eq, inArray } from "drizzle-orm";

/** Tells everyone watching about new donations, and new totals when anything moved. */
export function announce(db: Db, fundraiserId: number, result: SyncResult) {
  if (result.added.length) {
    const camp = featuredCampaign(db, fundraiserId);
    const ids = result.added.map((d) => d.id);
    const byDonation = new Map(camp
      ? db.select().from(entries).where(and(eq(entries.campaignId, camp.id), inArray(entries.donationId, ids))).all()
        .map((e) => [e.donationId, e])
      : []);
    const inCampaign = (day: string) => !!camp && day >= camp.cutoffDay && (!camp.endDay || day <= camp.endDay);
    live.send({ type: "donations", donations: result.added.map((d) => toPublic(d, byDonation.get(d.id), inCampaign(d.day))) });
  }
  if (result.added.length || result.changed) live.send({ type: "totals", totals: summary(db, fundraiserId) });
}

export function startScheduler(db: Db, env: ServerEnv, opts: Partial<SyncOptions> = {}) {
  let busy = false;
  let lastFullDay = "";
  let failures = 0;

  const run = async (kind: "head" | "full") => {
    if (busy) return;
    busy = true;
    try {
      const result = await sync(db, env.FUNDRAISER_ID, kind, { delayMs: env.PAGE_DELAY_MS, ...opts });
      failures = 0;
      if (result.added.length || kind === "full") {
        console.log(`AMF ${kind} read: ${result.pages} page(s), ${result.added.length} new, ${result.changed} changed, ${result.skipped} skipped`);
      }
      announce(db, env.FUNDRAISER_ID, result);
    } catch (e) {
      failures++;
      console.error(`AMF ${kind} read failed (${failures} in a row):`, e instanceof Error ? e.message : e);
    } finally {
      busy = false;
    }
  };

  const tick = () => {
    // After three failures in a row, wait for the nightly read instead of retrying every few minutes.
    const day = new Date().toISOString().slice(0, 10);
    if (new Date().getHours() === env.FULL_AT_HOUR && lastFullDay !== day) {
      lastFullDay = day;
      failures = 0;
      return run("full");
    }
    if (failures < 3) return run("head");
  };

  const timer = setInterval(tick, env.HEAD_EVERY_MINUTES * 60_000);
  // First look shortly after start, so a restart doesn't leave the page behind.
  const first = setTimeout(tick, 5_000);
  return {
    /** An AMF read now (skipped if one is already running). */
    readNow: (kind: "head" | "full") => run(kind),
    stop() {
      clearInterval(timer);
      clearTimeout(first);
    },
  };
}
