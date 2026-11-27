import { describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";
import { openDb } from "../src/db/client.js";
import { donations, pageTotals, scrapeRuns } from "../src/db/schema.js";
import { sync } from "../src/amf/sync.js";
import { ensureFundraiser } from "../src/seed/seed.js";
import { fakeAmf, fakePage, type FakeRow } from "./fixtures.js";

const FID = 8960;
const row = (id: string, sponsor: string, usd = "US$5.00"): FakeRow => ({ id, sponsor, date: "01 Nov 26", usd });
const noSleep = async () => {};

function fresh() {
  const db = openDb(":memory:");
  ensureFundraiser(db, FID, "Test");
  return db;
}

describe("sync", () => {
  it("reads every page on a full read, numbering split donations across pages", async () => {
    const db = fresh();
    const amf = fakeAmf([
      fakePage([row("3", "c"), row("2", "b"), row("2", "b")], { from: 1, to: 3, of: 5 }, "p1"),
      fakePage([row("2", "b"), row("1", "a")], { from: 4, to: 5, of: 5 }, "p2"),
    ]);
    const result = await sync(db, FID, "full", { delayMs: 0, fetch: amf.fetch, sleep: noSleep, log: () => {} });
    expect(result.pages).toBe(2);
    expect(result.added).toHaveLength(5);
    const split = db.select().from(donations).where(eq(donations.amfId, "2")).all().map((d) => d.seq).sort();
    expect(split).toEqual([0, 1, 2]);
    // The second request is a postback carrying the first page's form fields and the session cookie.
    expect(amf.calls[1]!.method).toBe("POST");
    expect(amf.calls[1]!.body).toContain("__VIEWSTATE=p1");
    expect(amf.calls[1]!.body).toContain("lnkNext");
    expect(db.select().from(pageTotals).all()).toHaveLength(1);
  });

  it("stops a head read at the first page that has rows it already knows", async () => {
    const db = fresh();
    const pages = [
      fakePage([row("3", "c"), row("2", "b")], { from: 1, to: 2, of: 3 }),
      fakePage([row("1", "a")], { from: 3, to: 3, of: 3 }),
    ];
    await sync(db, FID, "full", { delayMs: 0, fetch: fakeAmf(pages).fetch, sleep: noSleep, log: () => {} });

    const newer = fakeAmf([
      fakePage([row("4", "d", "US$100.00"), row("3", "c")], { from: 1, to: 2, of: 4 }),
      fakePage([row("2", "b"), row("1", "a")], { from: 3, to: 4, of: 4 }),
    ]);
    const result = await sync(db, FID, "head", { delayMs: 0, fetch: newer.fetch, sleep: noSleep, log: () => {} });
    expect(result.pages).toBe(1);
    expect(result.added.map((d) => d.sponsor)).toEqual(["d"]);
    expect(result.added[0]!.firstSeen).toBeTypeOf("number");
    expect(newer.calls).toHaveLength(1);
    expect(db.select({ n: count() }).from(donations).get()!.n).toBe(4);
  });

  it("notices an edited row on the next read", async () => {
    const db = fresh();
    await sync(db, FID, "full", { delayMs: 0, fetch: fakeAmf([fakePage([row("1", "a")], { from: 1, to: 1, of: 1 })]).fetch, sleep: noSleep, log: () => {} });
    const edited = fakeAmf([fakePage([{ ...row("1", "a"), message: "now with a message" }], { from: 1, to: 1, of: 1 })]);
    const result = await sync(db, FID, "full", { delayMs: 0, fetch: edited.fetch, sleep: noSleep, log: () => {} });
    expect(result.changed).toBe(1);
    expect(db.select().from(donations).get()!.message).toBe("now with a message");
  });

  it("records a failed read and rethrows", async () => {
    const db = fresh();
    const failing = (async () => new Response("no", { status: 403 })) as typeof fetch;
    await expect(sync(db, FID, "head", { delayMs: 0, fetch: failing, sleep: noSleep, log: () => {} })).rejects.toThrow(/403/);
    expect(db.select().from(scrapeRuns).get()!.error).toMatch(/403/);
  });
});
