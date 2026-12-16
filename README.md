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
destiny.gg (`dev/dgg-oauth`, on :8789; a git submodule of the shared
[dgg-oauth-standin](https://github.com/StrawWaffle/dgg-oauth-standin) repo, so run
`git submodule update --init` after cloning): copy the local block of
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

## Testing with the real destiny.gg

Sign-in needs this service's destiny.gg app, whose only redirect is
`https://raffle-api.strawwaffle.dev/auth/callback`, so testing it means running
the API behind the Cloudflare tunnel. The page is served through the same
tunnel at `raffle-test.strawwaffle.dev`. It has to be on the same site as the
API for the session cookie to work, so localhost won't do.

1. Secrets go in a file outside the repo, `~/.secrets/dgg-against-malaria/local.env`:
   `DGG_CLIENT_ID`, `DGG_CLIENT_SECRET` (in single quotes) and `TUNNEL_TOKEN`.
2. Settings go in `.env` (see the real-destiny.gg block in `.env.example`):
   `DGG_REDIRECT_URI`, `SITE_URL=https://raffle-test.strawwaffle.dev/dgg-against-malaria/`,
   `CORS_ORIGINS` including that origin, and `SUPER_ADMINS`.
3. Build the page against the tunneled API, then start everything:

   ```sh
   PUBLIC_API_URL=https://raffle-api.strawwaffle.dev npm run build
   SECRETS_ENV_FILE=~/.secrets/dgg-against-malaria/local.env      docker compose --profile tunnel --profile test-site up -d --build
   ```

4. Open https://raffle-test.strawwaffle.dev/dgg-against-malaria/conduct/.

The tunnel routes `raffle-api` to `http://api:8787` and `raffle-test` to
`http://site:4321`. The test route goes when the API moves to the home server.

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
