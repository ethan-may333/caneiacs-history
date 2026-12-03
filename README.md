# Caneiacs league history

The league's whole history: champions, all-time standings, every season (standings, weekly results,
playoffs, draft, trades), manager pages, a head-to-head grid, a record book, stats, and a live playoff race.
The UI uses [Tabler](https://github.com/tabler/tabler) (MIT), vendored in `site/vendor/` so nothing loads from a CDN.
It is built for phones first (iPhone Safari/Chrome) and can be added to the home screen.

> This repository is public to read, but it isn't open to contributions: issues and pull requests are turned
> off. No license is granted, so all rights are reserved.

## How it fits together

```
phone / browser ──GET /api/league──▶ API (Node) ──SQL──▶ Postgres
   site/ (front end only)              server/                ▲
                                          └── syncs from Sleeper when the data is stale
```

- **The database is the source of truth.** Postgres holds every season, team, game, lineup, draft pick, trade,
  the Sleeper player list, and the computed playoff race (`server/schema.sql`).
- **The front end only reads the API.** `site/` is static HTML/JS; it never talks to Sleeper. It calls
  `/api/league` and re-asks on the interval the server suggests. Unchanged data comes back as an empty 304.
- **Sync on demand, no cron.** When a request finds the data stale, the API pulls Sleeper into the database
  first: after 1 minute while games are scoring, 5 minutes otherwise in season, 30 minutes in the offseason.
  A Postgres advisory lock keeps it to one sync at a time. Finished seasons are stored once and never re-pulled.
  The Sleeper player list (~15 MB) is refreshed at most daily, as Sleeper asks.
- **New seasons appear on their own.** When the league renews, the sync finds the new Sleeper league through a
  member's league list and follows `previous_league_id` back, so the league id in `data/league.json` never changes.
- **ESPN 2024** (old league `712715887`; ESPN deleted its 2025 season) is archived in `data/archive/espn-2024.json`
  and loaded into the database whenever that file or `data/managers.json` changes. The raw ESPN responses are kept
  locally in `raw/` and are not committed: they include members' full names and ESPN account ids. The committed data
  uses first name + last initial, and ESPN account ids are replaced with a one-way hash.

## Layout

```
site/                 the front end (static files only)
  index.html, styles.css, favicon.svg, apple-touch-icon.png, manifest.webmanifest, icons/
  js/                 app.js (UI + polling), stats.js (history math, also used by the server),
                      metrics.js (every stat's name, definition and format), insights.js (deeper
                      analysis: recaps, draft grades, trade verdicts, pickups, Elo, profiles),
                      charts.js (small SVG charts), theme.js
  vendor/             Tabler 1.8.1 + Tabler Icons 3.55.0
server/               the back end
  schema.sql          tables
  db.js               connection, schema setup, seeding from data/
  sleeper.js          reads Sleeper and normalizes a season
  sync.js             when and how the database is synced; recomputes the playoff race
  store.js            writes seasons to SQL, reads the league back out
  race.js             playoff, bye and title odds, schedule strength, scenarios
  history.js          the odds as they stood after each final week
  live.js             the week being played: projected and live win chances, shotgun forecast
  handler.js          GET /api/league (ETag/304) and /api/health
  local.js            plain Node HTTP server for Docker (port 3000)
api/                  Vercel serverless entry points (league.js, health.js)
data/                 league.json (title + Sleeper league id), managers.json, archive/*.json (ESPN)
scripts/import_espn.py   ESPN fetch + normalize (Python standard library only)
docker/               nginx config + security headers
Dockerfile            front end image (unprivileged nginx, proxies /api)
Dockerfile.api        API image (Node, non-root)
docker-compose.yml    db, api, web; espn-import (profile "tools"); tunnel (profile "tunnel")
vercel.json           hosting config + security headers
```

## Run it locally (Docker)

```sh
cd ~/Developer/projects/personal/caneiacs-history
echo "DB_PASSWORD=$(openssl rand -hex 24)" > .env   # first time only; .env is gitignored
docker compose up -d --build        # http://localhost:8088
docker compose down                 # keeps the database volume; add -v to wipe it
```

Three containers: Postgres (not exposed), the API, and nginx serving `site/` and proxying `/api`.
All run with dropped capabilities and no-new-privileges; the API and web containers have read-only filesystems,
and the site is bound to localhost. Set `PORT=9000` in `.env` to use another port.

Look inside the database: `docker compose exec db psql -U league -d league`.
Force a sync: `docker compose exec api npm run sync`.

## Hosting (free): Vercel + Neon Postgres

- **Vercel Hobby** serves `site/` from its CDN and runs `api/*.js` as serverless functions. Free, HTTPS, fast on phones.
- **Neon** (added through Vercel's Storage tab) is the free Postgres database; Vercel puts its connection string in
  `DATABASE_URL`. Neon's free tier sleeps when idle, so the first visit after a quiet spell takes a second or two.

One-time setup:

```sh
npx vercel login
npx vercel link                       # create the project "caneiacs-history"
# Vercel dashboard → the project → Storage → Create → Neon (free) → connect to all environments
npx vercel env pull .env.local        # optional, for running the API against Neon locally
npx vercel deploy --prod
```

Updating later: `npx vercel deploy --prod`. Editing `data/managers.json` or adding an archive file and deploying
reloads them into the database on the next request.

Security: strict Content-Security-Policy (only this site plus Sleeper's avatar images), no framing, no referrer,
`noindex` everywhere plus `robots.txt`, and the API only accepts GET/HEAD and reads with a fixed set of queries
(no user input reaches SQL). The link is unlisted rather than password-protected; it only shows league stats.

## Stats

Every stat is defined once in `site/js/metrics.js`: its label, the plain-language definition shown on the
Stats page, how it's formatted and whether higher or lower is better. Tables, leaderboards, manager pages and
the glossary all read from that list. The math lives in `site/js/stats.js`, where each game becomes one row per
team. Season and career numbers are the same calculation run over different rows.

Combined stats worth knowing:

- **All play / expected wins / luck**: your record if you'd played every team every week, and how many wins your
  schedule gave or took away.
- **Lineup efficiency / bench points**: points lost by starting the wrong player at a position.
- **From the draft vs pickups**: where each team's starting points came from.
- **Power rating** (Oberon Mt. formula) and **clutch** (playoff scoring minus regular season scoring).

Leaders need at least 10 regular season games (`MIN_GAMES` in `app.js`).

## Playoff race

`server/race.js` computes the race after every sync and stores it in the database; it powers the season's **Playoff race** tab and the race table on the home page.

- **Odds:** 20,000 simulated finishes of the remaining regular season games. Each team's scores are drawn
  from its scoring this season, pulled slightly toward the league average. The random seed is fixed, so the
  numbers don't wobble between refreshes.
- **Clinched / eliminated:** exact. Every win/loss outcome of the remaining games is checked (up to 18 games;
  before that, safe bounds are used). A team is "clinched" only if it's in under every outcome even when it
  loses the points-for tiebreaker, so a clinch is never wrong.
- **What a team needs:** whether it controls its own destiny, the rival losses it must have, combinations that
  get it in if it wins out, the results that clinch or eliminate it this week, its odds with a win or a loss,
  and which other games to root for.
- **Live games:** this week's games are simulated from `server/live.js`'s projected finals (points so far plus
  projected points still to come), so the odds move during games. Clinched and eliminated stay exact and only
  change once Sleeper finalizes the week. Odds by week for a season in play are recomputed every sync, so stat
  corrections flow through.
- **When it syncs:** every minute while any NFL game is on (from the NFL schedule) or this week's points are
  still moving, every 5 minutes otherwise in season; projections for the current week refresh every 10 minutes
  during games, 30 otherwise.

- **Title and final odds:** each simulated season continues into the playoff bracket (byes for the top 2;
  1 seed plays the 4/5 winner, 2 seed the 3/6 winner), with games drawn from the same scoring model.
- **Schedule left:** the average scoring of the opponents a team still has to play.
- **Odds by week:** `server/history.js` reruns the race as it stood after every final regular season week
  (5,000 runs, odds only) and stores it in `race_history`, once per week. The standings and race tables show it
  as a sparkline.

Seeding follows this league's Sleeper settings: record, then points for, with no divisions and no median game.
If those settings change, update `playoffRace` in `server/race.js`.

## This week: projections and live win chances

Each sync also pulls Sleeper's weekly player projections and the NFL schedule. Both are unofficial Sleeper
endpoints, so if they fail the site falls back to each team's season scoring.

- Projections are scored with the league's own scoring settings (kickers use Sleeper's PPR number), stored in
  `projections` for every week of every Sleeper season (a few weeks per sync to start, then the current week
  every 30 minutes). They also give each player's NFL team that week, which fixes the NFL team on old lineups.
- `server/live.js` computes the week being played: projected final = points so far plus each starter's remaining
  projection (all of it before kickoff, about half during his game, none after). Win chance and the shotgun
  forecast (each team's chance of the lowest and highest score) come from that, with more uncertainty for more
  points still to come. Stored in `live_week`; shown on the home page, the week's recap and the game page.
- Start/sit "gut calls" (Stats and awards → Lineup calls) compare lineups with the projections.

## What if

The **What if** page in the main menu (also a tab on each season page; computed by `server/whatif.js` after every sync and stored in the `what_if` table):

- **Extra game against the league median or average:** every week each team also "plays" that week's median
  (or average) score: a win for beating it, a loss for falling short. Shows the re-ranked standings, how far each
  team moves, and who would be in or out of the playoffs.
- **1,000 random schedules:** every team keeps its real weekly scores, but each week's opponents are drawn at
  random. Shows average record, schedule luck (actual wins minus average), playoff and top seed odds, and the
  usual range of finishes. The random seed is fixed per season, so the numbers don't change between visits.

- **Perfect lineups:** same opponents, but both teams start their best possible lineup every week
  (computed in the browser from the stored lineups).

All three use only final regular season weeks, so during the season they cover the weeks played so far.

## Deeper analysis (site/js/insights.js)

Computed in the browser from the same payload, so nothing extra is stored:

- **Weekly recap** (season → Weeks): shotgun, top score, blowout, closest game, luckiest win, toughest loss,
  costliest bench call, best player; plus a teams × weeks **heat map** of weekly scoring rank.
- **Draft report card** (season → Draft): each pick's points as a starter for the team that drafted him,
  against the average of the picks six either side; team grades A to F within each draft.
- **Moves** (season → Moves): trade verdicts (points the received players scored as starters afterwards) and
  the best pickups, read from week-to-week rosters (a player who appears on a team that didn't draft or trade for him).
- **Record book** tabs: shotgun leaderboard with near misses and streaks; scores against that week's league
  average; most loyal and most traveled players; all-time trading records.
- **Managers:** Elo ranking (K = 24, a quarter of the way back to 1,500 between seasons), and on each manager's
  page a five-trait profile (drafting, lineups, trading, luck, consistency, as percentiles) with a compare picker.
- **Stats:** each group is a ranking you can switch stat by stat, or a full table; Roster moves answers
  "does being active pay off?" with a scatter and a plain-English answer.

## Shotgun of the week

The lowest scorer of every final regular season week shotguns a beer. The home page shows the latest week's
shotgun and top score (plus, while games are live, who's lowest so far), each season's Weeks tab lists every week,
the home page's shotgun watch gives each team's chance of being next, and the Record book has the all-time shotgun leaderboard. Computed in `weeklyHighLow` in `site/js/stats.js`.

## Analytics

Vercel Web Analytics (cookieless), using the plain-HTML setup: `site/js/analytics.js` loads
`/_vercel/insights/script.js` on the live site only. The site routes with `#/` hashes, which the script can't
see, so `app.js` sends one page view per page visited (grouped by page type, e.g. `/season/[year]/[tab]`).
Turn it on once in the Vercel dashboard (project → Analytics → Enable), then redeploy.

## Design rules

The UI follows the Vercel Web Interface Guidelines, the UNICEF UX/UI guidelines and the elayadesign skills.
In practice that means:

- one accent color, flat neutral surfaces, dark mode on `#181818`/`#1f1f1f`
- type on the 12/14/16/18/20/24/30 px scale, tabular numbers right aligned, sentence case, no italics
- every page has one `h1`, a matching browser title, a skip link and visible keyboard focus
- tabs, sorting and scope are in the URL, and Back/Forward restore scroll position
- skeleton loading (shown only after 200 ms), composed empty and error states
- reduced motion respected
- no inline styles, so the strict CSP holds

Chart colors were checked with a color-blind palette validator.

## Manager mapping

`data/managers.json` links each person's Sleeper `user_id` and ESPN owner id so their record carries across
platforms. Anyone not listed shows up under their platform name with a `?` badge.

## Re-importing ESPN

```sh
# public seasons
docker compose run --rm espn-import fetch 712715887 2024 raw/espn-2024
# private seasons: espn_s2 and SWID cookies from a league member's browser
docker compose run --rm espn-import fetch 712715887 2023 raw/espn-2023 --s2 '<espn_s2>' --swid '<SWID>'
docker compose run --rm espn-import build raw/espn-2023 data/archive/espn-2023.json
```

Any `.json` in `data/archive/` is loaded into the database automatically.
(Without Docker: `python3 scripts/import_espn.py ...` with the same arguments.)

ESPN's public API shows trade votes, not which players moved, so ESPN trades are detected from week-to-week
roster changes. The week shown is when the move first appeared on a roster.
