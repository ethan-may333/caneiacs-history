// "What if" standings for one season, from its final regular season games:
//
// 1. An extra game every week against the league median score, and against the league
//    average score (beat it for a win, match it for a tie).
// 2. 1,000 random schedules: every team keeps its real weekly scores, but each week's
//    opponents are drawn at random. Shows how much the actual schedule helped or hurt.
//
// Standings are ordered by win % (ties count half), then points for, like the league's
// Sleeper settings. Points for never change in these scenarios: only opponents do.

export const SIMS = 1000;

export function whatIf(season) {
  const reg = season.games.filter((g) => g.type === "regular" && g.final !== false);
  const weeks = [...new Set(reg.map((g) => g.week))].sort((a, b) => a - b);
  const teams = season.teams.map((t) => t.teamKey);
  const N = Math.min(season.playoffTeams || 0, teams.length);

  // Each week's scores by team.
  const scores = weeks.map((w) => {
    const m = {};
    for (const g of reg) if (g.week === w) { m[g.a.teamKey] = g.a.score; m[g.b.teamKey] = g.b.score; }
    return m;
  });
  const pf = Object.fromEntries(teams.map((k) => [k, round2(scores.reduce((s, m) => s + (m[k] || 0), 0))]));
  const actual = Object.fromEntries(teams.map((k) => [k, { w: 0, l: 0, t: 0 }]));
  for (const g of reg) tally(actual, g.a.teamKey, g.a.score, g.b.score), tally(actual, g.b.teamKey, g.b.score, g.a.score);

  // 1. Extra game against the median and the average.
  const extra = { median: blank(teams), average: blank(teams) };
  const weekly = weeks.map((w, i) => {
    const vals = Object.values(scores[i]).sort((a, b) => a - b);
    const median = round2(vals.length % 2 ? vals[(vals.length - 1) / 2] : (vals[vals.length / 2 - 1] + vals[vals.length / 2]) / 2);
    const average = round2(vals.reduce((s, v) => s + v, 0) / (vals.length || 1));
    for (const [k, v] of Object.entries(scores[i])) {
      tally(extra.median, k, v, median);
      tally(extra.average, k, v, average);
    }
    return { week: w, median, average };
  });
  const ranked = (rec) => rank(teams, rec, pf);
  const actualRank = ranked(actual);
  const extraOut = {};
  for (const kind of ["median", "average"]) {
    const combined = Object.fromEntries(teams.map((k) => [k, add(actual[k], extra[kind][k])]));
    const r = ranked(combined);
    extraOut[kind] = Object.fromEntries(teams.map((k) => [k, { extra: extra[kind][k], combined: combined[k], rank: r[k], actualRank: actualRank[k] }]));
  }

  // 2. Random schedules, with a fixed seed so the numbers are the same on every visit.
  const rnd = mulberry32(season.year * 7919 + weeks.length);
  const T = teams.length;
  const winsHist = Object.fromEntries(teams.map((k) => [k, new Array(weeks.length * 2 + 1).fill(0)])); // in half wins
  const finishHist = Object.fromEntries(teams.map((k) => [k, new Array(T).fill(0)]));
  const order = [...teams];
  for (let n = 0; n < SIMS; n++) {
    const rec = blank(teams);
    for (let i = 0; i < weeks.length; i++) {
      const playing = order.filter((k) => k in scores[i]);
      shuffle(playing, rnd);
      for (let j = 0; j + 1 < playing.length; j += 2) {
        const a = playing[j], b = playing[j + 1];
        tally(rec, a, scores[i][a], scores[i][b]);
        tally(rec, b, scores[i][b], scores[i][a]);
      }
    }
    const r = ranked(rec);
    for (const k of teams) {
      winsHist[k][rec[k].w * 2 + rec[k].t] += 1;
      finishHist[k][r[k] - 1] += 1;
    }
  }
  const sims = Object.fromEntries(teams.map((k) => {
    const wh = winsHist[k], fh = finishHist[k];
    const avgWins = wh.reduce((s, c, hw) => s + c * hw / 2, 0) / SIMS;
    return [k, {
      avgWins: round2(avgWins),
      avgLosses: round2(gamesOf(actual[k]) - avgWins),
      luck: round2(actual[k].w + actual[k].t / 2 - avgWins), // actual wins above (or below) the average schedule
      playoffs: share(fh.slice(0, N)),
      topSeed: share(fh.slice(0, 1)),
      last: share(fh.slice(T - 1)),
      finish: { p10: quantile(fh, 0.1) + 1, p90: quantile(fh, 0.9) + 1, mode: fh.indexOf(Math.max(...fh)) + 1 },
      wins: { p10: quantile(wh, 0.1) / 2, p90: quantile(wh, 0.9) / 2 },
      // How often the team did at least as well as its actual record.
      atLeastActual: share(wh.slice(actual[k].w * 2 + actual[k].t)),
      finishHist: fh,
    }];
  }));

  return { weeks: weeks.length, throughWeek: weeks.at(-1) ?? 0, playoffTeams: N, sims: SIMS, weekly, actual, actualRank, pf, extra: extraOut, schedules: sims };

  function share(counts) { return round4(counts.reduce((s, c) => s + c, 0) / SIMS); }
}

function blank(teams) { return Object.fromEntries(teams.map((k) => [k, { w: 0, l: 0, t: 0 }])); }
function add(a, b) { return { w: a.w + b.w, l: a.l + b.l, t: a.t + b.t }; }
function gamesOf(r) { return r.w + r.l + r.t; }
function tally(rec, k, mine, theirs) {
  if (!rec[k]) return;
  if (mine > theirs) rec[k].w += 1; else if (mine < theirs) rec[k].l += 1; else rec[k].t += 1;
}
// 1-based rank: win % then points for.
function rank(teams, rec, pf) {
  const pct = (k) => { const g = gamesOf(rec[k]); return g ? (rec[k].w + rec[k].t / 2) / g : 0; };
  const sorted = [...teams].sort((a, b) => pct(b) - pct(a) || pf[b] - pf[a]);
  return Object.fromEntries(sorted.map((k, i) => [k, i + 1]));
}
// Index where the cumulative share of a histogram first reaches q.
function quantile(hist, q) {
  const total = hist.reduce((s, c) => s + c, 0);
  let run = 0;
  for (let i = 0; i < hist.length; i++) { run += hist[i]; if (run >= q * total) return i; }
  return hist.length - 1;
}
function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
}
function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const round2 = (x) => Math.round(x * 100) / 100;
const round4 = (x) => Math.round(x * 1e4) / 1e4;
