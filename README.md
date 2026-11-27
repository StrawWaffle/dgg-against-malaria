# DGG Against Malaria

Charts of destiny.gg chat's fundraiser for the Against Malaria Foundation
(https://www.againstmalaria.com/destiny), which started on 6 July 2023 with
movie nights: every dollar was a raffle ticket for picking the next film.

Live at https://strawwaffle.dev/dgg-against-malaria/. The raffle that runs
on it is being rebuilt; `docs/PLAN.md` has the plan and where it stands.

## Parts

- **The page** (`src/`): Astro, TypeScript and d3, on GitHub Pages. Built from
  the saved AMF list in `src/data/`. Set `PUBLIC_API_URL` (an Actions variable
  for the real site, `.env.development` locally) and it goes live from the API
  instead, with new donations as they arrive.
- **The raffle API** (`server/`): Node, TypeScript, Hono, Zod, SQLite with
  Drizzle. Reads the AMF page every few minutes (page 1 only) and in full once
  a night, 4 seconds per page. Serves the donations, the page's totals and each
  campaign's pool, teams and draws, and pushes new donations over a WebSocket.
  On first start it loads the saved list and rebuilds the 2023 raffle from the
  sheet export as a closed campaign.

## Running it

```sh
npm install
docker compose up -d --build   # the API on http://localhost:8790
npm run dev                    # the page on http://localhost:4321/dgg-against-malaria/, live from it
```

Conductors sign in at `/conduct/`. Locally that goes through a stand-in for
destiny.gg (`dev/dgg-oauth`, on :8789): copy the local block of
`.env.example` into `.env`, then `docker compose --profile mock-auth up -d`.
Its "Tester" quick sign-in is a super admin there. destiny.gg allows one OAuth
app per account, so the real app is only needed on the server.

Roles: the super admin comes from `SUPER_ADMINS` in the settings. Admin
conductors set up campaigns, fix entries and add moderators; moderator
conductors run the draws. `server/src/auth/permissions.ts` has the table.

The API on its own, without Docker:

```sh
cd server
npm install
SCRAPE=off DB_FILE=./raffle.db npm run dev
npm test
```

## Data

- `src/data/amf.json`: every sponsor row of the AMF page, from
  `python scripts/fetch_amf.py src/data/amf.json` (one page every 4 seconds).
- `src/data/raffle-2023.json`: what the 2023 raffle sheet knew: YEE/PEPE teams
  (including whispered ones), which donations were raffled, and each roll's
  time and conductor. From `scripts/sheet_2023.py`.

## Deploying the API

`compose.yaml` is ready for Komodo, the same way as the other StrawWaffle
APIs: a stack built from this repo on pushes to main, with
`COMPOSE_PROFILES=tunnel` and the tunnel token in the stack's `.env` (see
`.env.example`). The tunnel's public hostname `raffle-api.strawwaffle.dev`
points at `http://api:8787`. The stack also needs this service's own
destiny.gg app (`DGG_CLIENT_ID`, `DGG_CLIENT_SECRET`, redirect
`https://raffle-api.strawwaffle.dev/auth/callback`) and `SUPER_ADMINS`. Then
set the Actions variable `PUBLIC_API_URL` to
`https://raffle-api.strawwaffle.dev` and the page goes live.
