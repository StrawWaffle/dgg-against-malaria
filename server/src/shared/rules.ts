// Rules shared by the API and the site, so both read a donation the same way.

export type Team = "yee" | "pepe";
export type Vote = "skip" | "continue";

/**
 * Chat sided with an emote by naming it in the message, the sponsor name or
 * the location, the rule the 2023 raffle used. Naming both picks neither.
 */
export function teamOf(text: string): Team | null {
  const yee = /yee/i.test(text);
  const pepe = /pepe/i.test(text);
  return yee === pepe ? null : yee ? "yee" : "pepe";
}

const NO_SKIP = /\b(no|don'?t|do not)\s+skip/gi;

/** A ticket asking to skip the movie playing, or to keep it. "No skip" means keep. */
export function voteOf(text: string): Vote | null {
  const keep = /\bcontinue/i.test(text) || new RegExp(NO_SKIP.source, "i").test(text);
  const skip = /\bskip/i.test(text.replace(NO_SKIP, ""));
  return skip === keep ? null : skip ? "skip" : "continue";
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** AMF's "07 Aug 26" as "2026-08-07". Returns null for anything else. */
export function amfDay(s: string): string | null {
  const m = /^(\d{2}) ([A-Z][a-z]{2}) (\d{2})$/.exec(s.trim());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]!);
  if (month < 0) return null;
  return `20${m[3]}-${String(month + 1).padStart(2, "0")}-${m[1]}`;
}

/** "US$1,000.00" as 100000 cents; empty as 0. */
export function cents(s: string): number {
  const digits = s.replace(/[^\d.]/g, "");
  return digits ? Math.round(Number(digits) * 100) : 0;
}

/** "1,234" as 1234; empty as 0. */
export function whole(s: string): number {
  return Number(s.replace(/[^\d]/g, "")) || 0;
}
