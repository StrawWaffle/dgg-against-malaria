// The public raffle: the featured campaign's pool and draws, and a notice
// when a ticket is drawn. Only shown when the raffle API answers.

interface Draw {
  id: number;
  at: number;
  byName: string;
  poolCount: number | null;
  poolCents: number | null;
  outcome: "pending" | "played" | "voided";
  reason: string | null;
  campaign?: string;
  donation: { sponsor: string; amount: string; usdCents: number; message: string; team: "yee" | "pepe" | null };
}

interface Campaign {
  slug: string;
  name: string;
  cutoffDay: string;
  endDay: string | null;
  state: "open" | "paused" | "closed";
  stats: { pool: { count: number; usdCents: number }; drawn: number; played: number };
  draws: Draw[];
}

const $ = (id: string) => document.getElementById(id)!;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
};
const dollars = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
const num = (n: number) => n.toLocaleString("en-US");
const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const when = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const chance = (d: Draw) => {
  if (!d.poolCents) return "";
  const p = (d.donation.usdCents / d.poolCents) * 100;
  return `${p < 0.1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : p.toFixed(0)}% chance`;
};

export function startRaffle(api: string, featured: string | null) {
  let slug = featured;

  async function load() {
    if (!slug) return;
    const res = await fetch(`${api}/api/campaigns/${encodeURIComponent(slug)}`);
    if (!res.ok) return;
    const c = (await res.json()) as Campaign;
    $("raffle-title").textContent = c.state === "closed" ? `The raffle: ${c.name}` : `The raffle now: ${c.name}`;
    const range = c.endDay ? `${day(c.cutoffDay)} to ${day(c.endDay)}` : `since ${day(c.cutoffDay)}`;
    $("raffle-lede").textContent = c.state === "open"
      ? `Every dollar donated ${range} is a ticket. ${num(c.stats.pool.count)} donations worth ${dollars(c.stats.pool.usdCents)} are in the pool. A drawn ticket leaves it; if its draw is voided, it goes back.`
      : c.state === "paused"
        ? `Donations ${range} count. The raffle is paused: ${num(c.stats.pool.count)} donations worth ${dollars(c.stats.pool.usdCents)} are waiting in the pool.`
        : `Donations ${range} counted. It's over: ${num(c.stats.played)} tickets were played.`;
    const shown = c.draws.slice(0, 12);
    $("raffle-draws").replaceChildren(...(shown.length ? shown.map((d) => {
      const li = el("li", undefined, d.outcome);
      const head = el("div", undefined, "head");
      head.append(el("b", d.donation.sponsor), el("span", d.donation.amount || dollars(d.donation.usdCents), "amt"));
      if (d.donation.team) head.append(el("span", d.donation.team === "yee" ? "YEE" : "PEPE", `team ${d.donation.team}`));
      const status = d.outcome === "pending" ? "just drawn" : d.outcome === "played" ? "played" : `void${d.reason ? `: ${d.reason}` : ""}`;
      const meta = [when(d.at), d.byName !== "unknown" ? `drawn by ${d.byName}` : "", chance(d), status].filter(Boolean).join(" · ");
      li.append(head, el("p", d.donation.message || "(no message)", "msg"), el("p", meta, "meta"));
      return li;
    }) : [el("li", "No draws yet.", "empty")]));
    $("raffle").hidden = false;
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const reload = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void load().catch(() => {}), 400);
  };

  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  function justDrawn(draws: Draw[]) {
    const box = $("just-drawn");
    const list = el("ul");
    for (const d of draws) {
      const li = el("li");
      li.append(el("b", d.donation.sponsor), ` ${d.donation.amount || dollars(d.donation.usdCents)}`);
      if (d.donation.message) li.append(el("q", d.donation.message));
      list.append(li);
    }
    $("just-drawn-list").replaceChildren(list);
    box.hidden = false;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { box.hidden = true; }, 90_000);
  }
  $("just-drawn-close").onclick = () => { $("just-drawn").hidden = true; };

  void load().catch(() => {});

  /** Messages from the live feed. */
  return (msg: { type: string; campaign?: string; draws?: Draw[] }) => {
    if (msg.type === "draws" && msg.draws?.length) {
      // A draw in an open campaign other than the one shown: follow it.
      if (msg.campaign && msg.campaign !== slug) slug = msg.campaign;
      justDrawn(msg.draws);
      reload();
    } else if ((msg.type === "campaign" && msg.campaign === slug) || msg.type === "donations") {
      reload();
    }
  };
}
