import { buildHistory, headToHead, records, rivalries, margin, POSITIONS } from "./stats.js";
import { GROUPS, METRICS, TRAITS, metric, inGroup, rankOf, f0, f1, f2, signed, pct, share, rec, ord } from "./metrics.js";
import * as I from "./insights.js";
import { sparkline, lineChart, scatter, heatStep } from "./charts.js";

const app = document.getElementById("main");
const MIN_GAMES = 10; // regular season games needed to lead a rate stat
let H = null;
let DATA = null; // the last /api/league payload

// ---------- helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const icon = (name, cls = "") => `<i class="ti ti-${name} ${cls}" aria-hidden="true"></i>`;
const plural = (n, w, p = `${w}s`) => `${f0(n)} ${n === 1 ? w : p}`;
const nm = (s) => `<span translate="no">${esc(s)}</span>`;
const mgr = (id) => H.managers[id];
const teamMgr = (teamKey) => H.teamIndex[teamKey]?.managerId;
const teamName = (teamKey) => H.teamIndex[teamKey]?.team.teamName;
const mlink = (id, cls = "") => `<a class="${cls}" href="#/manager/${encodeURIComponent(id)}" translate="no">${esc(mgr(id).name)}</a>`;
const eligible = (m) => m.stats.games >= MIN_GAMES;
const allStats = () => Object.values(H.managers).filter(eligible).map((m) => m.stats);

const platformBadge = (p) => `<span class="badge badge-outline text-secondary fw-medium">${p === "espn" ? "ESPN" : "Sleeper"}</span>`;
const posBadge = (p) => `<span class="badge pos pos-${esc(p)}">${esc(p)}</span>`;
const initials = (name) => esc(name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase());
const avatar = (m, size = "") => m.avatar
  ? `<img class="avatar ${size} rounded-circle" src="${esc(m.avatar)}" alt="" width="40" height="40" loading="lazy">`
  : `<span class="avatar ${size} rounded-circle" aria-hidden="true">${initials(m.name)}</span>`;
const who = (id, size = "avatar-sm") => `<span class="d-inline-flex align-items-center gap-2">${avatar(mgr(id), size)}${mlink(id, "text-reset fw-medium")}</span>`;
const rankTeam = (n, teamKey) => `<div class="d-flex gap-2 align-items-start"><span class="num text-secondary rank-n">${n}</span><div class="min-w-0">${teamCell(teamKey)}</div></div>`;
const teamCell = (teamKey) => `<div class="fw-medium team-name" translate="no">${esc(teamName(teamKey))}</div><div class="small text-secondary">${mlink(teamMgr(teamKey), "text-secondary")}</div>`;
const notStarted = (g) => !g.final && g.a.score === 0 && g.b.score === 0;
const statusBadge = (g) => (g.final ? "" : notStarted(g) ? `<span class="badge bg-secondary-lt ms-1">Not started</span>` : `<span class="badge bg-red-lt ms-1">${icon("broadcast", "me-1")}Live</span>`)
  + (g.type === "playoff" ? `<span class="badge bg-yellow-lt ms-1">Playoffs</span>` : g.type === "consolation" ? `<span class="badge bg-secondary-lt ms-1">Consolation</span>` : "");

function header(title, { pretitle = "", lead = "", actions = "" } = {}) {
  return `<div class="page-header"><div class="container-xl"><div class="row g-3 align-items-end">
    <div class="col">${pretitle ? `<div class="page-pretitle">${pretitle}</div>` : ""}<h1 class="page-title">${title}</h1>
      ${lead ? `<p class="page-lead text-secondary mb-0">${lead}</p>` : ""}</div>
    ${actions ? `<div class="col-12 col-md-auto">${actions}</div>` : ""}
  </div></div></div>`;
}
const body = (html) => `<div class="page-body"><div class="container-xl">${html}</div></div>`;
const section = (title, html, sub = "") => `<section class="mb-5"><div class="section-head"><h2 class="section-title">${title}</h2>${sub ? `<p class="text-secondary mb-0">${sub}</p>` : ""}</div>${html}</section>`;

// cols: [{label, num, sort (metric key), help}]
function table(cols, rows, { title = "", sub = "", sortState = null, sticky = false, cls = "" } = {}) {
  const th = cols.map((c) => {
    const align = `${c.num ? "text-end" : ""} ${c.w1 ? "w-1" : ""}`;
    if (!c.sort || !sortState) return `<th class="${align}" ${c.help ? `title="${esc(c.help)}"` : ""}>${c.label}</th>`;
    const active = sortState.key === c.sort;
    const dir = active ? (sortState.dir === "asc" ? "desc" : "asc") : (metric(c.sort)?.better === "low" ? "asc" : "desc");
    const aria = active ? ` aria-sort="${sortState.dir === "asc" ? "ascending" : "descending"}"` : "";
    return `<th class="${align}"${aria}><a class="sort-link ${active ? "active" : ""}" href="${sortState.href(c.sort, dir)}" title="${esc(c.help || "")}">${c.label}${active ? icon(sortState.dir === "asc" ? "chevron-up" : "chevron-down", "ms-1") : ""}</a></th>`;
  }).join("");
  const tr = rows.map((r) => {
    if (r.span != null) return `<tr class="${r.cls || ""}"><td colspan="${cols.length}">${r.span}</td></tr>`;
    const cells = r.cells || r;
    return `<tr class="${r.cls || ""}">${cells.map((c, i) => `<td class="${cols[i]?.num ? "text-end num" : ""}">${c}</td>`).join("")}</tr>`;
  }).join("");
  return `<div class="card ${cls}">
    ${title ? `<div class="card-header"><div><h3 class="card-title">${title}</h3>${sub ? `<p class="card-subtitle">${sub}</p>` : ""}</div></div>` : ""}
    <div class="table-responsive"><table class="table table-vcenter card-table ${sticky ? "sticky-first" : ""}">
      <thead><tr>${th}</tr></thead><tbody>${tr || `<tr><td colspan="${cols.length}" class="text-secondary">Nothing here yet.</td></tr>`}</tbody></table></div></div>`;
}

function gameItem(g, focusId) {
  const win = g.a.score > g.b.score ? "a" : g.b.score > g.a.score ? "b" : null;
  const side = (s, k) => `<div class="game-side ${win === k ? "is-win" : ""}">
      <span class="text-truncate ${focusId && s.managerId === focusId ? "fw-bold" : ""}" translate="no">${esc(s.teamName)}</span>
      <span class="num score">${f2(s.score)}</span></div>`;
  return `<a href="#/game/${g.id}" class="list-group-item list-group-item-action">
    <div class="small text-secondary mb-1">${g.year} · Week ${g.week}${statusBadge(g)}</div>
    ${side(g.a, "a")}${side(g.b, "b")}</a>`;
}
const gameList = (games, focusId) => `<div class="list-group list-group-flush">${games.map((g) => gameItem(g, focusId)).join("")}</div>`;

const empty = (ic, title, sub = "", action = "") => `<div class="card"><div class="card-body"><div class="empty">
  <div class="empty-icon">${icon(ic, "fs-1")}</div><p class="empty-title">${title}</p>${sub ? `<p class="empty-subtitle text-secondary">${sub}</p>` : ""}
  ${action ? `<div class="empty-action">${action}</div>` : ""}</div></div></div>`;

function tabs(items, active) {
  return `<nav class="mb-4 tabs-scroll" aria-label="Sections"><ul class="nav nav-segmented-wrap">${items.map(([key, label, ic, href]) =>
    `<li><a class="seg-link ${key === active ? "active" : ""}" ${key === active ? `aria-current="page"` : ""} href="${href}">${icon(ic)}<span>${label}</span></a></li>`).join("")}</ul></nav>`;
}

// A smaller switch between views inside one tab. items: [[key, label, href]].
function viewSwitch(items, active, label = "View") {
  return `<nav class="view-switch" aria-label="${esc(label)}">${items.map(([k, l, href]) =>
    `<a href="${href}" class="${k === active ? "active" : ""}" ${k === active ? `aria-current="true"` : ""}>${l}</a>`).join("")}</nav>`;
}
// Keep other query params when switching one.
const withQ = (base, q, changes) => {
  const n = new URLSearchParams(q);
  for (const [k, v] of Object.entries(changes)) { if (v == null || v === "") n.delete(k); else n.set(k, v); }
  const qs = n.toString();
  return `${base}${qs ? `?${qs}` : ""}`;
};
const tipAttr = (s) => esc(s);

// Playoff odds after each final week of a season, as a sparkline (from the stored history).
function oddsTrend(year, teamKey, field = "odds") {
  const hist = DATA.raceHistory?.[year];
  if (!hist) return `<span class="text-secondary">–</span>`;
  const weeks = Object.keys(hist).map(Number).sort((a, b) => a - b);
  const vals = weeks.map((w) => hist[w][teamKey]?.[field] ?? null);
  if (vals.filter((v) => v != null).length < 2) return `<span class="text-secondary">–</span>`;
  const detail = weeks.map((w, i) => `Wk ${w}: ${pctText(vals[i] ?? 0)}`);
  const lines = detail.length > 8 ? [...detail.slice(0, 3), "…", ...detail.slice(-4)] : detail;
  const word = field === "title" ? "Title odds" : "Playoff odds";
  return sparkline(vals, { label: tipAttr(`${word} by week for ${teamName(teamKey)}: ${detail.join(", ")}`),
    tip: tipAttr(`${pctText(vals.at(-1) ?? 0)} after week ${weeks.at(-1)}|${word}, ${teamName(teamKey)}\n${lines.join("\n")}`) });
}

// ---------- charts ----------
// Stacked bar of where starting points came from, by position.
function positionBar(stats) {
  const parts = POSITIONS.map((P, i) => ({ P, v: stats.pos[P] || 0, slot: i + 1 })).filter((x) => x.v > 0.0005);
  if (!parts.length) return `<p class="text-secondary mb-0">No lineup data yet.</p>`;
  return `<div class="stackbar" role="img" aria-label="${esc(parts.map((x) => `${x.P} ${share(x.v)}`).join(", "))}">
      ${parts.map((x) => `<span class="seg s${x.slot}" data-w="${(x.v * 100).toFixed(2)}" tabindex="0" data-tip="${esc(`${share(x.v)}|${x.P} share of starting points`)}"></span>`).join("")}
    </div>
    <ul class="legend">${parts.map((x) => `<li><span class="key s${x.slot}"></span>${x.P} <span class="num text-secondary">${share(x.v)}</span></li>`).join("")}</ul>`;
}

// Each team season: all play % (deserved) against actual win %. Above the line = lucky.
function luckScatter(items) {
  const W = 640, Hh = 400, m = { l: 48, r: 16, t: 16, b: 44 };
  const vals = items.flatMap((x) => [x.s.apPct, x.s.pct]);
  const lo = Math.max(0, Math.floor(Math.min(...vals) * 10) / 10), hi = Math.min(1, Math.ceil(Math.max(...vals) * 10) / 10);
  const X = (v) => m.l + ((v - lo) / (hi - lo)) * (W - m.l - m.r);
  const Y = (v) => Hh - m.b - ((v - lo) / (hi - lo)) * (Hh - m.t - m.b);
  const ticks = [];
  for (let t = lo; t <= hi + 1e-9; t += 0.1) ticks.push(Math.round(t * 10) / 10);
  const grid = ticks.map((t) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(t)}" y2="${Y(t)}"/><line class="grid" x1="${X(t)}" x2="${X(t)}" y1="${m.t}" y2="${Hh - m.b}"/>
    <text class="tick" x="${m.l - 8}" y="${Y(t) + 4}" text-anchor="end">${pct(t)}</text><text class="tick" x="${X(t)}" y="${Hh - m.b + 18}" text-anchor="middle">${pct(t)}</text>`).join("");
  const sorted = [...items].sort((a, b) => b.s.luck - a.s.luck);
  const labelled = new Set([sorted[0], sorted[1], sorted.at(-1), sorted.at(-2)]);
  const dots = items.map((x) => {
    const cx = X(x.s.apPct), cy = Y(x.s.pct);
    const tip = `${signed(x.s.luck)} wins of luck|${mgr(x.m).name} · ${x.year}${x.live ? " (in progress)" : ""}\nRecord ${rec(x.s.w, x.s.l, x.s.t)} · all play ${pct(x.s.apPct)}`;
    return `<g class="pt" tabindex="0" role="img" aria-label="${esc(tip.replace(/[|\n]/g, ". "))}" data-tip="${esc(tip)}">
      <circle class="hit" cx="${cx}" cy="${cy}" r="12"/><circle class="dot ${x.live ? "live" : ""}" cx="${cx}" cy="${cy}" r="5"/></g>
      ${labelled.has(x) ? `<text class="dlabel" x="${cx + 9}" y="${cy + 4}">${esc(mgr(x.m).name)} ’${String(x.year).slice(2)}</text>` : ""}`;
  }).join("");
  return `<figure class="viz mb-0">
    <div class="viz-scroll"><svg viewBox="0 0 ${W} ${Hh}" class="w-100 h-auto" role="group" aria-label="Win percentage against all play percentage for each team season">
      ${grid}
      <line class="fair" x1="${X(lo)}" y1="${Y(lo)}" x2="${X(hi)}" y2="${Y(hi)}"/>
      <text class="region" x="${m.l + 10}" y="${m.t + 18}">Lucky: won more than they scored</text>
      <text class="region" x="${W - m.r - 10}" y="${Hh - m.b - 10}" text-anchor="end">Unlucky: scored more than they won</text>
      <text class="axis" x="${(m.l + W - m.r) / 2}" y="${Hh - 6}" text-anchor="middle">All play win % (what the scores deserved)</text>
      <text class="axis" transform="translate(13 ${(m.t + Hh - m.b) / 2}) rotate(-90)" text-anchor="middle">Actual win %</text>
      ${dots}
    </svg></div>
    <figcaption class="small text-secondary mt-2">Each dot is one team season. On the diagonal line, a team won exactly as often as its scores deserved. Hollow dots are seasons still in progress. The same numbers are in the table below.</figcaption>
  </figure>`;
}

// ---------- pages ----------
// ---------- shotgun of the week ----------
// Lowest scorer of each final regular season week shotguns a beer; the top scorer gets the crown.
const names = (list) => list.map((x) => `<span translate="no">${esc(x.teamName)}</span>`).join(" and ");
const people = (list) => list.map((x) => `<span translate="no">${esc(mgr(x.managerId).name)}</span>`).join(" and ");
const sidesCell = (list) => list.map((x) => `<div class="fw-medium" translate="no">${esc(x.teamName)}</div><div class="small text-secondary">${mlink(x.managerId, "text-secondary")}</div>`).join("");

// While a week is being played: who's lowest among teams that have points on the board.
function onTheHook(s) {
  if (!s || DATA.mode !== "live") return null;
  const week = s.currentWeek;
  const sides = s.remaining.filter((g) => g.week === week && g.started)
    .flatMap((g) => [{ k: g.a, pts: g.aPts }, { k: g.b, pts: g.bPts }]).filter((x) => x.pts > 0);
  if (sides.length < 2) return null;
  const low = Math.min(...sides.map((x) => x.pts));
  return { week, low, teams: sides.filter((x) => x.pts === low).map((x) => ({ teamKey: x.k, managerId: teamMgr(x.k), teamName: teamName(x.k), score: x.pts })) };
}

function weekAwards(w, { live = null, link = true } = {}) {
  const lo = w.low, hi = w.high;
  const card = (cls, ic, title, list, foot) => `<div class="col-sm-6"><div class="card h-100 ${cls}"><div class="card-body">
    <div class="d-flex align-items-center justify-content-between mb-3"><span class="eyebrow">${icon(ic)} ${title}</span><span class="text-secondary small">${w.year} · Week ${w.week}</span></div>
    <div class="d-flex align-items-center gap-3">${avatar(mgr(list[0].managerId), "avatar-md")}<div class="min-w-0">
      <div class="h3 mb-0" translate="no">${names(list)}</div><div class="text-secondary">${people(list)}</div></div>
      <div class="ms-auto text-end"><div class="h2 mb-0 num">${f2(list[0].score)}</div><div class="small text-secondary">points</div></div></div>
    ${foot}</div></div></div>`;
  const hook = live ? `<div class="hook mt-3 small">${icon("broadcast", "me-1")}Week ${live.week} so far: ${names(live.teams)} (${people(live.teams)}) is lowest with <span class="num fw-medium">${f2(live.low)}</span>. Games still in progress.</div>` : "";
  return `<div class="row row-cards">
    ${card("card-shotgun", "beer", "Shotgun of the week", lo, `<p class="text-secondary small mt-3 mb-0">${lo.length > 1 ? "Tied for the lowest score in the league. Both shotgun a beer." : "Lowest score in the league. Time to shotgun a beer."}</p>${hook}`)}
    ${card("", "crown", "Top score of the week", hi, `<p class="text-secondary small mt-3 mb-0">Highest score in the league${hi.length > 1 ? " (tied)" : ""}.</p>`)}
  </div>${link ? `<div class="mt-3"><a href="#/season/${w.year}/weeks?w=${w.week}" class="fw-medium">Full week ${w.week} recap ${icon("arrow-right")}</a></div>` : ""}`;
}

function shotgunTable(list) {
  return table([{ label: "Week", num: 1, w1: 1 }, { label: `${icon("beer", "me-1")}Shotgun of the week` }, { label: "Points", num: 1 }, { label: `${icon("crown", "me-1")}Top score` }, { label: "Points", num: 1 }],
    [...list].reverse().map((w) => [w.week, sidesCell(w.low), `<span class="fw-medium">${f2(w.low[0].score)}</span>`, sidesCell(w.high), `<span class="fw-medium">${f2(w.high[0].score)}</span>`]),
    { title: "Shotgun of the week", sub: "The lowest scorer each week shotguns a beer. Final regular season weeks; newest first." });
}

// ---------- this week: preview, live win chances, shotgun forecast ----------
function weekNow(s) {
  if (!s) return null;
  const L = DATA.live?.[s.year], R = DATA.race?.[s.year];
  if (L?.games?.length) return { week: L.week, started: L.started, source: L.source, games: L.games, shotgun: L.shotgun };
  if (R?.matchups?.length) return { week: R.nextWeek, started: false, source: "season", shotgun: null,
    games: R.matchups.map((m) => ({ a: m.a, b: m.b, aProj: m.aMu, bProj: m.bMu, aWin: m.aWin, type: "regular" })) };
  return null;
}

function seriesText(aKey, bKey) {
  const a = teamMgr(aKey), b = teamMgr(bKey);
  const h = headToHead(H, a, b);
  if (!h.games.length) return "First meeting";
  if (h.w === h.l) return `All time ${rec(h.w, h.l, h.t)}`;
  const lead = h.w > h.l ? a : b;
  return `${nm(mgr(lead).name)} leads ${rec(Math.max(h.w, h.l), Math.min(h.w, h.l), h.t)}`;
}

function matchupRow(g, started) {
  const live = started && !g.final && (g.aPts || g.bPts);
  const aw = g.aWin, bw = 1 - g.aWin;
  const sideHtml = (k, pts, proj, left, cls) => `<div class="min-w-0 ${cls}">
      <div class="fw-medium text-truncate" translate="no">${esc(teamName(k))}</div>
      <div class="small text-secondary text-truncate" translate="no">${esc(mgr(teamMgr(k)).name)}</div>
      <div class="proj mt-1">${f2(started ? pts : proj)}</div>
      ${g.final ? `<div class="small text-secondary">Final</div>` : started ? `<div class="small text-secondary">Proj ${f1(proj)}${left != null ? ` · ${left} left` : ""}</div>` : ""}</div>`;
  return `<div class="matchup">
    ${sideHtml(g.a, g.aPts, g.aProj, g.aLeft, "")}
    <div class="vs">${live ? `<span class="badge bg-red-lt">${icon("broadcast", "me-1")}Live</span>` : "vs"}</div>
    ${sideHtml(g.b, g.bPts, g.bProj, g.bLeft, "side-b")}
    <div class="bar" role="img" aria-label="${esc(`${teamName(g.a)} ${pctText(aw)} to win, ${teamName(g.b)} ${pctText(bw)}`)}"><span class="a" data-w="${(aw * 100).toFixed(1)}"></span><span class="b" data-w="${(bw * 100).toFixed(1)}"></span></div>
    <div class="meta"><span class="num fw-medium text-body">${pctText(aw)}</span><span class="text-center">${seriesText(g.a, g.b)}</span><span class="num fw-medium text-body">${pctText(bw)}</span></div>
  </div>`;
}

function thisWeekSection(s) {
  const W = weekNow(s);
  if (!W) return "";
  const order = [...W.games].sort((x, y) => (x.type === "regular" ? 0 : 1) - (y.type === "regular" ? 0 : 1) || Math.abs(0.5 - x.aWin) - Math.abs(0.5 - y.aWin));
  let watch = "";
  if (W.shotgun) {
    const list = Object.entries(W.shotgun).sort((a, b) => b[1].low - a[1].low).slice(0, 3);
    const top = Object.entries(W.shotgun).sort((a, b) => b[1].top - a[1].top)[0];
    watch = `<div class="card-body border-top">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2"><span class="eyebrow">${icon("beer")} Shotgun watch</span><span class="small text-secondary">Chance of the lowest score this week</span></div>
      <div class="chips">${list.map(([k, v]) => `<span class="chip"><span translate="no">${esc(teamName(k))}</span><span class="num">${pctText(v.low)}</span></span>`).join("")}</div>
      ${top ? `<div class="small text-secondary mt-2">${icon("crown")} Favorite for the top score: <span translate="no" class="fw-medium text-body">${esc(teamName(top[0]))}</span> (${pctText(top[1].top)})</div>` : ""}</div>`;
  }
  const how = W.source === "projections"
    ? `Projected scores use Sleeper’s player projections${W.started ? " for the players still to play, added to points already scored" : ""}. Win chances update while games are on.`
    : "Expected scores come from each team’s scoring this season.";
  return section(W.started ? `Week ${W.week}, live` : `Week ${W.week} preview`,
    `<div class="card"><div>${order.map((g) => matchupRow(g, W.started)).join("")}</div>${watch}</div>`, how);
}

function pageHome() {
  const done = H.seasons.filter((s) => s.champion);
  const current = H.seasons.find((s) => s.status === "in_season");
  const throughWeek = current ? Math.max(0, ...current.games.filter((g) => g.final).map((g) => g.week)) : 0;
  const all = Object.values(H.managers).sort((a, b) => b.stats.titles - a.stats.titles || b.stats.pct - a.stats.pct || b.stats.pf - a.stats.pf);

  const champ = (s) => {
    const c = H.teamIndex[s.champion], r = H.teamIndex[s.runnerUp];
    const m = mgr(c.managerId);
    return `<div class="col-sm-6 col-lg-4"><a class="card card-link h-100" href="#/season/${s.year}">
      <div class="card-body">
        <div class="d-flex align-items-center justify-content-between mb-3"><span class="eyebrow">${icon("trophy", "text-yellow")} ${s.year} champion</span>${platformBadge(s.platform)}</div>
        <div class="d-flex align-items-center gap-3">${avatar(m, "avatar-lg")}<div class="min-w-0">
          <div class="h3 mb-0 text-truncate" translate="no">${esc(c.team.teamName)}</div>
          <div class="text-secondary" translate="no">${esc(m.name)}</div></div></div>
      </div>
      <dl class="card-stats">
        <div><dt>Record</dt><dd class="num">${rec(c.team.wins, c.team.losses, c.team.ties)}</dd></div>
        <div><dt>Seed</dt><dd class="num">${c.team.seed ?? "–"}</dd></div>
        <div class="min-w-0"><dt>Beat in final</dt><dd class="text-truncate" translate="no">${r ? esc(r.team.teamName) : "–"}</dd></div>
      </dl></a></div>`;
  };
  const cards = [...done].reverse().map(champ);
  if (current) {
    cards.unshift(`<div class="col-sm-6 col-lg-4"><a class="card card-link h-100 card-current" href="#/season/${current.year}/${current.remaining.length ? "race" : "standings"}">
      <div class="card-body d-flex flex-column">
        <div class="d-flex align-items-center justify-content-between mb-3"><span class="eyebrow">${icon("hourglass")} ${current.year} season</span>${platformBadge(current.platform)}</div>
        <div class="h3 mb-1">Title still up for grabs</div>
        <div class="text-secondary">Through week ${throughWeek} of ${current.regularSeasonWeeks}. Top ${current.playoffTeams} make the playoffs.</div>
        <div class="mt-auto pt-3 text-primary fw-medium">See the race ${icon("arrow-right")}</div>
      </div></a></div>`);
  }

  // A few headline leaders; the full list lives on the Stats page.
  const lead = (key) => {
    const m = metric(key);
    const best = Object.values(H.managers).filter(eligible).sort((a, b) => (m.better === "low" ? 1 : -1) * (m.value(a.stats) - m.value(b.stats)))[0];
    return `<div class="col-6 col-lg-3"><a class="card card-link h-100" href="#/stats/${m.group}?sort=${key}"><div class="card-body">
      <div class="text-secondary small mb-2">${m.label}</div>
      <div class="h2 mb-2 num">${m.show(best.stats)}</div>
      <span class="d-inline-flex align-items-center gap-2">${avatar(mgr(best.id), "avatar-xs")}<span class="fw-medium" translate="no">${esc(mgr(best.id).name)}</span></span></div></a></div>`;
  };

  return header(esc(DATA.title), { pretitle: "League history", lead: `${plural(H.seasons.length, "season")} · ${plural(H.finalGames.length, "game")} played · ${plural(Object.keys(H.managers).length, "manager")} since ${H.seasons[0].year}` }) + body(`
    ${thisWeekSection(current)}
    ${H.weekly.length ? (() => { const w = H.weekly.at(-1); return section(`Week ${w.week}: shotgun and top score`, weekAwards(w, { live: onTheHook(current) })); })() : ""}
    ${section("Champions", `<div class="row row-cards">${cards.join("")}</div>`)}
    ${current ? (current.remaining.length
      ? section(`${current.year} playoff race`, raceTable(current) + `<div class="mt-3"><a href="#/season/${current.year}/race" class="fw-medium">See what every team needs ${icon("arrow-right")}</a></div>`,
        `Chances to make the top ${current.playoffTeams}. They move with live scores while games are on.`)
      : section(`${current.year} standings`, standingsTable(current), "All play and luck show who's really been the best team so far.")) : ""}
    ${section("Stat leaders", `<div class="row row-cards">${["pct", "ppg", "luck", "eff"].map(lead).join("")}</div>
      <div class="mt-3"><a href="#/stats" class="fw-medium">See every stat ${icon("arrow-right")}</a></div>`, `Career leaders among managers with at least ${MIN_GAMES} games.`)}
    ${section("All time standings", table(
      [{ label: "Manager" }, { label: "Seasons", num: 1 }, { label: "Record", num: 1 }, { label: "Win %", num: 1 }, { label: "Points per game", num: 1 }, { label: "Playoff record", num: 1 }, { label: "Titles", num: 1 }],
      all.map((m) => {
        const s = m.stats;
        return [`${who(m.id)}${m.confirmed ? "" : ` <span class="badge bg-yellow-lt ms-1" title="Not matched across ESPN and Sleeper yet">Unmatched</span>`}`,
          s.seasons, rec(s.w, s.l, s.t), pct(s.pct), f2(s.ppg), rec(s.pw, s.pl), s.titles ? `${icon("trophy", "text-yellow")} ${s.titles}` : "–"];
      }), { sticky: true }), "Regular season record. Playoff record counts title bracket games only.")}
  `);
}

function standingsTable(s) {
  const complete = s.status === "complete";
  const rows = [...s.teams].sort((a, b) => complete ? a.finalRank - b.finalRank : b.stats.pct - a.stats.pct || b.stats.pf - a.stats.pf);
  const out = [];
  rows.forEach((t, i) => {
    const st = t.stats;
    const place = complete ? (t.finalRank === 1 ? `${icon("trophy", "text-yellow")}<span class="visually-hidden">1st</span>` : ord(t.finalRank)) : i + 1;
    out.push([place, teamCell(t.teamKey), rec(st.w, st.l, st.t), f2(st.pf), pct(st.apPct),
      `<span class="${st.luck > 0.5 ? "text-green" : st.luck < -0.5 ? "text-red" : ""}">${signed(st.luck)}</span>`, oddsTrend(s.year, t.teamKey), ...(complete ? [t.seed ?? "–"] : [])]);
    if (!complete && i + 1 === s.playoffTeams && i + 1 < rows.length) {
      out.push({ cls: "cut-row", span: `<span class="cut-label">Playoff line</span>` });
    }
  });
  const cols = [{ label: complete ? "Finish" : "Rank", w1: 1 }, { label: "Team" }, { label: "Record", num: 1 }, { label: "Points for", num: 1 },
    { label: "All play %", num: 1, help: metric("apPct").help }, { label: "Luck", num: 1, help: metric("luck").help },
    { label: "Playoff odds by week", help: "How each team’s playoff chances moved after every regular season week. Hover or tap for the numbers." }, ...(complete ? [{ label: "Seed", num: 1 }] : [])];
  return table(cols, out.map((r) => (r.cells ? { ...r, cells: r.cells.slice(0, cols.length) } : r)));
}

// ---------- playoff race ----------
// Computed on the server after every sync; see server/race.js.
function getRace(s) {
  return DATA.race?.[s.year] || { N: s.playoffTeams, BYES: 0, sims: 0, teams: [], nextWeek: s.scoredThrough + 1, gamesLeft: 0, weeksLeft: 0 };
}
const oddsText = (r) => r.clinched ? "100%" : r.eliminated ? "0%" : r.odds > 0.995 ? ">99%" : r.odds < 0.005 ? "<1%" : `${Math.round(r.odds * 100)}%`;
const oddsCell = (r) => `<div class="odds"><span class="odds-bar" aria-hidden="true"><span class="odds-fill ${r.clinched ? "is-in" : ""}" data-w="${(r.odds * 100).toFixed(1)}"></span></span><span class="num fw-medium">${oddsText(r)}</span></div>`;
const raceBadge = (r) => r.clinchedBye ? `<span class="badge bg-green-lt">${icon("check", "me-1")}Clinched bye</span>`
  : r.clinched ? `<span class="badge bg-green-lt">${icon("check", "me-1")}Clinched</span>`
  : r.eliminated ? `<span class="badge bg-secondary-lt">${icon("x", "me-1")}Eliminated</span>`
  : `<span class="badge badge-outline text-secondary">In the hunt</span>`;
const byStanding = (s) => [...s.teams].sort((a, b) => b.stats.w + b.stats.t / 2 - (a.stats.w + a.stats.t / 2) || b.stats.pf - a.stats.pf);

function raceTable(s) {
  const R = getRace(s);
  const rows = [];
  byStanding(s).forEach((t, i) => {
    const r = R.teams.find((x) => x.teamKey === t.teamKey);
    rows.push([rankTeam(i + 1, t.teamKey), rec(t.stats.w, t.stats.l, t.stats.t), oddsCell(r), `<span class="fw-medium">${pctText(r.titleOdds ?? 0)}</span>`, oddsTrend(s.year, t.teamKey), raceBadge(r)]);
    if (i + 1 === R.N && i + 1 < s.teams.length) rows.push({ cls: "cut-row", span: `<span class="cut-label">Playoff line</span>` });
  });
  return table([{ label: "Team" }, { label: "Record", num: 1 }, { label: "Playoff odds" },
    { label: "Title", num: 1, help: "Chance to win the championship: the rest of the season and the playoff bracket simulated with each team’s scoring." },
    { label: "By week", help: "Playoff odds after each week. Hover or tap for the numbers." }, { label: "Status" }], rows, { sticky: true });
}

// Full odds table for the Playoff race tab.
function raceOddsTable(s, R) {
  const byKey = Object.fromEntries(R.teams.map((r) => [r.teamKey, r]));
  const withSos = R.teams.filter((r) => r.sos != null).sort((a, b) => b.sos - a.sos);
  const sosRank = Object.fromEntries(withSos.map((r, i) => [r.teamKey, i + 1]));
  const seedRange = (r) => {
    const seeds = r.seedOdds.map((p, i) => [i + 1, p]).filter(([, p]) => p >= 0.005);
    return !seeds.length ? "–" : seeds.length === 1 ? ord(seeds[0][0]) : `${ord(seeds[0][0])}–${ord(seeds.at(-1)[0])}`;
  };
  const rows = [];
  byStanding(s).forEach((t, i) => {
    const r = byKey[t.teamKey];
    rows.push([rankTeam(i + 1, t.teamKey), rec(t.stats.w, t.stats.l, t.stats.t), oddsCell(r),
      R.BYES ? pctText(r.clinchedBye ? 1 : r.byeOdds) : "–", `<span class="fw-medium">${pctText(r.titleOdds ?? 0)}</span>`, pctText(r.finalOdds ?? 0),
      `<span class="text-nowrap">${seedRange(r)}</span>`, oddsTrend(s.year, t.teamKey),
      r.sos != null ? `<span class="text-nowrap">${f1(r.sos)} <span class="small text-secondary">${sosRank[t.teamKey] === 1 ? "hardest" : sosRank[t.teamKey] === withSos.length ? "easiest" : ord(sosRank[t.teamKey])}</span></span>` : "–"]);
    if (i + 1 === R.N && i + 1 < s.teams.length) rows.push({ cls: "cut-row", span: `<span class="cut-label">Playoff line</span>` });
  });
  return table([{ label: "Team" }, { label: "Record", num: 1 }, { label: "Playoffs" }, { label: "Bye", num: 1 },
    { label: "Title", num: 1, help: "Chance to win the championship, simulating the rest of the season and the bracket." },
    { label: "Final", num: 1, help: "Chance to reach the championship game." },
    { label: "Seeds", num: 1, help: "Seeds still possible in the simulations." },
    { label: "By week", help: "Playoff odds after each week this season." },
    { label: "Schedule left", num: 1, help: "Average scoring of the opponents still to play (their season average, steadied toward the league average). 1st = hardest." }],
    rows, { sticky: true, title: "Odds", sub: `From ${f0(R.sims)} simulations of the remaining games and the playoff bracket.` });
}

function scenarioText(list) {
  const part = (l) => (l.own ? l.text : `<span translate="no">${esc(teamName(l.winner))}</span> beats <span translate="no">${esc(teamName(l.loser))}</span>`);
  const s = list.map(part).join(" and ");
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function raceSection(s, q) {
  const R = getRace(s);
  if (!R.gamesLeft) {
    return `<p class="text-secondary text-pretty">The regular season is over, so the playoff field is set.</p>` + standingsTable(s);
  }
  const byKey = Object.fromEntries(R.teams.map((r) => [r.teamKey, r]));
  const order = byStanding(s).map((t) => byKey[t.teamKey]);
  const clinched = order.filter((r) => r.clinched), out = order.filter((r) => r.eliminated), alive = order.filter((r) => !r.clinched && !r.eliminated);
  const rec0 = (k) => { const st = H.teamIndex[k].team.stats; return rec(st.w, st.l, st.t); };
  const seedRange = (r) => {
    const seeds = r.seedOdds.map((p, i) => [i + 1, p]).filter(([, p]) => p >= 0.005);
    return seeds.length ? (seeds.length === 1 ? ord(seeds[0][0]) : `${ord(seeds[0][0])} to ${ord(seeds.at(-1)[0])}`) : "–";
  };
  const likelySeed = (r) => { const [sd, p] = r.seedOdds.map((p, i) => [i + 1, p]).sort((a, b) => b[1] - a[1])[0]; return `${ord(sd)} (${share(p)})`; };
  const liveNow = gamesLive(s);
  const weeksLeft = R.weeksLeft.length;

  const gameLine = (g) => `<li>Week ${g.week} vs <span translate="no" class="fw-medium">${esc(teamName(g.opp))}</span>${g.started && (g.myPts || g.oppPts)
    ? ` <span class="text-secondary num">· live ${f2(g.myPts)} to ${f2(g.oppPts)}</span>` : ""}</li>`;

  const hunt = alive.map((r) => {
    const t = H.teamIndex[r.teamKey].team;
    const path = [];
    if (r.winOut === "in") path.push(`<li>${icon("circle-check", "text-green me-1")}<strong>Controls its own destiny.</strong> Win every remaining game and it’s in, no help needed.</li>`);
    if (r.winOut === "help") {
      path.push(`<li>${icon("alert-circle", "text-yellow me-1")}<strong>Needs help</strong> even if it wins out.</li>`);
      for (const n of r.needs || []) path.push(`<li class="ms-4">Needs <span translate="no" class="fw-medium">${esc(teamName(n.team))}</span> to lose at least ${n.losses} of ${n.of === 1 ? "its last game" : `its ${n.of} other games`}.</li>`);
      for (const l of r.mustHappen || []) path.push(`<li class="ms-4">Must have: ${scenarioText([l])} in week ${l.week}.</li>`);
      if (r.helpWith?.length) {
        path.push(`<li class="mt-2">Gets in if it wins out and any of these happen:</li>`);
        for (const c of r.helpWith.slice(0, 3)) path.push(`<li class="ms-4">${scenarioText(c)} <span class="text-secondary small">(week ${[...new Set(c.map((l) => l.week))].join(" and ")})</span></li>`);
        path.push(`<li class="ms-4 small text-secondary">Assumes points for finish in their current projected order.</li>`);
      }
    }
    if (r.winOut) path.push(`<li>${r.canLoseOne ? `${icon("circle-dot", "text-secondary me-1")}Can still get in with one loss.` : `${icon("circle-x", "text-red me-1")}<strong>Can’t afford a loss.</strong>`}</li>`);
    const lists = [];
    if (r.clinchWith?.length) lists.push(`<div><div class="race-label">Clinches in week ${R.nextWeek} with</div><ul class="race-list">${r.clinchWith.slice(0, 3).map((c) => `<li>${scenarioText(c)}</li>`).join("")}</ul></div>`);
    if (r.elimWith?.length) lists.push(`<div><div class="race-label">Eliminated in week ${R.nextWeek} with</div><ul class="race-list">${r.elimWith.slice(0, 3).map((c) => `<li>${scenarioText(c)}</li>`).join("")}</ul></div>`);
    if (r.rootFor?.length) lists.push(`<div><div class="race-label">Root for in week ${R.nextWeek}</div><ul class="race-list">${r.rootFor.map((x) =>
      `<li><span translate="no" class="fw-medium">${esc(teamName(x.winner))}</span> over <span translate="no">${esc(teamName(x.loser))}</span> <span class="text-secondary num">+${Math.round(x.swing * 100)} pts</span></li>`).join("")}</ul></div>`);
    return `<details class="race-item" data-key="${esc(r.teamKey)}" ${q.get("team") === r.teamKey ? "open" : ""}>
      <summary>
        <span class="race-team"><span class="fw-medium" translate="no">${esc(t.teamName)}</span><span class="small text-secondary">${nm(mgr(teamMgr(r.teamKey)).name)} · ${rec0(r.teamKey)}</span></span>
        ${oddsCell(r)}
        ${icon("chevron-down", "race-chev")}
      </summary>
      <div class="race-body">
        <div class="row g-4">
          <div class="col-md-5">
            <div class="race-label">Remaining games</div><ul class="race-list">${r.schedule.map(gameLine).join("")}</ul>
            ${r.ifWin != null ? `<div class="race-label mt-3">Odds after week ${R.nextWeek}</div>
              <dl class="race-split"><div><dt>With a win</dt><dd class="num">${share(r.ifWin)}</dd></div><div><dt>With a loss</dt><dd class="num">${share(r.ifLoss)}</dd></div></dl>` : ""}
            <div class="race-label mt-3">Most likely seed</div><div>${likelySeed(r)}</div>
          </div>
          <div class="col-md-7">
            ${path.length ? `<div class="race-label">What it needs</div><ul class="race-list race-path">${path.join("")}</ul>` : `<p class="text-secondary small">${esc(r.note || "")}</p>`}
            ${lists.join("")}
          </div>
        </div>
      </div>
    </details>`;
  }).join("");

  const tile = (n, label, ic) => `<div class="col-4"><div class="card race-tile"><div class="card-body"><div class="text-secondary small mb-1">${icon(ic, "me-1")}${label}</div><div class="h2 mb-0 num">${n}</div></div></div></div>`;
  return `
    <p class="text-secondary text-pretty mb-2">Week ${R.nextWeek} of ${s.regularSeasonWeeks}: ${plural(weeksLeft, "week")} and ${plural(R.gamesLeft, "game")} left in the regular season. The top ${R.N} make the playoffs${R.BYES ? `, and the top ${R.BYES} get a first round bye` : ""}. Ties are broken by points for.</p>
    <p class="text-secondary text-pretty small mb-4">Odds come from ${f0(R.sims)} simulated finishes of the remaining games, based on each team’s scoring this season. <strong>Clinched</strong> and <strong>eliminated</strong> are certain: they hold for every possible result, even when the points tiebreaker goes the wrong way.${R.usesLive && !DATA.live?.[s.year]?.started ? ` Week ${R.nextWeek} uses Sleeper’s projections for the lineups that are set.` : R.usesLive ? ` Week ${R.nextWeek} games in progress use the points already scored plus each starter’s projected points still to come, so the odds move as games are played. Clinched and eliminated wait until Sleeper finalizes the week. This page updates by itself.` : liveNow ? ` Week ${R.nextWeek} games are underway; this page updates by itself.` : ""}</p>
    <div class="row row-cards mb-4">${tile(clinched.length, "Clinched", "circle-check")}${tile(alive.length, "In the hunt", "flag")}${tile(out.length, "Eliminated", "circle-x")}</div>
    <div class="mb-5">${raceOddsTable(s, R)}</div>
    ${alive.length ? section("What each team needs", `<p class="text-secondary mb-3">Teams still in the hunt. Select one to see its paths in and out.</p><div class="card race-card">${hunt}</div>`) : ""}
  `;
}

// Keep the open team in the URL so a link opens the same panel.
app.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.key) return;
  const [path, query = ""] = location.hash.split("?");
  const q = new URLSearchParams(query);
  if (d.open) q.set("team", d.dataset.key); else if (q.get("team") === d.dataset.key) q.delete("team");
  const next = `${path}${q.toString() ? `?${q}` : ""}`;
  if (next !== location.hash) history.replaceState(history.state, "", next);
}, true);

// ---------- what if ----------
// Computed on the server after every sync; see server/whatif.js.
const pctText = (p) => p >= 1 ? "100%" : p <= 0 ? "0%" : p > 0.995 ? ">99%" : p < 0.005 ? "<1%" : `${Math.round(p * 100)}%`;
const pctBar = (p) => `<div class="odds"><span class="odds-bar" aria-hidden="true"><span class="odds-fill" data-w="${(p * 100).toFixed(1)}"></span></span><span class="num fw-medium">${pctText(p)}</span></div>`;
const recOf = (r) => rec(r.w, r.l, r.t);
const winsText = (x) => (Number.isInteger(x) ? f0(x) : f1(x));
function moveCell(d) {
  if (!d) return `<span class="text-secondary" aria-hidden="true">–</span><span class="visually-hidden">no change</span>`;
  const up = d > 0;
  return `<span class="${up ? "text-green" : "text-red"} text-nowrap"><span aria-hidden="true">${icon(up ? "arrow-up" : "arrow-down")}${f0(Math.abs(d))}</span><span class="visually-hidden">${up ? "up" : "down"} ${f0(Math.abs(d))}</span></span>`;
}
const placeRange = (a, b) => (a === b ? ord(a) : `${ord(a)} to ${ord(b)}`);

function whatIfSection(s, q, base = `#/season/${s.year}/whatif`) {
  const W = DATA.whatIf?.[s.year];
  if (!W || !W.weeks) return empty("arrows-shuffle", "Nothing to replay yet", "This fills in once the first week of games is final.");
  const live = s.status !== "complete";
  const through = live ? ` through week ${W.throughWeek}` : "";
  const N = W.playoffTeams;
  const cut = (rows, i) => { if (i + 1 === N && i + 1 < s.teams.length) rows.push({ cls: "cut-row", span: `<span class="cut-label">Playoff line</span>` }); };

  // 1. Extra game against the median or the average.
  const vs = q.get("vs") === "average" ? "average" : "median";
  const E = W.extra[vs];
  const keys = Object.keys(E).sort((a, b) => E[a].rank - E[b].rank);
  const href = (v) => `${base}${v === "average" ? "?vs=average" : ""}`;
  const switcher = `<div class="btn-group mb-3" role="group" aria-label="Extra game against">
    <a class="btn ${vs === "median" ? "active" : ""}" href="${href("median")}" ${vs === "median" ? `aria-current="true"` : ""}>League median</a>
    <a class="btn ${vs === "average" ? "active" : ""}" href="${href("average")}" ${vs === "average" ? `aria-current="true"` : ""}>League average</a></div>`;
  const rows1 = [];
  keys.forEach((k, i) => {
    const e = E[k];
    rows1.push([`<span class="text-nowrap">${e.rank} <span class="small">${moveCell(e.actualRank - e.rank)}</span></span>`, teamCell(k), `<span class="fw-medium">${recOf(e.combined)}</span>`, `${recOf(W.actual[k])} <span class="small text-secondary">${ord(e.actualRank)}</span>`, recOf(e.extra), f2(W.pf[k])]);
    cut(rows1, i);
  });
  const moves = keys.map((k) => ({ k, d: E[k].actualRank - E[k].rank }));
  const best = moves.reduce((a, b) => (b.d > a.d ? b : a)), worst = moves.reduce((a, b) => (b.d < a.d ? b : a));
  const inOut = keys.filter((k) => (E[k].rank <= N) !== (E[k].actualRank <= N));
  const summary1 = [
    best.d > 0 ? `<strong translate="no">${esc(teamName(best.k))}</strong> gains the most, up ${plural(best.d, "spot")}.` : "",
    worst.d < 0 ? `<strong translate="no">${esc(teamName(worst.k))}</strong> drops the most, down ${plural(-worst.d, "spot")}.` : "",
    inOut.length ? `The playoff field changes: ${inOut.map((k) => `<span translate="no">${esc(teamName(k))}</span> ${E[k].rank <= N ? "gets in" : "drops out"}`).join(", ")}.` : "The same teams would be in the playoffs.",
  ].filter(Boolean).join(" ");
  const part1 = section(`What if everyone also played the league ${vs}?`,
    switcher + `<p class="text-secondary">${summary1}</p>` +
    table([{ label: "Rank", w1: 1 }, { label: "Team" }, { label: "Combined", num: 1 }, { label: "Actual", num: 1 }, { label: `Vs ${vs}`, num: 1 }, { label: "Points for", num: 1 }], rows1),
    `Each week, every team gets a second result: a win for beating that week’s ${vs === "median" ? "median score (the middle of all scores)" : "average score"}, a loss for falling short.${live ? ` Records through week ${W.throughWeek}.` : ""} Ties broken by points for.`);

  // 2. Random schedules.
  const S = W.schedules;
  const order = Object.keys(S).sort((a, b) => S[b].avgWins - S[a].avgWins || W.pf[b] - W.pf[a]);
  const rows2 = [];
  order.forEach((k, i) => {
    const x = S[k];
    rows2.push([i + 1, teamCell(k), `<span class="fw-medium">${winsText(x.avgWins)}–${winsText(x.avgLosses)}</span>`, recOf(W.actual[k]),
      `<span class="${x.luck > 0.5 ? "text-green" : x.luck < -0.5 ? "text-red" : ""}">${signed(x.luck)}</span>`,
      pctBar(x.playoffs), pctText(x.topSeed), placeRange(x.finish.p10, x.finish.p90)]);
    cut(rows2, i);
  });
  const luckiest = order.reduce((a, b) => (S[b].luck > S[a].luck ? b : a)), unluckiest = order.reduce((a, b) => (S[b].luck < S[a].luck ? b : a));
  const tile = (label, k, val, note) => `<div class="col-sm-6"><div class="card h-100"><div class="card-body">
    <div class="text-secondary small mb-1">${label}</div><div class="fw-medium" translate="no">${esc(teamName(k))}</div>
    <div class="small text-secondary">${mlink(teamMgr(k), "text-secondary")} · ${val} ${note}</div></div></div></div>`;
  const tiles = `<div class="row row-cards mb-3">
    ${tile("Easiest schedule", luckiest, `<span class="num text-green">${signed(S[luckiest].luck)}</span>`, `wins vs an average schedule; did this well or better in ${pctText(S[luckiest].atLeastActual)} of runs`)}
    ${tile("Toughest schedule", unluckiest, `<span class="num text-red">${signed(S[unluckiest].luck)}</span>`, `wins vs an average schedule; did this well or better in ${pctText(S[unluckiest].atLeastActual)} of runs`)}</div>`;
  const part2 = section(`${f0(W.sims)} random schedules`,
    tiles + table([{ label: "Rank", w1: 1 }, { label: "Team" }, { label: "Average record", num: 1 }, { label: "Actual", num: 1 },
      { label: "Schedule luck", num: 1, help: "Actual wins minus average wins across the random schedules. Positive means the real schedule helped." },
      { label: "Made playoffs" }, { label: "Top seed", num: 1 }, { label: "Usual finish", num: 1, help: "The middle 80% of finishes across the random schedules." }], rows2, { sticky: true }) +
    (live ? `<p class="text-secondary small mt-3">${icon("info-circle")} This replays the weeks already played. For each team’s chances in the games still to come, see the <a href="#/season/${s.year}/race">Playoff race</a>.</p>` : ""),
    `Every team keeps its real weekly scores${through}; only the opponents change. The season was replayed ${f0(W.sims)} times with a random schedule each week. Ranked by average wins.`);

  // 3. Perfect lineups for everyone.
  const P = I.perfectStandings(H, s.year);
  let part3;
  if (!P) part3 = empty("list-check", "No lineup data for this season");
  else {
    const rows3 = [];
    P.forEach((x, i) => {
      const n = x.w + x.l + x.t;
      rows3.push([`<span class="text-nowrap">${x.rank} <span class="small">${moveCell(x.actualRank - x.rank)}</span></span>`, teamCell(x.teamKey),
        `<span class="fw-medium">${rec(x.w, x.l, x.t)}</span>`, `${rec(x.aw, x.al, x.at)} <span class="small text-secondary">${ord(x.actualRank)}</span>`,
        f1(x.left / Math.max(1, n)), f2(x.pf)]);
      cut(rows3, i);
    });
    const gain = [...P].sort((a, b) => (b.actualRank - b.rank) - (a.actualRank - a.rank))[0];
    const sloppy = [...P].sort((a, b) => b.left - a.left)[0];
    const inOut3 = P.filter((x) => (x.rank <= N) !== (x.actualRank <= N));
    part3 = section("What if everyone set a perfect lineup?",
      `<p class="text-secondary">${gain.actualRank > gain.rank ? `<strong translate="no">${esc(teamName(gain.teamKey))}</strong> gains the most, up ${plural(gain.actualRank - gain.rank, "spot")}. ` : ""}<strong translate="no">${esc(teamName(sloppy.teamKey))}</strong> left the most on the bench: ${f1(sloppy.left / Math.max(1, sloppy.w + sloppy.l + sloppy.t))} points a game. ${inOut3.length ? `Playoff field changes: ${inOut3.map((x) => `<span translate="no">${esc(teamName(x.teamKey))}</span> ${x.rank <= N ? "gets in" : "drops out"}`).join(", ")}.` : "The same teams would make the playoffs."}</p>`
      + table([{ label: "Rank", w1: 1 }, { label: "Team" }, { label: "Perfect", num: 1 }, { label: "Actual", num: 1 }, { label: "Left on bench", num: 1, help: "Points per game a better lineup would have added." }, { label: "Perfect points for", num: 1 }], rows3, { sticky: true }),
      `Same opponents, but both teams start their best possible lineup every week: the top scorer at each position from the players on the roster.${live ? ` Through week ${W.throughWeek}.` : ""}`);
  }

  const view = ["schedules", "perfect"].includes(q.get("view")) ? q.get("view") : "median";
  const sw = viewSwitch([["median", "Extra weekly game", base], ["schedules", "Random schedules", `${base}?view=schedules`], ["perfect", "Perfect lineups", `${base}?view=perfect`]], view);
  return `<div class="toolbar">${sw}</div>` + (view === "median" ? part1 : view === "schedules" ? part2 : part3);
}

// Top level What if page: pick a season, defaulting to the one being played (or the latest).
function pageWhatIf(year, q) {
  const list = [...H.seasons].sort((a, b) => b.year - a.year);
  const s = year ? list.find((x) => x.year === Number(year)) : list.find((x) => x.status !== "complete") || list[0];
  if (!s) return notFound();
  const keep = new URLSearchParams([...q].filter(([k]) => k === "vs" || k === "view"));
  const vs = keep.toString() ? `?${keep}` : "";
  return header("What if", {
    lead: "The same seasons with different rules: an extra weekly game against the league median or average, 1,000 random schedules, and perfect lineups for everyone.",
  }) + body(tabs(list.map((x) => [String(x.year), `${x.year}${x.status !== "complete" ? " (now)" : ""}`, x.status !== "complete" ? "broadcast" : "calendar", `#/whatif/${x.year}${vs}`]), String(s.year)) +
    whatIfSection(s, q, `#/whatif/${s.year}`));
}

function pageSeasons() {
  return header("Seasons", { lead: "Every season of the league, newest first." }) + body(`<div class="row row-cards">${[...H.seasons].reverse().map((s) => {
    const c = s.champion && H.teamIndex[s.champion];
    const top = [...s.teams].sort((a, b) => b.stats.ppg - a.stats.ppg)[0];
    return `<div class="col-md-6 col-lg-4"><a class="card card-link h-100" href="#/season/${s.year}"><div class="card-body">
      <div class="d-flex align-items-center justify-content-between mb-3"><h2 class="h2 m-0">${s.year}</h2>${platformBadge(s.platform)}</div>
      <div class="mb-3">${c ? `${icon("trophy", "text-yellow")} <span class="fw-medium" translate="no">${esc(c.team.teamName)}</span> <span class="text-secondary">· ${nm(mgr(c.managerId).name)}</span>`
        : `<span class="badge bg-primary-lt">In progress</span>`}</div>
      <dl class="mini-dl">
        <div><dt>Teams</dt><dd>${s.teams.length}</dd></div>
        <div><dt>Top scorer</dt><dd translate="no">${esc(top.teamName)} <span class="text-secondary num">${f1(top.stats.ppg)} per game</span></dd></div>
        <div><dt>Trades</dt><dd>${s.trades.length}</dd></div>
      </dl></div></a></div>`;
  }).join("")}</div>`);
}

function seasonAwards(s) {
  const teams = s.teams.filter((t) => t.stats.games);
  const best = (f, dir = -1) => [...teams].filter((t) => f(t.stats) != null).sort((a, b) => dir * (f(a.stats) - f(b.stats)))[0];
  const startedFor = {};
  for (const g of H.finalGames.filter((g) => g.year === s.year)) {
    for (const sd of [g.a, g.b]) for (const p of sd.lineup || []) if (p.starter) startedFor[`${sd.teamKey}|${p.name}`] = (startedFor[`${sd.teamKey}|${p.name}`] || 0) + p.pts;
  }
  const pick = [...s.draft].map((p) => ({ ...p, pts: startedFor[`${p.teamKey}|${p.name}`] || 0 })).filter((p) => p.round >= 4).sort((a, b) => b.pts - a.pts)[0];
  const award = (ic, title, t, value, why) => t ? `<div class="col-sm-6 col-lg-4"><div class="card h-100"><div class="card-body">
    <div class="eyebrow mb-2">${icon(ic)} ${title}</div>
    <div class="fw-medium" translate="no">${esc(t.teamName)}</div><div class="small text-secondary mb-2">${nm(mgr(teamMgr(t.teamKey)).name)}</div>
    <div class="h3 mb-0 num">${value}</div><div class="small text-secondary">${why}</div></div></div></div>` : "";
  const top = best((x) => x.ppg), ap = best((x) => x.apPct), lucky = best((x) => x.luck), unlucky = best((x) => x.luck, 1);
  const sharp = best((x) => x.eff), busy = best((x) => x.adds + x.trades), high = best((x) => x.high);
  return `<div class="row row-cards mb-4">
    ${award("flame", "Top scorer", top, f2(top?.stats.ppg), "points per game")}
    ${award("trending-up", "Best all play", ap, pct(ap?.stats.apPct), "win % against every team, every week")}
    ${award("bolt", "Best week", high, f2(high?.stats.high), "points in one regular season game")}
    ${award("clover", "Luckiest", lucky, signed(lucky?.stats.luck), "wins above what the scores deserved")}
    ${award("cloud-rain", "Unluckiest", unlucky, signed(unlucky?.stats.luck), "wins compared with what the scores deserved")}
    ${award("target-arrow", "Sharpest lineups", sharp, share(sharp?.stats.eff), "lineup efficiency")}
    ${award("transfer", "Busiest manager", busy, f0((busy?.stats.adds || 0) + (busy?.stats.trades || 0)), "pickups plus trades")}
    ${pick ? `<div class="col-sm-6 col-lg-4"><div class="card h-100"><div class="card-body">
      <div class="eyebrow mb-2">${icon("diamond")} Draft steal</div>
      <div class="fw-medium">${esc(pick.name)} ${posBadge(pick.pos)}</div><div class="small text-secondary mb-2">Round ${pick.round} by ${nm(teamName(pick.teamKey))}</div>
      <div class="h3 mb-0 num">${f1(pick.pts)}</div><div class="small text-secondary">points as a starter for that team</div></div></div></div>` : ""}
  </div>`;
}

// ---------- season tabs ----------
const seasonBase = (s, tab) => `#/season/${s.year}/${tab}`;
const awardTile = (ic, label, who, big, detail, href = "") => `<div class="col-6 col-lg-3"><${href ? `a href="${href}"` : "div"} class="card award ${href ? "card-link" : ""}"><div class="card-body">
  <div class="label">${icon(ic)}${label}</div><div class="big">${big}</div><div class="who" translate="no">${who}</div>${detail ? `<div class="small text-secondary">${detail}</div>` : ""}</div></${href ? "a" : "div"}></div>`;

function recapTiles(rc) {
  const t = [];
  const tn = (k) => esc(teamName(k));
  if (rc.low) t.push(awardTile("beer", "Shotgun of the week", rc.low.map((x) => esc(x.teamName)).join(" and "), f2(rc.low[0].score), people(rc.low)));
  if (rc.high) t.push(awardTile("crown", "Top score", rc.high.map((x) => esc(x.teamName)).join(" and "), f2(rc.high[0].score), people(rc.high)));
  const gm = (g) => { const w = g.a.score >= g.b.score ? g.a : g.b, l = w === g.a ? g.b : g.a; return { w, l }; };
  if (rc.blowout) { const { w, l } = gm(rc.blowout); t.push(awardTile("hammer", "Biggest blowout", tn(w.teamKey), `+${f2(w.score - l.score)}`, `over <span translate="no">${tn(l.teamKey)}</span>`, `#/game/${rc.blowout.id}`)); }
  if (rc.closest && rc.closest !== rc.blowout) { const { w, l } = gm(rc.closest); t.push(awardTile("scale", "Closest game", tn(w.teamKey), `+${f2(w.score - l.score)}`, `over <span translate="no">${tn(l.teamKey)}</span>`, `#/game/${rc.closest.id}`)); }
  if (rc.luckyWin) t.push(awardTile("clover", "Luckiest win", tn(rc.luckyWin.teamKey), f2(rc.luckyWin.score), `won anyway, against ${f2(rc.luckyWin.opp)}`, `#/game/${rc.luckyWin.g.id}`));
  if (rc.worstLoss) t.push(awardTile("cloud-rain", "Toughest loss", tn(rc.worstLoss.teamKey), f2(rc.worstLoss.score), `lost anyway, to ${f2(rc.worstLoss.opp)}`, `#/game/${rc.worstLoss.g.id}`));
  if (rc.bench) { const r = rc.bench.r; t.push(awardTile("armchair", "Costliest bench", tn(r.teamKey), f1(r.worstSwap.benched.pts), `${esc(r.worstSwap.benched.name)} sat${rc.bench.flips ? ` <span class="badge bg-red-lt">Would have won</span>` : ""}`, `#/game/${r.g.id}`)); }
  if (rc.star) t.push(awardTile("star", "Best player", esc(rc.star.p.name), f2(rc.star.p.pts), `${esc(rc.star.p.pos)} for <span translate="no">${esc(rc.star.side.teamName)}</span>`, `#/game/${rc.star.g.id}`));
  return `<div class="row row-cards mb-4">${t.join("")}</div>`;
}

function weeksTab(s, q) {
  const base = seasonBase(s, "weeks");
  const view = ["heat", "shotgun"].includes(q.get("view")) ? q.get("view") : "recap";
  const sw = viewSwitch([["recap", "Week by week", base], ["heat", "Heat map", `${base}?view=heat`], ["shotgun", "Shotgun", `${base}?view=shotgun`]], view);
  const games = H.games.filter((g) => g.year === s.year);
  if (!games.length) return empty("calendar-week", "No games yet", "Scores show up here once week 1 starts.");
  let html = "";
  if (view === "recap") {
    const weeks = [...new Set(games.map((g) => g.week))].sort((a, b) => a - b);
    const finalWeeks = I.weeksOf(H, s.year);
    const w = weeks.includes(Number(q.get("w"))) ? Number(q.get("w")) : finalWeeks.at(-1) ?? weeks.at(-1);
    const i = weeks.indexOf(w);
    const nav = `<div class="week-nav">
      <a class="btn btn-icon ${i > 0 ? "" : "disabled"}" ${i > 0 ? `href="${base}?w=${weeks[i - 1]}"` : `aria-disabled="true"`} aria-label="Previous week">${icon("chevron-left")}</a>
      <div class="h3">Week ${w}</div>
      <a class="btn btn-icon ${i < weeks.length - 1 ? "" : "disabled"}" ${i < weeks.length - 1 ? `href="${base}?w=${weeks[i + 1]}"` : `aria-disabled="true"`} aria-label="Next week">${icon("chevron-right")}</a></div>`;
    const list = games.filter((g) => g.week === w).sort((a, b) => (a.type === "playoff" ? 0 : 1) - (b.type === "playoff" ? 0 : 1));
    const L = DATA.live?.[s.year];
    const liveNow = L && L.week === w && list.some((g) => !g.final);
    const rc = finalWeeks.includes(w) ? I.weekRecap(H, s.year, w) : null;
    html = `<div class="toolbar justify-content-between">${sw}${nav}</div>
      ${liveNow ? section(L.started ? "Live win chances" : "Preview", `<div class="card">${[...L.games].map((g) => matchupRow(g, L.started)).join("")}</div>`,
        "Projected from Sleeper’s player projections. The recap fills in when the week is final.") : rc ? recapTiles(rc) : ""}
      <div class="card"><div class="card-header"><h3 class="card-title">Games</h3></div>${gameList(list)}</div>`;
  }
  if (view === "heat") {
    const hm = I.heatmap(H, s.year);
    const cell = (r) => {
      if (!r) return `<td class="cell"></td>`;
      const v = 1 - (r.rank - 1) / Math.max(1, r.weekTeams - 1);
      return `<td class="cell heat-${heatStep(v)} ${r.rank === r.weekTeams ? "is-low" : ""}" tabindex="0" data-tip="${esc(`${ord(r.rank)} of ${r.weekTeams}|${teamName(r.teamKey)}, week ${r.week}\n${f2(r.score)} points · ${r.res === "W" ? "won" : r.res === "L" ? "lost" : "tied"}`)}"><a href="#/game/${r.g.id}" class="text-reset" aria-label="${esc(`${teamName(r.teamKey)} week ${r.week}: ${ord(r.rank)} of ${r.weekTeams}, ${f2(r.score)} points`)}">${r.rank}</a></td>`;
    };
    const legend = `<div class="heat-legend"><span class="me-1">Top score</span>${[8, 7, 6, 5, 4, 3, 2, 1].map((k) => `<span class="sw heat-${k}"></span>`).join("")}<span class="ms-1">Lowest</span>
      <span class="ms-3 d-inline-flex align-items-center gap-1"><span class="sw heat-1 ring"></span>Shotgun</span></div>`;
    html = `<div class="toolbar">${sw}</div>
      <div class="card"><div class="card-header"><div><h3 class="card-title">Where every team finished, every week</h3>
        <p class="card-subtitle">Each cell is that week’s scoring rank (1 = top score in the league). Ringed cells were the week’s shotgun. Teams sorted by average rank.</p></div></div>
      <div class="card-body pb-2">${legend}</div>
      <div class="table-responsive"><table class="heat mx-3 mb-3"><thead><tr><th></th>${hm.weeks.map((w) => `<th scope="col">${w}</th>`).join("")}<th scope="col" class="ps-2">Avg</th></tr></thead>
      <tbody>${hm.teams.map((t) => `<tr><th scope="row" class="team text-start" title="${esc(teamName(t.teamKey))}"><span translate="no">${esc(teamName(t.teamKey))}</span></th>${t.cells.map(cell).join("")}<td class="ps-2 small num text-secondary">${f1(t.avg)}</td></tr>`).join("")}</tbody></table></div></div>`;
  }
  if (view === "shotgun") {
    const list = H.weekly.filter((w) => w.year === s.year);
    html = `<div class="toolbar">${sw}</div>${list.length ? shotgunTable(list) : empty("beer", "No final weeks yet")}`;
  }
  return html;
}

function statsTab(s, q) {
  const base = seasonBase(s, "stats");
  const view = ["teams", "calls", "nfl"].includes(q.get("view")) ? q.get("view") : "awards";
  const sw = viewSwitch([["awards", "Awards", base], ["teams", "Team stats", `${base}?view=teams`], ["calls", "Lineup calls", `${base}?view=calls`], ["nfl", "NFL teams", `${base}?view=nfl`]], view);
  let html = "";
  if (view === "awards") html = seasonAwards(s);
  if (view === "teams") {
    const keys = ["pct", "ppg", "apPct", "luck", "topWeeks", "sd", "eff", "draftShare", "adds", "trades"];
    html = table([{ label: "Team" }, ...keys.map((k) => ({ label: metric(k).label, num: 1, help: metric(k).help }))],
      [...s.teams].sort((a, b) => b.stats.ppg - a.stats.ppg).map((t) => [teamCell(t.teamKey), ...keys.map((k) => metric(k).show(t.stats))]),
      { sticky: true, sub: "Hover or long press a column name for its definition, or see them all on the Stats page." });
  }
  if (view === "calls") {
    const list = I.gutCalls(H, s.year);
    html = !list.length ? empty("crystal-ball", "No projections for this season", "Sleeper’s projections are only available for Sleeper seasons.")
      : `<p class="text-secondary text-pretty">A <strong>gut call</strong> is starting a player Sleeper projected to score less than someone left on the bench at the same position. It paid off when the starter outscored the benched player.</p>`
      + table([{ label: "Team" }, { label: "Gut calls", num: 1 }, { label: "Paid off", num: 1 }, { label: "Net points", num: 1, help: "Points the starters scored minus what the benched players scored, over every gut call." }, { label: "Best call" }, { label: "Worst call" }],
        list.map((t) => {
          const c = (x) => x ? `<span class="small">${esc(x.started.name)} over ${esc(x.benched.name)} <span class="num ${x.gain >= 0 ? "text-green" : "text-red"}">${signed(x.gain)}</span></span>` : "–";
          return [teamCell(t.teamKey), f0(t.calls), t.calls ? `${f0(t.right)} <span class="small text-secondary">(${share(t.right / t.calls)})</span>` : "–",
            `<span class="fw-medium ${t.net > 0.5 ? "text-green" : t.net < -0.5 ? "text-red" : ""}">${signed(t.net)}</span>`, c(t.best), c(t.worst && t.worst.gain < 0 ? t.worst : null)];
        }), { sticky: true, sub: "Every final week with projections, playoffs included." });
  }
  if (view === "nfl") {
    const list = I.nflReliance(H, s.year);
    html = `<p class="text-secondary text-pretty">Where each team’s starting points came from, by NFL team, and how often it started a <strong>stack</strong>: a quarterback plus a receiver or tight end from the same NFL team.${s.platform === "sleeper" ? " NFL teams are as of each week, from Sleeper’s weekly data." : ""}</p>`
      + table([{ label: "Team" }, { label: "Leans on" }, { label: "Next" }, { label: "Stacks", num: 1, help: "Weeks starting a quarterback with a receiver or tight end from his NFL team." }, { label: "Points per stack", num: 1 }],
        list.map((t) => [teamCell(t.teamKey),
          `<div class="d-flex align-items-center gap-2"><span class="fw-medium nfl-code">${esc(t.top[0].nfl)}</span><span class="meter flex-fill meter-min"><span data-w="${(t.top[0].share * 100).toFixed(1)}"></span></span><span class="num">${share(t.top[0].share)}</span></div>`,
          t.top.slice(1).map((x) => `${esc(x.nfl)} <span class="text-secondary num">${share(x.share)}</span>`).join(", "),
          f0(t.stacks), t.stacks ? f1(t.stackPts / t.stacks) : "–"]), { sticky: true, sub: "Sorted by the share of points from a single NFL team." });
  }
  return `<div class="toolbar">${sw}</div>${html}`;
}

function draftTab(s, q) {
  if (!s.draft.length) return empty("list-details", "No draft data for this season");
  const base = seasonBase(s, "draft");
  const view = q.get("view") === "picks" ? "picks" : "report";
  const sw = viewSwitch([["report", "Report card", base], ["picks", "Every pick", `${base}?view=picks`]], view);
  const D = I.draftReport(H, s.year);
  const so = D.complete ? "" : " so far";
  const vs = (v) => `<span class="${v > 5 ? "text-green" : v < -5 ? "text-red" : ""} fw-medium">${signed(v, f0)}</span>`;
  const pickLabel = (p) => `<span class="text-secondary">${p.round}.</span>${String(p.pick ?? "").padStart(2, "0")}`;
  const gradeBadge = (g) => `<span class="badge ${g === "A" ? "bg-green-lt" : g === "B" ? "bg-teal-lt" : g === "C" ? "bg-secondary-lt" : g === "D" ? "bg-orange-lt" : "bg-red-lt"} fs-5 px-2">${g}</span>`;
  const intro = `<p class="text-secondary text-pretty">Each pick is judged by the points he scored as a starter for the team that drafted him${so}, against the average for picks around the same spot (six either side). Grades compare teams within this draft.</p>`;
  if (view === "picks") {
    return `<div class="toolbar">${sw}</div>${intro}` + table([{ label: "Pick", num: 1 }, { label: "Player" }, { label: "Drafted by" }, { label: "Points as starter", num: 1 }, { label: "Vs slot", num: 1, help: "Points as a starter minus the average for picks around the same spot." }],
      D.picks.map((p) => [pickLabel(p), `<span class="fw-medium">${esc(p.name)}</span> ${posBadge(p.pos)}${p.keeper ? ` <span class="badge bg-purple-lt">Keeper</span>` : ""}`, teamCell(p.teamKey), f1(p.started), vs(p.value)]), { sticky: true });
  }
  const steal = [...D.picks].sort((a, b) => b.value - a.value)[0];
  const bust = [...D.picks].filter((p) => p.round <= 3).sort((a, b) => a.value - b.value)[0];
  const top = D.teams[0];
  const tile = (ic, label, main, sub, val) => `<div class="col-md-4"><div class="card h-100"><div class="card-body"><div class="eyebrow mb-2">${icon(ic)} ${label}</div>
    <div class="fw-medium">${main}</div><div class="small text-secondary mb-2">${sub}</div><div class="h3 mb-0 num">${val}</div></div></div></div>`;
  return `<div class="toolbar">${sw}</div>${intro}
    <div class="row row-cards mb-4">
      ${tile("diamond", "Steal of the draft", `${esc(steal.name)} ${posBadge(steal.pos)}`, `Pick ${steal.round}.${String(steal.pick ?? "").padStart(2, "0")} by <span translate="no">${esc(teamName(steal.teamKey))}</span>`, `${signed(steal.value, f0)} <span class="small text-secondary fw-normal">vs slot</span>`)}
      ${bust ? tile("bomb", "Biggest bust", `${esc(bust.name)} ${posBadge(bust.pos)}`, `Pick ${bust.round}.${String(bust.pick ?? "").padStart(2, "0")} by <span translate="no">${esc(teamName(bust.teamKey))}</span>`, `${signed(bust.value, f0)} <span class="small text-secondary fw-normal">vs slot</span>`) : ""}
      ${tile("school", "Best draft", `<span translate="no">${esc(teamName(top.teamKey))}</span>`, nm(mgr(teamMgr(top.teamKey)).name), `${signed(top.value, f0)} <span class="small text-secondary fw-normal">points vs slot</span>`)}
    </div>
    ${table([{ label: "Grade", w1: 1 }, { label: "Team" }, { label: "Vs slot", num: 1, help: "Total points above or below what picks in the same spots scored." }, { label: "Points from picks", num: 1 }, { label: "Best pick" }, { label: "Rounds 1 to 3" }],
      D.teams.map((t) => [gradeBadge(t.grade), teamCell(t.teamKey), vs(t.value), f0(t.started),
        t.best ? `<span class="small"><span class="fw-medium">${esc(t.best.name)}</span> ${signed(t.best.value, f0)}</span>` : "–",
        `<span class="d-inline-flex gap-1">${t.early.map(posBadge).join("")}</span>`]), { sticky: true })}`;
}

function movesTab(s, q) {
  const base = seasonBase(s, "moves");
  const view = q.get("view") === "pickups" ? "pickups" : "trades";
  const sw = viewSwitch([["trades", `Trades <span class="text-secondary ms-1">${s.trades.length}</span>`, base], ["pickups", "Best pickups", `${base}?view=pickups`]], view);
  const live = s.status !== "complete";
  if (view === "pickups") {
    const list = I.pickups(H, s.year).filter((p) => p.starts > 0).slice(0, 15);
    return `<div class="toolbar">${sw}</div>
      <p class="text-secondary text-pretty">Players added during the season (not drafted, not traded for), ranked by points scored as a starter until they left the roster${live ? " or so far" : ""}. Read from the weekly rosters.</p>`
      + table([{ label: "Points", num: 1 }, { label: "Player" }, { label: "Team" }, { label: "Added", num: 1 }, { label: "Starts", num: 1 }],
        list.map((p) => [`<span class="fw-bold">${f1(p.pts)}</span>`, `<span class="fw-medium">${esc(p.name)}</span> ${posBadge(p.pos)}`, teamCell(p.teamKey), `Week ${p.week}${p.until > p.week ? `<div class="small text-secondary">kept to week ${p.until}</div>` : ""}`, f0(p.starts)]), { sticky: true });
  }
  if (!s.trades.length) return `<div class="toolbar">${sw}</div>${empty("arrows-exchange", "No trades this season")}`;
  const T = I.tradeVerdicts(H, s.year);
  return `<div class="toolbar">${sw}</div>
    <p class="text-secondary text-pretty">Each side is judged by the points the players it received scored as starters for it after the trade${live ? " so far" : ""}. Draft picks score nothing here. Within 10% counts as even.</p>
    <div class="row row-cards">${T.map((t) => `<div class="col-md-6"><div class="card h-100"><div class="card-body">
      <div class="d-flex justify-content-between align-items-center mb-3"><span class="eyebrow">${icon("arrows-exchange")} Week ${t.week}</span>
        ${t.winner ? `<span class="badge bg-green-lt">${icon("trophy", "me-1")}<span translate="no">${esc(teamName(t.winner))}</span> won it</span>` : `<span class="badge bg-secondary-lt">Even</span>`}</div>
      ${t.sides.map((sd) => `<div class="trade-side ${t.winner === sd.teamKey ? "is-winner" : ""}">
        <div class="d-flex justify-content-between align-items-baseline gap-2"><div class="min-w-0"><span class="fw-medium" translate="no">${esc(teamName(sd.teamKey))}</span> <span class="text-secondary small">received</span></div>
          <div class="trade-pts num fw-bold text-nowrap">${f1(sd.pts)} <span class="small text-secondary fw-normal">pts</span></div></div>
        <ul class="list-unstyled mb-0 mt-1">${sd.items.map((x) => `<li class="d-flex justify-content-between gap-2"><span>${esc(x.name)}</span><span class="small text-secondary num text-nowrap">${x.pick ? "pick" : `${f1(x.pts)} in ${plural(x.starts, "start")}`}</span></li>`).join("")}</ul></div>`).join("")}
    </div></div></div>`).join("")}</div>
    ${s.platform === "espn" ? `<p class="text-secondary small mt-3">${icon("info-circle")} ESPN doesn’t publish which players moved in a trade, so these come from comparing rosters week to week.</p>` : ""}`;
}

function pageSeason(year, tab = "standings", q = new URLSearchParams()) {
  const s = H.seasons.find((x) => x.year === Number(year));
  if (!s) return notFound();
  if (tab === "trades") tab = "moves";
  const games = H.games.filter((g) => g.year === s.year);
  const weekCards = (list) => [...new Set(list.map((g) => g.week))].sort((a, b) => b - a).map((w) =>
    `<div class="col-md-6"><div class="card"><div class="card-header"><h3 class="card-title">Week ${w}</h3></div>
      ${gameList(list.filter((g) => g.week === w).sort((a, b) => (a.type === "playoff" ? 0 : 1) - (b.type === "playoff" ? 0 : 1)))}</div></div>`).join("");

  let content = "";
  if (tab === "standings") content = standingsTable(s);
  if (tab === "race") content = s.status === "complete" ? empty("flag", "This season is over", "", `<a class="btn" href="#/season/${s.year}/standings">See the final standings</a>`) : raceSection(s, q);
  if (tab === "stats") content = statsTab(s, q);
  if (tab === "whatif") content = whatIfSection(s, q);
  if (tab === "weeks") content = weeksTab(s, q);
  if (tab === "playoffs") {
    const po = games.filter((g) => g.type !== "regular");
    content = po.length ? `<div class="row row-cards">${weekCards(po)}</div>` : empty("tournament", "Playoffs haven’t started", `They begin after week ${s.regularSeasonWeeks}.`, `<a class="btn" href="#/season/${s.year}/standings">See the standings</a>`);
  }
  if (tab === "draft") content = draftTab(s, q);
  if (tab === "moves") content = movesTab(s, q);

  const T = [["standings", "Standings", "list-numbers"], ...(s.status === "complete" ? [] : [["race", "Playoff race", "flag"]]), ["weeks", "Weeks", "calendar-week"], ["stats", "Stats and awards", "chart-dots"], ["whatif", "What if", "arrows-shuffle"], ["draft", "Draft", "list-details"], ["moves", "Moves", "arrows-exchange"], ["playoffs", "Playoffs", "tournament"]];
  return header(`${s.year} season`, {
    pretitle: `<a href="#/seasons">Seasons</a>`,
    lead: `${s.teams.length} teams · ${s.regularSeasonWeeks} week regular season · ${s.playoffTeams} team playoff · ${s.platform === "espn" ? "ESPN" : "Sleeper"}`,
  }) + body(tabs(T.map(([k, l, ic]) => [k, l, ic, `#/season/${s.year}/${k}`]), tab) + content);
}

function pageManagers(tab = "all") {
  if (tab !== "elo") tab = "all";
  const nav = tabs([["all", "Everyone", "users", "#/managers"], ["elo", "Elo ranking", "chart-line", "#/managers/elo"]], tab);
  if (tab === "elo") {
    const E = I.elo(H);
    const lo = Math.min(...E.list.map((x) => x.low)), hi = Math.max(...E.list.map((x) => x.peak));
    return header("Managers", { lead: "Elo ranks managers by who they beat: wins over strong managers count for more." }) + body(nav
      + `<p class="text-secondary text-pretty">Everyone starts at 1,500. Each game moves both managers up to 24 points, more for an upset. Between seasons ratings drift a quarter of the way back to 1,500. Regular season and title bracket games.</p>`
      + table([{ label: "Rank", w1: 1 }, { label: "Manager" }, { label: "Elo", num: 1 }, { label: "Trend" }, { label: "Peak", num: 1 }, { label: "Games", num: 1 }],
        E.list.map((x, i) => [i + 1, `<span class="text-nowrap">${who(x.id, "avatar-xs")}</span>`, `<span class="fw-bold">${f0(x.elo)}</span>`,
          sparkline(x.hist.map((p) => p.elo), { min: lo, max: hi, w: 120, label: esc(`Elo over time for ${mgr(x.id).name}`), tip: esc(`${f0(x.elo)} now|${mgr(x.id).name}\nPeak ${f0(x.peak)} · low ${f0(x.low)}`) }),
          f0(x.peak), x.hist.length]), { sticky: true }));
  }
  const list = Object.values(H.managers).sort((a, b) => a.name.localeCompare(b.name));
  return header("Managers", { lead: "Everyone who has played in the league, with their career record." }) + body(nav + `<div class="row row-cards">${list.map((m) => {
    const s = m.stats;
    const years = m.teams.map((t) => t.year).sort();
    return `<div class="col-sm-6 col-lg-4 col-xl-3"><a class="card card-link h-100" href="#/manager/${encodeURIComponent(m.id)}"><div class="card-body">
      <div class="d-flex align-items-center gap-3 mb-3">${avatar(m, "avatar-md")}<div class="min-w-0">
        <div class="h3 mb-0" translate="no">${esc(m.name)}</div><div class="small text-secondary text-truncate" translate="no">${esc(m.teams.at(-1)?.teamName)}</div></div></div>
      <dl class="mini-dl">
        <div><dt>Record</dt><dd class="num">${rec(s.w, s.l, s.t)}</dd></div>
        <div><dt>Titles</dt><dd class="num">${s.titles ? `${icon("trophy", "text-yellow")} ${s.titles}` : "0"}</dd></div>
        <div><dt>Elo</dt><dd class="num">${f0(I.elo(H).byId[m.id]?.elo)}</dd></div>
      </dl></div></a></div>`;
  }).join("")}</div>`);
}

const MANAGER_TABS = [["overview", "Overview", "id-badge"], ["stats", "Career stats", "chart-bar"], ["seasons", "Seasons", "calendar"], ["rivals", "Rivals", "swords"], ["games", "Games", "scoreboard"]];

function profileCard(m, q) {
  const P = I.profiles(H, eligible);
  const me = P[m.id];
  if (!me) return "";
  const others = Object.values(H.managers).filter((o) => o.id !== m.id && P[o.id]).sort((a, b) => a.name.localeCompare(b.name));
  const vsId = q.get("vs");
  const them = vsId && P[vsId] ? P[vsId] : null;
  const bar = (v, alt) => v == null ? `<div class="meter ${alt ? "alt" : ""}"></div>` : `<div class="meter ${alt ? "alt" : ""}" role="img" aria-label="${v} out of 100"><span data-w="${v}"></span></div>`;
  const rows = I.PROFILE.map((t) => `<div class="profile-row"><div class="small fw-medium" title="${esc(t.help)}">${t.label}</div>
    <div class="bars">${bar(me[t.key])}${them ? bar(them[t.key], true) : ""}</div>
    <div class="v small">${me[t.key] ?? "–"}${them ? `<div class="text-secondary">${them[t.key] ?? "–"}</div>` : ""}</div></div>`).join("");
  const opts = `<option value="">Compare with…</option>${others.map((o) => `<option value="${esc(o.id)}" ${o.id === vsId ? "selected" : ""}>${esc(o.name)}</option>`).join("")}`;
  const h = them ? headToHead(H, m.id, vsId) : null;
  return `<div class="card h-100"><div class="card-header"><div><h3 class="card-title">Profile</h3><p class="card-subtitle">Percentile among managers with ${MIN_GAMES}+ games. 100 = best.</p></div></div>
    <div class="card-body">
      <div class="d-flex flex-wrap align-items-center gap-2 mb-2">
        <label class="visually-hidden" for="cmp-select">Compare with another manager</label>
        <select id="cmp-select" class="form-select w-auto" data-base="#/manager/${encodeURIComponent(m.id)}">${opts}</select>
        ${them ? `<a href="#/manager/${encodeURIComponent(m.id)}" class="small">Clear</a>` : ""}
      </div>
      ${them ? `<ul class="legend mb-2"><li><span class="key s1"></span>${nm(m.name)}</li><li><span class="key s2"></span>${nm(mgr(vsId).name)}</li>${h.games.length ? `<li class="text-secondary">Head to head ${rec(h.w, h.l, h.t)}</li>` : ""}</ul>` : ""}
      ${rows}
      <details class="mt-2 small text-secondary"><summary>How these are measured</summary><dl class="mt-2 mb-0">${I.PROFILE.map((t) => `<dt class="fw-medium text-body">${t.label}</dt><dd>${t.help}</dd>`).join("")}</dl></details>
    </div></div>`;
}

function pageManager(id, tab = "overview", q = new URLSearchParams()) {
  const m = mgr(decodeURIComponent(id));
  if (!m) return notFound();
  if (!MANAGER_TABS.some(([k]) => k === tab)) tab = "overview";
  const s = m.stats;
  const pool = allStats();
  const base = `#/manager/${encodeURIComponent(m.id)}`;
  let html = "";

  if (tab === "overview") {
    const traits = eligible(m) ? TRAITS.filter((t) => {
      const r = rankOf(metric(t.key), s, pool);
      return r && (t.when === "top" ? r.rank === 1 : r.rank === r.of);
    }) : [];
    const E = I.elo(H).byId[m.id];
    const eloChart = E ? lineChart(E.hist.map((p) => ({ v: p.elo, group: p.year, tip: esc(`${f0(p.elo)}|${p.year} week ${p.week}`) })),
      { ref: 1500, refLabel: "1,500 start", label: esc(`Elo rating over time for ${m.name}`) }) : "";
    const habits = I.draftHabits(H, m.id);
    const tr = I.tradingRecords(H).list.find((x) => x.id === m.id);
    const sg = I.shotgunBoard(H).find((x) => x.id === m.id);
    const style = [
      habits.n ? `<div><dt>Early rounds</dt><dd>${Object.entries(habits.shares).slice(0, 3).map(([p, v]) => `${posBadge(p)} <span class="num">${share(v)}</span>`).join(" ")}</dd></div>` : "",
      tr ? `<div><dt>Trades</dt><dd><span class="num">${rec(tr.w, tr.l)}${tr.even ? `, ${tr.even} even` : ""}</span> <span class="small text-secondary">${signed(tr.net, f0)} pts</span></dd></div>` : `<div><dt>Trades</dt><dd class="text-secondary">None yet</dd></div>`,
      sg ? `<div><dt>Shotguns</dt><dd class="num">${sg.lo} <span class="small text-secondary">in ${sg.played} weeks</span></dd></div>` : "",
      E ? `<div><dt>Elo</dt><dd class="num">${f0(E.elo)} <span class="small text-secondary">peak ${f0(E.peak)}</span></dd></div>` : "",
    ].join("");
    html = `${traits.length ? `<div class="row row-cards mb-4">${traits.map((t) => `<div class="col-sm-6 col-lg-4"><div class="card h-100"><div class="card-body d-flex gap-3">
        <span class="avatar bg-primary-lt">${icon(t.icon)}</span><div><div class="fw-medium">${t.label}</div><div class="small text-secondary">${t.why}</div></div></div></div></div>`).join("")}</div>` : ""}
      <div class="row row-cards">
        <div class="col-lg-6">${eligible(m) ? profileCard(m, q) : `<div class="card h-100"><div class="card-body text-secondary">${icon("info-circle")} Fewer than ${MIN_GAMES} games so far, so no profile yet.</div></div>`}</div>
        <div class="col-lg-6"><div class="card h-100"><div class="card-header"><h3 class="card-title">Style</h3></div><dl class="mini-dl card-body">${style}</dl></div></div>
        ${eloChart ? `<div class="col-12"><div class="card"><div class="card-header"><div><h3 class="card-title">Elo over time</h3><p class="card-subtitle">Rating after every game. Hover or tap for the week.</p></div></div><div class="card-body">${eloChart}</div></div></div>` : ""}
      </div>`;
  }
  if (tab === "stats") {
    const statCard = (g) => `<div class="col-md-6 col-xl-4"><div class="card h-100"><div class="card-header"><h3 class="card-title">${icon(g.icon, "me-2 text-secondary")}${g.label}</h3></div>
      <dl class="stat-list">${inGroup(g.key).map((x) => {
        const r = eligible(m) && x.leader !== false ? rankOf(x, s, pool) : null;
        return `<div><dt title="${esc(x.help)}">${x.label}</dt><dd><span class="num fw-medium">${x.show(s)}</span>${r ? `<span class="rank ${r.rank === 1 ? "is-first" : ""}">${ord(r.rank)}</span>` : ""}</dd></div>`;
      }).join("")}</dl></div></div>`;
    html = (eligible(m) ? `<p class="text-secondary">Ranks are out of ${pool.length} managers with at least ${MIN_GAMES} games.</p>` : "") + `<div class="row row-cards">${GROUPS.map(statCard).join("")}
      <div class="col-md-6 col-xl-4"><div class="card h-100"><div class="card-header"><h3 class="card-title">${icon("chart-pie", "me-2 text-secondary")}Starting points by position</h3></div>
        <div class="card-body">${positionBar(s)}</div></div></div></div>`;
  }
  if (tab === "seasons") {
    html = table([{ label: "Season" }, { label: "Team" }, { label: "Record", num: 1 }, { label: "Points per game", num: 1 }, { label: "All play %", num: 1 }, { label: "Luck", num: 1 }, { label: "Lineup efficiency", num: 1 }, { label: "Finish", num: 1 }],
      [...m.teams].sort((a, b) => b.year - a.year).map((t) => {
        const ss = H.teamIndex[t.teamKey].season, st = H.teamIndex[t.teamKey].team.stats;
        return [`<a href="#/season/${t.year}" class="fw-medium">${t.year}</a>`, nm(t.teamName), rec(st.w, st.l, st.t), f2(st.ppg), pct(st.apPct), signed(st.luck), share(st.eff),
          ss.champion === t.teamKey ? `<span class="badge bg-yellow-lt">${icon("trophy")} Champion</span>` : t.finalRank && ss.status === "complete" ? ord(t.finalRank) : `<span class="badge bg-primary-lt">In progress</span>`];
      }), { sticky: true });
  }
  if (tab === "rivals") {
    const opps = Object.values(H.managers).filter((o) => o.id !== m.id).map((o) => ({ o, h: headToHead(H, m.id, o.id) })).filter((x) => x.h.games.length);
    const net = (x) => x.h.w - x.h.l;
    const seen = opps.filter((x) => x.h.games.length >= 2).length >= 2 ? opps.filter((x) => x.h.games.length >= 2) : opps;
    const nemesis = [...seen].sort((a, b) => net(a) - net(b) || b.h.games.length - a.h.games.length)[0];
    const victim = [...seen].sort((a, b) => net(b) - net(a) || b.h.games.length - a.h.games.length)[0];
    const rival = (x, label, ic) => x ? `<div class="col-md-6"><div class="card h-100"><div class="card-body d-flex align-items-center gap-3">
      ${avatar(x.o, "avatar-md")}<div><div class="eyebrow">${icon(ic)} ${label}</div>
      <div class="h3 mb-0">${mlink(x.o.id, "text-reset")}</div><div class="text-secondary"><span class="num">${rec(x.h.w, x.h.l, x.h.t)}</span> against them</div></div></div></div></div>` : "";
    html = !opps.length ? empty("swords", "No games yet") : `<div class="row row-cards mb-3">${rival(nemesis, "Nemesis", "skull")}${rival(victim !== nemesis ? victim : null, "Favorite opponent", "mood-happy")}</div>
      ${table([{ label: "Opponent" }, { label: "Record", num: 1 }, { label: "Points for", num: 1 }, { label: "Points against", num: 1 }, { label: "" }],
        [...opps].sort((a, b) => net(b) - net(a)).map(({ o, h }) => [`<span class="text-nowrap">${who(o.id, "avatar-xs")}</span>`, `<span class="fw-medium">${rec(h.w, h.l, h.t)}</span>`, f2(h.pf), f2(h.pa),
          `<a class="small text-nowrap" href="${base}?vs=${encodeURIComponent(o.id)}">Compare</a>`]), { sticky: true })}`;
  }
  if (tab === "games") {
    const mine = H.counted.filter((g) => g.final && (g.a.managerId === m.id || g.b.managerId === m.id));
    const myScore = (g) => (g.a.managerId === m.id ? g.a : g.b).score;
    const best = [...mine].sort((a, b) => myScore(b) - myScore(a)).slice(0, 5);
    const worst = [...mine].sort((a, b) => myScore(a) - myScore(b)).slice(0, 5);
    html = `<div class="row row-cards">
      <div class="col-lg-6"><div class="card"><div class="card-header"><h3 class="card-title">Highest scores</h3></div>${gameList(best, m.id)}</div></div>
      <div class="col-lg-6"><div class="card"><div class="card-header"><h3 class="card-title">Lowest scores</h3></div>${gameList(worst, m.id)}</div></div></div>`;
  }

  const keep = q.get("vs") && tab === "overview" ? `?vs=${encodeURIComponent(q.get("vs"))}` : "";
  return header(`<span class="d-inline-flex align-items-center gap-3">${avatar(m, "avatar-lg")}<span translate="no">${esc(m.name)}</span></span>`, {
    pretitle: `<a href="#/managers">Managers</a>`,
    lead: `${plural(s.seasons, "season")} · ${rec(s.w, s.l, s.t)} regular season · ${plural(s.titles, "title")} · ${plural(s.playoffs, "playoff trip")}`,
  }) + body(`${m.confirmed ? "" : `<div class="alert alert-warning">${icon("alert-triangle", "me-1")} This manager isn’t matched across ESPN and Sleeper yet. Add them to <code>data/managers.json</code> to combine their records.</div>`}`
    + tabs(MANAGER_TABS.map(([k, l, ic]) => [k, l, ic, `${base}/${k}${k === "overview" ? keep : ""}`]), tab) + html);
}

// Compare picker on the manager page.
app.addEventListener("change", (e) => {
  if (e.target.id !== "cmp-select") return;
  const v = e.target.value;
  location.hash = `${e.target.dataset.base}${v ? `?vs=${encodeURIComponent(v)}` : ""}`;
});

function pageStats(group = "overview", q) {
  const G = [["overview", "Overview", "layout-grid"], ...GROUPS.map((g) => [g.key, g.label, g.icon])];
  const nav = tabs(G.map(([k, l, ic]) => [k, l, ic, `#/stats/${k}`]), group);
  const head = header("Stats", { lead: `Every stat the league tracks, with how it’s calculated. Leaders need at least ${MIN_GAMES} regular season games.` });

  if (group === "overview") {
    const people = Object.values(H.managers).filter(eligible);
    const cards = GROUPS.map((g) => {
      const rows = inGroup(g.key).filter((x) => x.leader !== false).map((x) => {
        const sorted = people.filter((p) => x.value(p.stats) != null).sort((a, b) => (x.better === "low" ? 1 : -1) * (x.value(a.stats) - x.value(b.stats)));
        const a = sorted[0];
        const tied = a ? sorted.filter((p) => Math.abs(x.value(p.stats) - x.value(a.stats)) < 1e-9) : [];
        const names = tied.slice(0, 3).map((p) => mlink(p.id, "text-secondary")).join(", ") + (tied.length > 3 ? ` <span class="text-secondary">and ${tied.length - 3} more</span>` : "");
        return `<li class="leader-row"><div class="min-w-0"><a class="fw-medium text-reset" href="#/stats/${g.key}?sort=${x.key}">${x.label}</a><div class="small text-secondary">${x.help}</div></div>
          <div class="text-end leader-val"><div class="num fw-medium">${a ? x.show(a.stats) : "–"}</div><div class="small">${names}${tied.length > 1 ? `<span class="visually-hidden"> tied</span>` : ""}</div></div></li>`;
      }).join("");
      return `<div class="col-lg-6"><div class="card h-100"><div class="card-header"><div><h2 class="card-title">${icon(g.icon, "me-2 text-secondary")}${g.label}</h2><p class="card-subtitle">${g.intro}</p></div></div>
        <ul class="list-unstyled mb-0">${rows}</ul>
        <div class="card-footer"><a href="#/stats/${g.key}" class="fw-medium">Compare everyone ${icon("arrow-right")}</a></div></div></div>`;
    }).join("");
    return head + body(nav + `<div class="row row-cards">${cards}</div>`);
  }

  const g = GROUPS.find((x) => x.key === group);
  if (!g) return notFound();
  const cols = inGroup(g.key);
  const scope = q.get("scope") === "season" ? "season" : "career";
  const view = q.get("view") === "table" ? "table" : "rank";
  const key = cols.some((c) => c.key === q.get("sort")) ? q.get("sort") : g.sort;
  const mk = metric(key);
  const dir = q.get("dir") === "asc" || q.get("dir") === "desc" ? q.get("dir") : mk.better === "low" ? "asc" : "desc";
  const items = scope === "career"
    ? Object.values(H.managers).map((m) => ({ id: m.id, s: m.stats, label: who(m.id), name: `<span translate="no">${esc(m.name)}</span>`, dim: !eligible(m) }))
    : H.seasons.flatMap((ss) => ss.teams.filter((t) => t.stats.games).map((t) => ({
      s: t.stats, label: `${teamCell(t.teamKey)}`, name: `<span translate="no">${esc(t.teamName)}</span> <span class="small text-secondary">${ss.year}${ss.status !== "complete" ? "*" : ""}</span>`, year: ss.year, live: ss.status !== "complete", m: teamMgr(t.teamKey) })));
  items.sort((a, b) => {
    const va = mk.value(a.s), vb = mk.value(b.s);
    if (va == null) return 1; if (vb == null) return -1;
    return (dir === "asc" ? 1 : -1) * (va - vb);
  });
  const href = (k, d, sc = scope, v = view) => `#/stats/${g.key}?sort=${k}&dir=${d}${sc === "season" ? "&scope=season" : ""}${v === "table" ? "&view=table" : ""}`;
  const scopeSwitch = viewSwitch([["career", "Career", href(key, dir, "career")], ["season", "Single season", href(key, dir, "season")]], scope, "Scope");
  const viewSw = viewSwitch([["rank", `${icon("list-numbers", "me-1")}Ranking`, href(key, dir, scope, "rank")], ["table", `${icon("table", "me-1")}Full table`, href(key, dir, scope, "table")]], view);

  let main;
  if (view === "table") {
    main = `<p class="small text-secondary">Select a column name to sort.${scope === "career" ? ` Grey rows have under ${MIN_GAMES} games.` : " * Season in progress."}</p>` + table([{ label: scope === "career" ? "Manager" : "Team" }, ...(scope === "season" ? [{ label: "Season", num: 1 }] : []),
      ...cols.map((c) => ({ label: c.label, num: 1, sort: c.key, help: c.help }))],
      items.map((x) => ({ cls: x.dim ? "text-secondary" : "", cells: [x.label, ...(scope === "season" ? [`${x.year}${x.live ? `<span class="visually-hidden"> in progress</span>*` : ""}`] : []), ...cols.map((c) => c.show(x.s))] })),
      { sticky: true, sortState: { key, dir, href } });
  } else {
    const chips = `<nav class="metric-chips" aria-label="Stat">${cols.map((c) => `<a href="${href(c.key, metric(c.key).better === "low" ? "asc" : "desc")}" class="${c.key === key ? "active" : ""}" ${c.key === key ? `aria-current="true"` : ""}>${c.label}</a>`).join("")}</nav>`;
    const vals = items.map((x) => mk.value(x.s)).filter((v) => v != null);
    const lo = Math.min(...vals), hi = Math.max(...vals);
    const width = (v) => (v == null ? 0 : hi === lo ? 100 : Math.max(3, ((mk.better === "low" ? hi - v : v - lo) / (hi - lo)) * 100));
    const list = items.filter((x) => mk.value(x.s) != null);
    main = chips + `<div class="card"><div class="card-header"><div><h2 class="card-title">${mk.label}</h2><p class="card-subtitle">${mk.help}${mk.better === "low" ? " Lower is better." : ""}</p></div>
      <div class="card-actions"><a class="small text-nowrap" href="${href(key, dir === "asc" ? "desc" : "asc")}">${icon(dir === "asc" ? "sort-ascending" : "sort-descending", "me-1")}${dir === "asc" ? "Lowest first" : "Highest first"}</a></div></div>
      <ol class="rank-list">${list.map((x, i) => `<li class="${x.dim ? "dim" : ""}"><span class="pos">${i + 1}</span><span class="name">${scope === "career" ? `<span class="d-inline-flex align-items-center gap-2">${avatar(mgr(x.id), "avatar-xs")}${x.name}</span>` : x.name}</span>
        <span class="meter" aria-hidden="true"><span data-w="${width(mk.value(x.s)).toFixed(1)}"></span></span><span class="val">${mk.show(x.s)}</span></li>`).join("")}</ol>
      ${scope === "career" && list.some((x) => x.dim) ? `<div class="card-footer small text-secondary">Grey rows have under ${MIN_GAMES} games.</div>` : scope === "season" ? `<div class="card-footer small text-secondary">* Season in progress.</div>` : ""}</div>`;
  }

  let chart = "";
  if (g.key === "luck") chart = `<div class="card mb-4"><div class="card-header"><div><h2 class="card-title">Who got lucky?</h2>
      <p class="card-subtitle">Actual win % against all play win % for every team season.</p></div></div><div class="card-body">${luckScatter(
        H.seasons.flatMap((ss) => ss.teams.filter((t) => t.stats.games >= 4).map((t) => ({ s: t.stats, m: teamMgr(t.teamKey), year: ss.year, live: ss.status !== "complete" }))))}</div></div>`;
  if (g.key === "roster") {
    const A = I.activity(H);
    const word = Math.abs(A.r) < 0.15 ? "barely" : Math.abs(A.r) < 0.35 ? "a little" : "clearly";
    const answer = Math.abs(A.r) < 0.15
      ? `Not really. Busy and quiet managers win about as often: teams with ${f0(Math.ceil(A.split))} or more moves won ${pct(A.busyPct)} of their games, the rest ${pct(A.quietPct)}.`
      : `${A.r > 0 ? "Somewhat, yes" : "If anything, it hurts"}: more moves go ${word} with ${A.r > 0 ? "more" : "fewer"} wins. Teams with ${f0(Math.ceil(A.split))} or more moves won ${pct(A.busyPct)} of their games, the rest ${pct(A.quietPct)}.`;
    const n = A.pts.length, mx = A.pts.reduce((t, p) => t + p.moves, 0) / n, my = A.pts.reduce((t, p) => t + p.pct, 0) / n;
    const sxx = A.pts.reduce((t, p) => t + (p.moves - mx) ** 2, 0), sxy = A.pts.reduce((t, p) => t + (p.moves - mx) * (p.pct - my), 0);
    const slope = sxx ? sxy / sxx : 0;
    chart = `<div class="card mb-4"><div class="card-header"><div><h2 class="card-title">Does being active pay off?</h2>
      <p class="card-subtitle">Pickups plus trades against win % for every team season.</p></div></div><div class="card-body">
      <p class="fw-medium text-pretty">${answer}</p>
      ${scatter(A.pts.map((p) => ({ x: p.moves, y: p.pct, hollow: p.live, tip: esc(`${pct(p.pct)} win %|${mgr(p.managerId).name} · ${p.year}${p.live ? " (in progress)" : ""}\n${p.moves} moves`) })),
        { xLabel: "Pickups plus trades", yLabel: "Win %", fy: pct, fx: (v) => f0(v), label: "Moves against win percentage for each team season", trend: { m: slope, b: my - slope * mx } })}
      <p class="small text-secondary mt-2 mb-0">Each dot is one team season; hollow dots are in progress. The line is the overall trend (correlation ${f2(A.r)}).</p></div></div>`;
  }
  const glossary = `<details class="card mt-4 glossary-box"><summary>How these are calculated ${icon("chevron-down")}</summary>
    <dl class="glossary">${cols.map((c) => `<div><dt>${c.label}</dt><dd>${c.help}</dd></div>`).join("")}</dl></details>`;
  return head + body(nav + `<p class="text-secondary mb-3 text-pretty">${g.intro}</p>${chart}
    <div class="toolbar">${scopeSwitch}${viewSw}</div>
    ${main}${glossary}`);
}

const RECORD_TABS = [["shotgun", "Shotgun", "beer"], ["games", "Games", "scoreboard"], ["players", "Players", "user"], ["seasons", "Seasons", "calendar"], ["streaks", "Streaks", "flame"], ["moves", "Draft and trades", "arrows-exchange"]];

function pageRecords(tab = "shotgun") {
  if (!RECORD_TABS.some(([k]) => k === tab)) tab = "shotgun";
  const R = records(H, 5);
  const gLink = (g) => `<a href="#/game/${g.id}" class="text-secondary text-nowrap">${g.year} · Week ${g.week}</a>`;
  const team = (s) => `<div class="fw-medium" translate="no">${esc(s.teamName)}</div><div class="small text-secondary" translate="no">${esc(mgr(s.managerId).name)}</div>`;
  const sideRow = (x) => [`<span class="fw-bold">${f2(x.me.score)}</span>`, team(x.me), `<span class="small text-secondary">vs <span translate="no">${esc(x.opp.teamName)}</span> ${f2(x.opp.score)}</span>`, gLink(x.g)];
  const gRow = (g, v) => [`<span class="fw-bold">${v}</span>`, `<div translate="no">${esc(g.a.teamName)} <span class="num">${f2(g.a.score)}</span></div><div translate="no">${esc(g.b.teamName)} <span class="num">${f2(g.b.score)}</span></div>`, gLink(g)];
  const sRow = (x, v) => [`<span class="fw-bold">${v}</span>`, teamCell(x.t.teamKey), `<span class="text-secondary">${x.s.year}${x.s.status === "complete" ? "" : " (so far)"}</span>`];
  const card = (title, sub, headers, rows) => `<div class="col-lg-6">${table(headers.map((h, i) => ({ label: h, num: i === 0 })), rows, { title, sub })}</div>`;
  const grid = (html) => `<div class="row row-cards">${html}</div>`;
  const streak = (x) => [`<span class="fw-bold">${x.s.n}</span>`, who(x.m.id, "avatar-xs"), `<span class="small text-secondary">${x.s.from.year} week ${x.s.from.week} to ${x.s.to.year} week ${x.s.to.week}</span>`];
  const pickRow = (p) => [`<span class="fw-bold">${f1(p.started)}</span>`, `<span class="fw-medium">${esc(p.name)}</span> ${posBadge(p.pos)}`, `<span class="small">Round ${p.round}, ${p.year}</span>`, teamCell(p.teamKey)];
  const IX = I.scoreIndex(H);
  const ixRow = (x) => [`<span class="fw-bold">${f0(x.index)}</span>`, team(sideOf(x.r)), `<span class="small text-secondary num">${f2(x.r.score)} vs ${f1(x.avg)} average</span>`, gLink(x.r.g)];

  let html = "";
  if (tab === "shotgun") {
    const B = I.shotgunBoard(H).sort((a, b) => b.lo - a.lo || a.played - b.played);
    const hot = B.filter((m) => m.played && m.clean === 0);
    html = `<p class="text-secondary text-pretty">The lowest scorer every regular season week shotguns a beer. ${plural(H.weekly.length, "week")} so far.${hot.length ? ` Most recent: ${hot.map((m) => `<span translate="no" class="fw-medium">${esc(mgr(m.id).name)}</span>`).join(" and ")}.` : ""}</p>`
      + table([{ label: "Manager" }, { label: `${icon("beer", "me-1")}Shotguns`, num: 1 }, { label: "Near misses", num: 1, help: "Weeks with the second lowest score: one spot from a shotgun." },
        { label: "Most in a row", num: 1, help: "Most straight weeks as the shotgun, within one season." }, { label: "Clean streak", num: 1, help: "Weeks played since the last shotgun (or ever, if never)." },
        { label: "Rate", num: 1, help: "Share of weeks played that ended in a shotgun." }, { label: `${icon("crown", "me-1")}Top scores`, num: 1 }, { label: "Weeks", num: 1 }],
        B.map((m) => [`<span class="text-nowrap">${who(m.id, "avatar-xs")}</span>`, `<span class="fw-bold">${m.lo}</span>`, m.near, m.bestRun || "–",
          m.clean ? `${m.clean}${m.lo === 0 ? ` <span class="small text-secondary">never</span>` : ""}` : `<span class="badge bg-red-lt">Now</span>`,
          share(m.lo / Math.max(1, m.played)), m.hi, m.played]), { sticky: true });
  }
  if (tab === "games") {
    html = section("Single games", grid(`
      ${card("Highest scores", "", ["Points", "Team", "Opponent", "Game"], R.highScores.map(sideRow))}
      ${card("Lowest scores", "", ["Points", "Team", "Opponent", "Game"], R.lowScores.map(sideRow))}
      ${card("Lucky wins", "Lowest scores that still won.", ["Points", "Team", "Opponent", "Game"], R.luckyWins.map(sideRow))}
      ${card("Unlucky losses", "Highest scores that still lost.", ["Points", "Team", "Opponent", "Game"], R.unluckyLosses.map(sideRow))}
      ${card("Biggest blowouts", "", ["Margin", "Score", "Game"], R.blowouts.map((g) => gRow(g, f2(margin(g)))))}
      ${card("Closest games", "", ["Margin", "Score", "Game"], R.nailbiters.map((g) => gRow(g, f2(margin(g)))))}
      ${card("Shootouts", "Most combined points.", ["Total", "Score", "Game"], R.shootouts.map((g) => gRow(g, f2(g.a.score + g.b.score))))}
      ${card("Best playoff games", "", ["Points", "Team", "Opponent", "Game"], R.playoffScores.map(sideRow))}`))
      + section("Against the league that week", grid(`
      ${card("Most dominant weeks", "Score as a share of that week’s league average (100 = average).", ["Index", "Team", "Score", "Game"], IX.best.slice(0, 5).map(ixRow))}
      ${card("Weakest weeks", "Lowest scores relative to that week’s league average.", ["Index", "Team", "Score", "Game"], IX.worst.slice(0, 5).map(ixRow))}`),
        "Raw points depend on the year’s scoring. Comparing each score with that week’s league average puts every season on the same footing.");
  }
  if (tab === "players") {
    const L = I.loyalty(H);
    html = grid(`
      ${card("Best player games", "Starters only.", ["Points", "Player", "Team", "Game"], R.playerGames.map((x) =>
        [`<span class="fw-bold">${f2(x.pts)}</span>`, `${esc(x.name)} ${posBadge(x.pos)}`, nm(x.side.teamName), gLink(x.g)]))}
      ${card("Left on the bench in a loss", "Best benched player in a game his team lost.", ["Points", "Player", "Team", "Lost by"], R.benchHeartbreak.map((x) =>
        [`<span class="fw-bold">${f2(x.player.pts)}</span>`, `${esc(x.player.name)} ${posBadge(x.player.pos)}`, nm(x.me.teamName),
          `<a href="#/game/${x.g.id}" class="num">${f2(x.opp.score - x.me.score)}</a>${x.player.pts > x.opp.score - x.me.score ? ` <span class="badge bg-red-lt">Would have won</span>` : ""}`]))}
      ${card("Biggest lineup mistakes", "Most points lost by starting the wrong players in one game.", ["Lost", "Team", "Worst call", "Game"], R.blunders.map((x) =>
        [`<span class="fw-bold">${f1(x.r.missed)}</span>`, team(x.me), `<span class="small">Benched ${esc(x.r.worstSwap.benched.name)} (${f1(x.r.worstSwap.benched.pts)}) for ${esc(x.r.worstSwap.started.name)} (${f1(x.r.worstSwap.started.pts)})</span>`, gLink(x.g)]))}
      ${card("Sharpest lineups in a season", "Lineup efficiency over a full season.", ["Efficiency", "Team", "Season"], R.bestEff.map((x) => sRow(x, share(x.t.stats.eff))))}
      ${card("Most loyal", "Same manager, most seasons and weeks on the roster.", ["Seasons", "Player", "Manager", "Weeks"], L.loyal.slice(0, 5).map((x) =>
        [`<span class="fw-bold">${x.seasons}</span>`, `${esc(x.name)} ${posBadge(x.pos)}`, who(x.managerId, "avatar-xs"), `${x.weeks} <span class="small text-secondary">${f0(x.pts)} pts started</span>`]))}
      ${card("Most traveled", "Rostered by the most different managers.", ["Managers", "Player", "Rostered by"], L.traveled.slice(0, 5).map((x) =>
        [`<span class="fw-bold">${x.managers.length}</span>`, `${esc(x.name)} ${posBadge(x.pos)}`, `<span class="small">${x.managers.map((id) => nm(mgr(id).name)).join(", ")}</span>`]))}`);
  }
  if (tab === "seasons") {
    html = grid(`
      ${card("Most points per game", "", ["Per game", "Team", "Season"], R.seasonPF.map((x) => sRow(x, f2(x.t.stats.ppg))))}
      ${card("Best against the league", "Average weekly score as a share of the league average (100 = average).", ["Index", "Team", "Season"],
        IX.seasons.slice(0, 5).map((x) => [`<span class="fw-bold">${f1(x.index)}</span>`, teamCell(x.teamKey), `<span class="text-secondary">${x.year}${H.teamIndex[x.teamKey].season.status === "complete" ? "" : " (so far)"}</span>`]))}
      ${card("Toughest schedules", "Most points allowed per game.", ["Per game", "Team", "Season"], R.seasonPA.map((x) => sRow(x, f2(x.t.stats.papg))))}
      ${card("Luckiest seasons", "Most wins above what the scores deserved.", ["Luck", "Team", "Season"], R.luckiest.map((x) => sRow(x, signed(x.t.stats.luck))))}
      ${card("Unluckiest seasons", "Most wins below what the scores deserved.", ["Luck", "Team", "Season"], R.unluckiest.map((x) => sRow(x, signed(x.t.stats.luck))))}
      ${card("Busiest on the wire", "Pickups plus trades.", ["Moves", "Team", "Season"], R.mostMoves.map((x) => sRow(x, x.t.stats.adds + x.t.stats.trades)))}`);
  }
  if (tab === "streaks") {
    html = grid(`
      ${card("Longest winning streaks", "", ["Wins", "Manager", "From"], R.winStreaks.map(streak))}
      ${card("Longest losing streaks", "", ["Losses", "Manager", "From"], R.lossStreaks.map(streak))}`);
  }
  if (tab === "moves") {
    const TR = I.tradingRecords(H);
    const bestTrades = [...TR.trades].filter((t) => t.winner).sort((a, b) => b.gap - a.gap).slice(0, 5);
    const allPickups = H.seasons.flatMap((s) => I.pickups(H, s.year)).sort((a, b) => b.pts - a.pts).slice(0, 5);
    html = section("Trading records", table([{ label: "Manager" }, { label: "Trades", num: 1 }, { label: "Won", num: 1 }, { label: "Lost", num: 1 }, { label: "Even", num: 1 },
      { label: "Net points", num: 1, help: "Starter points from players received minus starter points from players sent away, after each trade." }],
      [...TR.list].sort((a, b) => b.net - a.net).map((x) => [`<span class="text-nowrap">${who(x.id, "avatar-xs")}</span>`, x.trades, x.w, x.l, x.even,
        `<span class="fw-medium ${x.net > 0.5 ? "text-green" : x.net < -0.5 ? "text-red" : ""}">${signed(x.net, f0)}</span>`]), { sticky: true }),
      "Each trade is won by the side whose new players scored more as its starters afterwards. Within 10% is even.")
      + section("Best of", grid(`
      ${card("Most lopsided trades", "", ["Margin", "Winner", "Got", "When"], bestTrades.map((t) => {
        const w = t.sides.find((x) => x.teamKey === t.winner);
        return [`<span class="fw-bold">${f0(t.gap)}</span>`, teamCell(t.winner), `<span class="small">${w.items.map((x) => esc(x.name)).join(", ")}</span>`, `<a href="#/season/${t.year}/moves" class="text-secondary text-nowrap">${t.year} · Week ${t.week}</a>`];
      }))}
      ${card("Best pickups ever", "Points as a starter after being added.", ["Points", "Player", "Team", "Added"], allPickups.map((p) =>
        [`<span class="fw-bold">${f1(p.pts)}</span>`, `${esc(p.name)} ${posBadge(p.pos)}`, teamCell(p.teamKey), `<span class="text-secondary text-nowrap">${p.year} · Week ${p.week}</span>`]))}
      ${card("Draft steals", "Round 6 or later, by points as a starter for the team that drafted him.", ["Points", "Player", "Pick", "Drafted by"], R.steals.map(pickRow))}
      ${card("Draft busts", "Rounds 1 and 2, fewest points as a starter for the team that drafted him.", ["Points", "Player", "Pick", "Drafted by"], R.busts.map(pickRow))}`), "Draft results use completed seasons only.");
  }
  return header("Record book", { lead: "The best, worst and strangest moments in league history. Regular season and title bracket games only." })
    + body(tabs(RECORD_TABS.map(([k, l, ic]) => [k, l, ic, `#/records/${k}`]), tab) + html);
}
const sideOf = (r) => (r.g.a.teamKey === r.teamKey ? r.g.a : r.g.b);

function pageH2H() {
  const list = Object.values(H.managers).sort((a, b) => a.name.localeCompare(b.name));
  const head = list.map((m) => `<th class="rot" scope="col"><span translate="no">${esc(m.name)}</span></th>`).join("");
  const rows = list.map((a) => `<tr><th scope="row" class="text-nowrap">${mlink(a.id, "text-reset")}</th>${list.map((b) => {
    if (a.id === b.id) return `<td class="self" aria-label="Same manager"></td>`;
    const h = headToHead(H, a.id, b.id);
    if (!h.games.length) return `<td class="text-center text-secondary" aria-label="Never played">·</td>`;
    const cls = h.w > h.l ? "cell-win" : h.w < h.l ? "cell-loss" : "";
    return `<td class="text-center num ${cls}" title="${esc(a.name)} against ${esc(b.name)}: ${rec(h.w, h.l, h.t)}">${rec(h.w, h.l, h.t)}</td>`;
  }).join("")}</tr>`).join("");
  const R = rivalries(H);
  const rivRow = (r) => [`${who(r.a, "avatar-xs")} <span class="text-secondary mx-1">vs</span> ${who(r.b, "avatar-xs")}`, `<span class="fw-medium">${rec(r.w, r.l, r.t)}</span>`, f0(r.n), f1(r.avgMargin)];
  const cols = [{ label: "Rivalry" }, { label: "Series", num: 1 }, { label: "Games", num: 1 }, { label: "Average margin", num: 1 }];
  return header("Head to head", { lead: "Every manager’s record against every other manager, regular season and title bracket." }) + body(`
    ${section("Rivalries", `<div class="row row-cards">
      <div class="col-xl-4 col-lg-6">${table(cols, [...R].sort((a, b) => b.n - a.n || a.avgMargin - b.avgMargin).slice(0, 5).map(rivRow), { title: "Most played" })}</div>
      <div class="col-xl-4 col-lg-6">${table(cols, R.filter((r) => r.n >= 3).sort((a, b) => a.avgMargin - b.avgMargin).slice(0, 5).map(rivRow), { title: "Closest", sub: "3 or more games, smallest average margin." })}</div>
      <div class="col-xl-4 col-lg-6">${table(cols, R.filter((r) => r.n >= 3).sort((a, b) => (b.w - b.l) - (a.w - a.l) || b.n - a.n).slice(0, 5).map(rivRow), { title: "Most one sided", sub: "3 or more games." })}</div>
    </div>`)}
    ${section("Grid", `<div class="card"><div class="table-responsive"><table class="table table-bordered card-table matrix">
      <caption class="px-3">Read across: each row is that manager’s record against the manager in the column. Green cells are winning records, red are losing.</caption>
      <thead><tr><td></td>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`)}
  `);
}

function pageGame(id) {
  const g = H.games.find((x) => x.id === id);
  if (!g) return notFound();
  const row = H.rows.filter((r) => r.g === g);
  const L = !g.final ? DATA.live?.[g.year] : null;
  const liveGame = L && L.week === g.week ? L.games.find((x) => x.a === g.a.teamKey || x.b === g.a.teamKey) : null;
  const col = (s, o) => {
    const won = s.score > o.score;
    const r = row.find((x) => x.teamKey === s.teamKey);
    const starters = (s.lineup || []).filter((p) => p.starter), bench = (s.lineup || []).filter((p) => !p.starter);
    const hasProj = (s.lineup || []).some((p) => p.proj != null);
    const nc = hasProj ? 4 : 3;
    const rows = (list) => list.map((p) => `<tr><td class="w-1">${posBadge(p.pos)}</td>
      <td>${esc(p.name)} <span class="small text-secondary">${esc(p.nfl)}</span></td>${hasProj ? `<td class="text-end num small text-secondary">${p.proj != null ? f1(p.proj) : ""}</td>` : ""}<td class="text-end num fw-medium">${f2(p.pts)}</td></tr>`).join("");
    return `<div class="col-lg-6"><div class="card h-100">
      <div class="card-header"><div><h2 class="card-title" translate="no">${esc(s.teamName)}</h2><p class="card-subtitle">${mlink(s.managerId)}</p></div>
        <div class="card-actions text-end">${won ? `<span class="badge bg-green-lt mb-1">${icon("check")} Won</span>` : ""}<div class="h1 m-0 num">${f2(s.score)}</div></div></div>
      ${r?.hasLineup ? `<div class="card-body py-2 small text-secondary">${r.missed > 0.005
        ? `Left ${f1(r.missed)} points on the bench. Biggest miss: ${esc(r.worstSwap.benched.name)} (${f1(r.worstSwap.benched.pts)}) sat while ${esc(r.worstSwap.started.name)} (${f1(r.worstSwap.started.pts)}) started.`
        : `${icon("check")} Perfect lineup: no benched player outscored a starter at his position.`}</div>` : ""}
      ${s.lineup?.length ? `<div class="table-responsive"><table class="table table-vcenter card-table table-sm">
        <thead><tr><th colspan="${nc - (hasProj ? 2 : 1)}">Starters</th>${hasProj ? `<th class="text-end fw-normal" title="Sleeper’s projection before the game">Proj</th>` : ""}<th class="text-end">Pts</th></tr></thead><tbody>${rows(starters)}</tbody>
        ${bench.length ? `<thead><tr><th colspan="${nc}">Bench</th></tr></thead><tbody class="text-secondary">${rows(bench)}</tbody>` : ""}</table></div>`
        : `<div class="card-body text-secondary">No lineup data for this game.</div>`}
    </div></div>`;
  };
  return header(`${g.year} week ${g.week}${statusBadge(g)}`, {
    pretitle: `<a href="#/season/${g.year}/weeks">${g.year} weeks</a>`,
    lead: g.final ? `Decided by ${f2(margin(g))} points${g.type === "playoff" ? " in the playoffs" : ""}.` : "In progress.",
  }) + body(`${liveGame ? `<div class="card mb-4">${matchupRow(liveGame, L.started)}</div>` : ""}<div class="row row-cards">${col(g.a, g.b)}${col(g.b, g.a)}</div>`);
}

const notFound = () => body(empty("map-question", "We couldn’t find that page", "The link may be from an older version of the site.", `<a class="btn btn-primary" href="#/">Go to the home page</a>`));

// ---------- tooltip (charts) ----------
const tip = document.createElement("div");
tip.className = "viz-tip";
tip.setAttribute("role", "tooltip");
tip.hidden = true;
document.body.append(tip);
function showTip(el) {
  const [value, rest = ""] = el.dataset.tip.split("|");
  tip.replaceChildren();
  const strong = document.createElement("div");
  strong.className = "fw-bold";
  strong.textContent = value;
  tip.append(strong);
  for (const line of rest.split("\n")) {
    const d = document.createElement("div");
    d.className = "text-secondary";
    d.textContent = line;
    tip.append(d);
  }
  tip.hidden = false;
  const r = el.getBoundingClientRect();
  const left = Math.min(Math.max(8, r.left + r.width / 2 - tip.offsetWidth / 2), innerWidth - tip.offsetWidth - 8);
  const top = r.top - tip.offsetHeight - 8 < 8 ? r.bottom + 8 : r.top - tip.offsetHeight - 8;
  tip.style.left = `${left + scrollX}px`;
  tip.style.top = `${top + scrollY}px`;
}
const hideTip = () => { tip.hidden = true; };
for (const ev of ["pointerover", "focusin"]) document.addEventListener(ev, (e) => { const el = e.target.closest?.("[data-tip]"); if (el) showTip(el); });
for (const ev of ["pointerout", "focusout"]) document.addEventListener(ev, (e) => { if (e.target.closest?.("[data-tip]")) hideTip(); });

// ---------- router ----------
const TITLES = { whatif: "What if", "": "Home", seasons: "Seasons", season: "Season", managers: "Managers", manager: "Manager", stats: "Stats", records: "Record book", h2h: "Head to head", game: "Game" };

// One analytics page view per page visited (not per live refresh). Routes are grouped by page
// type ("/season/[year]/[tab]") so the dashboard can total them; the path keeps the details.
const ROUTE_SHAPES = { season: "/season/[year]/[tab]", records: "/records/[tab]", managers: "/managers/[tab]", manager: "/manager/[id]", stats: "/stats/[group]", game: "/game/[id]", whatif: "/whatif/[year]" };
function trackPageview(page, path) {
  window.va?.("pageview", { route: ROUTE_SHAPES[page] || path || "/", path: path || "/" });
}

function route({ keepScroll = false } = {}) {
  if (!H) return;
  hideTip();
  // Live refreshes re-render in place: keep open panels and the focused control.
  const open = keepScroll ? [...app.querySelectorAll("details[open][data-key]")].map((d) => d.dataset.key) : [];
  const focusKey = keepScroll ? document.activeElement?.closest?.("[data-key]")?.dataset.key : null;
  const raw = location.hash.replace(/^#/, "");
  if (raw && !raw.startsWith("/")) return; // in-page anchors
  const [path, query = ""] = raw.split("?");
  const [, page = "", a, b] = path.split("/");
  const q = new URLSearchParams(query);
  const pages = {
    "": pageHome, seasons: pageSeasons, season: () => pageSeason(a, b, q), managers: () => pageManagers(a),
    manager: () => pageManager(a, b, q), stats: () => pageStats(a, q), whatif: () => pageWhatIf(a, q), records: () => pageRecords(a), h2h: pageH2H, game: () => pageGame(a),
  };
  app.innerHTML = (pages[page] || notFound)();
  for (const el of app.querySelectorAll("[data-w]")) el.style.width = `${el.dataset.w}%`;
  // Bring the active tab into view when the tab row scrolls sideways.
  for (const ul of app.querySelectorAll(".nav-segmented-wrap, .view-switch, .metric-chips")) {
    const on = ul.querySelector(".active");
    if (on && ul.scrollWidth > ul.clientWidth) ul.scrollLeft = on.offsetLeft - ul.offsetLeft - ul.clientWidth / 2 + on.offsetWidth / 2;
  }
  for (const key of open) { const d = app.querySelector(`details[data-key="${CSS.escape(key)}"]`); if (d) d.open = true; }
  if (focusKey) app.querySelector(`[data-key="${CSS.escape(focusKey)}"] summary`)?.focus({ preventScroll: true });
  const navKey = { season: "seasons", manager: "managers", game: "seasons" }[page] ?? page;
  document.querySelectorAll("[data-nav]").forEach((n) => {
    const on = n.dataset.nav === navKey;
    n.classList.toggle("active", on);
    const a = n.querySelector("a");
    if (on) a?.setAttribute("aria-current", "page"); else a?.removeAttribute("aria-current");
  });
  document.getElementById("navbar-menu")?.classList.remove("show");
  const h1 = app.querySelector("h1")?.textContent.trim();
  document.title = `${page === "" ? "League history" : h1 || TITLES[page] || "League history"} · ${DATA.title}`;
  if (keepScroll) return;
  trackPageview(page, path);
  // Back/Forward return to where you were; new pages start at the top.
  const y = history.state?.scrollY;
  window.scrollTo(0, typeof y === "number" ? y : 0);
}

if ("scrollRestoration" in history) history.scrollRestoration = "manual";
let scrollTimer = null;
window.addEventListener("scroll", () => {
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => history.replaceState({ scrollY: window.scrollY }, ""), 120);
}, { passive: true });

document.querySelector(".skip-link")?.addEventListener("click", (e) => {
  e.preventDefault();
  app.focus();
});

// ---------- live data ----------
// All data comes from this site's API (/api/league), which reads the league database and
// brings it up to date from Sleeper when it's stale. The page asks again on the interval the
// server suggests (1 minute while games are on, 5 in season, 30 offseason); unchanged data
// comes back as a tiny 304.
const gamesLive = () => DATA?.mode === "live";
let etag = null, lastLoad = 0, pollTimer = null;
// Set when the server reports a newer deploy than the one this page loaded. The page then
// reloads at the next natural moment (a link tap, or coming back to the tab), never mid-read.
let firstBuild, newVersion = false;
const reloadIfUpdated = () => { if (newVersion) { location.reload(); return true; } return false; };
const liveStatus = document.getElementById("live-status");

const pollDelay = () => Math.max(30, DATA?.refreshSeconds || 300) * 1000;

async function fetchLeague() {
  const r = await fetch("/api/league", { headers: etag ? { "If-None-Match": etag } : {}, cache: "no-cache" });
  if (r.status === 304) return null;
  if (!r.ok) {
    const msg = await r.json().then((j) => j.error).catch(() => null);
    throw new Error(msg || `The league server returned ${r.status}`);
  }
  etag = r.headers.get("ETag");
  return r.json();
}

async function refresh() {
  clearTimeout(pollTimer);
  try {
    const next = await fetchLeague();
    lastLoad = Date.now();
    if (next) {
      const first = !H;
      const same = (k) => JSON.stringify(next[k]) === JSON.stringify(DATA[k]);
      const sameData = DATA && etag && ["seasons", "race", "whatIf", "raceHistory", "live"].every(same);
      if (firstBuild === undefined) firstBuild = next.build;
      else if (next.build && next.build !== firstBuild) newVersion = true;
      DATA = next;
      document.getElementById("brand-name").textContent = DATA.title;
      if (!sameData) {
        H = buildHistory(DATA.seasons, { managers: DATA.managers });
        route({ keepScroll: !first });
        if (!first) announce("Scores updated");
      }
    }
    setLive(null);
  } catch (e) {
    console.error(e);
    if (!H) throw e;
    setLive(e);
  }
  if (!document.hidden) pollTimer = setTimeout(refresh, pollDelay());
}

function setLive(err) {
  if (!liveStatus) return;
  const live = gamesLive();
  const at = DATA?.syncedAt ? new Date(DATA.syncedAt) : null;
  const time = at ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at) : "";
  const every = Math.round(pollDelay() / 60e3);
  const problem = err || (DATA?.warning ? new Error(DATA.warning) : null);
  liveStatus.classList.toggle("is-live", live && !problem);
  liveStatus.classList.toggle("is-error", !!problem);
  liveStatus.querySelector(".live-text").textContent = err ? "Offline, retrying" : `${live ? "Live" : "Updated"} ${time}`;
  liveStatus.title = problem ? problem.message : `Synced from Sleeper at ${time}. Checks every ${plural(every, "minute")} while this page is open.`;
  const espn = H.seasons.filter((x) => x.platform === "espn").map((x) => x.year);
  document.getElementById("footer").textContent =
    `Synced from Sleeper into the league database; this page checks every ${plural(every, "minute")} while it’s open.${espn.length ? ` ESPN seasons archived: ${espn.join(", ")}.` : ""}`;
}

const announcer = document.getElementById("announcer");
function announce(text) { if (announcer) { announcer.textContent = ""; setTimeout(() => { announcer.textContent = text; }, 50); } }

document.addEventListener("visibilitychange", () => {
  if (!H) return;
  if (document.hidden) clearTimeout(pollTimer);
  else if (reloadIfUpdated()) return;
  else if (Date.now() - lastLoad > 30e3) refresh().then(reloadIfUpdated); // just came back: safe to reload now
  else pollTimer = setTimeout(refresh, pollDelay());
});

async function main() {
  try {
    await refresh();
  } catch (e) {
    console.error(e);
    app.innerHTML = body(empty("cloud-off", "We couldn’t load the league",
      `The league server may be waking up, or your connection dropped. Try again in a moment. <span class="d-block small mt-2">Details: ${esc(e.message)}</span>`,
      `<button class="btn btn-primary" type="button" id="retry">${icon("refresh")} Try again</button>`));
    document.getElementById("retry")?.addEventListener("click", () => location.reload());
  }
}

window.addEventListener("hashchange", () => { if (!reloadIfUpdated()) route(); });
main();
