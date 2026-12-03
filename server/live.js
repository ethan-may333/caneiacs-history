// The week being played: each game's projected final score and win chance, and the
// "shotgun forecast" (each team's chance of the lowest and highest score of the week).
//
// Projected final = points so far + what each starter still has to score. A starter's
// remaining points come from Sleeper's projection and his NFL game's status: all of it
// before kickoff, about half while his game is on (the schedule doesn't give the clock),
// none once it's over or if his team is on bye. Without a projection, a starter is
// worth an even share of the team's season average.
//
// Win chance treats each starter's remaining points as uncertain (more points still to
// come = more uncertainty), sized so a full lineup before kickoff varies by about 25
// points, close to how much weekly scores in this league actually vary.

const SIMS = 20000;
const IN_GAME_SHARE = 0.5;
const sdOf = (remaining) => (remaining > 0 ? 0.55 * remaining + 1 : 0);

export function liveWeek(season, { schedule, teamMean }) {
  const week = season.currentWeek;
  const games = season.games.filter((g) => g.week === week);
  if (!week || !games.length || games.every((g) => g.final !== false)) return null;

  const status = {};
  for (const g of schedule || []) if (g.week === week) { status[g.home] = g.status; status[g.away] = g.status; }
  const haveSchedule = Object.keys(status).length > 0;

  let withProj = 0, starters = 0;
  const side = (s) => {
    const lu = (s.lineup || []).filter((p) => p.starter);
    const perSlot = (teamMean(s.teamKey) || 0) / Math.max(1, lu.length);
    let rem = 0, v = 0, left = 0, proj = 0;
    for (const p of lu) {
      starters += 1;
      const st = status[p.nfl] || (haveSchedule ? "bye" : "pre_game");
      const full = p.proj != null ? p.proj : perSlot;
      if (p.proj != null) withProj += 1;
      const r = st === "pre_game" ? Math.max(0, full) : st === "in_game" ? Math.max(0, full * IN_GAME_SHARE) : 0;
      if (st === "pre_game" || st === "in_game") left += 1;
      rem += r; v += sdOf(r) ** 2; proj += full;
    }
    return { pts: s.score, proj: s.score + rem, sd: Math.sqrt(v), left, preProj: proj };
  };

  const rows = games.map((g) => {
    const a = side(g.a), b = side(g.b);
    const sd = Math.sqrt(a.sd ** 2 + b.sd ** 2);
    const diff = a.proj - b.proj;
    const aWin = g.final !== false ? (g.a.score > g.b.score ? 1 : g.a.score < g.b.score ? 0 : 0.5) : sd > 0 ? phi(diff / sd) : diff > 0 ? 1 : diff < 0 ? 0 : 0.5;
    return { a: g.a.teamKey, b: g.b.teamKey, type: g.type, final: g.final !== false,
      aPts: a.pts, bPts: b.pts, aProj: r2(a.proj), bProj: r2(b.proj), aSd: r2(a.sd), bSd: r2(b.sd), aWin: r4(aWin), aLeft: a.left, bLeft: b.left,
      _a: a, _b: b };
  });

  // Shotgun forecast: regular season weeks only, like the real thing.
  let shotgun = null;
  const reg = rows.filter((r) => r.type === "regular");
  if (reg.length) {
    const sides = reg.flatMap((r) => [[r.a, r._a], [r.b, r._b]]);
    const low = new Float64Array(sides.length), top = new Float64Array(sides.length);
    const rand = mulberry32(season.year * 100 + week);
    for (let n = 0; n < SIMS; n++) {
      let lo = Infinity, hi = -Infinity, li = 0, hiI = 0;
      for (let i = 0; i < sides.length; i++) {
        const x = sides[i][1].proj + sides[i][1].sd * gauss(rand);
        if (x < lo) { lo = x; li = i; }
        if (x > hi) { hi = x; hiI = i; }
      }
      low[li] += 1; top[hiI] += 1;
    }
    shotgun = Object.fromEntries(sides.map(([k], i) => [k, { low: r4(low[i] / SIMS), top: r4(top[i] / SIMS) }]));
  }

  const started = rows.some((r) => r.aPts || r.bPts);
  const nflLive = Object.values(status).some((x) => x === "in_game");
  return {
    week, started, nflLive, source: starters && withProj / starters >= 0.5 ? "projections" : "season",
    games: rows.map(({ _a, _b, ...r }) => r), shotgun,
  };
}

function phi(z) { // standard normal CDF
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp(-z * z / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}
function gauss(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 1e4) / 1e4;
