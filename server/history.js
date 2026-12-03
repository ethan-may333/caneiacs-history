// Playoff, bye and title odds as they stood after each regular season week, for the
// "how the race unfolded" charts. Each week is the normal race run on the season cut off
// after that week: later games count as not played yet. Weeks never change once final,
// so each one is computed once and stored.
import { playoffRace } from "./race.js";

const HISTORY_SIMS = 5000;

// Weeks a season can have history for: every final regular season week.
export function historyWeeks(season) {
  const reg = season.games.filter((g) => g.type === "regular" && g.final !== false);
  return [...new Set(reg.map((g) => g.week))].sort((a, b) => a - b);
}

export function raceAfterWeek(season, week) {
  const reg = season.games.filter((g) => g.type === "regular");
  const played = reg.filter((g) => g.final !== false && g.week <= week);
  const later = [
    ...reg.filter((g) => g.week > week).map((g) => ({ week: g.week, a: g.a.teamKey, b: g.b.teamKey })),
    ...(season.remaining || []).filter((g) => g.week > week && !reg.some((x) => x.week === g.week && x.a.teamKey === g.a)).map((g) => ({ week: g.week, a: g.a, b: g.b })),
  ].map((g) => ({ ...g, started: false, aPts: 0, bPts: 0 }));
  const stats = {};
  for (const t of season.teams) stats[t.teamKey] = { w: 0, l: 0, t: 0, pf: 0, scores: [] };
  for (const g of played) {
    for (const [me, op] of [[g.a, g.b], [g.b, g.a]]) {
      const s = stats[me.teamKey];
      if (!s) continue;
      s.pf += me.score; s.scores.push(me.score);
      if (me.score > op.score) s.w += 1; else if (me.score < op.score) s.l += 1; else s.t += 1;
    }
  }
  const race = playoffRace({ ...season, remaining: later }, (k) => stats[k], { sims: HISTORY_SIMS, oddsOnly: true });
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  return Object.fromEntries(race.teams.map((t) => [t.teamKey, {
    odds: r4(t.odds), bye: r4(t.byeOdds), title: r4(t.titleOdds), last: r4(t.seedOdds.at(-1) || 0),
  }]));
}
