// Playoff race for a season in progress. Pure functions, no DOM.
//
// Two methods, used for different jobs:
//  - Exact: walk every win/loss outcome of the remaining regular season games.
//    "Clinched" and "eliminated" come only from this (or from safe bounds when
//    too many games are left to enumerate), assuming the points-for tiebreaker
//    goes against the team for clinching and for it when checking elimination.
//    So a clinch is never a guess.
//  - Simulation: play out the remaining games many times with scores drawn from
//    each team's season so far. Odds, seed chances and "root for" come from this.
//
// Seeding: most wins (ties count half), then most points for. That's Sleeper's
// default and this league's setting (no divisions, no median game).

const SIMS = 20000;
const MAX_EXACT_GAMES = 18;       // 2^18 outcomes is still quick
const SHRINK_GAMES = 5;           // pull each team's scoring average toward the league average

// opts.oddsOnly skips clinch scenarios (used for the week by week history, where only the odds matter).
// opts.live: the week being played (server/live.js). Its games are simulated from the live projected
// final scores, so the odds move as points come in instead of waiting for the week to be final.
export function playoffRace(season, statsByTeam, { sims: SIMS_N = SIMS, oddsOnly = false, live = null } = {}) {
  const N = season.playoffTeams || 6;
  const BYES = N === 6 ? 2 : N === 4 ? 0 : Math.max(0, 2 ** Math.ceil(Math.log2(N)) - N);
  const teams = season.teams.map((t) => {
    const s = statsByTeam(t.teamKey);
    return { key: t.teamKey, name: t.teamName, w2: 2 * s.w + s.t, w: s.w, l: s.l, t: s.t, pf: s.pf, scores: s.scores };
  });
  const idx = Object.fromEntries(teams.map((t, i) => [t.key, i]));
  const liveBy = {};
  for (const x of live?.games || []) if (x.type === "regular") liveBy[`${live.week}|${x.a}|${x.b}`] = x;
  const games = season.remaining.map((g) => {
    const x = liveBy[`${g.week}|${g.a}|${g.b}`] || null;
    return { ...g, ai: idx[g.a], bi: idx[g.b], live: x && (x.aPts || x.bPts || x.aSd || x.bSd) ? x : null };
  });
  const T = teams.length, G = games.length;
  const nextWeek = G ? Math.min(...games.map((g) => g.week)) : null;
  const thisWeek = games.map((g, i) => ({ ...g, gi: i })).filter((g) => g.week === nextWeek);
  const left = (i) => games.filter((g) => g.ai === i || g.bi === i).length;

  // ---------- scoring model (shared) ----------
  const all = teams.flatMap((t) => t.scores);
  const leagueMean = all.length ? all.reduce((a, b) => a + b, 0) / all.length : 110;
  const mu = teams.map((t) => (t.scores.reduce((a, b) => a + b, 0) + SHRINK_GAMES * leagueMean) / (t.scores.length + SHRINK_GAMES));
  // Expected final points for, used only to describe "likely" paths when wins are tied.
  const projPF = teams.map((t, i) => t.pf + mu[i] * left(i));

  // ---------- exact ----------
  let exact = null;
  if (G && !oddsOnly && G <= MAX_EXACT_GAMES) exact = enumerate(teams, games, N, BYES, projPF);
  const status = teams.map((t, i) => {
    if (!G) return null;
    if (exact) return { clinched: exact.clinch[i], bye: exact.clinchBye[i], out: exact.out[i] };
    // Safe bounds when there are too many games to enumerate.
    const myMin = t.w2, myMax = t.w2 + 2 * left(i);
    const canCatch = teams.filter((o, j) => j !== i && o.w2 + 2 * left(j) >= myMin).length;
    const alreadyAhead = teams.filter((o, j) => j !== i && o.w2 > myMax).length;
    return { clinched: canCatch < N, bye: BYES && canCatch < BYES, out: alreadyAhead >= N };
  });

  // ---------- simulation ----------
  const resid = teams.flatMap((t) => {
    const m = t.scores.reduce((a, b) => a + b, 0) / (t.scores.length || 1);
    return t.scores.map((x) => x - m);
  });
  // Pooled spread of scores around each team's own average, steadied early in the season by
  // a prior of 25 points (worth 10 games), since one or two games per team say little.
  const df = Math.max(0, resid.length - teams.filter((t) => t.scores.length).length);
  const sigma = Math.sqrt((resid.reduce((a, x) => a + x * x, 0) + 25 * 25 * 10) / (df + 10));
  const made = new Float64Array(T), byes = new Float64Array(T), titles = new Float64Array(T), finals = new Float64Array(T);
  const seeds = teams.map(() => new Float64Array(T));
  // made[i] split by each of this week's game results: cond[i][k][0] = made when game k's "a" side won.
  const cond = teams.map(() => thisWeek.map(() => [0, 0]));
  const outcomeCount = thisWeek.map(() => [0, 0]);
  const rand = mulberry32(hashSeed(season, games));
  const w2 = new Float64Array(T), pf = new Float64Array(T);
  const aWon = new Uint8Array(G);
  const order = teams.map((_, i) => i);

  const playGame = (i, j) => (mu[i] + sigma * gauss(rand) >= mu[j] + sigma * gauss(rand) ? i : j);
  const runs = T ? SIMS_N : 0;
  for (let s = 0; s < runs; s++) {
    for (let i = 0; i < T; i++) { w2[i] = teams[i].w2; pf[i] = teams[i].pf; }
    for (let k = 0; k < G; k++) {
      const g = games[k];
      const L = g.live;
      const sa = L ? L.aProj + L.aSd * gauss(rand) : mu[g.ai] + sigma * gauss(rand);
      const sb = L ? L.bProj + L.bSd * gauss(rand) : mu[g.bi] + sigma * gauss(rand);
      pf[g.ai] += sa; pf[g.bi] += sb;
      if (sa > sb) { w2[g.ai] += 2; aWon[k] = 1; } else { w2[g.bi] += 2; aWon[k] = 0; }
    }
    order.sort((x, y) => w2[y] - w2[x] || pf[y] - pf[x]);
    for (let r = 0; r < T; r++) {
      const i = order[r];
      seeds[i][r] += 1;
      if (r < N) made[i] += 1;
      if (r < BYES) byes[i] += 1;
    }
    const [champ, runnerUp] = bracket(order, N, BYES, playGame);
    titles[champ] += 1; finals[champ] += 1; finals[runnerUp] += 1;
    thisWeek.forEach((g, k) => {
      const o = aWon[g.gi] ? 0 : 1;
      outcomeCount[k][o] += 1;
      for (let r = 0; r < N; r++) cond[order[r]][k][o] += 1;
    });
  }
  const sims = runs || 1;
  // Strength of the remaining schedule: the average scoring of the opponents still to play.
  const sosOf = (i) => {
    const opp = games.filter((g) => g.ai === i || g.bi === i).map((g) => mu[g.ai === i ? g.bi : g.ai]);
    return opp.length ? opp.reduce((a, b) => a + b, 0) / opp.length : null;
  };

  // ---------- per-team result ----------
  const nameOf = (i) => teams[i].name;
  const result = teams.map((t, i) => {
    const st = status[i];
    let odds = made[i] / sims, bye = byes[i] / sims;
    if (st?.clinched) odds = 1;
    if (st?.out) odds = 0;
    if (st?.bye) bye = 1;
    const out = {
      teamKey: t.key, odds, byeOdds: bye, seedOdds: Array.from(seeds[i], (c) => c / sims),
      titleOdds: st?.out ? 0 : titles[i] / sims, finalOdds: st?.out ? 0 : finals[i] / sims, mu: mu[i], sos: sosOf(i),
      clinched: G ? !!st.clinched : null, clinchedBye: G ? !!st.bye : null, eliminated: G ? !!st.out : null,
      schedule: games.filter((g) => g.ai === i || g.bi === i).map((g) => ({
        week: g.week, opp: g.ai === i ? g.b : g.a, started: g.started,
        myPts: g.ai === i ? g.aPts : g.bPts, oppPts: g.ai === i ? g.bPts : g.aPts,
      })),
    };
    if (!G || oddsOnly || st.clinched || st.out) return out;

    // This week: odds with a win or a loss, and which other games to root for.
    const mine = thisWeek.findIndex((g) => g.ai === i || g.bi === i);
    if (mine >= 0) {
      const g = thisWeek[mine], meA = g.ai === i;
      const pIf = (o) => (outcomeCount[mine][o] ? cond[i][mine][o] / outcomeCount[mine][o] : null);
      out.ifWin = pIf(meA ? 0 : 1);
      out.ifLoss = pIf(meA ? 1 : 0);
    }
    out.rootFor = thisWeek.map((g, k) => {
      if (k === mine) return null;
      const pa = outcomeCount[k][0] ? cond[i][k][0] / outcomeCount[k][0] : 0;
      const pb = outcomeCount[k][1] ? cond[i][k][1] / outcomeCount[k][1] : 0;
      const aBetter = pa >= pb;
      return { winner: aBetter ? g.a : g.b, loser: aBetter ? g.b : g.a, swing: Math.abs(pa - pb) };
    }).filter((x) => x && x.swing >= 0.01).sort((a, b) => b.swing - a.swing).slice(0, 4);

    if (exact) Object.assign(out, scenarios(i, teams, games, thisWeek, exact, nameOf));
    else out.note = `With ${G} games left, exact scenarios start once three or fewer weeks remain.`;
    return out;
  });

  return {
    N, BYES, sims, method: exact ? "exact" : "bounds", nextWeek, gamesLeft: G,
    weeksLeft: [...new Set(games.map((g) => g.week))], teams: result,
    sigma, leagueMean,
    // Next week's games: expected scores and how often each side won in the simulations.
    matchups: thisWeek.map((g, k) => ({ a: g.a, b: g.b, aMu: g.live ? g.live.aProj : mu[g.ai], bMu: g.live ? g.live.bProj : mu[g.bi], aWin: outcomeCount[k][0] / sims })),
    usesLive: games.some((g) => g.live),
  };
}

// One playoff bracket from a final seeding (order[0] is the 1 seed). Byes go to the top
// seeds; each round the best seed left plays the worst, as Sleeper's default bracket does
// for 4 and 6 team playoffs. Returns [champion, runner-up].
function bracket(order, N, BYES, play) {
  let alive = order.slice(0, Math.min(N, order.length));
  if (alive.length < 2) return [alive[0] ?? 0, alive[0] ?? 0];
  // Round 1: seeds without a bye play high vs low.
  const bye = alive.slice(0, BYES), rest = alive.slice(BYES);
  const r1 = [];
  for (let i = 0; i < rest.length / 2; i++) r1.push(play(rest[i], rest[rest.length - 1 - i]));
  if (BYES === 2 && r1.length === 2) {
    // 6 teams: 1 seed plays the 4/5 winner, 2 seed the 3/6 winner.
    alive = [play(bye[0], r1[1]), play(bye[1], r1[0])];
  } else {
    alive = [...bye, ...r1].sort((x, y) => order.indexOf(x) - order.indexOf(y));
    while (alive.length > 2) {
      const next = [];
      for (let i = 0; i < alive.length / 2; i++) next.push(play(alive[i], alive[alive.length - 1 - i]));
      alive = next.sort((x, y) => order.indexOf(x) - order.indexOf(y));
    }
  }
  const champ = play(alive[0], alive[1]);
  return [champ, champ === alive[0] ? alive[1] : alive[0]];
}

// Every outcome of the remaining games. For each one, record per team whether it is
// certainly in (loses every points tiebreaker) and possibly in (wins every tiebreaker).
function enumerate(teams, games, N, BYES, projPF) {
  const T = teams.length, G = games.length, C = 1 << G;
  const sure = new Uint32Array(C), maybe = new Uint32Array(C), sureBye = new Uint32Array(C), likely = new Uint32Array(C);
  const w2 = new Int32Array(T);
  for (let c = 0; c < C; c++) {
    for (let i = 0; i < T; i++) w2[i] = teams[i].w2;
    for (let k = 0; k < G; k++) w2[(c >> k) & 1 ? games[k].ai : games[k].bi] += 2;
    let s = 0, m = 0, sb = 0, lk = 0;
    for (let i = 0; i < T; i++) {
      let above = 0, atOrAbove = 0, projAbove = 0;
      for (let j = 0; j < T; j++) {
        if (j === i) continue;
        if (w2[j] > w2[i]) above++;
        if (w2[j] >= w2[i]) atOrAbove++;
        if (w2[j] > w2[i] || (w2[j] === w2[i] && projPF[j] > projPF[i])) projAbove++;
      }
      if (atOrAbove < N) s |= 1 << i;
      if (above < N) m |= 1 << i;
      if (projAbove < N) lk |= 1 << i;
      if (atOrAbove < BYES) sb |= 1 << i;
    }
    sure[c] = s; maybe[c] = m; sureBye[c] = sb; likely[c] = lk;
  }
  const clinch = [], out = [], clinchBye = [];
  for (let i = 0; i < T; i++) {
    const bit = 1 << i;
    let allSure = true, anyMaybe = false, allBye = BYES > 0;
    for (let c = 0; c < C; c++) {
      if (!(sure[c] & bit)) allSure = false;
      if (maybe[c] & bit) anyMaybe = true;
      if (!(sureBye[c] & bit)) allBye = false;
    }
    clinch.push(allSure); out.push(!anyMaybe); clinchBye.push(allBye);
  }
  return { C, sure, maybe, likely, clinch, out, clinchBye };
}

// Plain-language paths for team i, from the exact table.
function scenarios(i, teams, games, thisWeek, exact, nameOf) {
  const G = games.length, bit = 1 << i;
  const mineK = games.map((g, k) => (g.ai === i || g.bi === i ? k : -1)).filter((k) => k >= 0);
  const winBit = (k) => (games[k].ai === i ? 1 : 0);       // bit value meaning "i won game k"
  const matches = (c, fixed) => fixed.every(([k, v]) => ((c >> k) & 1) === v);
  const every = (fixed, mask) => { for (let c = 0; c < exact.C; c++) if (matches(c, fixed) && !(mask[c] & bit)) return false; return true; };
  const some = (fixed, mask) => { for (let c = 0; c < exact.C; c++) if (matches(c, fixed) && (mask[c] & bit)) return true; return false; };
  const lit = ([k, v]) => {
    const g = games[k], winner = v ? g.a : g.b, loser = v ? g.b : g.a;
    if (g.ai === i || g.bi === i) return { own: true, win: winner === teams[i].key, week: g.week, text: winner === teams[i].key ? "a win" : "a loss" };
    return { own: false, winner, loser, week: g.week };
  };

  const winOut = mineK.map((k) => [k, winBit(k)]);
  const out = {};
  out.winOut = every(winOut, exact.sure) ? "in" : some(winOut, exact.maybe) ? "help" : "no";
  out.canLoseOne = mineK.length > 0 && mineK.some((k) => some(winOut.filter(([kk]) => kk !== k).concat([[k, 1 - winBit(k)]]), exact.maybe));

  // Rival losses they must have even if they win out: min losses per rival across all paths that work.
  if (out.winOut === "help") {
    const need = [];
    for (let j = 0; j < teams.length; j++) {
      if (j === i) continue;
      // Their games against other teams (games against team i are already wins for i here).
      const theirs = games.map((g, k) => ((g.ai === j || g.bi === j) && g.ai !== i && g.bi !== i ? k : -1)).filter((k) => k >= 0);
      if (!theirs.length) continue;
      let minLoss = Infinity;
      for (let c = 0; c < exact.C; c++) {
        if (!matches(c, winOut) || !(exact.maybe[c] & bit)) continue;
        const losses = theirs.filter((k) => ((c >> k) & 1) !== (games[k].ai === j ? 1 : 0)).length;
        if (losses < minLoss) minLoss = losses;
      }
      if (minLoss > 0 && minLoss !== Infinity) need.push({ team: teams[j].key, losses: minLoss, of: theirs.length });
    }
    out.needs = need;
    // Single games that must go one way.
    out.mustHappen = [];
    for (let k = 0; k < G; k++) {
      if (mineK.includes(k)) continue;
      for (const v of [0, 1]) {
        if (!some(winOut.concat([[k, v]]), exact.maybe)) out.mustHappen.push(lit([k, 1 - v]));
      }
    }
  }

  // Smallest sets of results (up to 3 games) that pass a test.
  const search = (pool, test, base = []) => {
    const literals = pool.flatMap((k) => [[k, 0], [k, 1]]);
    const found = [];
    const subset = (a, b) => a.every((x) => b.some((y) => y[0] === x[0] && y[1] === x[1]));
    const combos = (start, cur, size) => {
      if (cur.length === size) {
        if (new Set(cur.map((x) => x[0])).size !== cur.length) return;
        if (found.some((f) => subset(f, cur))) return;
        if (test(base.concat(cur))) found.push([...cur]);
        return;
      }
      for (let n = start; n < literals.length; n++) combos(n + 1, [...cur, literals[n]], size);
    };
    for (let size = 1; size <= Math.min(3, pool.length) && found.length < 4; size++) combos(0, [], size);
    return found.slice(0, 4).map((f) => f.map(lit).sort((a, b) => b.own - a.own));
  };
  const wk = thisWeek.map((g) => g.gi);
  out.clinchWith = search(wk, (fixed) => every(fixed, exact.sure));
  out.elimWith = search(wk, (fixed) => !some(fixed, exact.maybe));
  // If it needs help: which other results get it in, assuming it wins out and
  // points for finish in their projected order.
  if (out.winOut === "help") {
    const others = games.map((_, k) => k).filter((k) => !mineK.includes(k));
    out.helpWith = every(winOut, exact.likely) ? [] : search(others, (fixed) => every(fixed, exact.likely), winOut);
  }
  return out;
}

// ---------- small, seeded randomness so numbers don't jitter between refreshes ----------
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rand) {
  let u = 0;
  while (u === 0) u = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}
function hashSeed(season, games) {
  let h = 2166136261 ^ season.year;
  for (const g of games) h = Math.imul(h ^ (g.week * 31 + g.ai * 7 + g.bi), 16777619);
  return h >>> 0;
}
