// The conductor's raffle desk: pick a campaign, draw, mark draws played or
// void, set teams, fix entries and change campaign settings. It reloads when
// anyone else changes the same campaign.

type Api = <T>(path: string, init?: RequestInit) => Promise<T>;

interface Stats {
  donations: number;
  usdCents: number;
  pool: { count: number; usdCents: number };
  drawn: number;
  played: number;
  excluded: number;
  teams: Record<"yee" | "pepe", { count: number; usdCents: number }>;
}

interface Campaign {
  slug: string;
  name: string;
  cutoffDay: string;
  endDay: string | null;
  state: "open" | "paused" | "closed";
  stats: Stats;
}

interface Donation {
  id: number;
  day: string;
  sponsor: string;
  location: string;
  amount: string;
  usdCents: number;
  message: string;
  team: "yee" | "pepe" | null;
  status: "pool" | "drawn" | "played" | "excluded" | null;
}

interface Draw {
  id: number;
  at: number;
  byName: string;
  poolCount: number | null;
  poolCents: number | null;
  number: number | null;
  outcome: "pending" | "played" | "voided";
  reason: string | null;
  resolvedBy: string | null;
  donation: Donation;
}

export interface Desk {
  api: Api;
  apiUrl: string;
  notice: (text: string, bad?: boolean) => void;
  /** After a change, so the log shows it. */
  changed: () => void;
  canFix: boolean;
  canManage: boolean;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, className?: string) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (className) e.className = className;
  return e;
};
const button = (text: string, onclick: () => void, className = "small") => {
  const b = el("button", text, className);
  b.type = "button";
  b.onclick = onclick;
  return b;
};

const dollars = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 });
const percent = (part: number, whole: number) => {
  const p = (part / whole) * 100;
  return `${p < 0.1 ? p.toFixed(2) : p < 10 ? p.toFixed(1) : p.toFixed(0)}%`;
};
const day = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const time = (ms: number) => new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const STATE: Record<Campaign["state"], string> = { open: "Open", paused: "Paused", closed: "Closed" };
const TEAM = { yee: "YEE", pepe: "PEPE" } as const;

export function startDesk(desk: Desk) {
  const { api } = desk;
  let list: Campaign[] = [];
  let current: (Campaign & { draws: Draw[] }) | null = null;
  let donations: Donation[] = [];
  const select = $<HTMLSelectElement>("campaign");

  /** Runs a change, shows what happened, and reloads. */
  async function act(work: () => Promise<unknown>, done?: string) {
    try {
      await work();
      if (done) desk.notice(done);
      await load();
      desk.changed();
    } catch (e) {
      desk.notice((e as Error).message, true);
    }
  }

  const ask = (question: string) => {
    const answer = prompt(question)?.trim();
    return answer ? answer : null;
  };

  /* ---------------- the campaign and its draws ---------------- */

  function facts(c: Campaign) {
    const range = c.endDay ? `${day(c.cutoffDay)} to ${day(c.endDay)}` : `from ${day(c.cutoffDay)}`;
    $("campaign-facts").textContent = `${STATE[c.state]}. Donations ${range} count.`;
    const s = c.stats;
    $("stats").replaceChildren(...[
      [`${s.pool.count}`, `tickets in the pool, ${dollars(s.pool.usdCents)}`],
      [`${s.drawn}`, "drawn, waiting"],
      [`${s.played}`, "played"],
      [`${s.excluded}`, "left out"],
      [`${dollars(s.teams.yee.usdCents)}`, "YEE"],
      [`${dollars(s.teams.pepe.usdCents)}`, "PEPE"],
    ].map(([n, label]) => {
      const li = el("li");
      li.append(el("b", n), el("span", label));
      return li;
    }));
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-draw]")) b.disabled = c.state !== "open" || !s.pool.count;
    $("draw-note").textContent = c.state === "open"
      ? "Each dollar is a ticket. The server picks a random number below the pool's total, so bigger donations have better odds."
      : c.state === "paused" ? "Paused: no draws until an admin opens it again." : "Closed: kept as it ended.";
  }

  function drawItem(d: Draw) {
    const li = el("li");
    const head = el("div", undefined, "draw-head");
    head.append(el("b", d.donation.sponsor), el("span", ` ${d.donation.amount || dollars(d.donation.usdCents)}`, "dim"));
    if (d.donation.team) head.append(el("span", TEAM[d.donation.team], `tag ${d.donation.team}`));
    const msg = el("p", d.donation.message || "(no message)", "msg");
    const meta = el("p", undefined, "meta");
    const odds = d.poolCents ? `, ${percent(d.donation.usdCents, d.poolCents)} chance out of ${d.poolCount} tickets` : "";
    meta.textContent = `Drawn by ${d.byName}, ${time(d.at)}${odds}`;
    if (d.outcome !== "pending") {
      meta.textContent += `. ${d.outcome === "played" ? "Played" : "Void"}${d.resolvedBy && d.resolvedBy !== d.byName ? ` (${d.resolvedBy})` : ""}`;
      if (d.reason) meta.textContent += `: ${d.reason}`;
      li.classList.add(d.outcome);
    }
    li.append(head, msg, meta);
    const closed = current?.state === "closed";
    if (!closed && d.outcome !== "voided") {
      const actions = el("div", undefined, "actions");
      if (d.outcome === "pending") {
        actions.append(button("Played", () => act(() => api(`/api/draws/${d.id}/played`, { method: "POST" }), `Marked ${d.donation.sponsor}'s draw played.`), ""));
      }
      actions.append(button(d.outcome === "pending" ? "Void, back in the pool" : "Void", () => {
        const reason = ask(`Why is ${d.donation.sponsor}'s draw void? This goes in the public log.`);
        if (reason) void act(() => api(`/api/draws/${d.id}/void`, { method: "POST", body: JSON.stringify({ reason }) }), "Voided. The ticket is back in the pool.");
      }, d.outcome === "pending" ? "quiet" : "small"));
      li.append(actions);
    }
    return li;
  }

  function showDraws(draws: Draw[]) {
    const pending = draws.filter((d) => d.outcome === "pending");
    const rest = draws.filter((d) => d.outcome !== "pending").slice(0, 20);
    $("pending").replaceChildren(...(pending.length ? pending.map(drawItem) : [el("li", "Nothing waiting.", "empty")]));
    $("history").replaceChildren(...(rest.length ? rest.map(drawItem) : [el("li", "No draws yet.", "empty")]));
  }

  /* ---------------- donations: teams and fixes ---------------- */

  function entryItem(d: Donation) {
    const li = el("li");
    const head = el("div", undefined, "draw-head");
    head.append(el("b", d.sponsor), el("span", ` ${d.amount || dollars(d.usdCents)}, ${day(d.day)}`, "dim"));
    if (d.status && d.status !== "pool") head.append(el("span", d.status === "excluded" ? "left out" : d.status, "tag"));
    li.append(head, el("p", d.message || "(no message)", "msg"));
    if (current?.state === "closed") return li;

    const teams = el("div", undefined, "actions team-pick");
    teams.append(el("span", "Team:", "dim"));
    for (const [value, label] of [["yee", "YEE"], ["pepe", "PEPE"], ["none", "Neither"], ["auto", "From the message"]] as const) {
      const isNow = value === "auto" ? false : value === "none" ? d.team === null : d.team === value;
      const b = button(label, () => act(
        () => api(`/api/campaigns/${current!.slug}/entries/${d.id}/team`, { method: "POST", body: JSON.stringify({ team: value }) }),
        `${d.sponsor}: ${value === "auto" ? "team from the message" : label}.`,
      ));
      if (isNow) b.classList.add("on");
      b.setAttribute("aria-pressed", String(isNow));
      teams.append(b);
    }
    li.append(teams);

    if (desk.canFix && (d.status === "pool" || d.status === "excluded")) {
      const leave = d.status === "pool";
      li.append(button(leave ? "Leave out of the pool" : "Put back in the pool", () => {
        const reason = ask(`${leave ? "Why leave out" : "Why put back"} ${d.sponsor}'s ${dollars(d.usdCents)}? This goes in the public log.`);
        if (reason) void act(() => api(`/api/campaigns/${current!.slug}/entries/${d.id}/${leave ? "exclude" : "restore"}`, {
          method: "POST", body: JSON.stringify({ reason }),
        }), leave ? "Left out." : "Back in the pool.");
      }, "small fix"));
    }
    return li;
  }

  const find = $<HTMLInputElement>("entry-find");
  function showEntries() {
    const q = find.value.trim().toLowerCase();
    const inside = donations.filter((d) => d.status !== null);
    const hits = q ? inside.filter((d) => `${d.sponsor} ${d.location} ${d.message}`.toLowerCase().includes(q)) : inside;
    $("entry-count").textContent = q ? `${hits.length} of ${inside.length}` : `${inside.length} donations, newest first`;
    $("entry-list").replaceChildren(...hits.slice(0, 25).map(entryItem));
  }
  find.oninput = showEntries;

  /* ---------------- settings ---------------- */

  const edit = $<HTMLFormElement>("edit-campaign");
  function fillSettings(c: Campaign) {
    (edit.elements.namedItem("name") as HTMLInputElement).value = c.name;
    (edit.elements.namedItem("cutoffDay") as HTMLInputElement).value = c.cutoffDay;
    (edit.elements.namedItem("endDay") as HTMLInputElement).value = c.endDay ?? "";
    (edit.elements.namedItem("state") as HTMLSelectElement).value = c.state;
    (edit.elements.namedItem("reason") as HTMLInputElement).value = "";
  }
  edit.onsubmit = (event) => {
    event.preventDefault();
    if (!current) return;
    const f = new FormData(edit);
    const change: Record<string, string | null> = {};
    const name = String(f.get("name")).trim();
    const cutoffDay = String(f.get("cutoffDay"));
    const endDay = String(f.get("endDay")) || null;
    const state = String(f.get("state"));
    if (name !== current.name) change.name = name;
    if (cutoffDay !== current.cutoffDay) change.cutoffDay = cutoffDay;
    if (endDay !== current.endDay) change.endDay = endDay;
    if (state !== current.state) change.state = state;
    if (!Object.keys(change).length) return desk.notice("Nothing changed.");
    const reason = String(f.get("reason")).trim();
    void act(() => api(`/api/campaigns/${current!.slug}`, { method: "PATCH", body: JSON.stringify({ ...change, ...(reason ? { reason } : {}) }) }), "Saved.");
  };

  const make = $<HTMLFormElement>("new-campaign");
  make.onsubmit = (event) => {
    event.preventDefault();
    const f = new FormData(make);
    const slug = String(f.get("slug")).trim().toLowerCase();
    void act(async () => {
      await api("/api/campaigns", {
        method: "POST",
        body: JSON.stringify({ slug, name: String(f.get("name")).trim(), cutoffDay: f.get("cutoffDay"), endDay: String(f.get("endDay")) || null }),
      });
      make.reset();
      select.dataset.want = slug;
    }, "Created. It's paused until you open it.");
  };

  /* ---------------- loading ---------------- */

  async function load() {
    list = await api<Campaign[]>("/api/campaigns");
    const want = select.dataset.want || select.value || list.find((c) => c.state === "open")?.slug || list[0]?.slug;
    delete select.dataset.want;
    select.replaceChildren(...list.map((c) => {
      const o = el("option", `${c.name} (${STATE[c.state].toLowerCase()})`);
      o.value = c.slug;
      return o;
    }));
    if (!list.length) {
      $("campaign-facts").textContent = desk.canManage ? "No campaigns yet. Create one under Campaign settings." : "No campaigns yet. An admin sets them up.";
      return;
    }
    select.value = list.some((c) => c.slug === want) ? want! : list[0]!.slug;
    const slug = select.value;
    const [camp, data] = await Promise.all([
      api<Campaign & { draws: Draw[] }>(`/api/campaigns/${slug}`),
      api<{ donations: Donation[] }>(`/api/donations?campaign=${encodeURIComponent(slug)}`),
    ]);
    current = camp;
    donations = data.donations;
    facts(camp);
    showDraws(camp.draws);
    showEntries();
    if (desk.canManage) fillSettings(camp);
  }

  select.onchange = () => { find.value = ""; void load().catch((e) => desk.notice((e as Error).message, true)); };

  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-draw]")) {
    b.onclick = () => {
      if (!current) return;
      const count = Number(b.dataset.draw);
      for (const x of document.querySelectorAll<HTMLButtonElement>("[data-draw]")) x.disabled = true;
      void act(async () => {
        const made = await api<Draw[]>(`/api/campaigns/${current!.slug}/draws`, { method: "POST", body: JSON.stringify({ count }) });
        desk.notice(made.length === 1 ? `Drawn: ${made[0]!.donation.sponsor}, ${made[0]!.donation.amount}.` : `Drew ${made.length} tickets.`);
      });
    };
  }

  // Someone else drew or changed something: show it.
  let wait = 2_000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const connect = () => {
    const ws = new WebSocket(`${desk.apiUrl.replace(/^http/, "ws")}/live`);
    ws.onopen = () => { wait = 2_000; };
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { type: string; campaign?: string };
      if ((msg.type === "campaign" && msg.campaign === current?.slug) || msg.type === "donations") {
        clearTimeout(timer);
        timer = setTimeout(() => void load().catch(() => {}), 400);
      }
    };
    ws.onclose = () => {
      setTimeout(connect, wait);
      wait = Math.min(wait * 2, 60_000);
    };
  };

  $("raffle").hidden = false;
  $("entries").hidden = false;
  $("campaigns").hidden = !desk.canManage;
  connect();
  return load();
}
