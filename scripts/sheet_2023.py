"""Exports what the 2023 raffle sheet knew about each donation into
src/data/raffle-2023.json: its YEE/PEPE team, whether it had been raffled,
and, from 10 July on, when it was rolled and by which conductor.

AMF only has what people typed. The sheet also added the team people declared
by whispering a raffle runner, and it was the raffle's database. Each sheet
row is matched to an AMF row by day, sponsor and amount.

    python scripts/sheet_2023.py raffle.xlsx src/data/amf.json src/data/raffle-2023.json

Needs openpyxl. Tabs used: "Raw Data" (AMF's list with team words appended
to the message), "Proccessed" (column A ticked once a donation was raffled)
and "AllSortByRaffleTime" (each roll's time and conductor).
"""
import collections
import json
import re
import sys

import openpyxl


def usd(s):
    return round(float(re.sub(r"[^\d.]", "", str(s)) or 0), 2)


def team(text):
    text = text.lower()
    yee, pepe = "yee" in text, "pepe" in text
    return None if yee == pepe else "yee" if yee else "pepe"


def day(d):
    return d.strftime("%d %b %y")


def queue(rows, key):
    """Rows grouped by key, each group in sheet order, to be used up one at a time."""
    out = collections.defaultdict(list)
    for r in rows:
        out[key(r)].append(r)
    return out


def take(groups, key, amount):
    rows = groups.get(key, [])
    hit = next((r for r in rows if abs(r["usd"] - amount) < 0.02 or abs(r.get("amount", -1) - amount) < 0.02), None)
    if hit:
        rows.remove(hit)
    return hit


def main(sheet_path, amf_path, out_path):
    book = openpyxl.load_workbook(sheet_path, data_only=True)

    raw = [dict(sponsor=str(r[0]).strip(), day=day(r[1]), amount=usd(r[3]), usd=usd(r[4]),
                team=team(f"{r[6] or ''} {r[0] or ''} {r[2] or ''}"))
           for r in book["Raw Data"].iter_rows(min_row=2, values_only=True) if r[1]]
    processed = [dict(sponsor=str(r[1]).strip(), day=day(r[2]), usd=usd(r[4]), raffled=bool(r[0]))
                 for r in book["Proccessed"].iter_rows(min_row=2, values_only=True) if r[1]]
    rolls = [dict(sponsor=str(r[1]).strip(), day=day(r[2]), usd=usd(r[4]), at=str(r[6]), conductor=str(r[7] or "").strip())
             for r in book["AllSortByRaffleTime"].iter_rows(min_row=2, values_only=True) if r[1] and r[6]]

    by = lambda r: (r["day"], r["sponsor"].lower())
    raw_q, proc_q, roll_q = queue(raw, by), queue(processed, by), queue(rolls, by)

    amf = [r for r in json.load(open(amf_path, encoding="utf-8"))["sponsors"] if r["date"]]
    out = []
    for r in amf:
        key = (r["date"], r["sponsor"].strip().lower())
        amount = usd(r["usd"])
        hit = take(raw_q, key, amount) or take(raw_q, key, usd(r["amount"]))
        if not hit:
            continue
        proc = take(proc_q, key, amount)
        roll = take(roll_q, key, amount)
        row = {"date": r["date"], "sponsor": r["sponsor"].strip(), "usd": amount, "team": hit["team"],
               "raffled": bool(proc and proc["raffled"]) or bool(roll)}
        if roll:
            row["rolledAt"] = roll["at"] if "T" in roll["at"] else roll["at"].replace(" ", "T") + "Z"
            row["conductor"] = roll["conductor"]
        out.append(row)

    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    print(len(out), "rows matched,", sum(r["raffled"] for r in out), "raffled,",
          sum("rolledAt" in r for r in out), "with a roll time")


if __name__ == "__main__":
    main(*sys.argv[1:4])
