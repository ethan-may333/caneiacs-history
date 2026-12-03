// One definition per stat: label, plain-language explanation, how to show it,
// and which direction is better. Every table, leaderboard and glossary reads
// from this list so the wording and math never drift apart.
import { CLOSE_MARGIN, BLOWOUT_MARGIN } from "./stats.js";

// ---------- number formatting (locale-aware, tabular) ----------
const nf = (d) => new Intl.NumberFormat(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
const N0 = nf(0), N1 = nf(1), N2 = nf(2);
export const f0 = (x) => (x == null ? "–" : N0.format(x));
export const f1 = (x) => (x == null ? "–" : N1.format(x));
export const f2 = (x) => (x == null ? "–" : N2.format(x));
export const signed = (x, f = f1) => (x == null ? "–" : x > 0.05 ? `+${f(x)}` : x < -0.05 ? `−${f(-x)}` : f(0));
export const pct = (x) => (x == null ? "–" : x.toFixed(3).replace(/^0/, ""));
export const share = (x) => (x == null ? "–" : `${Math.round(x * 100)}%`);
export const rec = (w, l, t = 0) => `${w}–${l}${t ? `–${t}` : ""}`;
export const ord = (n) => {
  if (n == null) return "–";
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

// ---------- stat groups ----------
export const GROUPS = [
  { key: "results", label: "Results", icon: "trophy", sort: "pct",
    intro: "Wins, titles and how far each manager went. Records are regular season; playoff numbers count title bracket games only." },
  { key: "scoring", label: "Scoring", icon: "chart-bar", sort: "ppg",
    intro: "How many points each team puts up, how high and low it goes, and how often it leads the league in a week." },
  { key: "luck", label: "Luck", icon: "clover", sort: "luck",
    intro: "Your record depends on who you happen to play. These stats compare actual wins with what your scores deserved." },
  { key: "lineups", label: "Lineups", icon: "list-check", sort: "eff",
    intro: "How well each manager set their lineup, and where their starting points came from." },
  { key: "roster", label: "Roster moves", icon: "transfer", sort: "draftShare",
    intro: "Pickups, trades and how much of each team was built through the draft." },
];

const M = (key, group, label, help, opts) => ({ key, group, label, help, better: "high", ...opts });
const v = (k) => (s) => s[k];

export const METRICS = [
  // Results
  M("seasons", "results", "Seasons", "Seasons played in the league.", { show: (s) => f0(s.seasons), value: v("seasons"), leader: false }),
  M("pct", "results", "Record", "Regular season wins, losses and ties. Sorted by win percentage.", { show: (s) => rec(s.w, s.l, s.t), value: v("pct") }),
  M("winpct", "results", "Win %", "Share of regular season games won. A tie counts as half a win.", { show: (s) => pct(s.pct), value: v("pct"), table: false }),
  M("titles", "results", "Titles", "Championships won.", { show: (s) => f0(s.titles), value: v("titles") }),
  M("finals", "results", "Finals", "Times reaching the championship game, won or lost.", { show: (s) => f0(s.finals), value: v("finals") }),
  M("playoffs", "results", "Playoff trips", "Seasons with at least one title bracket game.", { show: (s) => f0(s.playoffs), value: v("playoffs") }),
  M("pw", "results", "Playoff record", "Wins and losses in title bracket games.", { show: (s) => rec(s.pw, s.pl, s.pt), value: (s) => s.pw - s.pl }),
  M("bestFinish", "results", "Best finish", "Highest final placing in a completed season.", { show: (s) => ord(s.bestFinish), value: v("bestFinish"), better: "low" }),
  M("avgFinish", "results", "Average finish", "Average final placing across completed seasons.", { show: (s) => f1(s.avgFinish), value: v("avgFinish"), better: "low" }),
  M("winStreak", "results", "Win streak", "Longest run of straight wins, regular season and playoffs, across seasons.", { show: (s) => f0(s.winStreak?.n), value: (s) => s.winStreak?.n ?? 0 }),
  M("lossStreak", "results", "Losing streak", "Longest run of straight losses.", { show: (s) => f0(s.lossStreak?.n), value: (s) => s.lossStreak?.n ?? 0, better: "low" }),

  // Scoring
  M("ppg", "scoring", "Points per game", "Average regular season score.", { show: (s) => f2(s.ppg), value: v("ppg") }),
  M("pf", "scoring", "Points for", "Total regular season points scored.", { show: (s) => f2(s.pf), value: v("pf") }),
  M("diffpg", "scoring", "Margin per game", "Average points scored minus points allowed.", { show: (s) => signed(s.diffpg, f2), value: v("diffpg") }),
  M("high", "scoring", "Best week", "Highest regular season score.", { show: (s) => f2(s.high), value: v("high") }),
  M("low", "scoring", "Worst week", "Lowest regular season score.", { show: (s) => f2(s.low), value: v("low") }),
  M("topWeeks", "scoring", "Weekly top scores", "Weeks with the highest score in the league.", { show: (s) => f0(s.topWeeks), value: v("topWeeks") }),
  M("lowWeeks", "scoring", "Weekly low scores", "Weeks with the lowest score in the league.", { show: (s) => f0(s.lowWeeks), value: v("lowWeeks"), better: "low" }),
  M("avgRank", "scoring", "Average weekly rank", "Where your score ranked among all teams each week, on average. 1 is best.", { show: (s) => f1(s.avgRank), value: v("avgRank"), better: "low" }),
  M("sd", "scoring", "Swing", "Standard deviation of weekly scores: how far a typical week lands from your average. Lower is steadier.", { show: (s) => f1(s.sd), value: v("sd"), better: "low" }),
  M("power", "scoring", "Power rating", "Oberon Mt. formula: (points per game × 6 + (best week + worst week) × 2 + win % × 400) ÷ 10. Rewards scoring, range and winning together.", { show: (s) => f1(s.power), value: v("power") }),
  M("poPPG", "scoring", "Playoff points per game", "Average score in title bracket games.", { show: (s) => f2(s.poPPG), value: v("poPPG") }),
  M("clutch", "scoring", "Clutch", "Playoff points per game minus regular season points per game. Positive means you score more when it matters.", { show: (s) => signed(s.clutch), value: v("clutch") }),

  // Luck
  M("apPct", "luck", "All play %", "Your win percentage if you played every team every week. It measures scoring strength without schedule luck.", { show: (s) => pct(s.apPct), value: v("apPct") }),
  M("ap", "luck", "All play record", "Your record against every other team, every regular season week.", { show: (s) => rec(s.apW, s.apL, s.apT), value: v("apPct"), leader: false }),
  M("xw", "luck", "Expected wins", "Wins your scores deserved: each week counts as the share of teams you outscored.", { show: (s) => f1(s.xw), value: v("xw") }),
  M("luck", "luck", "Luck", "Actual wins minus expected wins. Positive means your schedule helped you.", { show: (s) => signed(s.luck), value: v("luck") }),
  M("luckyW", "luck", "Lucky wins", "Wins while scoring below that week's league median.", { show: (s) => f0(s.luckyW), value: v("luckyW") }),
  M("unluckyL", "luck", "Unlucky losses", "Losses while scoring above that week's league median.", { show: (s) => f0(s.unluckyL), value: v("unluckyL") }),
  M("papg", "luck", "Points against per game", "Average score of your opponents. High means opponents saved their best for you.", { show: (s) => f2(s.papg), value: v("papg") }),
  M("close", "luck", "Close games", `Record in games decided by under ${CLOSE_MARGIN} points.`, { show: (s) => rec(s.closeW, s.closeL), value: (s) => s.closePct ?? -1 }),
  M("blow", "luck", "Blowouts", `Record in games decided by ${BLOWOUT_MARGIN} or more points.`, { show: (s) => rec(s.blowW, s.blowL), value: (s) => s.blowW - s.blowL }),

  // Lineups
  M("eff", "lineups", "Lineup efficiency", "Starting points as a share of what the best same position lineup would have scored.", { show: (s) => share(s.eff), value: v("eff") }),
  M("missedPg", "lineups", "Bench points per game", "Points lost per game by starting the wrong player at a position.", { show: (s) => f1(s.missedPg), value: v("missedPg"), better: "low" }),
  M("perfect", "lineups", "Perfect lineups", "Games where no benched player outscored a starter at his position.", { show: (s) => `${f0(s.perfect)} (${share(s.perfectPct)})`, value: v("perfectPct") }),
  ...["QB", "RB", "WR", "TE"].map((P) =>
    M(`pos${P}`, "lineups", `${P} share`, `Share of starting points from ${({ QB: "quarterbacks", RB: "running backs", WR: "wide receivers", TE: "tight ends" })[P]}.`,
      { show: (s) => share(s.pos[P]), value: (s) => s.pos[P], leader: false })),

  // Roster moves
  M("draftShare", "roster", "From the draft", "Share of starting points scored by players you drafted.", { show: (s) => share(s.draftShare), value: v("draftShare") }),
  M("pickupShare", "roster", "From pickups and trades", "Share of starting points scored by players you added after the draft.", { show: (s) => share(s.pickupShare), value: v("pickupShare") }),
  M("adds", "roster", "Pickups", "Players added from waivers or free agency.", { show: (s) => f0(s.adds), value: v("adds") }),
  M("drops", "roster", "Drops", "Players released.", { show: (s) => f0(s.drops), value: v("drops"), leader: false }),
  M("trades", "roster", "Trades", "Trades completed.", { show: (s) => f0(s.trades), value: v("trades") }),
  M("movesPerSeason", "roster", "Moves per season", "Pickups plus trades, per season played.", { show: (s) => f1(s.movesPerSeason), value: v("movesPerSeason") }),
];

export const metric = (key) => METRICS.find((m) => m.key === key);
export const inGroup = (g) => METRICS.filter((m) => m.group === g);

// Rank one stats object among many for a metric (1 = best). Ties share a rank.
export function rankOf(m, s, all) {
  const val = m.value(s);
  if (val == null) return null;
  const vals = all.map((x) => m.value(x)).filter((x) => x != null);
  const better = vals.filter((x) => (m.better === "low" ? x < val : x > val)).length;
  return { rank: better + 1, of: vals.length };
}

// Fun labels from where a manager ranks. Each comes with the reason, in words.
export const TRAITS = [
  { key: "luck", icon: "clover", label: "Charmed", when: "top", why: "Most wins above what their scores deserved." },
  { key: "luck", icon: "cloud-rain", label: "Snakebit", when: "bottom", why: "Fewest wins compared with what their scores deserved." },
  { key: "sd", icon: "wave-sine", label: "Boom or bust", when: "bottom", why: "Biggest week to week swings in score." },
  { key: "sd", icon: "anchor", label: "Steady", when: "top", why: "Most consistent weekly scores." },
  { key: "eff", icon: "target-arrow", label: "Lineup sharp", when: "top", why: "Best lineup efficiency in the league." },
  { key: "missedPg", icon: "armchair", label: "Bench warmer", when: "bottom", why: "Leaves the most points on the bench." },
  { key: "pickupShare", icon: "radar", label: "Waiver hawk", when: "top", why: "Biggest share of points from pickups and trades." },
  { key: "draftShare", icon: "clipboard-list", label: "Draft and hold", when: "top", why: "Biggest share of points from draft picks." },
  { key: "clutch", icon: "bolt", label: "Clutch", when: "top", why: "Biggest scoring jump in the playoffs." },
  { key: "topWeeks", icon: "crown", label: "Weekly king", when: "top", why: "Most weeks as the league's top scorer." },
  { key: "papg", icon: "target", label: "Marked man", when: "top", why: "Opponents score the most against them." },
];
