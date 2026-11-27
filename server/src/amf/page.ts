// Reads one page of an AMF fundraiser's sponsor list. The markup hasn't
// changed since 2023; see scripts/fetch_amf.py for the same rules in Python.
import { z } from "zod";
import { amfDay, cents, whole } from "../shared/rules.js";

const decode = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([\da-f]+);/gi, (_, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, " ")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

/** A cell's text: tags dropped, entities decoded, whitespace collapsed. */
const text = (cell: string) => decode(cell.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();

const money = z.string().regex(/^US\$[\d,]+\.\d{2}$/, "US$ amount");
const count = z.string().regex(/^[\d,]*$/, "a count");

/** One sponsor row as the page shows it, checked before it's trusted. */
export const AmfRow = z.object({
  amfId: z.string().regex(/^\d+$/, "donation id"),
  country: z.string().regex(/^[a-z-]*$/),
  place: z.string(),
  sponsor: z.string(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "a day"),
  location: z.string(),
  amount: z.string().min(1),
  usd: money,
  giftAid: money.or(z.literal("")),
  message: z.string(),
  distribution: z.string(),
  nets: count,
  people: count,
});
export type AmfRow = z.infer<typeof AmfRow>;

/** A checked row, in the units the database stores. */
export interface Row {
  amfId: string;
  country: string;
  place: string;
  sponsor: string;
  day: string;
  location: string;
  amount: string;
  usdCents: number;
  giftAidCents: number;
  message: string;
  distribution: string;
  nets: number;
  people: number;
}

export interface Page {
  rows: Row[];
  /** Rows that failed the check, with why. Logged and skipped, never saved. */
  rejected: { cells: string[]; problem: string }[];
  /** "1 to 20 of 986", or null if the pager is missing. */
  position: { from: number; to: number; of: number } | null;
  totals: { subtotalCents: number; giftAidCents: number; nets: number } | null;
  /** ASP.NET's hidden fields, needed to ask for the next page. */
  hidden: Record<string, string>;
}

const label = (html: string, id: string) => {
  const m = new RegExp(`<span id="MainContent_${id}">([^<]*)</span>`).exec(html);
  return m ? m[1]!.trim() : null;
};

export function parsePage(html: string): Page {
  const table = html.slice(Math.max(0, html.indexOf('id="MainContent_UcFundraiserSponsors1')));
  const rows: Row[] = [];
  const rejected: Page["rejected"] = [];

  const rowRe = /<tr class="Table(?:Alternating)?ItemStyle TableItemText"[^>]*>([\s\S]*?)<\/tr>/g;
  for (const [, row] of table.matchAll(rowRe)) {
    const cells = [...row!.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => text(m[1]!));
    // Every page ends with a few empty filler rows.
    if (!cells[2]) continue;
    const flag = /class='flag flag-([\w-]+)' title='([^']*)'/.exec(row!);
    const donation = /DonationID=(\d+)/.exec(row!);
    const dist = /distribution in ([\s\S]*?) which/.exec(decode(row!));
    const candidate = {
      amfId: donation?.[1] ?? "",
      country: flag?.[1] ?? "",
      place: flag ? decode(flag[2]!) : "",
      sponsor: cells[1] ?? "",
      day: amfDay(cells[2] ?? "") ?? cells[2] ?? "",
      location: cells[3] ?? "",
      amount: cells[4] ?? "",
      usd: cells[5] ?? "",
      giftAid: cells[6] ?? "",
      message: cells[7] ?? "",
      distribution: dist?.[1]?.trim() ?? "",
      nets: cells[10] ?? "",
      people: cells[11] ?? "",
    };
    const parsed = AmfRow.safeParse(candidate);
    if (!parsed.success) {
      rejected.push({ cells, problem: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") });
      continue;
    }
    const r = parsed.data;
    rows.push({
      amfId: r.amfId, country: r.country, place: r.place, sponsor: r.sponsor, day: r.day,
      location: r.location, amount: r.amount, usdCents: cents(r.usd), giftAidCents: cents(r.giftAid),
      message: r.message, distribution: r.distribution, nets: whole(r.nets), people: whole(r.people),
    });
  }

  const pos = /(\d+) to (\d+) of (\d+) <span id="MainContent_UcFundraiserSpons/.exec(html);
  const subtotal = label(html, "lblTotalRaised");
  const giftAid = label(html, "lblGiftAid");
  const nets = label(html, "lblNetsRaisedPage");

  const hidden: Record<string, string> = {};
  for (const [, name, value] of html.matchAll(/<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"/g)) {
    hidden[name!] = decode(value!);
  }

  return {
    rows,
    rejected,
    position: pos ? { from: Number(pos[1]), to: Number(pos[2]), of: Number(pos[3]) } : null,
    totals: subtotal && nets
      ? { subtotalCents: cents(subtotal), giftAidCents: cents(giftAid ?? ""), nets: whole(nets) }
      : null,
    hidden,
  };
}

/**
 * Numbers rows that share an AMF donation id, in page order: the second row of
 * donation 1133976 is (1133976, 1). Pass every row read so far, so a group
 * split across two pages still counts on.
 */
export function withSeq<T extends { amfId: string }>(rows: T[]): (T & { seq: number })[] {
  const seen = new Map<string, number>();
  return rows.map((r) => {
    const seq = seen.get(r.amfId) ?? 0;
    seen.set(r.amfId, seq + 1);
    return { ...r, seq };
  });
}
