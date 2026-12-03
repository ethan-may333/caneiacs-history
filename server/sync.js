// Pulls Sleeper into the database when the stored data is stale, then recomputes the playoff race.
//
// How stale is stale: 1 minute while games are being scored, 5 minutes otherwise during
// the season, 30 minutes in the offseason. Syncs are triggered by visitors' requests
// (no cron needed), and a Postgres advisory lock makes sure only one runs at a time.
import { db, tx, config, getState, setState, bumpVersion, insertMany } from "./db.js";
import { fetchNflState, fetchPlayers, leagueChain, loadSeason } from "./sleeper.js";
import { writeSeason, readLeague } from "./store.js";
import { playoffRace } from "./race.js";
import { whatIf } from "./whatif.js";
import { buildHistory } from "../site/js/stats.js";

const MIN = 60_000;
const PLAYERS_MAX_AGE = 24 * 60 * MIN;     // Sleeper asks for at most one full player pull a day
const PLAYERS_RETRY = 60 * MIN;            // if a new player shows up, allow an early refresh hourly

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

  const toWrite = chain.filter((lg) => lg.status !== "pre_draft" &&
    !(stored[lg.season]?.status === "complete" && stored[lg.season]?.source_league_id === lg.league_id));
  const seasons = [];
  for (const lg of toWrite) seasons.push({ lg, s: await loadSeason(lg, nflState, getPlayers) });

  await tx(async (t) => {
    for (const { lg, s } of seasons) await writeSeason(t, s, { sourceLeagueId: lg.league_id });
    await setState(t, "head_league_id", chain[0].league_id);
  });

  // Playoff race for any season still being played, from the freshly stored data.
  const league = await readLeague(db()); // the pool: readLeague runs its queries in parallel
  const managers = { managers: league.managers };
  const H = buildHistory(league.seasons, managers);
  const current = H.seasons.filter((s) => s.status === "in_season");
  await tx(async (t) => {
    await t.query("DELETE FROM playoff_race WHERE NOT (year = ANY($1))", [current.map((s) => s.year)]);
    for (const s of current) {
      const race = playoffRace(s, (k) => H.teamIndex[k].team.stats);
      await t.query(`INSERT INTO playoff_race (year, result, computed_at) VALUES ($1, $2, now())
        ON CONFLICT (year) DO UPDATE SET result = EXCLUDED.result, computed_at = now()`, [s.year, JSON.stringify(race)]);
    }
    // What if: every season, from the stored games (cheap: about 20 ms a season).
    for (const s of league.seasons) {
      await t.query(`INSERT INTO what_if (year, result, computed_at) VALUES ($1, $2, now())
        ON CONFLICT (year) DO UPDATE SET result = EXCLUDED.result, computed_at = now()`, [s.year, JSON.stringify(whatIf(s))]);
    }
    const live = current.some((s) => s.currentWeek > s.scoredThrough && s.remaining.some((g) => g.started && (g.aPts || g.bPts)));
    await setState(t, "mode", live ? "live" : current.length ? "season" : "offseason");
    await setState(t, "last_sync", new Date().toISOString());
    if (seasons.length) await bumpVersion(t);
  });
  return { synced: true, seasons: seasons.map((x) => x.s.year), ms: Date.now() - started };
}
