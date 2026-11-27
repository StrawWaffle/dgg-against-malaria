# Raffle: plan

A cleaner version of the 2023 raffle: donations to the AMF page become raffle
tickets, conductors draw them, and everyone can watch the numbers live. It
grows out of this repo: the static charts page stays and goes live, and a
small API is added next to it.

## What it is not

dinkdonk.mov runs movie-night votes, polls, ratings and schedules. This does
none of that, never links to it and never reads it. A draw answers one
question: whose donation came up, and what did it ask for. What happens next
is up to the conductor.

## What 2023 taught us

- RaffleDashboard (July–August 2023) was the version in use. Its database was
  a Google Sheet. Before it existed, the first and biggest week ran on the
  sheet alone.
- The draw: every donation not yet played, weighted by its US$ amount. A
  conductor rolls; once played, the donation leaves the pool, and who rolled it
  and when is recorded.
- Weak spots to fix:
  - a spreadsheet as the database
  - shared access codes instead of accounts
  - `Math.random()` with no public record
  - a scraper that broke
- The AMF page hasn't changed. What `scripts/fetch_amf.py` learned still holds:
  - 20 rows per page behind ASP.NET postbacks
  - empty filler rows at the end of each page
  - the same donation ID on several rows
  - £ sometimes sent as Windows-1252
  - the page's own totals are the ones to trust

## Shape

| Part | Choice |
|---|---|
| Public site | This Astro + TypeScript + d3 page on GitHub Pages. Live from the API; it falls back to the saved snapshot when the API can't be reached. |
| API | Node + TypeScript, Hono, Zod on everything that comes in: AMF rows, requests, settings. Pushes updates over WebSockets. |
| Database | SQLite (Drizzle, better-sqlite3), one file on a Docker volume. |
| Hosting | Docker Compose on the server with a Cloudflare tunnel at `raffle-api.strawwaffle.dev`, deployed by Komodo on push to main, like dgg-radio. |
| Login | destiny.gg OAuth with its own app, used only by this service. Viewers never sign in. |
| Backup and open data | A daily export to a Google Sheet, plus public CSV/JSON from the API (see below). |

## Campaigns

A campaign is a raffle with its own rules over one AMF fundraiser's
donations. There can be several, and the 2023 one is imported as the first.

- **Fundraiser.** The AMF page ID: 8960, `againstmalaria.com/destiny`.
  Donations are stored once per fundraiser and shared by every campaign that
  uses it.
- **Cutoff date.** Donations older than this don't count. A new round is a
  new cutoff.
- **End date.** Optional. Donations after it don't count.
- **State.**
  - *Open*: draws allowed.
  - *Paused*: stats only.
  - *Closed*: read only, kept for history.
- **Ticket weight.** US$ amount, as in 2023. Gift Aid isn't counted, since
  the donor didn't pay it.

Draw state belongs to the campaign, not the donation, so one donation can be
in a 2023 campaign as played and in a new one as not yet drawn.

## People and permissions

| Can | Super admin | Admin conductor | Moderator conductor | Anyone |
|---|---|---|---|---|
| See stats, the pool and the draw log | yes | yes | yes | yes |
| Draw, mark a draw played, set YEE/PEPE on a donation | yes | yes | yes | no |
| Void a draw (back in the pool, reason logged) | yes | yes | yes | no |
| Create campaigns, change cutoff and end dates, open/pause/close | yes | yes | no | no |
| Fix an entry by hand: exclude it, put it back, change its team or weight, with a reason | yes | yes | no | no |
| Add or remove moderator conductors | yes | yes | no | no |
| Add or remove admin conductors | yes | no | no | no |
| Run a scrape now, export now | yes | yes | no | no |

- The super admin is set in the server's config, by destiny.gg username, and
  can't be removed from the app.
- Conductors are added by destiny.gg username. The role applies the next time
  that person signs in.
- Every change made by a person is written to an audit log: who, what, when
  and why. The parts that are about entries and draws are public.

## Raffle

- **Pool.** Every donation in the campaign's date range that hasn't been
  drawn, isn't excluded, and has an amount above zero.
- **Draw.** Pick a number from 0 to the pool's total dollars with a
  cryptographic random number (`crypto.randomInt` on cents). The donation
  whose running total covers it wins.
- **The log.** It records:
  - the time and the conductor
  - the pool's size and total
  - the number drawn
  - the winning donation
- **After a draw.** The conductor marks it **played**, or **voids** it, which
  puts it back in the pool with a reason. Both show on the log.
- **Multiple draws.** "Draw several" makes N draws without repeats, like
  2023's roll-five.
- **Tie-breaks and contested results.** In 2023 conductors counted by hand and
  made up rules as they went; that stays human. A backlog proposal follows at
  the end.

## YEE vs PEPE

Teams are read from message, name and location, as in 2023: name an emote
and the money counts for it; name both and it counts for neither. A conductor
can set or clear the team on a donation, which replaces 2023's whispers. The
2023 campaign keeps the sheet's teams.

## Scraper

A TypeScript port of `scripts/fetch_amf.py`. Each row is checked with Zod;
anything that doesn't fit is logged and skipped, never half-saved.

- **Every 3 minutes:** page 1 only. Newest donations come first, so this
  catches new ones. It reads further pages only while it keeps finding rows
  it hasn't seen.
- **Every night:** the whole list, 4 seconds per page, to catch edits and
  anything missed.
- **A row's identity:** AMF's donation ID, plus its position among rows with
  that same ID. The same ID can be split over several rows.
- **Totals:** the page's subtotal, Gift Aid and nets are stored with every
  full read.
- **Politeness:** one request at a time and a plain user agent. It backs off
  and stops for the night after repeated failures.

## Backup and open data

- **Daily Google Sheet export.** The sheet lives in your separate Gmail
  account. You create it once and share it with a Google service account as
  an editor; the server rewrites its tabs every night.
  - Service accounts can't own Drive files any more, so the sheet has to be
    yours. Its ID and the service account key stay in the server's secrets,
    never in the repo.
- **Tabs:**
  - Donations
  - Campaigns
  - Entries (campaign × donation: in pool, drawn, played, voided, team)
  - Draw log
  - Totals over time
- **Left out:** roles, the conductor list as such, sessions and anything else
  about accounts. Conductor names appear only where they're already public, on
  the draw log.
- **Public files.** The same tables as CSV and JSON at
  `raffle-api.strawwaffle.dev/export/...`, linked from the page. The community
  can use whichever is easier.
- **Server backup.** A nightly copy of the SQLite file is also kept on the
  server, the last 14 days.

## Pages

- **Public** (this page, live):
  - totals
  - the running total
  - YEE vs PEPE
  - latest donations
  - the current campaign's pool and odds
  - the draw log
  - a "just drawn" notice
- **Conductor screen** (`/conduct/`): sign in, pick a campaign, draw, mark
  played or void, set teams, and see who else is signed in.
- **Admin screen:** campaigns, conductors, entry fixes, the audit log, and
  "scrape now" / "export now".
- **OBS overlays** (`/overlay/...`, settings in the URL):
  - latest donation
  - draw animation
  - totals
  - YEE vs PEPE bar

The handmade art goes in: the TV picture, the charms, and RareYee, RarePepe,
tedYee and tedPepe from RaffleDashboard.

## Steps

1. **Live data.** API skeleton, SQLite schema, the scraper, the public read
   API and WebSocket, and the 2023 import (donations, sheet teams, played
   flags and draw times as the "2023" campaign). Switch the page to live
   numbers. *Done 2026-11-27, running in Docker locally; not deployed yet.*
2. **Sign-in and roles.** destiny.gg OAuth with its own app, sessions, the
   permission table, the audit log. *Done 2026-11-27: the conductor page at
   `/conduct/` (sign-in, conductors, "check AMF now", the log), tested against
   the `dev/dgg-oauth` stand-in in a real browser. Not deployed yet.*
3. **Raffle.** Campaign settings, draws, played and void, team tags, the
   public draw log, and live "just drawn" on the page. *Done 2026-11-27:
   the conductor page draws (one or five), marks draws played or void, sets
   teams, and lets admins leave entries out, create campaigns and change
   their dates and state. The public page shows the featured campaign's pool
   and draws, with a notice when a ticket is drawn. Changing a ticket's
   weight is left out for now; leaving it out and putting it back covers
   refunds. Not deployed yet.*
4. **Backups and open data.** The daily sheet export, CSV/JSON endpoints and
   nightly SQLite copies.
5. **OBS overlays.**

## What the owner has to set up

- A destiny.gg OAuth app for this service (destiny.gg → profile → developer)
  with redirect URL `https://raffle-api.strawwaffle.dev/auth/callback`. Its
  client ID and secret go in the server's secrets.
- The backup sheet in the separate Gmail account, shared with the service
  account. I'll give its address once it exists. The Google Cloud project for
  the service account belongs to that same Gmail account, not the 2023
  "dggraffle" one.
- On the server: the stack in Komodo and the tunnel route for
  `raffle-api.strawwaffle.dev`, as with Glorp's. It runs in Docker locally
  first; `compose.yaml` is already set up for Komodo (see the README).
- Locally, sign-in uses the `dev/dgg-oauth` stand-in
  (`docker compose --profile mock-auth`), as dgg-awards does, so the real app
  is needed only to go live.

## Backlog

- **Tie-breaks and contested draws (proposal).** Let a conductor attach a
  note and a "contested" flag to a draw, and offer a *runoff*: a fresh draw
  limited to the tied or contested donations, logged as linked to the
  original. Nothing automatic; it just records what conductors decide.
- **Verifiable draws.** Publish a hash of a server seed before a session, and
  reveal it afterwards, so anyone can recompute the draws.
- **Viewer team claims.** A signed-in viewer claims donations made under
  their name, and a conductor approves.
- **Chat bot** like RaffleBot: totals on command, draw announcements. Held
  back on purpose, since a bot in chat is the most visible part.
