// Server side: reads Sleeper's public API and normalizes each season into the
// shape the database stores (the same shape scripts/import_espn.py writes for ESPN).
// Player names come from the database's players table, which sync.js refreshes daily.

const API = "https://api.sleeper.app/v1";
const POSITIONS = new Set(["QB", "RB", "WR", "TE", "K", "DEF"]);

export async function getJson(url) {
  const r = await fetch(url, { headers: { "User-Agent": "league-history" } });
  if (!r.ok) throw new Error(`${r.status} from ${url}`);
  return r.json();
}

// Sleeper's full player list (~15 MB), trimmed to fantasy positions: [[id, name, pos, team], ...].
// Sleeper asks that this is pulled at most once a day.
export async function fetchPlayers() {
  const raw = await getJson(`${API}/players/nfl`);
  const out = [];
  for (const [id, p] of Object.entries(raw)) {
    if (!POSITIONS.has(p.position)) continue;
    out.push([id, p.full_name || [p.first_name, p.last_name].filter(Boolean).join(" "), p.position, p.team || ""]);
  }
  return out;
}

export const fetchNflState = () => getJson(`${API}/state/nfl`).catch(() => null);

// Sleeper's projections for one week (an unofficial endpoint, so callers treat failure as
// "no projections"). Points use the league's own scoring settings; kickers use Sleeper's
// PPR number because the projection has no field goal distances. Returns [[id, pts, team]].
export async function fetchProjections(year, week, scoring) {
  const pos = ["QB", "RB", "WR", "TE", "K", "DEF"].map((p) => `position%5B%5D=${p}`).join("&");
  const list = await getJson(`https://api.sleeper.app/projections/nfl/${year}/${week}?season_type=regular&${pos}`);
  const out = [];
  for (const r of list) {
    const st = r.stats || {};
    const p = r.player?.position;
    if (!r.player_id || !POSITIONS.has(p)) continue;
    let pts = 0;
    if (p === "K") pts = st.pts_ppr || 0;
    else for (const [k, v] of Object.entries(st)) if (scoring[k] != null && typeof v === "number") pts += v * scoring[k];
    if (pts <= 0) continue;
    out.push([r.player_id, round2(pts), r.team || ""]);
  }
  return out;
}

// NFL games for a season with their status (pre_game, in_game, complete). Unofficial too.
export async function fetchNflSchedule(year) {
  const list = await getJson(`https://api.sleeper.app/schedule/nfl/regular/${year}`);
  return list.map((g) => ({ week: g.week, home: g.home, away: g.away, status: g.status }));
}

// Player ids a set of raw seasons refers to, so sync can tell if the players table is missing anyone.
function playerInfo(players, id) {
  const p = players[id];
  if (p) return { name: p[1] === "DEF" ? `${id} D/ST` : p[0], pos: p[1], nfl: p[2] };
  if (/^[A-Z]{2,3}$/.test(id)) return { name: `${id} D/ST`, pos: "DEF", nfl: id };
  return { name: `Player ${id}`, pos: "?", nfl: "" };
}

// Newest season first. When the league renews, Sleeper makes a new league whose
// previous_league_id points back; it's found through a member's league list.
export async function leagueChain(headId, nflState) {
  let head = await getJson(`${API}/league/${headId}`);
  const newest = Math.max(Number(nflState?.league_season || 0), Number(nflState?.league_create_season || 0));
  while (Number(head.season) < newest) {
    const users = await getJson(`${API}/league/${head.league_id}/users`).catch(() => []);
    let next = null;
    for (const u of users.slice(0, 3)) {
      const list = await getJson(`${API}/user/${u.user_id}/leagues/nfl/${Number(head.season) + 1}`).catch(() => []);
      next = list.find((l) => l.previous_league_id === head.league_id);
      if (next) break;
    }
    if (!next) break;
    head = await getJson(`${API}/league/${next.league_id}`);
  }
  const out = [head];
  for (let id = head.previous_league_id; id && id !== "0"; id = out.at(-1).previous_league_id) out.push(await getJson(`${API}/league/${id}`));
  return out;
}

// Downloads and normalizes one season. getPlayers(ids) returns {id: [name, pos, team]} from the database.
export async function loadSeason(lg, nflState, getPlayers) {
    const id = lg.league_id;
    const year = Number(lg.season);
    const st = lg.settings;
    const pws = st.playoff_week_start || 15;
    const regWeeks = pws - 1;
    const complete = lg.status === "complete";

    const [users, rosters, wb, drafts] = await Promise.all([
      getJson(`${API}/league/${id}/users`),
      getJson(`${API}/league/${id}/rosters`),
      getJson(`${API}/league/${id}/winners_bracket`).catch(() => []),
      getJson(`${API}/league/${id}/drafts`).catch(() => []),
    ]);

    // Which weeks exist, which are final, which are being played right now.
    const rounds = Math.max(0, ...wb.map((m) => m.r));
    const endWeek = rounds ? pws + rounds - 1 : regWeeks;
    const sameSeason = nflState && Number(nflState.season) === year;
    const nflWeek = sameSeason && ["regular", "post"].includes(nflState.season_type) ? Number(nflState.week) : sameSeason ? 0 : 0;
    const scored = complete ? endWeek : Math.max(0, Number(st.last_scored_leg) || 0);
    const shownThrough = complete ? endWeek : Math.min(Math.max(scored, nflWeek), endWeek);
    const isFinal = (w) => complete || w <= scored;
    // Shown weeks, plus the rest of the regular season schedule for the playoff race.
    const weeks = [...new Set([
      ...Array.from({ length: shownThrough }, (_, i) => i + 1),
      ...Array.from({ length: Math.max(0, regWeeks - scored) }, (_, i) => scored + 1 + i),
    ])].sort((a, b) => a - b);

    const draft0 = drafts[0];
    const [weekly, txWeekly, picks] = await Promise.all([
      Promise.all(weeks.map((w) => getJson(`${API}/league/${id}/matchups/${w}`))),
      Promise.all(weeks.filter((w) => w <= shownThrough).map((w) => getJson(`${API}/league/${id}/transactions/${w}`).catch(() => []))),
      draft0 ? getJson(`${API}/draft/${draft0.draft_id}/picks`) : [],
    ]);
    const byWeek = Object.fromEntries(weeks.map((w, i) => [w, weekly[i]]));

    // Make sure every player has a name; the caller refreshes the players table if not.
    const ids = new Set(picks.map((p) => p.player_id));
    for (const rows of weekly) for (const row of rows) for (const pid of row.players || []) ids.add(pid);
    const players = await getPlayers([...ids].filter((pid) => pid && pid !== "0"));

    const userById = Object.fromEntries(users.map((u) => [u.user_id, u]));
    const key = (rid) => `sleeper${year}-${rid}`;

    // Final placements from the brackets (p = place decided by that game).
    const finalRank = {};
    for (const m of wb) {
      if (m.p && m.w != null) { finalRank[m.w] = m.p; finalRank[m.l] = m.p + 1; }
    }
    const standings = [...rosters].sort((a, b) =>
      b.settings.wins - a.settings.wins || pts(b.settings, "fpts") - pts(a.settings, "fpts"));
    const seed = {};
    standings.forEach((r, i) => { seed[r.roster_id] = i + 1; });
    if (complete) {
      let next = Object.keys(finalRank).length + 1;
      for (const r of standings) if (!finalRank[r.roster_id]) finalRank[r.roster_id] = next++;
    }

    const teams = rosters.map((r) => {
      const u = userById[r.owner_id] || {};
      return {
        teamKey: key(r.roster_id),
        sourceOwnerId: r.owner_id,
        ownerLabel: u.display_name || "Unknown",
        avatar: u.avatar ? `https://sleepercdn.com/avatars/thumbs/${u.avatar}` : null,
        teamName: (u.metadata?.team_name || u.display_name || `Team ${r.roster_id}`).trim(),
        wins: r.settings.wins, losses: r.settings.losses, ties: r.settings.ties,
        pf: pts(r.settings, "fpts"), pa: pts(r.settings, "fpts_against"),
        seed: complete ? (seed[r.roster_id] <= (st.playoff_teams || 6) ? seed[r.roster_id] : null) : null,
        finalRank: complete ? finalRank[r.roster_id] : null,
      };
    });

    // Title path only; 3rd/5th place games count as consolation, as on ESPN.
    const bracketPairs = new Set(wb.filter((m) => !m.p || m.p === 1).map((m) => `${pws + m.r - 1}:${[m.t1, m.t2].sort().join("-")}`));
    const games = [];
    const remaining = [];
    for (const week of weeks) {
      const byMatch = {};
      for (const row of byWeek[week]) if (row.matchup_id != null) (byMatch[row.matchup_id] ||= []).push(row);
      for (const pair of Object.values(byMatch)) {
        if (pair.length !== 2) continue;
        const [a, b] = pair;
        const type = week < pws ? "regular"
          : bracketPairs.has(`${week}:${[a.roster_id, b.roster_id].sort().join("-")}`) ? "playoff" : "consolation";
        const final = isFinal(week);
        if (week <= shownThrough) games.push({ week, type, final, a: side(a, key, players), b: side(b, key, players) });
        if (!final && type === "regular") {
          remaining.push({ week, a: key(a.roster_id), b: key(b.roster_id), started: week <= nflWeek,
            aPts: round2(a.points || 0), bPts: round2(b.points || 0) });
        }
      }
    }

    const draft = picks.map((p) => ({
      round: p.round, pick: p.draft_slot, overall: p.pick_no, teamKey: key(p.roster_id), keeper: !!p.is_keeper,
      name: players[p.player_id] || p.metadata?.position === "DEF" ? playerInfo(players, p.player_id).name
        : `${p.metadata?.first_name || ""} ${p.metadata?.last_name || ""}`.trim() || `Player ${p.player_id}`,
      pos: p.metadata?.position || "?", nfl: p.metadata?.team || "",
    }));

    const moves = Object.fromEntries(teams.map((t) => [t.teamKey, { adds: 0, drops: 0, trades: 0 }]));
    const trades = [];
    const seen = new Set();
    txWeekly.forEach((list, i) => {
      for (const t of list) {
        if (t.status !== "complete" || seen.has(t.transaction_id)) continue;
        seen.add(t.transaction_id);
        if (t.type === "trade") {
          const received = {};
          for (const [pid, rid] of Object.entries(t.adds || {})) (received[key(rid)] ||= []).push(playerInfo(players, pid).name);
          for (const dp of t.draft_picks || []) (received[key(dp.owner_id)] ||= []).push(`${dp.season} round ${dp.round} pick`);
          for (const k of Object.keys(received)) moves[k] && (moves[k].trades += 1);
          trades.push({ week: i + 1, received });
        } else {
          for (const rid of Object.values(t.adds || {})) moves[key(rid)] && (moves[key(rid)].adds += 1);
          for (const rid of Object.values(t.drops || {})) moves[key(rid)] && (moves[key(rid)].drops += 1);
        }
      }
    });

    const champ = wb.find((m) => m.p === 1 && m.w != null);
    return {
      year, platform: "sleeper", leagueName: lg.name, status: complete ? "complete" : "in_season",
      sleeperStatus: lg.status, regularSeasonWeeks: regWeeks, playoffTeams: st.playoff_teams,
      scoredThrough: scored, currentWeek: nflWeek,
      teams, games, remaining,
      champion: champ ? key(champ.w) : null,
      runnerUp: champ ? key(champ.l) : null,
      draft, moves, trades,
    };
}

const round2 = (x) => Math.round(x * 100) / 100;

function pts(s, f) {
  return round2((s[f] || 0) + (s[`${f}_decimal`] || 0) / 100);
}

function side(row, key, players) {
  const starters = new Set(row.starters || []);
  const lineup = (row.starters || []).filter((id) => id !== "0").map((id, i) => ({
    id, ...playerInfo(players, id), pts: row.starters_points?.[i] ?? row.players_points?.[id] ?? 0, starter: true,
  }));
  for (const id of row.players || []) {
    if (!starters.has(id)) lineup.push({ id, ...playerInfo(players, id), pts: row.players_points?.[id] ?? 0, starter: false });
  }
  lineup.sort((x, y) => (y.starter - x.starter) || (y.pts - x.pts));
  return { teamKey: key(row.roster_id), score: round2(row.custom_points ?? row.points ?? 0), lineup };
}
