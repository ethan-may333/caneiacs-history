// Writes normalized seasons into the database and reads the whole league back out.
import { insertMany } from "./db.js";

// Replace one season (and everything under it) inside the caller's transaction.
export async function writeSeason(c, s, { sourceLeagueId }) {
  await c.query("DELETE FROM seasons WHERE year = $1", [s.year]); // cascades to everything below
  await c.query(`INSERT INTO seasons (year, platform, source_league_id, league_name, status, source_status,
      regular_season_weeks, playoff_teams, scored_through, current_week, champion, runner_up, synced_at)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())`,
    [s.year, s.platform, sourceLeagueId, s.leagueName, s.status, s.sleeperStatus || null, s.regularSeasonWeeks,
      s.playoffTeams, s.scoredThrough ?? null, s.currentWeek ?? null, s.champion, s.runnerUp]);

  await insertMany(c, "teams",
    ["team_key", "year", "source_owner_id", "owner_label", "avatar", "team_name", "wins", "losses", "ties", "pf", "pa",
      "seed", "final_rank", "division", "adds", "drops", "trades"],
    s.teams.map((t) => {
      const mv = s.moves?.[t.teamKey] || {};
      return [t.teamKey, s.year, t.sourceOwnerId, t.ownerLabel, t.avatar || null, t.teamName, t.wins, t.losses, t.ties,
        t.pf, t.pa, t.seed ?? null, t.finalRank ?? null, t.division || null, mv.adds || 0, mv.drops || 0, mv.trades || 0];
    }));

  if (s.games.length) {
    const ids = await insertMany(c, "games", ["year", "seq", "week", "type", "final", "a_team", "a_score", "b_team", "b_score"],
      s.games.map((g, i) => [s.year, i, g.week, g.type, g.final !== false, g.a.teamKey, g.a.score, g.b.teamKey, g.b.score]),
      "RETURNING id, seq");
    const idBySeq = Object.fromEntries(ids.map((r) => [r.seq, r.id]));
    const slots = [];
    s.games.forEach((g, i) => {
      for (const side of [g.a, g.b]) {
        (side.lineup || []).forEach((p, slot) => slots.push([idBySeq[i], side.teamKey, slot, p.name, p.pos, p.nfl || "", p.pts, !!p.starter, p.id || null]));
      }
    });
    if (slots.length) await insertMany(c, "lineup_slots", ["game_id", "team_key", "slot", "name", "pos", "nfl_team", "pts", "starter", "player_id"], slots);
  }

  if (s.remaining?.length) {
    await insertMany(c, "schedule_remaining", ["year", "week", "a_team", "b_team", "started", "a_pts", "b_pts"],
      s.remaining.map((g) => [s.year, g.week, g.a, g.b, !!g.started, g.aPts || 0, g.bPts || 0]));
  }
  if (s.draft.length) {
    await insertMany(c, "draft_picks", ["year", "overall", "round", "pick", "team_key", "keeper", "name", "pos", "nfl_team"],
      s.draft.map((p) => [s.year, p.overall, p.round, p.pick ?? null, p.teamKey, !!p.keeper, p.name, p.pos, p.nfl || ""]));
  }
  if (s.trades.length) {
    const ids = await insertMany(c, "trades", ["year", "seq", "week"], s.trades.map((t, i) => [s.year, i, t.week]), "RETURNING id, seq");
    const idBySeq = Object.fromEntries(ids.map((r) => [r.seq, r.id]));
    const items = s.trades.flatMap((t, i) => Object.entries(t.received).flatMap(([k, list]) => list.map((item) => [idBySeq[i], k, item])));
    if (items.length) await insertMany(c, "trade_items", ["trade_id", "team_key", "item"], items);
  }
}

// The whole league, in the shape the front end uses.
export async function readLeague(c) {
  const q = (sql) => c.query(sql).then((r) => r.rows);
  const [seasons, teams, games, slots, remaining, picks, trades, items, managers, races, whatIfs, history, lives] = await Promise.all([
    q("SELECT * FROM seasons ORDER BY year"),
    q("SELECT * FROM teams ORDER BY year, team_key"),
    q("SELECT * FROM games ORDER BY year, seq"),
    // The player's NFL team that week comes from the projections when there are some; the
    // players table only knows his team today.
    q(`SELECT l.*, p.pts AS proj, NULLIF(p.nfl_team, '') AS week_team FROM lineup_slots l
       JOIN games g ON g.id = l.game_id
       LEFT JOIN projections p ON p.year = g.year AND p.week = g.week AND p.player_id = l.player_id
       ORDER BY l.game_id, l.team_key, l.slot`),
    q("SELECT * FROM schedule_remaining ORDER BY year, week, a_team"),
    q("SELECT * FROM draft_picks ORDER BY year, overall"),
    q("SELECT * FROM trades ORDER BY year, seq"),
    q("SELECT * FROM trade_items ORDER BY trade_id"),
    q("SELECT * FROM managers ORDER BY id"),
    q("SELECT year, result, computed_at FROM playoff_race"),
    q("SELECT year, result FROM what_if"),
    q("SELECT year, week, result FROM race_history ORDER BY year, week"),
    q("SELECT year, result FROM live_week"),
  ]);
  const by = (rows, k) => rows.reduce((m, r) => ((m[r[k]] ||= []).push(r), m), {});
  const teamsBy = by(teams, "year"), gamesBy = by(games, "year"), remBy = by(remaining, "year"), picksBy = by(picks, "year"), tradesBy = by(trades, "year");
  const slotsBy = by(slots, "game_id"), itemsBy = by(items, "trade_id");

  const lineup = (gameId, teamKey) => (slotsBy[gameId] || []).filter((p) => p.team_key === teamKey)
    .map((p) => {
      const out = { name: p.name, pos: p.pos, nfl: p.week_team || p.nfl_team, pts: p.pts, starter: p.starter };
      if (p.player_id) out.id = p.player_id;
      if (p.proj != null) out.proj = p.proj;
      return out;
    });

  return {
    seasons: seasons.map((s) => ({
      year: s.year, platform: s.platform, leagueName: s.league_name, status: s.status, sleeperStatus: s.source_status,
      regularSeasonWeeks: s.regular_season_weeks, playoffTeams: s.playoff_teams,
      scoredThrough: s.scored_through, currentWeek: s.current_week,
      champion: s.champion, runnerUp: s.runner_up, syncedAt: s.synced_at,
      teams: (teamsBy[s.year] || []).map((t) => ({
        teamKey: t.team_key, sourceOwnerId: t.source_owner_id, ownerLabel: t.owner_label, avatar: t.avatar, teamName: t.team_name,
        wins: t.wins, losses: t.losses, ties: t.ties, pf: t.pf, pa: t.pa, seed: t.seed, finalRank: t.final_rank, division: t.division,
      })),
      moves: Object.fromEntries((teamsBy[s.year] || []).map((t) => [t.team_key, { adds: t.adds, drops: t.drops, trades: t.trades }])),
      games: (gamesBy[s.year] || []).map((g) => ({
        week: g.week, type: g.type, final: g.final,
        a: { teamKey: g.a_team, score: g.a_score, lineup: lineup(g.id, g.a_team) },
        b: { teamKey: g.b_team, score: g.b_score, lineup: lineup(g.id, g.b_team) },
      })),
      remaining: (remBy[s.year] || []).map((g) => ({ week: g.week, a: g.a_team, b: g.b_team, started: g.started, aPts: g.a_pts, bPts: g.b_pts })),
      draft: (picksBy[s.year] || []).map((p) => ({ round: p.round, pick: p.pick, overall: p.overall, teamKey: p.team_key, keeper: p.keeper, name: p.name, pos: p.pos, nfl: p.nfl_team })),
      trades: (tradesBy[s.year] || []).map((t) => ({
        week: t.week,
        received: (itemsBy[t.id] || []).reduce((m, it) => ((m[it.team_key] ||= []).push(it.item), m), {}),
      })),
    })),
    managers: managers.map((m) => ({ id: m.id, name: m.name, sleeper: m.sleeper_user_id, espn: m.espn_owner_id, confirmed: m.confirmed })),
    race: Object.fromEntries(races.map((r) => [r.year, { ...r.result, computedAt: r.computed_at }])),
    whatIf: Object.fromEntries(whatIfs.map((r) => [r.year, r.result])),
    raceHistory: history.reduce((m, r) => ((m[r.year] ||= {})[r.week] = r.result, m), {}),
    live: Object.fromEntries(lives.map((r) => [r.year, r.result])),
  };
}
