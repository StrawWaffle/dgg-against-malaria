import { describe, expect, it } from "vitest";
import { decodeBody } from "../src/amf/client.js";
import { parsePage, withSeq } from "../src/amf/page.js";
import { amfDay, cents, teamOf, voteOf } from "../src/shared/rules.js";
import { fakePage } from "./fixtures.js";

describe("rules", () => {
  it("reads teams the 2023 way", () => {
    expect(teamOf("Rush Hour (1998) yee")).toBe("yee");
    expect(teamOf("PEPE wins")).toBe("pepe");
    expect(teamOf("yee and pepe")).toBeNull();
    expect(teamOf("The Matrix")).toBeNull();
  });

  it("counts 'no skip' as continue", () => {
    expect(voteOf("SKIP SKIP SKIP")).toBe("skip");
    expect(voteOf("No skip")).toBe("continue");
    expect(voteOf("don't skip this")).toBe("continue");
    expect(voteOf("Preemptive continue")).toBe("continue");
    expect(voteOf("Alien (1979)")).toBeNull();
  });

  it("reads AMF dates and amounts", () => {
    expect(amfDay("07 Aug 26")).toBe("2026-08-07");
    expect(amfDay("1 Aug 26")).toBeNull();
    expect(cents("US$1,000.00")).toBe(100000);
    expect(cents("")).toBe(0);
  });
});

describe("parsePage", () => {
  const html = fakePage([
    { id: "1547272", sponsor: "Frostlandia", date: "07 Aug 26", usd: "US$5.00", message: "Malaria.... bad. MHM", place: "Los Angeles, USA" },
    { id: "1158419", cc: "wales", place: "Cardiff, Wales", sponsor: "Riott", date: "07 Oct 23", amount: "£20.00", usd: "US$24.41", giftAid: "US$6.10", message: "skiperino &amp; more" },
  ], { from: 1, to: 20, of: 986 });

  it("reads rows, skips filler, and finds the pager, totals and form fields", () => {
    const page = parsePage(html);
    expect(page.rows).toHaveLength(2);
    expect(page.rejected).toHaveLength(0);
    expect(page.rows[0]).toMatchObject({
      amfId: "1547272", country: "us", place: "Los Angeles, USA", sponsor: "Frostlandia", day: "2026-08-07",
      usdCents: 500, giftAidCents: 0, message: "Malaria.... bad. MHM", distribution: "Guinea, 6 regions", nets: 1, people: 2,
    });
    expect(page.rows[1]).toMatchObject({ country: "wales", amount: "£20.00", giftAidCents: 610, message: "skiperino & more" });
    expect(page.position).toEqual({ from: 1, to: 20, of: 986 });
    expect(page.totals).toEqual({ subtotalCents: 3508620, giftAidCents: 10579, nets: 15723 });
    expect(page.hidden.__VIEWSTATE).toBe("vs1");
  });

  it("rejects a row that doesn't look like a donation instead of saving it", () => {
    const page = parsePage(fakePage([{ id: "1", sponsor: "x", date: "07 Aug 26", usd: "five dollars" }], { from: 1, to: 1, of: 1 }));
    expect(page.rows).toHaveLength(0);
    expect(page.rejected[0]!.problem).toMatch(/usd/);
  });

  it("decodes Windows-1252 bodies when they aren't valid UTF-8", () => {
    const bytes = new Uint8Array([0x3c, 0x62, 0x3e, 0xa3, 0x35, 0x3c, 0x2f, 0x62, 0x3e]); // <b>£5</b>
    expect(decodeBody(bytes.buffer)).toBe("<b>£5</b>");
  });
});

describe("withSeq", () => {
  it("numbers rows that share a donation id, in order", () => {
    const rows = withSeq([{ amfId: "a" }, { amfId: "b" }, { amfId: "a" }, { amfId: "a" }]);
    expect(rows.map((r) => r.seq)).toEqual([0, 0, 1, 2]);
  });
});
