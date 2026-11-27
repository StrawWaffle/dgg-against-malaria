"""Takes YEE/PEPE teams from the raffle sheet chat kept in summer 2023 and
saves them as src/data/teams.json.

AMF only has what people typed in their message. The raffle sheet also added
the team people declared by whispering a raffle runner, so it knows more
sides than the messages do. Each sheet row is matched to an AMF row by day,
sponsor and amount.

    python scripts/sheet_teams.py raffle.xlsx src/data/amf.json src/data/teams.json

Needs openpyxl. The sheet's "Raw Data" tab is AMF's list with the team words
appended to the message.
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


def main(sheet_path, amf_path, out_path):
    book = openpyxl.load_workbook(sheet_path, data_only=True)
    sheet = collections.defaultdict(list)
    for r in book["Raw Data"].iter_rows(min_row=2, values_only=True):
        if r[1]:
            key = (r[1].strftime("%d %b %y"), str(r[0]).strip().lower())
            sheet[key].append((usd(r[4]), usd(r[3]), team(f"{r[6] or ''} {r[0] or ''} {r[2] or ''}")))
    amf = [r for r in json.load(open(amf_path, encoding="utf-8"))["sponsors"] if r["date"]]
    out = []
    for r in amf:
        rows = sheet.get((r["date"], r["sponsor"].strip().lower()), [])
        hit = next((c for c in rows if abs(c[0] - usd(r["usd"])) < 0.02 or abs(c[1] - usd(r["amount"])) < 0.02), None)
        if hit:
            rows.remove(hit)
            out.append({"date": r["date"], "sponsor": r["sponsor"].strip(), "usd": usd(r["usd"]), "team": hit[2]})
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=0)
    print(len(out), "rows matched")


if __name__ == "__main__":
    main(*sys.argv[1:4])
