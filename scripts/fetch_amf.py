"""Downloads every sponsor of the AMF fundraiser page "DGG Against Malaria"
into src/data/amf.json.

The page lists 20 sponsors at a time behind ASP.NET postbacks, so this asks
for the next page the way the browser does, 4 seconds apart. Run it by hand
when the page has new donations:

    python scripts/fetch_amf.py src/data/amf.json
"""
import html
import http.cookiejar
import json
import re
import sys
import time
import urllib.parse
import urllib.request

URL = "https://www.againstmalaria.com/Fundraiser.aspx?FundraiserID=8960"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64)"
NEXT = "ctl00$MainContent$UcFundraiserSponsors1$ucPager1$lnkNext"

opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))


def fetch(form=None):
    data = urllib.parse.urlencode(form).encode() if form else None
    headers = {"User-Agent": UA}
    if data:
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    with opener.open(urllib.request.Request(URL, data=data, headers=headers), timeout=60) as r:
        body = r.read()
    # The page says UTF-8, but some rows (the £ sign) come as Windows-1252.
    try:
        return body.decode("utf-8")
    except UnicodeDecodeError:
        return body.decode("cp1252", "replace")


def hidden_fields(page):
    return {name: html.unescape(value) for name, value in
            re.findall(r'<input type="hidden" name="([^"]+)" id="[^"]*" value="([^"]*)"', page)}


def text(cell):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", cell))).strip()


def sponsors(page):
    table = page[page.find('id="MainContent_UcFundraiserSponsors1'):]
    out = []
    for row in re.findall(r'<tr class="Table(?:Alternating)?ItemStyle TableItemText"[^>]*>(.*?)</tr>', table, flags=re.S):
        c = [text(cell) for cell in re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S)]
        flag = re.search(r"class='flag flag-(\w+)' title='([^']*)'", row)
        donation = re.search(r"DonationID=(\d+)", row)
        dist = re.search(r"distribution in (.*?) which", html.unescape(row))
        out.append(dict(
            id=donation.group(1) if donation else "",
            cc=flag.group(1) if flag else "",
            place=html.unescape(flag.group(2)) if flag else "",
            sponsor=c[1], date=c[2], location=c[3], amount=c[4], usd=c[5], giftaid=c[6], message=c[7],
            distribution=dist.group(1) if dist else "", nets=c[10], people=c[11],
        ))
    return out


def position(page):
    m = re.search(r'(\d+) to (\d+) of (\d+) <span id="MainContent_UcFundraiserSpons', page)
    return tuple(map(int, m.groups())) if m else None


def label(page, name):
    m = re.search(rf'<span id="MainContent_{name}">([^<]*)</span>', page)
    return float(m.group(1).replace(",", "")) if m else None


def main(path):
    page = fetch()
    summary = {
        "fetched": time.strftime("%Y-%m-%d"),
        "subtotal": label(page, "lblTotalRaised"),
        "giftAid": label(page, "lblGiftAid"),
        "nets": label(page, "lblNetsRaisedPage"),
    }
    rows = sponsors(page)
    while True:
        pos = position(page)
        print(pos, flush=True)
        if not pos or pos[1] >= pos[2]:
            break
        time.sleep(4)
        form = hidden_fields(page) | {"__EVENTTARGET": NEXT, "__EVENTARGUMENT": ""}
        for _ in range(3):
            try:
                page = fetch(form)
                break
            except OSError as e:
                print("retrying:", e, flush=True)
                time.sleep(30)
        else:
            sys.exit("AMF kept failing; stopped")
        if position(page) == pos:
            sys.exit("paging got stuck")
        rows += sponsors(page)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(summary | {"sponsors": rows}, f, ensure_ascii=False, indent=0)
    print(len(rows), "sponsors")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "src/data/amf.json")
