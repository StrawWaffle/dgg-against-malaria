// AMF's sponsor-list markup, cut down to what the parser reads. The row
// shape is copied from the live page (November 2026).

export interface FakeRow {
  id: string;
  cc?: string;
  place?: string;
  sponsor: string;
  date: string;
  location?: string;
  amount?: string;
  usd: string;
  giftAid?: string;
  message?: string;
  distribution?: string;
  nets?: string;
  people?: string;
}

const row = (r: FakeRow, alt: boolean) => `
<tr class="${alt ? "TableAlternatingItemStyle" : "TableItemStyle"} TableItemText" OnMouseOver="x">
  <td align="center" valign="top" style="width:20px;">
    <img src='Images/spacer.gif' class='flag flag-${r.cc ?? "us"}' title='${r.place ?? "Somewhere, USA"}' />
  </td><td align="left" valign="top">
    ${r.sponsor}
  </td><td align="center" valign="top">
    ${r.date}
  </td><td align="left" valign="top">
    ${r.location ?? "Somewhere"}
  </td><td align="right" valign="top">
    <a href='MyNets.aspx?DonationID=${r.id}' >${r.amount ?? r.usd}</a>
  </td><td align="right" valign="top">
    ${r.usd}
  </td><td align="right" valign="top">
    ${r.giftAid ?? "&nbsp;"}
  </td><td align="left" valign="top" style="width:250px;">
    ${r.message ?? ""}
  </td><td align="center" valign="top">
    <a href='Distribution.aspx?DistributionID=1' title='Click here to see details of the distribution in ${r.distribution ?? "Guinea, 6 regions"} which this donation has helped to fund'><img src='x.gif' /></a>
  </td><td align="center" valign="top">
    <img src='images/icon_dist_status_8.gif' title='Pre-manufacture' alt='Status' />
  </td><td align="right" valign="top">${r.nets ?? "1"}</td><td align="right" valign="top">${r.people ?? "2"}</td>
</tr>`;

/** Every real page ends with a few rows that have no cells filled in. */
const filler = `<tr class="TableItemStyle TableItemText"><td>&nbsp;</td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td><td></td></tr>`;

export function fakePage(rows: FakeRow[], pos: { from: number; to: number; of: number }, viewstate = "vs1") {
  return `<!doctype html><html><body><form>
<input type="hidden" name="__VIEWSTATE" id="__VIEWSTATE" value="${viewstate}" />
<input type="hidden" name="__EVENTVALIDATION" id="__EVENTVALIDATION" value="ev" />
<span id="MainContent_lblNetsRaisedPage">15,723</span>
<table id="MainContent_UcFundraiserSponsors1_tbl">
<tr><td>${pos.from} to ${pos.to} of ${pos.of} <span id="MainContent_UcFundraiserSponsors1_x"></span></td></tr>
${rows.map((r, i) => row(r, i % 2 === 1)).join("\n")}
${filler}${filler}
</table>
<span id="MainContent_lblTotalRaised">35,086.20</span>
<span id="MainContent_lblGiftAid">105.79</span>
</form></body></html>`;
}

/**
 * A fetch that serves `pages` in order: the GET returns the first, each
 * postback the next. Records what it was asked.
 */
export function fakeAmf(pages: string[], encode: (s: string) => Uint8Array = (s) => new TextEncoder().encode(s)) {
  const calls: { method: string; body: string }[] = [];
  let i = 0;
  const fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", body: init?.body ? String(init.body) : "" });
    if ((init?.method ?? "GET") === "GET") i = 0;
    const html = pages[Math.min(i++, pages.length - 1)]!;
    const bytes = encode(html);
    return new Response(bytes.buffer as ArrayBuffer, { status: 200, headers: { "set-cookie": "ASP.NET_SessionId=abc; path=/" } });
  }) as typeof globalThis.fetch;
  return { fetch, calls };
}
