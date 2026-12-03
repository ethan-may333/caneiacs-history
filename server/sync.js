// Pulls Sleeper into the database when the stored data is stale, then recomputes the playoff race.
//
// How stale is stale: 1 minute while games are being scored, 5 minutes otherwise during
// the season, 30 minutes in the offseason. Syncs are triggered by visitors' requests
// (no cron needed), and a Postgres advisory lock makes sure only one runs at a time.
import { db, tx, config, getState, setState, bumpVersion, insertMany } from "./db.js";
import { fetchNflState, fetchPlayers, leagueChain, loadSeason, fetchProjections, fetchNflSchedule } from "./sleeper.js";
import { writeSeason, readLeague } from "./store.js";
import { playoffRace } from "./race.js";
import { whatIf } from "./whatif.js";
import { historyWeeks, raceAfterWeek } from "./history.js";
import { liveWeek } from "./live.js";
import { buildHistory } from "../site/js/stats.js";

const MIN = 60_000;
const PLAYERS_MAX_AGE = 24 * 60 * MIN;     // Sleeper asks for at most one full player pull a day
const PLAYERS_RETRY = 60 * MIN;            // if a new player shows up, allow an early refresh hourly
const PROJ_REFRESH = 30 * MIN;             // projections for the week being played
const PROJ_REFRESH_LIVE = 10 * MIN;        // ...while NFL games are on
const PROJ_BACKFILL = 6;                   // older weeks fetched per sync, so no one sync runs long
// Bump when the stored shape of a season changes: every Sleeper season is then reloaded once.
const SYNC_VERSION = "2";

export function staleAfter(mode) {
  return mode === "live" ? MIN : mode === "season" ? 5 * MIN : 30 * MIN;
}

export async function syncIfStale({ force = false } = {}) {
  const pool = db();
  const last = await getState(pool, "last_sync");
  const mode = (await getState(pool, "mode"))?.value || "season";
  const age = last ? Date.now() - new Date(last.updated_at).getTime() : Infinity;
  // A season without its "what if" numbers (new deploy, or an archive just reloaded) also needs a sync.
  const missing = Number((await pool.query("SELECT count(*) AS n FROM seasons s LEFT JOIN what_if w USING (year) WHERE w.year IS NULL")).rows[0].n);
  if (missing) force = true;
  if ((await getState(pool, "sync_version"))?.value !== SYNC_VERSION) force = true;
  if (!force && age < staleAfter(mode)) return { synced: false, mode };

  const c = await pool.connect();
  try {
    const got = (await c.query("SELECT pg_try_advisory_lock(hashtext('league-sync')) AS ok")).rows[0].ok;
    if (!got) return { synced: false, mode, busy: true };
    try {
      const again = await getState(c, "last_sync");
      if (!force && again && Date.now() - new Date(again.updated_at).getTime() < staleAfter(mode)) return { synced: false, mode };
      return await runSync(c);
    } finally {
      await c.query("SELECT pg_advisory_unlock(hashtext('league-sync'))");
    }
  } finally {
    c.release();
  }
}

// Fetch projections for weeks not stored yet (a few per sync), and refresh the week being played.
async function syncProjections(c, scoring, refreshAfter) {
  const weeks = (await c.query(`SELECT DISTINCT g.year, g.week, bool_and(g.final) AS final, s.current_week
      FROM games g JOIN seasons s USING (year) WHERE s.platform = 'sleeper' GROUP BY g.year, g.week, s.current_week`)).rows;
  const got = Object.fromEntries((await c.query("SELECT year, week, fetched_at FROM projection_weeks")).rows.map((r) => [`${r.year}-${r.week}`, r.fetched_at]));
  const todo = [];
  for (const w of weeks) {
    const at = got[`${w.year}-${w.week}`];
    if (!at) todo.push(w);
    else if (!w.final && Date.now() - new Date(at).getTime() > refreshAfter) todo.unshift(w);
  }
  for (const w of todo.slice(0, PROJ_BACKFILL)) {
    const rows = await fetchProjections(w.year, w.week, scoring[w.year] || {});
    await tx(async (t) => {
      await t.query("DELETE FROM projections WHERE year = $1 AND week = $2", [w.year, w.week]);
      if (rows.length) await insertMany(t, "projections", ["year", "week", "player_id", "pts", "nfl_team"], rows.map(([id, pts, team]) => [w.year, w.week, id, pts, team]));
      await t.query(`INSERT INTO projection_weeks (year, week, fetched_at) VALUES ($1, $2, now())
        ON CONFLICT (year, week) DO UPDATE SET fetched_at = now()`, [w.year, w.week]);
    });
  }
}

async function refreshPlayers(c) {
  const list = await fetchPlayers();
  await tx(async (t) => {
    await t.query("DELETE FROM players");
    await insertMany(t, "players", ["id", "name", "pos", "nfl_team"], list);
    await setState(t, "players_refreshed", new Date().toISOString());
  });
  return list.length;
}

async function runSync(c) {
  const started = Date.now();
  const cfg = config();
  const nflState = await fetchNflState();

  const pState = await getState(c, "players_refreshed");
  const pAge = pState ? Date.now() - new Date(pState.updated_at).getTime() : Infinity;
  if (pAge > PLAYERS_MAX_AGE) await refreshPlayers(c);

  const headId = (await getState(c, "head_league_id"))?.value || cfg.sleeperLeagueId;
  const chain = await leagueChain(headId, nflState);
  const stored = Object.fromEntries((await c.query("SELECT year, status, source_league_id FROM seasons WHERE platform = 'sleeper'")).rows.map((r) => [r.year, r]));

  // Names for any players a season refers to; refresh the players table early if someone is missing.
  let refreshedForMissing = false;
  const getPlayers = async (ids) => {
    const look = async () => Object.fromEntries((await c.query("SELECT id, name, pos, nfl_team FROM players WHERE id = ANY($1)", [ids])).rows
      .map((p) => [p.id, [p.name, p.pos, p.nfl_team]]));
    let found = await look();
    const missing = ids.filter((id) => !found[id] && !/^[A-Z]{2,3}$/.test(id));
    const fresh = (await getState(c, "players_refreshed"));
    const age = fresh ? Date.now() - new Date(fresh.updated_at).getTime() : Infinity;
    if (missing.length && !refreshedForMissing && age > PLAYERS_RETRY) {
      refreshedForMissing = true;
      await refreshPlayers(c);
      found = await look();
    }
    return found;
  };

  const upToDate = (await getState(c, "sync_version"))?.value === SYNC_VERSION;
  const toWrite = chain.filter((lg) => lg.status !== "pre_draft" &&
    !(upToDate && stored[lg.season]?.status === "complete" && stored[lg.season]?.source_league_id === lg.league_id));
  const seasons = [];
  for (const lg of toWrite) seasons.push({ lg, s: await loadSeason(lg, nflState, getPlayers) });

  await tx(async (t) => {
    for (const { lg, s } of seasons) await writeSeason(t, s, { sourceLeagueId: lg.league_id });
    await setState(t, "head_league_id", chain[0].league_id);
    await setState(t, "sync_version", SYNC_VERSION);
  });

  // Sleeper's projections, a week at a time (unofficial endpoint: a failure only means no projections).
  const scoring = Object.fromEntries(chain.map((lg) => [Number(lg.season), lg.scoring_settings || {}]));
  const liveMode = (await getState(c, "mode"))?.value === "live";
  await syncProjections(c, scoring, liveMode ? PROJ_REFRESH_LIVE : PROJ_REFRESH).catch((e) => console.warn("projections:", e.message));

  // Playoff race for any season still being played, from the freshly stored data.
  const league = await readLeague(db()); // the pool: readLeague runs its queries in parallel
  const managers = { managers: league.managers };
  const H = buildHistory(league.seasons, managers);
  const current = H.seasons.filter((s) => s.status === "in_season");
  const schedules = {};
  for (const s of current) schedules[s.year] = await fetchNflSchedule(s.year).catch(() => null);
  // Odds after each final week. Seasons still being played are recomputed every sync (about 0.2 s),
  // so late stat corrections flow through; finished seasons only fill in weeks not stored yet.
  const have = new Set((await c.query("SELECT year, week FROM race_history")).rows.map((r) => `${r.year}-${r.week}`));
  const history = [];
  for (const s of league.seasons) {
    const inPlay = s.status !== "complete";
    for (const w of historyWeeks(s)) if (inPlay || !have.has(`${s.year}-${w}`)) history.push([s.year, w, raceAfterWeek(s, w)]);
  }
  // The week being played, from live points and projections. Computed before the race, which uses it.
  const lives = Object.fromEntries(current.map((s) => [s.year,
    liveWeek(league.seasons.find((x) => x.year === s.year), { schedule: schedules[s.year], teamMean: (k) => H.teamIndex[k]?.team.stats.ppg })]));
  await tx(async (t) => {
    await t.query("DELETE FROM playoff_race WHERE NOT (year = ANY($1))", [current.map((s) => s.year)]);
    for (const s of current) {
      const race = playoffRace(s, (k) => H.teamIndex[k].team.stats, { live: lives[s.year] });
      await t.query(`INSERT INTO playoff_race (year, result, computed_at) VALUES ($1, $2, now())
        ON CONFLICT (year) DO UPDATE SET result = EXCLUDED.result, computed_at = now()`, [s.year, JSON.stringify(race)]);
    }
    if (history.length) {
      await insertMany(t, "race_history", ["year", "week", "result"], history.map(([y, w, r]) => [y, w, JSON.stringify(r)]),
        "ON CONFLICT (year, week) DO UPDATE SET result = EXCLUDED.result");
    }
    await t.query("DELETE FROM live_week WHERE NOT (year = ANY($1))", [current.map((s) => s.year)]);
    for (const s of current) {
      const lw = lives[s.year];
      if (lw) await t.query(`INSERT INTO live_week (year, result, computed_at) VALUES ($1, $2, now())
        ON CONFLICT (year) DO UPDATE SET result = EXCLUDED.result, computed_at = now()`, [s.year, JSON.stringify(lw)]);
      else await t.query("DELETE FROM live_week WHERE year = $1", [s.year]);
    }
    // What if: every season, from the stored games (cheap: about 20 ms a season).
    for (const s of league.seasons) {
      await t.query(`INSERT INTO what_if (year, result, computed_at) VALUES ($1, $2, now())
        ON CONFLICT (year) DO UPDATE SET result = EXCLUDED.result, computed_at = now()`, [s.year, JSON.stringify(whatIf(s))]);
    }
    // Live: an NFL game is on right now, or this week's fantasy points are moving before Sleeper finalizes it.
    const live = current.some((s) => lives[s.year]?.nflLive
      || (s.currentWeek > s.scoredThrough && s.remaining.some((g) => g.started && (g.aPts || g.bPts)) && lives[s.year]?.games.some((g) => (g.aLeft || g.bLeft))));
    await setState(t, "mode", live ? "live" : current.length ? "season" : "offseason");
    await setState(t, "last_sync", new Date().toISOString());
    if (seasons.length) await bumpVersion(t);
  });
  return { synced: true, seasons: seasons.map((x) => x.s.year), ms: Date.now() - started };
}
