// The conductor page: sign-in, who you are, conductors, AMF jobs and the log.
// Everything goes through the raffle API with the session cookie.

import { startDesk } from "./raffle-desk";

const API = (import.meta.env.PUBLIC_API_URL as string | undefined)?.replace(/\/$/, "");
const HERE = location.pathname;

type Permission = "conduct" | "manageCampaigns" | "fixEntries" | "manageModerators" | "manageAdmins" | "runJobs" | "readFullAudit";

interface Me {
  signInEnabled: boolean;
  user: { username: string } | null;
  role: "super" | "admin" | "moderator" | null;
  roleName: string | null;
  permissions: Permission[];
}

interface Conductor {
  username: string;
  role: "super" | "admin" | "moderator";
  roleName: string;
  grantedBy: string | null;
  lastSeenAt: number | null;
}

interface AuditRow {
  id: number;
  at: number;
  actor: string;
  action: string;
  target: string;
  detail: Record<string, unknown> | null;
  reason: string | null;
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const show = (id: string, on = true) => { $(id).hidden = !on; };

const when = (ms: number | null) =>
  ms ? new Date(ms).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "never";

function notice(text: string, bad = false) {
  const el = $("notice");
  el.textContent = text;
  el.classList.toggle("bad", bad);
  el.hidden = !text;
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    credentials: "include",
    headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(body.error ?? `The server answered ${res.status}.`);
  return body;
}

const CAN: Record<Permission, string> = {
  conduct: "Draw tickets, mark them played or void, and set YEE or PEPE on a donation",
  manageCampaigns: "Set up campaigns, their cutoff and end dates, and open, pause or close them",
  fixEntries: "Fix entries by hand: leave one out, put it back, change its team, always with a reason",
  manageModerators: "Add and remove moderator conductors",
  manageAdmins: "Add and remove admin conductors",
  runJobs: "Check AMF for new donations now",
  readFullAudit: "See the whole log, including changes to conductors",
};

/** A log row in words. */
function describe(a: AuditRow): string {
  // Their destiny.gg spelling when the log has it; older rows only have the lowercase target.
  const name = typeof a.detail?.name === "string" ? a.detail.name : a.target.split(":").slice(1).join(":");
  const roleWord = (r: unknown) => (r === "admin" ? "an admin conductor" : r === "moderator" ? "a moderator conductor" : String(r));
  switch (a.action) {
    case "conductor.add": return `${a.actor} made ${name} ${roleWord(a.detail?.to)}`;
    case "conductor.change": return `${a.actor} changed ${name} from ${roleWord(a.detail?.from)} to ${roleWord(a.detail?.to)}`;
    case "conductor.remove": return `${a.actor} removed ${name} (was ${roleWord(a.detail?.from)})`;
    case "amf.read.head": return `${a.actor} checked AMF for new donations`;
    case "amf.read.full": return `${a.actor} started a full read of AMF`;
    case "draw": return `${a.actor} drew ${a.detail?.sponsor}'s ${a.detail?.amount} (${a.detail?.campaign})`;
    case "draw.played": return `${a.actor} marked ${a.detail?.sponsor}'s draw played`;
    case "draw.void": return `${a.actor} voided ${a.detail?.sponsor}'s draw; it's back in the pool`;
    case "entry.team": {
      const team = (t: unknown) => (t === "yee" ? "YEE" : t === "pepe" ? "PEPE" : t === "none" ? "neither team" : "the message's team");
      return `${a.actor} set ${a.detail?.sponsor}'s ${a.detail?.amount} to ${team(a.detail?.to)}`;
    }
    case "entry.exclude": return `${a.actor} left ${a.detail?.sponsor}'s ${a.detail?.amount} out of the pool`;
    case "entry.restore": return `${a.actor} put ${a.detail?.sponsor}'s ${a.detail?.amount} back in the pool`;
    case "campaign.create": return `${a.actor} created the campaign ${name}`;
    case "campaign.update": {
      const what = Object.entries((a.detail ?? {}) as Record<string, { to: unknown }>)
        .map(([k, v]) => `${{ name: "name", cutoffDay: "cutoff", endDay: "end", state: "state" }[k] ?? k} to ${v.to ?? "none"}`);
      return `${a.actor} changed ${name}: ${what.join(", ")}`;
    }
    default: return `${a.actor}: ${a.action} ${a.target}`;
  }
}

async function loadLog(me: Me) {
  const rows = await api<AuditRow[]>("/api/audit?limit=200");
  $("log-note").textContent = me.permissions.includes("readFullAudit")
    ? "Everything conductors changed. Changes to the raffle itself are public; changes to conductors only admins see."
    : "Changes to the raffle itself. Everyone can see these.";
  const list = $("audit");
  list.replaceChildren(...rows.map((a) => {
    const li = document.createElement("li");
    const t = document.createElement("time");
    t.dateTime = new Date(a.at).toISOString();
    t.textContent = when(a.at);
    const what = document.createElement("span");
    what.textContent = describe(a);
    if (a.reason) {
      const why = document.createElement("span");
      why.className = "why";
      why.textContent = ` (${a.reason})`;
      what.append(why);
    }
    li.append(t, what);
    return li;
  }));
  if (!rows.length) {
    const li = document.createElement("li");
    li.textContent = "Nothing yet.";
    list.append(li);
  }
  show("log");
}

async function loadConductors(me: Me) {
  const rows = await api<Conductor[]>("/api/conductors");
  const mayRemove = (c: Conductor) =>
    c.role === "moderator" ? me.permissions.includes("manageModerators") : c.role === "admin" && me.permissions.includes("manageAdmins");
  $("conductors").querySelector("tbody")!.replaceChildren(...rows.map((c) => {
    const tr = document.createElement("tr");
    for (const text of [c.username, c.roleName, c.grantedBy ?? "server settings", when(c.lastSeenAt)]) {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    }
    const td = document.createElement("td");
    if (mayRemove(c)) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "small";
      b.textContent = "Remove";
      b.onclick = async () => {
        if (!confirm(`Remove ${c.username} as ${c.roleName.toLowerCase()}?`)) return;
        try {
          await api(`/api/conductors/${encodeURIComponent(c.username)}`, { method: "DELETE" });
          notice(`${c.username} is no longer a conductor.`);
          await refresh(me);
        } catch (e) {
          notice((e as Error).message, true);
        }
      };
      td.append(b);
    }
    tr.append(td);
    return tr;
  }));
  // Admins can only add moderators.
  const adminOption = $("add").querySelector<HTMLOptionElement>('option[value="admin"]')!;
  adminOption.hidden = adminOption.disabled = !me.permissions.includes("manageAdmins");
  show("conductors");
}

async function refresh(me: Me) {
  const jobs: Promise<unknown>[] = [loadLog(me)];
  if (me.permissions.includes("manageModerators")) jobs.push(loadConductors(me));
  await Promise.all(jobs);
}

function signedIn(me: Me) {
  const who = $("who");
  who.replaceChildren();
  const name = document.createElement("span");
  name.append("Signed in as ");
  const b = document.createElement("b");
  b.textContent = me.user!.username;
  name.append(b);
  if (me.roleName) name.append(`, ${me.roleName.toLowerCase()}`);
  const out = document.createElement("button");
  out.type = "button";
  out.className = "small";
  out.textContent = "Sign out";
  out.onclick = async () => {
    await api("/auth/signout", { method: "POST" }).catch(() => {});
    location.reload();
  };
  who.append(name, out);
  who.hidden = false;
}

function wireForms(me: Me) {
  $("add").onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target as HTMLFormElement;
    const data = new FormData(form);
    const username = String(data.get("username")).trim();
    try {
      await api("/api/conductors", { method: "POST", body: JSON.stringify({ username, role: data.get("role") }) });
      notice(`${username} is now a ${data.get("role") === "admin" ? "admin" : "moderator"} conductor. It applies straight away.`);
      form.reset();
      await refresh(me);
    } catch (e) {
      notice((e as Error).message, true);
    }
  };
  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-read]")) {
    b.onclick = async () => {
      b.disabled = true;
      try {
        await api(`/api/jobs/read-amf?kind=${b.dataset.read}`, { method: "POST" });
        notice(b.dataset.read === "full"
          ? "Reading the whole list. It takes a few minutes; new donations show up on the page as they're found."
          : "Checking AMF. New donations show up on the page within a few seconds.");
        await loadLog(me);
      } catch (e) {
        notice((e as Error).message, true);
      } finally {
        setTimeout(() => { b.disabled = false; }, 10_000);
      }
    };
  }
}

async function start() {
  // Back from destiny.gg with a problem?
  const params = new URLSearchParams(location.search);
  if (params.get("signin") === "failed") notice(params.get("reason") ?? "Sign-in failed.", true);
  if (params.get("signin") === "cancelled") notice("Sign-in was cancelled.");
  if (params.has("signin")) history.replaceState(null, "", HERE);

  if (!API) return show("no-api");
  let me: Me;
  try {
    me = await api<Me>("/api/me");
  } catch {
    notice("The raffle server isn't answering right now. Try again in a minute.", true);
    return;
  }

  if (!me.user) {
    if (!me.signInEnabled) return notice("Sign-in isn't set up on the raffle server yet.", true);
    $<HTMLAnchorElement>("signin").href = `${API}/auth/signin?next=${encodeURIComponent(HERE)}`;
    return show("signed-out");
  }

  signedIn(me);
  if (!me.role) {
    show("no-role");
    return loadLog(me);
  }
  $("can").replaceChildren(...me.permissions.map((p) => {
    const li = document.createElement("li");
    li.textContent = CAN[p];
    return li;
  }));
  show("roles");
  show("jobs", me.permissions.includes("runJobs"));
  wireForms(me);
  await Promise.all([
    refresh(me),
    startDesk({
      api, apiUrl: API, notice, changed: () => void loadLog(me).catch(() => {}),
      canFix: me.permissions.includes("fixEntries"), canManage: me.permissions.includes("manageCampaigns"),
    }).catch((e) => notice((e as Error).message, true)),
  ]);
}

start();
