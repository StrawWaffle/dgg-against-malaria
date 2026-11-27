// Walks an AMF fundraiser's sponsor list the way a browser does: the first
// page with a GET, every next page as an ASP.NET postback of the "next" link.
import { parsePage, type Page } from "./page.js";

const NEXT = "ctl00$MainContent$UcFundraiserSponsors1$ucPager1$lnkNext";
export const USER_AGENT = "Mozilla/5.0 (compatible; dgg-against-malaria/1.0; +https://strawwaffle.dev/dgg-against-malaria/)";

export const fundraiserUrl = (id: number) => `https://www.againstmalaria.com/Fundraiser.aspx?FundraiserID=${id}`;

/** The page says UTF-8, but some rows (the £ sign) arrive as Windows-1252. */
export function decodeBody(bytes: ArrayBuffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

export interface WalkOptions {
  /** Pause between pages. */
  delayMs: number;
  /** Return false to stop after this page. */
  onPage: (page: Page, index: number) => boolean | Promise<boolean>;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function walk(fundraiserId: number, opts: WalkOptions): Promise<number> {
  const get = opts.fetch ?? fetch;
  const sleep = opts.sleep ?? pause;
  const url = fundraiserUrl(fundraiserId);
  const cookies = new Map<string, string>();

  const request = async (form?: Record<string, string>) => {
    const headers: Record<string, string> = { "user-agent": USER_AGENT };
    if (cookies.size) headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    if (form) headers["content-type"] = "application/x-www-form-urlencoded";
    const res = await withRetry(() =>
      get(url, { method: form ? "POST" : "GET", headers, body: form ? new URLSearchParams(form) : undefined, signal: AbortSignal.timeout(60_000) }),
      sleep,
    );
    for (const c of res.headers.getSetCookie?.() ?? []) {
      const [pair] = c.split(";");
      const at = pair!.indexOf("=");
      if (at > 0) cookies.set(pair!.slice(0, at).trim(), pair!.slice(at + 1).trim());
    }
    return parsePage(decodeBody(await res.arrayBuffer()));
  };

  let page = await request();
  let index = 0;
  for (;;) {
    if (!(await opts.onPage(page, index))) return index + 1;
    const pos = page.position;
    if (!pos || pos.to >= pos.of) return index + 1;
    await sleep(opts.delayMs);
    const next = await request({ ...page.hidden, __EVENTTARGET: NEXT, __EVENTARGUMENT: "" });
    if (next.position && next.position.from === pos.from) throw new Error(`paging got stuck at ${pos.from}`);
    page = next;
    index++;
  }
}

/** Three tries, 30 s apart, for network errors and 5xx. Anything else fails at once. */
async function withRetry(go: () => Promise<Response>, sleep: (ms: number) => Promise<void>): Promise<Response> {
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await go();
      if (res.ok) return res;
      if (res.status < 500) throw new Error(`AMF answered ${res.status}`);
      last = new Error(`AMF answered ${res.status}`);
    } catch (e) {
      if (e instanceof Error && /answered [1-4]/.test(e.message)) throw e;
      last = e;
    }
    if (attempt < 2) await sleep(30_000);
  }
  throw last instanceof Error ? last : new Error(String(last));
}
