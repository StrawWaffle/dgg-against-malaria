// Every sponsor of the AMF page, as scripts/fetch_amf.py saved it, turned
// into numbers the charts can use. Runs at build time and in the browser.
import raw from "../data/amf.json";
import sheetTeams from "../data/teams.json";

export type Team = "yee" | "pepe";
export type Vote = "skip" | "continue";

export interface Donation {
  id: string;
  sponsor: string;
  /** Lower-cased sponsor name, so "Pizza" and "pizza" count as one donor. */
  who: string;
  day: Date;
  location: string;
  /** Country code from the page's flag ("us", "gb"), may be empty. */
  cc: string;
  /** The amount as given, in its own currency ("AUD15.00"). */
  amount: string;
  usd: number;
  giftAid: number;
  message: string;
  nets: number;
  people: number;
  /** Where the nets went ("Zambia, Four provinces, 2026"). */
  distribution: string;
  team: Team | null;
  vote: Vote | null;
}

interface Row {
  id: string; cc: string; place: string; sponsor: string; date: string; location: string;
  amount: string; usd: string; giftaid: string; message: string; distribution: string;
  nets: string; people: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "07 Aug 26" -> 2026-08-07 (UTC midnight; AMF only gives the day). */
function parseDay(s: string): Date {
  const [d, m, y] = s.split(" ");
  return new Date(Date.UTC(2000 + Number(y), MONTHS.indexOf(m!), Number(d)));
}

const money = (s: string) => Number(s.replace(/[^\d.]/g, "")) || 0;
const count = (s: string) => Number(s.replace(/[^\d]/g, "")) || 0;

/**
 * Chat sided with an emote by naming it in the message, the name or the
 * location, the same rule the raffle sheet used. Naming both picks neither.
 */
function teamOf(text: string): Team | null {
  const yee = /yee/i.test(text);
  const pepe = /pepe/i.test(text);
  return yee === pepe ? null : yee ? "yee" : "pepe";
}

const NO_SKIP = /\b(no|don'?t|do not)\s+skip/gi;

/** "No skip" and "don't skip" are votes to keep watching. */
function voteOf(text: string): Vote | null {
  const keep = /\bcontinue/i.test(text) || NO_SKIP.test(text);
  NO_SKIP.lastIndex = 0;
  const skip = /\bskip/i.test(text.replace(NO_SKIP, ""));
  return skip === keep ? null : skip ? "skip" : "continue";
}

/**
 * Teams from the 2023 raffle sheet (scripts/sheet_teams.py), which also knew
 * the sides people whispered to the raffle runners. Matched by day, sponsor
 * and amount; each sheet row is used once.
 */
const teamRows = new Map<string, (Team | null)[]>();
for (const t of sheetTeams as { date: string; sponsor: string; usd: number; team: Team | null }[]) {
  const key = `${t.date}|${t.sponsor.toLowerCase()}|${t.usd.toFixed(2)}`;
  teamRows.set(key, [...(teamRows.get(key) ?? []), t.team]);
}
function sheetTeam(r: Row): Team | null | undefined {
  const list = teamRows.get(`${r.date}|${r.sponsor.trim().toLowerCase()}|${money(r.usd).toFixed(2)}`);
  return list?.length ? list.shift() : undefined;
}

interface Page { fetched: string; subtotal: number; giftAid: number; nets: number; sponsors: Row[] }
const page = raw as Page;

export const donations: Donation[] = page.sponsors
  // Each page of 20 ends in a few empty filler rows.
  .filter((r) => r.date)
  .map((r) => ({
    id: r.id,
    sponsor: r.sponsor,
    who: r.sponsor.trim().toLowerCase(),
    day: parseDay(r.date),
    location: r.location,
    cc: r.cc,
    amount: r.amount,
    usd: money(r.usd),
    giftAid: money(r.giftaid),
    message: r.message,
    nets: count(r.nets),
    people: count(r.people),
    distribution: r.distribution,
    team: sheetTeam(r) ?? teamOf(`${r.message} ${r.sponsor} ${r.location}`),
    vote: voteOf(r.message),
  }))
  // The page lists newest first; everything here reads oldest first.
  .sort((a, b) => +a.day - +b.day);

const sum = (xs: Donation[], f: (d: Donation) => number) => xs.reduce((t, d) => t + f(d), 0);

export const totals = {
  /** The page's own figures: what it raised, Gift Aid on top, nets funded. */
  usd: page.subtotal,
  giftAid: page.giftAid,
  raised: page.subtotal + page.giftAid,
  nets: page.nets,
  fetched: new Date(`${page.fetched}T00:00:00Z`),
  /** Adding up the rows themselves, to check against the page's subtotal. */
  rowsUsd: sum(donations, (d) => d.usd),
  people: sum(donations, (d) => d.people),
  count: donations.length,
  donors: new Set(donations.filter((d) => !/^anon/.test(d.who)).map((d) => d.who)).size,
  first: donations[0]!.day,
  last: donations[donations.length - 1]!.day,
};

/** The first stretch, when the page was new and movie nights ran on it. */
export const launch = {
  from: new Date(Date.UTC(2023, 6, 6)),
  to: new Date(Date.UTC(2023, 7, 7)),
};

export const DAY = 86_400_000;
