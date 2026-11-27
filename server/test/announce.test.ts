import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/client.js";
import { live } from "../src/live.js";
import { announce } from "../src/scheduler.js";
import { sync } from "../src/amf/sync.js";
import { ensureFundraiser } from "../src/seed/seed.js";
import { fakeAmf, fakePage } from "./fixtures.js";

afterEach(() => vi.restoreAllMocks());

describe("announce", () => {
  it("sends new donations and fresh totals to the live page", async () => {
    const db = openDb(":memory:");
    ensureFundraiser(db, 8960, "Test");
    const amf = fakeAmf([fakePage([{ id: "9", sponsor: "Frostlandia", date: "07 Aug 26", usd: "US$5.00", message: "PEPE" }], { from: 1, to: 1, of: 1 })]);
    const result = await sync(db, 8960, "head", { delayMs: 0, fetch: amf.fetch, sleep: async () => {}, log: () => {} });

    const sent = vi.spyOn(live, "send").mockImplementation(() => {});
    announce(db, 8960, result);
    expect(sent).toHaveBeenCalledTimes(2);
    const [first] = sent.mock.calls[0]!;
    expect(first).toMatchObject({ type: "donations", donations: [{ sponsor: "Frostlandia", usdCents: 500, team: "pepe", status: null }] });
    expect(sent.mock.calls[1]![0]).toMatchObject({ type: "totals" });
  });

  it("stays quiet when nothing changed", () => {
    const db = openDb(":memory:");
    const sent = vi.spyOn(live, "send").mockImplementation(() => {});
    announce(db, 8960, { kind: "head", pages: 1, added: [], changed: 0, skipped: 0, totals: null });
    expect(sent).not.toHaveBeenCalled();
  });
});
