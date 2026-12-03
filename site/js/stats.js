// League-history math over normalized seasons. Pure functions, no DOM.
//
// Every per-game side becomes a "row" (one team's view of one game). Season stats
// and career stats are the same aggregate() run over different sets of rows, so
// a number means the same thing on every page.

export const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];
export const CLOSE_MARGIN = 10;    // points
export const BLOWOUT_MARGIN = 40;  // points

export function buildHistory(seasons, managerConfig) {
  seasons = [...seasons].sort((a, b) => a.year - b.year);
  const bySource = {};
  for (const m of managerConfig.managers) {
    if (m.sleeper) bySource[m.sleeper] = m;
    if (m.espn) bySource[m.espn] = m;
  }

  const managers = {};   // id -> {id, name, confirmed, teams: [...]}
  const teamIndex = {};  // teamKey -> {team, season, managerId}
  for (const s of seasons) {
    for (const t of s.teams) {
      const cfg = bySource[t.sourceOwnerId];
      const id = cfg ? cfg.id : `${s.platform}:${t.sourceOwnerId}`;
      managers[id] ||= { id, name: cfg ? cfg.name : t.ownerLabel, confirmed: cfg ? cfg.confirmed !== false : false, teams: [] };
      managers[id].teams.push({ ...t, year: s.year, platform: s.platform });
      if (t.avatar) managers[id].avatar = t.avatar;
      teamIndex[t.teamKey] = { team: t, season: s, managerId: id };
    }
  }

  const games = [];
  for (const s of seasons) {
    s.games.forEach((g, i) => {
      const a = teamIndex[g.a.teamKey], b = teamIndex[g.b.teamKey];
      games.push({
        id: `${s.year}-${i}`, year: s.year, week: g.week, type: g.type, final: g.final !== false,
        a: { ...g.a, managerId: a.managerId, teamName: a.team.teamName },
        b: { ...g.b, managerId: b.managerId, teamName: b.team.teamName },
      });
    });
  }
  const finalGames = games.filter((g) => g.final);
  const counted = finalGames.filter((g) => g.type !== "consolation");

  const h = { seasons, managers, teamIndex, games, finalGames, counted };
  h.weekly = weeklyHighLow(finalGames);
  h.drafted = draftedNames(seasons);
  h.rows = buildRows(h);

  for (const s of seasons) {
    for (const t of s.teams) {
      t.stats = aggregate(h.rows.filter((r) => r.teamKey === t.teamKey), [{ ...t, year: s.year }], h);
    }
  }
  for (const m of Object.values(managers)) {
    m.stats = aggregate(h.rows.filter((r) => r.managerId === m.id), m.teams, h);
    m.record = m.stats;
  }
  return h;
}

export const norm = (name) => String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");

function draftedNames(seasons) {
  const out = {};
  for (const s of seasons) for (const p of s.draft) (out[p.teamKey] ||= new Set()).add(norm(p.name));
  return out;
}

// Points from the starting lineup, plus what the bench would have added if each
// benched player had started over a lower-scoring starter at the same position.
function lineupStats(side, drafted) {
  const lu = side.lineup || [];
  if (!lu.some((p) => p.starter)) return { hasLineup: false };
  const starters = lu.filter((p) => p.starter), bench = lu.filter((p) => !p.starter);
  const pos = {};
  let startPts = 0, draftPts = 0;
  for (const p of starters) {
    startPts += p.pts;
    pos[p.pos] = (pos[p.pos] || 0) + p.pts;
    if (drafted?.has(norm(p.name))) draftPts += p.pts;
  }
  let missed = 0, worstSwap = null;
  for (const P of new Set(starters.map((p) => p.pos))) {
    const st = starters.filter((p) => p.pos === P).sort((a, b) => a.pts - b.pts);
    const bn = bench.filter((p) => p.pos === P).sort((a, b) => b.pts - a.pts);
    for (let i = 0; i < Math.min(st.length, bn.length) && bn[i].pts > st[i].pts; i++) {
      const gain = bn[i].pts - st[i].pts;
      missed += gain;
      if (!worstSwap || gain > worstSwap.gain) worstSwap = { benched: bn[i], started: st[i], gain };
    }
  }
  return { hasLineup: true, startPts, draftPts, missed, worstSwap, pos };
}

function buildRows(h) {
  const rows = [];
  const byWeek = {};
  for (const g of h.counted) {
    for (const [me, opp] of [[g.a, g.b], [g.b, g.a]]) {
      const r = {
        g, year: g.year, week: g.week, type: g.type, teamKey: me.teamKey, managerId: me.managerId,
        oppId: opp.managerId, score: me.score, opp: opp.score,
        res: me.score > opp.score ? "W" : me.score < opp.score ? "L" : "T",
        ...lineupStats(me, h.drafted[me.teamKey]),
      };
      rows.push(r);
      if (g.type === "regular") (byWeek[`${g.year}-${g.week}`] ||= []).push(r);
    }
  }
  // All-play: how each score stacks up against every other team that week.
  for (const list of Object.values(byWeek)) {
    const n = list.length;
    const sorted = list.map((r) => r.score).sort((a, b) => a - b);
    const median = n % 2 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
    for (const r of list) {
      r.apW = list.filter((o) => o !== r && o.score < r.score).length;
      r.apL = list.filter((o) => o !== r && o.score > r.score).length;
      r.apT = n - 1 - r.apW - r.apL;
      r.rank = 1 + r.apL;
      r.weekTeams = n;
      r.median = median;
    }
  }
  rows.sort((a, b) => a.year - b.year || a.week - b.week);
  return rows;
}

const sum = (arr, f) => arr.reduce((t, x) => t + f(x), 0);
const mean = (arr) => (arr.length ? arr.reduce((t, x) => t + x, 0) / arr.length : null);
const stdev = (arr) => {
  if (arr.length < 2) return null;
  const m = mean(arr);
  return Math.sqrt(arr.reduce((t, x) => t + (x - m) ** 2, 0) / (arr.length - 1));
};
const ratio = (a, b) => (b ? a / b : null);

function streaks(rows) {
  let best = { W: null, L: null }, cur = null;
  for (const r of rows) {
    if (cur && cur.res === r.res) { cur.n += 1; cur.to = r; } else cur = { res: r.res, n: 1, from: r, to: r };
    if (cur.res !== "T" && (!best[cur.res] || cur.n > best[cur.res].n)) best[cur.res] = { ...cur };
  }
  return { winStreak: best.W, lossStreak: best.L, current: cur };
}

export function aggregate(rows, teams, h) {
  const reg = rows.filter((r) => r.type === "regular");
  const po = rows.filter((r) => r.type === "playoff");
  const lu = rows.filter((r) => r.hasLineup);
  const s = {};

  // Results
  s.games = reg.length;
  s.w = reg.filter((r) => r.res === "W").length;
  s.l = reg.filter((r) => r.res === "L").length;
  s.t = reg.filter((r) => r.res === "T").length;
  s.pct = ratio(s.w + s.t / 2, s.games);
  s.seasons = teams.length;
  s.titles = s.runnerUps = s.playoffs = 0;
  s.finishes = [];
  s.adds = s.drops = s.trades = 0;
  for (const t of teams) {
    const season = h.seasons.find((x) => x.year === t.year);
    if (season.champion === t.teamKey) s.titles += 1;
    if (season.runnerUp === t.teamKey) s.runnerUps += 1;
    if (season.games.some((g) => g.type === "playoff" && (g.a.teamKey === t.teamKey || g.b.teamKey === t.teamKey))) s.playoffs += 1;
    if (season.status === "complete" && t.finalRank) s.finishes.push(t.finalRank);
    const mv = season.moves?.[t.teamKey] || {};
    s.adds += mv.adds || 0; s.drops += mv.drops || 0; s.trades += mv.trades || 0;
  }
  s.finals = s.titles + s.runnerUps;
  s.bestFinish = s.finishes.length ? Math.min(...s.finishes) : null;
  s.avgFinish = mean(s.finishes);
  s.pw = po.filter((r) => r.res === "W").length;
  s.pl = po.filter((r) => r.res === "L").length;
  s.pt = po.filter((r) => r.res === "T").length;
  Object.assign(s, streaks(rows));

  // Scoring
  s.scores = reg.map((r) => r.score);
  s.pf = sum(reg, (r) => r.score);
  s.pa = sum(reg, (r) => r.opp);
  s.ppg = ratio(s.pf, s.games);
  s.papg = ratio(s.pa, s.games);
  s.diffpg = s.games ? s.ppg - s.papg : null;
  s.high = reg.length ? Math.max(...reg.map((r) => r.score)) : null;
  s.low = reg.length ? Math.min(...reg.map((r) => r.score)) : null;
  s.sd = stdev(reg.map((r) => r.score));
  s.topWeeks = reg.filter((r) => r.rank === 1).length;
  s.lowWeeks = reg.filter((r) => r.rank === r.weekTeams).length;
  s.avgRank = mean(reg.map((r) => r.rank));
  s.poGames = po.length;
  s.poPPG = ratio(sum(po, (r) => r.score), po.length);
  s.clutch = s.poPPG != null && s.ppg != null ? s.poPPG - s.ppg : null;
  // Oberon Mt. power rating: blends scoring, range and winning.
  s.power = s.games ? (s.ppg * 6 + (s.high + s.low) * 2 + s.pct * 200 * 2) / 10 : null;

  // Luck
  s.apW = sum(reg, (r) => r.apW);
  s.apL = sum(reg, (r) => r.apL);
  s.apT = sum(reg, (r) => r.apT);
  s.apPct = ratio(s.apW + s.apT / 2, s.apW + s.apL + s.apT);
  s.xw = sum(reg, (r) => (r.apW + r.apT / 2) / (r.weekTeams - 1));
  s.luck = s.games ? s.w + s.t / 2 - s.xw : null;
  s.luckyW = reg.filter((r) => r.res === "W" && r.score < r.median).length;
  s.unluckyL = reg.filter((r) => r.res === "L" && r.score > r.median).length;
  const margin = (r) => Math.abs(r.score - r.opp);
  s.closeW = rows.filter((r) => r.res === "W" && margin(r) < CLOSE_MARGIN).length;
  s.closeL = rows.filter((r) => r.res === "L" && margin(r) < CLOSE_MARGIN).length;
  s.closePct = ratio(s.closeW, s.closeW + s.closeL);
  s.blowW = rows.filter((r) => r.res === "W" && margin(r) >= BLOWOUT_MARGIN).length;
  s.blowL = rows.filter((r) => r.res === "L" && margin(r) >= BLOWOUT_MARGIN).length;

  // Lineups and roster building
  s.luGames = lu.length;
  s.startPts = sum(lu, (r) => r.startPts);
  s.missed = sum(lu, (r) => r.missed);
  s.missedPg = ratio(s.missed, lu.length);
  s.eff = ratio(s.startPts, s.startPts + s.missed);
  s.perfect = lu.filter((r) => r.missed < 0.005).length;
  s.perfectPct = ratio(s.perfect, lu.length);
  s.pos = {};
  for (const P of POSITIONS) s.pos[P] = ratio(sum(lu, (r) => r.pos[P] || 0), s.startPts);
  s.draftShare = ratio(sum(lu, (r) => r.draftPts), s.startPts);
  s.pickupShare = s.draftShare == null ? null : 1 - s.draftShare;
  s.movesPerSeason = ratio(s.adds + s.trades, s.seasons);
  return s;
}

export function result(g, managerId) {
  const me = g.a.managerId === managerId ? g.a : g.b.managerId === managerId ? g.b : null;
  if (!me) return null;
  const them = me === g.a ? g.b : g.a;
  return me.score > them.score ? "W" : me.score < them.score ? "L" : "T";
}

// Head-to-head over regular season + title-bracket games.
export function headToHead(h, aId, bId) {
  const list = h.counted.filter((g) =>
    (g.a.managerId === aId && g.b.managerId === bId) || (g.a.managerId === bId && g.b.managerId === aId));
  const rec = { w: 0, l: 0, t: 0, pf: 0, pa: 0, games: list };
  for (const g of list) {
    const r = result(g, aId);
    rec[r === "W" ? "w" : r === "L" ? "l" : "t"] += 1;
    const me = g.a.managerId === aId ? g.a : g.b;
    rec.pf += me.score; rec.pa += (me === g.a ? g.b : g.a).score;
  }
  return rec;
}

// Every pair of managers who have played, with how close the series has been.
export function rivalries(h) {
  const ids = Object.keys(h.managers);
  const out = [];
  for (let i = 0; i < ids.length; i++) {
    for (let j = i + 1; j < ids.length; j++) {
      const r = headToHead(h, ids[i], ids[j]);
      if (!r.games.length) continue;
      const n = r.games.length;
      const [a, b] = r.w >= r.l ? [ids[i], ids[j]] : [ids[j], ids[i]];
      const lead = r.w >= r.l ? r : { ...r, w: r.l, l: r.w, pf: r.pa, pa: r.pf };
      out.push({ a, b, n, w: lead.w, l: lead.l, t: r.t, avgMargin: sum(r.games, margin) / n, pointGap: Math.abs(r.pf - r.pa), games: r.games });
    }
  }
  return out;
}

export function records(h, n = 10) {
  const top = (arr, f) => [...arr].sort(f).slice(0, n);
  const sides = h.rows.map((r) => ({ g: r.g, me: r.g.a.teamKey === r.teamKey ? r.g.a : r.g.b, opp: r.g.a.teamKey === r.teamKey ? r.g.b : r.g.a, r }));
  const players = [];
  for (const g of h.finalGames) {
    for (const s of [g.a, g.b]) for (const p of s.lineup || []) if (p.starter) players.push({ ...p, g, side: s });
  }
  const benchLosses = [];
  for (const x of sides) {
    if (x.r.res !== "L" || !x.me.lineup) continue;
    const best = x.me.lineup.filter((p) => !p.starter).sort((a, b) => b.pts - a.pts)[0];
    if (best) benchLosses.push({ ...x, player: best });
  }
  const seasonTeams = h.seasons.flatMap((s) => s.teams.map((t) => ({ t, s, m: h.teamIndex[t.teamKey].managerId })))
    .filter((x) => x.t.stats.games);
  const done = seasonTeams.filter((x) => x.s.status === "complete");

  // Draft picks scored by what the player put up as a starter for the team that drafted him.
  const startedFor = {};
  for (const g of h.finalGames) {
    for (const s of [g.a, g.b]) for (const p of s.lineup || []) {
      if (p.starter) startedFor[`${s.teamKey}|${norm(p.name)}`] = (startedFor[`${s.teamKey}|${norm(p.name)}`] || 0) + p.pts;
    }
  }
  const picks = h.seasons.filter((s) => s.status === "complete").flatMap((s) =>
    s.draft.map((p) => ({ ...p, year: s.year, started: startedFor[`${p.teamKey}|${norm(p.name)}`] || 0 })));

  const streakList = (k) => Object.values(h.managers).map((m) => ({ m, s: m.stats[k] })).filter((x) => x.s);

  return {
    highScores: top(sides, (x, y) => y.me.score - x.me.score),
    lowScores: top(sides, (x, y) => x.me.score - y.me.score),
    luckyWins: top(sides.filter((x) => x.r.res === "W"), (x, y) => x.me.score - y.me.score),
    unluckyLosses: top(sides.filter((x) => x.r.res === "L"), (x, y) => y.me.score - x.me.score),
    blowouts: top(h.counted, (x, y) => margin(y) - margin(x)),
    nailbiters: top(h.counted.filter((g) => margin(g) > 0), (x, y) => margin(x) - margin(y)),
    shootouts: top(h.counted, (x, y) => (y.a.score + y.b.score) - (x.a.score + x.b.score)),
    playoffScores: top(sides.filter((x) => x.r.type === "playoff"), (x, y) => y.me.score - x.me.score),
    playerGames: top(players, (x, y) => y.pts - x.pts),
    benchHeartbreak: top(benchLosses, (x, y) => y.player.pts - x.player.pts),
    blunders: top(sides.filter((x) => x.r.worstSwap), (x, y) => y.r.missed - x.r.missed),
    seasonPF: top(seasonTeams, (x, y) => y.t.stats.ppg - x.t.stats.ppg),
    seasonPA: top(seasonTeams, (x, y) => y.t.stats.papg - x.t.stats.papg),
    luckiest: top(seasonTeams, (x, y) => y.t.stats.luck - x.t.stats.luck),
    unluckiest: top(seasonTeams, (x, y) => x.t.stats.luck - y.t.stats.luck),
    mostMoves: top(seasonTeams, (x, y) => (y.t.stats.adds + y.t.stats.trades) - (x.t.stats.adds + x.t.stats.trades)),
    bestEff: top(done.filter((x) => x.t.stats.eff != null), (x, y) => y.t.stats.eff - x.t.stats.eff),
    winStreaks: top(streakList("winStreak"), (x, y) => y.s.n - x.s.n),
    lossStreaks: top(streakList("lossStreak"), (x, y) => y.s.n - x.s.n),
    steals: top(picks.filter((p) => p.round >= 6), (x, y) => y.started - x.started),
    busts: top(picks.filter((p) => p.round <= 2), (x, y) => x.started - y.started),
  };
}

export const margin = (g) => (g.a ? Math.abs(g.a.score - g.b.score) : Math.abs(g.score - g.opp));
export const round = (x) => Math.round(x * 100) / 100;

// Every final regular season week: the top scorer and the lowest scorer ("Shotgun of the week").
// Ties list every team on the same score. Newest week last.
export function weeklyHighLow(finalGames) {
  const byWeek = new Map();
  for (const g of finalGames) {
    if (g.type !== "regular") continue;
    const key = `${g.year}-${g.week}`;
    if (!byWeek.has(key)) byWeek.set(key, { year: g.year, week: g.week, sides: [] });
    byWeek.get(key).sides.push(g.a, g.b);
  }
  const out = [];
  for (const w of byWeek.values()) {
    const scores = w.sides.map((x) => x.score);
    const hi = Math.max(...scores), lo = Math.min(...scores);
    if (hi <= 0) continue;
    const pick = (v) => w.sides.filter((x) => x.score === v).map((x) => ({ teamKey: x.teamKey, managerId: x.managerId, teamName: x.teamName, score: x.score }));
    out.push({ year: w.year, week: w.week, high: pick(hi), low: pick(lo), teams: w.sides.length });
  }
  return out.sort((a, b) => a.year - b.year || a.week - b.week);
}
