// Deeper analysis over the league history built by stats.js. Pure functions, no DOM.
// Every function takes the history object (H) and returns plain data for the pages.
import { norm, headToHead, CLOSE_MARGIN } from "./stats.js";

const sum = (a, f = (x) => x) => a.reduce((t, x) => t + f(x), 0);
const mean = (a) => (a.length ? sum(a) / a.length : null);
const sideOf = (g, teamKey) => (g.a.teamKey === teamKey ? g.a : g.b);
const oppOf = (g, teamKey) => (g.a.teamKey === teamKey ? g.b : g.a);
const memo = new WeakMap();
const cached = (h, key, fn) => {
  let m = memo.get(h);
  if (!m) memo.set(h, (m = {}));
  return key in m ? m[key] : (m[key] = fn());
};

// ---------- weeks ----------
export function weeksOf(h, year) {
  return [...new Set(h.finalGames.filter((g) => g.year === year).map((g) => g.week))].sort((a, b) => a - b);
}

// Eight awards for one final week.
export function weekRecap(h, year, week) {
  const games = h.finalGames.filter((g) => g.year === year && g.week === week && g.type !== "consolation");
  if (!games.length) return null;
  const rows = h.rows.filter((r) => r.year === year && r.week === week);
  const w = h.weekly.find((x) => x.year === year && x.week === week);
  const margin = (g) => Math.abs(g.a.score - g.b.score);
  const byMargin = [...games].sort((a, b) => margin(b) - margin(a));
  const wins = rows.filter((r) => r.res === "W").sort((a, b) => a.score - b.score);
  const losses = rows.filter((r) => r.res === "L").sort((a, b) => b.score - a.score);
  // Costliest bench call: the loss where the bench points left behind were closest to (or beyond) the margin.
  const bench = rows.filter((r) => r.res === "L" && r.worstSwap)
    .map((r) => ({ r, flips: r.missed > r.opp - r.score }))
    .sort((a, b) => b.flips - a.flips || b.r.missed - a.r.missed)[0] || null;
  let star = null;
  for (const g of games) for (const s of [g.a, g.b]) for (const p of s.lineup || []) {
    if (p.starter && (!star || p.pts > star.p.pts)) star = { p, side: s, g };
  }
  return {
    year, week, games,
    low: w?.low || null, high: w?.high || null,
    blowout: byMargin[0], closest: byMargin.at(-1),
    luckyWin: wins[0] || null, worstLoss: losses[0] || null,
    bench, star,
  };
}

// Teams x weeks: each team's weekly scoring rank (1 = top score), regular season.
export function heatmap(h, year) {
  const rows = h.rows.filter((r) => r.year === year && r.type === "regular" && r.rank);
  const weeks = [...new Set(rows.map((r) => r.week))].sort((a, b) => a - b);
  const teams = [...new Set(rows.map((r) => r.teamKey))].map((teamKey) => {
    const mine = rows.filter((r) => r.teamKey === teamKey);
    const cells = weeks.map((w) => mine.find((r) => r.week === w) || null);
    return { teamKey, cells, avg: mean(mine.map((r) => r.rank)) };
  }).sort((a, b) => a.avg - b.avg);
  return { weeks, teams, size: Math.max(0, ...rows.map((r) => r.weekTeams)) };
}

// ---------- shotgun extras ----------
export function shotgunBoard(h) {
  return cached(h, "shotgun", () => {
    const out = {};
    const get = (id) => (out[id] ||= { id, lo: 0, hi: 0, near: 0, played: 0, run: 0, bestRun: 0, clean: 0, last: null });
    for (const w of h.weekly) {
      const sides = h.finalGames.filter((g) => g.year === w.year && g.week === w.week && g.type === "regular").flatMap((g) => [g.a, g.b]);
      const scores = [...new Set(sides.map((s) => s.score))].sort((a, b) => a - b);
      const lowIds = new Set(w.low.map((x) => x.managerId));
      for (const s of sides) {
        const m = get(s.managerId);
        m.played += 1;
        if (lowIds.has(s.managerId)) {
          m.lo += 1; m.clean = 0; m.last = { year: w.year, week: w.week };
          // Back to back only counts inside one season.
          m.run = m.prev && m.prev.year === w.year && m.prev.week === w.week - 1 ? m.run + 1 : 1;
          m.bestRun = Math.max(m.bestRun, m.run);
          m.prev = { year: w.year, week: w.week };
        } else {
          m.clean += 1;
          if (s.score === scores[1]) m.near += 1;
        }
      }
      for (const x of w.high) get(x.managerId).hi += 1;
    }
    return Object.values(out).map(({ prev, ...m }) => m);
  });
}

// ---------- what if: perfect lineups ----------
// Each team plays the same opponents, but both sides start their best possible lineup
// (the best player at each position, from the players on the roster that week).
export function perfectStandings(h, year) {
  const rows = h.rows.filter((r) => r.year === year && r.type === "regular" && r.g.final);
  if (!rows.length || !rows.every((r) => r.hasLineup)) return null;
  const best = (r) => r.startPts + r.missed;
  const key = (r) => `${r.g.id}|${r.teamKey}`;
  const byKey = Object.fromEntries(rows.map((r) => [key(r), r]));
  const out = {};
  for (const r of rows) {
    const o = byKey[`${r.g.id}|${oppOf(r.g, r.teamKey).teamKey}`];
    const t = (out[r.teamKey] ||= { teamKey: r.teamKey, w: 0, l: 0, t: 0, aw: 0, al: 0, at: 0, pf: 0, actualPf: 0, left: 0 });
    const mine = best(r), theirs = best(o);
    if (mine > theirs) t.w += 1; else if (mine < theirs) t.l += 1; else t.t += 1;
    if (r.res === "W") t.aw += 1; else if (r.res === "L") t.al += 1; else t.at += 1;
    t.pf += mine; t.actualPf += r.score; t.left += r.missed;
  }
  const list = Object.values(out);
  const pct = (w, l, t) => (w + t / 2) / Math.max(1, w + l + t);
  const rank = (f, pf) => [...list].sort((a, b) => f(b) - f(a) || pf(b) - pf(a));
  rank((x) => pct(x.w, x.l, x.t), (x) => x.pf).forEach((x, i) => { x.rank = i + 1; });
  rank((x) => pct(x.aw, x.al, x.at), (x) => x.actualPf).forEach((x, i) => { x.actualRank = i + 1; });
  return list.sort((a, b) => a.rank - b.rank);
}

// ---------- draft ----------
// Points each pick scored as a starter for the team that drafted him, compared with what
// picks around the same spot (six either side, same draft) scored on average.
export function draftReport(h, year) {
  return cached(h, `draft${year}`, () => {
    const s = h.seasons.find((x) => x.year === year);
    if (!s?.draft.length) return null;
    const started = {};
    for (const g of h.finalGames) if (g.year === year && g.type !== "consolation") {
      for (const side of [g.a, g.b]) for (const p of side.lineup || []) {
        if (p.starter) started[`${side.teamKey}|${norm(p.name)}`] = (started[`${side.teamKey}|${norm(p.name)}`] || 0) + p.pts;
      }
    }
    const picks = [...s.draft].sort((a, b) => a.overall - b.overall).map((p) => ({ ...p, started: started[`${p.teamKey}|${norm(p.name)}`] || 0 }));
    picks.forEach((p, i) => {
      const near = picks.slice(Math.max(0, i - 6), i + 7);
      p.expected = mean(near.map((x) => x.started));
      p.value = p.started - p.expected;
    });
    const teams = s.teams.map((t) => {
      const mine = picks.filter((p) => p.teamKey === t.teamKey);
      const early = mine.filter((p) => p.round <= 3).map((p) => p.pos);
      return {
        teamKey: t.teamKey, picks: mine, value: sum(mine, (p) => p.value), started: sum(mine, (p) => p.started),
        best: [...mine].sort((a, b) => b.value - a.value)[0] || null,
        worst: [...mine].sort((a, b) => a.value - b.value)[0] || null,
        early,
      };
    });
    const vals = teams.map((t) => t.value);
    const m = mean(vals), sd = Math.sqrt(mean(vals.map((v) => (v - m) ** 2))) || 1;
    for (const t of teams) {
      const z = (t.value - m) / sd;
      t.z = z;
      t.grade = z >= 1.2 ? "A" : z >= 0.4 ? "B" : z >= -0.4 ? "C" : z >= -1.2 ? "D" : "F";
    }
    return { year, picks, teams: teams.sort((a, b) => b.value - a.value), complete: s.status === "complete" };
  });
}

// How a manager usually opens a draft: the share of rounds 1 to 3 spent on each position.
export function draftHabits(h, managerId) {
  const counts = {};
  let n = 0;
  for (const s of h.seasons) for (const p of s.draft) {
    if (p.round > 3 || h.teamIndex[p.teamKey]?.managerId !== managerId) continue;
    counts[p.pos] = (counts[p.pos] || 0) + 1; n += 1;
  }
  return { n, shares: Object.fromEntries(Object.entries(counts).map(([k, v]) => [k, v / n]).sort((a, b) => b[1] - a[1])) };
}

// ---------- trades and pickups ----------
// Points a player scored as a starter for one team, from one week on (that season, title games included).
function startedFrom(h, year, teamKey, name, fromWeek, toWeek = Infinity) {
  const n = norm(name);
  let pts = 0, starts = 0;
  for (const g of h.finalGames) {
    if (g.year !== year || g.type === "consolation" || g.week < fromWeek || g.week > toWeek) continue;
    if (g.a.teamKey !== teamKey && g.b.teamKey !== teamKey) continue;
    for (const p of sideOf(g, teamKey).lineup || []) if (p.starter && norm(p.name) === n) { pts += p.pts; starts += 1; }
  }
  return { pts, starts };
}

export function tradeVerdicts(h, year) {
  return cached(h, `trades${year}`, () => {
    const s = h.seasons.find((x) => x.year === year);
    if (!s) return [];
    return s.trades.map((t, i) => {
      const sides = Object.entries(t.received).map(([teamKey, items]) => {
        const got = items.map((name) => {
          const pick = /round \d+ pick$/.test(name);
          return { name, pick, ...(pick ? { pts: 0, starts: 0 } : startedFrom(h, year, teamKey, name, t.week)) };
        });
        return { teamKey, managerId: h.teamIndex[teamKey]?.managerId, items: got, pts: sum(got, (x) => x.pts) };
      }).sort((a, b) => b.pts - a.pts);
      const gap = sides.length > 1 ? sides[0].pts - sides[1].pts : 0;
      const even = sides.length < 2 || gap < Math.max(10, 0.1 * sides[0].pts);
      return { id: `${year}-${i}`, year, week: t.week, sides, gap, winner: even ? null : sides[0].teamKey };
    });
  });
}

// Every manager's trading record: trades won, lost and even, and net starter points.
export function tradingRecords(h) {
  return cached(h, "tradeRecords", () => {
    const out = {};
    const all = h.seasons.flatMap((s) => tradeVerdicts(h, s.year));
    for (const t of all) for (const sd of t.sides) {
      const m = (out[sd.managerId] ||= { id: sd.managerId, trades: 0, w: 0, l: 0, even: 0, net: 0 });
      const others = t.sides.filter((x) => x !== sd);
      m.trades += 1;
      m.net += sd.pts - sum(others, (x) => x.pts);
      if (!t.winner) m.even += 1; else if (t.winner === sd.teamKey) m.w += 1; else m.l += 1;
    }
    return { list: Object.values(out), trades: all };
  });
}

// Pickups, read from the weekly rosters: a player who shows up on a team that didn't draft
// him and didn't trade for him. His value is what he scored as a starter for that team
// until he left the roster.
export function pickups(h, year) {
  return cached(h, `pickups${year}`, () => {
    const s = h.seasons.find((x) => x.year === year);
    if (!s) return [];
    const drafted = new Set(s.draft.map((p) => `${p.teamKey}|${norm(p.name)}`));
    const traded = new Set(s.trades.flatMap((t) => Object.entries(t.received).flatMap(([k, list]) => list.map((n) => `${k}|${norm(n)}`))));
    const roster = {}; // teamKey -> week -> Map(norm -> player)
    for (const g of h.finalGames) {
      if (g.year !== year) continue;
      for (const sd of [g.a, g.b]) {
        const m = ((roster[sd.teamKey] ||= {})[g.week] = new Map());
        for (const p of sd.lineup || []) m.set(norm(p.name), p);
      }
    }
    const out = [];
    for (const [teamKey, byWeek] of Object.entries(roster)) {
      const weeks = Object.keys(byWeek).map(Number).sort((a, b) => a - b);
      const seen = new Set();
      weeks.forEach((w, i) => {
        for (const [n, p] of byWeek[w]) {
          const was = i > 0 && byWeek[weeks[i - 1]]?.has(n);
          const k = `${teamKey}|${n}`;
          if (was || drafted.has(k) || traded.has(k) || seen.has(k)) continue;
          seen.add(k);
          let end = w;
          for (let j = i + 1; j < weeks.length && byWeek[weeks[j]].has(n); j++) end = weeks[j];
          const v = startedFrom(h, year, teamKey, p.name, w, end);
          out.push({ year, week: w, until: end, teamKey, managerId: h.teamIndex[teamKey]?.managerId, name: p.name, pos: p.pos, ...v });
        }
      });
    }
    return out.sort((a, b) => b.pts - a.pts);
  });
}

// ---------- players ----------
// Weeks each manager had each player on the roster, from every stored lineup.
export function loyalty(h) {
  return cached(h, "loyalty", () => {
    const pair = {}, player = {};
    for (const g of h.finalGames) for (const sd of [g.a, g.b]) for (const p of sd.lineup || []) {
      const n = norm(p.name);
      const k = `${sd.managerId}|${n}`;
      const x = (pair[k] ||= { managerId: sd.managerId, name: p.name, pos: p.pos, weeks: 0, seasons: new Set(), pts: 0 });
      x.weeks += 1; x.seasons.add(g.year); if (p.starter) x.pts += p.pts;
      const y = (player[n] ||= { name: p.name, pos: p.pos, managers: new Set(), seasons: new Set() });
      y.managers.add(sd.managerId); y.seasons.add(g.year);
    }
    const loyal = Object.values(pair).map((x) => ({ ...x, seasons: x.seasons.size }))
      .sort((a, b) => b.seasons - a.seasons || b.weeks - a.weeks).slice(0, 10);
    const traveled = Object.values(player).map((x) => ({ ...x, managers: [...x.managers], seasons: x.seasons.size }))
      .sort((a, b) => b.managers.length - a.managers.length || b.seasons - a.seasons).slice(0, 10);
    return { loyal, traveled };
  });
}

// Share of starting points from each NFL team, and same-team QB stacks (QB plus a WR or TE
// from his team started in the same week).
export function nflReliance(h, year) {
  const games = h.finalGames.filter((g) => g.year === year && g.type !== "consolation");
  const teams = {};
  for (const g of games) for (const sd of [g.a, g.b]) {
    const t = (teams[sd.teamKey] ||= { teamKey: sd.teamKey, total: 0, by: {}, stacks: 0, stackPts: 0, weeks: 0 });
    const st = (sd.lineup || []).filter((p) => p.starter);
    if (!st.length) continue;
    t.weeks += 1;
    for (const p of st) { t.total += p.pts; if (p.nfl) t.by[p.nfl] = (t.by[p.nfl] || 0) + p.pts; }
    for (const qb of st.filter((p) => p.pos === "QB" && p.nfl)) {
      const mates = st.filter((p) => (p.pos === "WR" || p.pos === "TE") && p.nfl === qb.nfl);
      if (mates.length) { t.stacks += 1; t.stackPts += qb.pts + sum(mates, (p) => p.pts); }
    }
  }
  return Object.values(teams).filter((t) => t.total > 0).map((t) => {
    const top = Object.entries(t.by).sort((a, b) => b[1] - a[1]);
    return { ...t, top: top.slice(0, 3).map(([nfl, pts]) => ({ nfl, pts, share: pts / t.total })) };
  }).sort((a, b) => b.top[0].share - a.top[0].share);
}

// ---------- lineup calls against the projections ----------
// A "gut call" is starting a player Sleeper projected below a benched player at the same
// position. It paid off when the starter outscored the benched player.
export function gutCalls(h, year) {
  const out = {};
  for (const r of h.rows) {
    if ((year && r.year !== year) || !r.hasLineup) continue;
    const side = sideOf(r.g, r.teamKey);
    const lu = side.lineup || [];
    if (!lu.some((p) => p.proj != null)) continue;
    const t = (out[r.teamKey] ||= { teamKey: r.teamKey, managerId: r.managerId, weeks: 0, calls: 0, right: 0, net: 0, best: null, worst: null });
    t.weeks += 1;
    for (const P of new Set(lu.filter((p) => p.starter).map((p) => p.pos))) {
      const st = lu.filter((p) => p.starter && p.pos === P && p.proj != null).sort((a, b) => a.proj - b.proj);
      const bn = lu.filter((p) => !p.starter && p.pos === P && p.proj != null).sort((a, b) => b.proj - a.proj);
      for (let i = 0; i < Math.min(st.length, bn.length) && bn[i].proj > st[i].proj + 0.5; i++) {
        const gain = st[i].pts - bn[i].pts;
        const call = { started: st[i], benched: bn[i], gain, g: r.g };
        t.calls += 1; t.net += gain; if (gain > 0) t.right += 1;
        if (!t.best || gain > t.best.gain) t.best = call;
        if (!t.worst || gain < t.worst.gain) t.worst = call;
      }
    }
  }
  return Object.values(out).filter((t) => t.weeks).sort((a, b) => b.net - a.net);
}

// ---------- Elo ----------
// Every manager starts at 1500. Each game moves both ratings by up to 24 points depending
// on how surprising the result was. Between seasons ratings drift a quarter of the way
// back to 1500, since rosters reset.
export function elo(h) {
  return cached(h, "elo", () => {
    const K = 24, rating = {}, hist = {};
    let year = null;
    const games = [...h.counted].filter((g) => g.final).sort((a, b) => a.year - b.year || a.week - b.week);
    for (const g of games) {
      if (g.year !== year) {
        year = g.year;
        for (const id of Object.keys(rating)) rating[id] = 1500 + 0.75 * (rating[id] - 1500);
      }
      const a = g.a.managerId, b = g.b.managerId;
      rating[a] ??= 1500; rating[b] ??= 1500;
      const ea = 1 / (1 + 10 ** ((rating[b] - rating[a]) / 400));
      const sa = g.a.score > g.b.score ? 1 : g.a.score < g.b.score ? 0 : 0.5;
      rating[a] += K * (sa - ea); rating[b] += K * ((1 - sa) - (1 - ea));
      for (const id of [a, b]) (hist[id] ||= []).push({ year: g.year, week: g.week, elo: rating[id], gameId: g.id });
    }
    const list = Object.entries(rating).map(([id, r]) => {
      const hs = hist[id];
      return { id, elo: r, peak: Math.max(...hs.map((x) => x.elo)), low: Math.min(...hs.map((x) => x.elo)), hist: hs };
    }).sort((a, b) => b.elo - a.elo);
    return { list, byId: Object.fromEntries(list.map((x) => [x.id, x])) };
  });
}

// ---------- scores against the league that week ----------
// 100 = exactly the league average that week; 130 = 30% above it. Makes high and low
// scoring seasons comparable.
export function scoreIndex(h) {
  return cached(h, "index", () => {
    const avg = {};
    for (const r of h.rows) if (r.type === "regular") (avg[`${r.year}-${r.week}`] ||= []).push(r.score);
    const wk = Object.fromEntries(Object.entries(avg).map(([k, v]) => [k, mean(v)]));
    const games = h.rows.filter((r) => r.type === "regular" && wk[`${r.year}-${r.week}`] > 0)
      .map((r) => ({ r, avg: wk[`${r.year}-${r.week}`], index: (100 * r.score) / wk[`${r.year}-${r.week}`] }));
    const seasons = {};
    for (const x of games) (seasons[x.r.teamKey] ||= []).push(x.index);
    const seasonList = Object.entries(seasons).filter(([, v]) => v.length >= 4).map(([teamKey, v]) => ({ teamKey, year: h.teamIndex[teamKey].season.year, index: mean(v), games: v.length }));
    return {
      best: [...games].sort((a, b) => b.index - a.index).slice(0, 10),
      worst: [...games].sort((a, b) => a.index - b.index).slice(0, 10),
      seasons: seasonList.sort((a, b) => b.index - a.index),
    };
  });
}

// ---------- does being active pay off? ----------
export function activity(h) {
  const pts = h.seasons.flatMap((s) => s.teams.filter((t) => t.stats.games >= 4).map((t) => ({
    teamKey: t.teamKey, year: s.year, managerId: h.teamIndex[t.teamKey].managerId,
    moves: t.stats.adds + t.stats.trades, pct: t.stats.pct, live: s.status !== "complete",
  })));
  const r = pearson(pts.map((p) => p.moves), pts.map((p) => p.pct));
  const busy = pts.filter((p) => p.moves >= median(pts.map((x) => x.moves)));
  const quiet = pts.filter((p) => p.moves < median(pts.map((x) => x.moves)));
  return { pts, r, busyPct: mean(busy.map((p) => p.pct)), quietPct: mean(quiet.map((p) => p.pct)), split: median(pts.map((x) => x.moves)) };
}
function median(a) { const s = [...a].sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; }
function pearson(x, y) {
  const mx = mean(x), my = mean(y);
  let a = 0, b = 0, c = 0;
  for (let i = 0; i < x.length; i++) { a += (x[i] - mx) * (y[i] - my); b += (x[i] - mx) ** 2; c += (y[i] - my) ** 2; }
  return b && c ? a / Math.sqrt(b * c) : 0;
}

// ---------- manager profile ----------
// Five traits, each as a percentile among managers with enough games (100 = best in the league).
export const PROFILE = [
  { key: "draft", label: "Drafting", help: "Draft value per season: points from drafted players as starters, against what picks in the same spots scored." },
  { key: "lineups", label: "Lineups", help: "Lineup efficiency: share of the best possible lineup's points actually started." },
  { key: "trading", label: "Trading", help: "Net starter points gained per trade, after the trade." },
  { key: "luck", label: "Luck", help: "Wins above what the scores deserved, per season." },
  { key: "consistency", label: "Consistency", help: "How steady weekly scores are relative to their average (lower spread is better)." },
];
export function profiles(h, eligible) {
  return cached(h, "profiles", () => {
    const tr = Object.fromEntries(tradingRecords(h).list.map((x) => [x.id, x]));
    const draftVal = {};
    for (const s of h.seasons) {
      const d = draftReport(h, s.year);
      if (!d) continue;
      for (const t of d.teams) (draftVal[h.teamIndex[t.teamKey].managerId] ||= []).push(t.value);
    }
    const raw = Object.values(h.managers).filter(eligible).map((m) => ({
      id: m.id,
      draft: draftVal[m.id]?.length ? mean(draftVal[m.id]) : null,
      lineups: m.stats.eff,
      trading: tr[m.id]?.trades ? tr[m.id].net / tr[m.id].trades : null,
      luck: m.stats.seasons ? m.stats.luck / m.stats.seasons : null,
      consistency: m.stats.sd && m.stats.ppg ? -m.stats.sd / m.stats.ppg : null,
    }));
    const out = {};
    for (const x of raw) out[x.id] = { raw: x };
    for (const { key } of PROFILE) {
      const vals = raw.filter((x) => x[key] != null).sort((a, b) => a[key] - b[key]);
      vals.forEach((x, i) => { out[x.id][key] = vals.length > 1 ? Math.round((100 * i) / (vals.length - 1)) : 50; });
    }
    return out;
  });
}

export { headToHead, CLOSE_MARGIN };
