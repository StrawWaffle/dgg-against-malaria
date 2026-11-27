// Donations as the charts use them. The page is built from the saved AMF list
// (scripts/fetch_amf.py) and the 2023 sheet export, then, when the raffle API
// answers, swaps in its live data (fromApi). Runs at build time and in the
// browser.
import raw from "../data/amf.json";
import sheet2023 from "../data/raffle-2023.json";
import { amfDay, teamOf, voteOf, type Team, type Vote } from "../../server/src/shared/rules";

export type { Team, Vote };

export interface Donation {
  id: string;
  sponsor: string;
  /** Lower-cased sponsor name, so "Pizza" and "pizza" count as one donor. */
  who: string;
  day: Date;
  location: string;
  /** Country code from the page's flag ("us", "england"), may be empty. */
  cc: string;
  /** The amount as given, in its own currency ("AUD15.00"). */
  amount: string;
  usd: number;
  message: string;
  nets: number;
  /** Where the nets went ("Zambia, Four provinces, 2026"). */
  distribution: string;
  team: Team | null;
  vote: Vote | null;
}

export interface Totals {
  /** What the page says it raised, Gift Aid included. */
  raised: number;
  nets: number;
  /** When those figures were read. */
  fetched: Date;
  count: number;
  donors: number;
  /** The rows added up, to compare against the page. */
  rowsUsd: number;
}

interface Row {
  id: string; cc: string; place: string; sponsor: string; date: string; location: string;
  amount: string; usd: string; giftaid: string; message: string; distribution: string;
  nets: string; people: string;
}

const money = (s: string) => Number(s.replace(/[^\d.]/g, "")) || 0;
const count = (s: string) => Number(s.replace(/[^\d]/g, "")) || 0;
const utcDay = (iso: string) => new Date(`${iso}T00:00:00Z`);

/**
 * Teams from the 2023 raffle sheet (scripts/sheet_2023.py), which also knew
 * the sides people whispered to the raffle runners. Matched by day, sponsor
 * and amount; each sheet row is used once.
 */
function sheetTeams() {
  const rows = new Map<string, (Team | null)[]>();
  for (const t of sheet2023 as { date: string; sponsor: string; usd: number; team: Team | null }[]) {
    const key = `${t.date}|${t.sponsor.toLowerCase()}|${t.usd.toFixed(2)}`;
    rows.set(key, [...(rows.get(key) ?? []), t.team]);
  }
  return (r: Row) => {
    const list = rows.get(`${r.date}|${r.sponsor.trim().toLowerCase()}|${money(r.usd).toFixed(2)}`);
    return list?.length ? list.shift() : undefined;
  };
}

const byDay = (a: Donation, b: Donation) => +a.day - +b.day;

function makeTotals(list: Donation[], raised: number, nets: number, fetched: Date): Totals {
  return {
    raised,
    nets,
    fetched,
    count: list.length,
    donors: new Set(list.filter((d) => !/^anon/.test(d.who)).map((d) => d.who)).size,
    rowsUsd: list.reduce((t, d) => t + d.usd, 0),
  };
}

interface Saved { fetched: string; subtotal: number; giftAid: number; nets: number; sponsors: Row[] }
const saved = raw as Saved;
const teamFromSheet = sheetTeams();

/** The saved list, oldest first. */
export const donations: Donation[] = saved.sponsors
  // Each page of 20 ends in a few empty filler rows.
  .filter((r) => r.date)
  .map((r) => ({
    id: r.id,
    sponsor: r.sponsor,
    who: r.sponsor.trim().toLowerCase(),
    day: utcDay(amfDay(r.date)!),
    location: r.location,
    cc: r.cc,
    amount: r.amount,
    usd: money(r.usd),
    message: r.message,
    nets: count(r.nets),
    distribution: r.distribution,
    team: teamFromSheet(r) ?? teamOf(`${r.message} ${r.sponsor} ${r.location}`),
    vote: voteOf(r.message),
  }))
  .sort(byDay);

export const totals: Totals = makeTotals(donations, saved.subtotal + saved.giftAid, saved.nets, utcDay(saved.fetched));

/* The raffle API's shapes (server/src/read.ts), as much of them as the page reads. */

export interface ApiDonation {
  id: number; day: string; sponsor: string; location: string; country: string; amount: string;
  usdCents: number; message: string; distribution: string; nets: number; team: Team | null;
}

export interface ApiSummary {
  totals: { raisedCents: number; nets: number; fetchedAt: number } | null;
  lastScrape: { at: number | null; error: string | null } | null;
}

export function fromApi(d: ApiDonation): Donation {
  return {
    id: String(d.id),
    sponsor: d.sponsor,
    who: d.sponsor.trim().toLowerCase(),
    day: utcDay(d.day),
    location: d.location,
    cc: d.country,
    amount: d.amount,
    usd: d.usdCents / 100,
    message: d.message,
    nets: d.nets,
    distribution: d.distribution,
    team: d.team,
    vote: voteOf(d.message),
  };
}

export function liveTotals(list: Donation[], summary: ApiSummary): Totals {
  const t = summary.totals;
  const checked = summary.lastScrape?.at ?? t?.fetchedAt ?? Date.now();
  return makeTotals(list, t ? t.raisedCents / 100 : totals.raised, t?.nets ?? totals.nets, new Date(checked));
}

export const sortOldestFirst = (list: Donation[]) => [...list].sort(byDay);

/** The first stretch, when the page was new and movie nights ran on it. */
export const launch = {
  from: new Date(Date.UTC(2023, 6, 6)),
  to: new Date(Date.UTC(2023, 7, 7)),
};

export const DAY = 86_400_000;
