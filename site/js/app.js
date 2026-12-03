import { buildHistory, headToHead, records, rivalries, margin, POSITIONS } from "./stats.js";
import { GROUPS, METRICS, TRAITS, metric, inGroup, rankOf, f0, f1, f2, signed, pct, share, rec, ord } from "./metrics.js";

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
const teamCell = (teamKey) => `<div class="fw-medium" translate="no">${esc(teamName(teamKey))}</div><div class="small text-secondary">${mlink(teamMgr(teamKey), "text-secondary")}</div>`;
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
  return `<nav class="mb-4" aria-label="Sections"><ul class="nav nav-segmented-wrap">${items.map(([key, label, ic, href]) =>
    `<li><a class="seg-link ${key === active ? "active" : ""}" ${key === active ? `aria-current="page"` : ""} href="${href}">${icon(ic)}<span>${label}</span></a></li>`).join("")}</ul></nav>`;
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
  </div>${link ? `<div class="mt-3"><a href="#/season/${w.year}/weeks" class="fw-medium">Every week’s shotgun and top score ${icon("arrow-right")}</a></div>` : ""}`;
}

function shotgunTable(list) {
  return table([{ label: "Week", num: 1, w1: 1 }, { label: `${icon("beer", "me-1")}Shotgun of the week` }, { label: "Points", num: 1 }, { label: `${icon("crown", "me-1")}Top score` }, { label: "Points", num: 1 }],
    [...list].reverse().map((w) => [w.week, sidesCell(w.low), `<span class="fw-medium">${f2(w.low[0].score)}</span>`, sidesCell(w.high), `<span class="fw-medium">${f2(w.high[0].score)}</span>`]),
    { title: "Shotgun of the week", sub: "The lowest scorer each week shotguns a beer. Final regular season weeks; newest first." });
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
    ${H.weekly.length ? (() => { const w = H.weekly.at(-1); return section(`Week ${w.week}: shotgun and top score`, weekAwards(w, { live: onTheHook(current) })); })() : ""}
    ${section("Champions", `<div class="row row-cards">${cards.join("")}</div>`)}
    ${current ? (current.remaining.length
      ? section(`${current.year} playoff race`, raceTable(current) + `<div class="mt-3"><a href="#/season/${current.year}/race" class="fw-medium">See what every team needs ${icon("arrow-right")}</a></div>`,
        `Chances to make the top ${current.playoffTeams}, updated live as games finish.`)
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
      `<span class="${st.luck > 0.5 ? "text-green" : st.luck < -0.5 ? "text-red" : ""}">${signed(st.luck)}</span>`, ...(complete ? [t.seed ?? "–"] : [])]);
    if (!complete && i + 1 === s.playoffTeams && i + 1 < rows.length) {
      out.push({ cls: "cut-row", span: `<span class="cut-label">Playoff line</span>` });
    }
  });
  const cols = [{ label: complete ? "Finish" : "Rank", w1: 1 }, { label: "Team" }, { label: "Record", num: 1 }, { label: "Points for", num: 1 },
    { label: "All play %", num: 1, help: metric("apPct").help }, { label: "Luck", num: 1, help: metric("luck").help }, ...(complete ? [{ label: "Seed", num: 1 }] : [])];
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
    rows.push([i + 1, teamCell(t.teamKey), rec(t.stats.w, t.stats.l, t.stats.t), f2(t.stats.pf), oddsCell(r), raceBadge(r)]);
    if (i + 1 === R.N && i + 1 < s.teams.length) rows.push({ cls: "cut-row", span: `<span class="cut-label">Playoff line</span>` });
  });
  return table([{ label: "Rank", w1: 1 }, { label: "Team" }, { label: "Record", num: 1 }, { label: "Points for", num: 1 }, { label: "Playoff odds" }, { label: "Status" }], rows, { sticky: true });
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
    <p class="text-secondary text-pretty small mb-4">Odds come from ${f0(R.sims)} simulated finishes of the remaining games, based on each team’s scoring this season. <strong>Clinched</strong> and <strong>eliminated</strong> are certain: they hold for every possible result, even when the points tiebreaker goes the wrong way.${liveNow ? ` Week ${R.nextWeek} games are underway; until Sleeper finalizes the week they count as undecided, and this page updates by itself.` : ""}</p>
    <div class="row row-cards mb-4">${tile(clinched.length, "Clinched", "circle-check")}${tile(alive.length, "In the hunt", "flag")}${tile(out.length, "Eliminated", "circle-x")}</div>
    ${alive.length ? section("In the hunt", `<p class="text-secondary mb-3">Select a team to see what it needs.</p><div class="card race-card">${hunt}</div>`) : ""}
    ${clinched.length ? section("Clinched", table([{ label: "Team" }, { label: "Record", num: 1 }, { label: "Possible seeds", num: 1 }, { label: "Bye odds", num: 1 }, { label: "Status" }],
      clinched.map((r) => [teamCell(r.teamKey), rec0(r.teamKey), seedRange(r), R.BYES ? (r.clinchedBye ? "100%" : share(r.byeOdds)) : "–", raceBadge(r)]))) : ""}
    ${out.length ? section("Eliminated", table([{ label: "Team" }, { label: "Record", num: 1 }, { label: "Status" }],
      out.map((r) => [teamCell(r.teamKey), rec0(r.teamKey), raceBadge(r)]))) : ""}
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

  return part1 + part2;
}

// Top level What if page: pick a season, defaulting to the one being played (or the latest).
function pageWhatIf(year, q) {
  const list = [...H.seasons].sort((a, b) => b.year - a.year);
  const s = year ? list.find((x) => x.year === Number(year)) : list.find((x) => x.status !== "complete") || list[0];
  if (!s) return notFound();
  const vs = q.get("vs") === "average" ? "?vs=average" : "";
  return header("What if", {
    lead: "The same seasons with different rules: an extra weekly game against the league median or average, and the season replayed with 1,000 random schedules.",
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

function pageSeason(year, tab = "standings", q = new URLSearchParams()) {
  const s = H.seasons.find((x) => x.year === Number(year));
  if (!s) return notFound();
  const games = H.games.filter((g) => g.year === s.year);
  const weekCards = (list) => [...new Set(list.map((g) => g.week))].sort((a, b) => b - a).map((w) =>
    `<div class="col-md-6"><div class="card"><div class="card-header"><h3 class="card-title">Week ${w}</h3></div>
      ${gameList(list.filter((g) => g.week === w).sort((a, b) => (a.type === "playoff" ? 0 : 1) - (b.type === "playoff" ? 0 : 1)))}</div></div>`).join("");

  let content = "";
  if (tab === "standings") content = standingsTable(s);
  if (tab === "race") content = s.status === "complete" ? empty("flag", "This season is over", "", `<a class="btn" href="#/season/${s.year}/standings">See the final standings</a>`) : raceSection(s, q);
  if (tab === "stats") {
    const keys = ["pct", "ppg", "apPct", "luck", "topWeeks", "sd", "eff", "draftShare", "adds", "trades"];
    content = seasonAwards(s) + table([{ label: "Team" }, ...keys.map((k) => ({ label: metric(k).label, num: 1, help: metric(k).help }))],
      [...s.teams].sort((a, b) => b.stats.ppg - a.stats.ppg).map((t) => [teamCell(t.teamKey), ...keys.map((k) => metric(k).show(t.stats))]),
      { sticky: true, title: "Team stats", sub: "Hover or long press a column name for its definition, or see them all on the Stats page." });
  }
  if (tab === "whatif") content = whatIfSection(s, q);
  const seasonWeekly = H.weekly.filter((w) => w.year === s.year);
  if (tab === "weeks") content = games.length ? `${seasonWeekly.length ? `<div class="mb-5">${shotgunTable(seasonWeekly)}</div>` : ""}<div class="row row-cards">${weekCards(games)}</div>` : empty("calendar-week", "No games yet", "Scores show up here once week 1 starts.");
  if (tab === "playoffs") {
    const po = games.filter((g) => g.type !== "regular");
    content = po.length ? `<div class="row row-cards">${weekCards(po)}</div>` : empty("tournament", "Playoffs haven’t started", `They begin after week ${s.regularSeasonWeeks}.`, `<a class="btn" href="#/season/${s.year}/standings">See the standings</a>`);
  }
  if (tab === "draft") {
    content = s.draft.length ? table([{ label: "Pick", num: 1 }, { label: "Player" }, { label: "Position" }, { label: "Drafted by" }],
      [...s.draft].sort((a, b) => a.overall - b.overall).map((p) => [`<span class="text-secondary">${p.round}.</span>${String(p.pick).padStart(2, "0")}`,
        `<span class="fw-medium">${esc(p.name)}</span> <span class="small text-secondary">${esc(p.nfl)}</span>${p.keeper ? ` <span class="badge bg-purple-lt">Keeper</span>` : ""}`,
        posBadge(p.pos), teamCell(p.teamKey)]))
      : empty("list-details", "No draft data for this season");
  }
  if (tab === "trades") {
    content = s.trades.length ? `<div class="row row-cards">${s.trades.map((t) => `<div class="col-md-6"><div class="card h-100"><div class="card-body">
        <div class="eyebrow mb-3">${icon("arrows-exchange")} Week ${t.week}</div>
        ${Object.entries(t.received).map(([k, list]) => `<div class="mb-3"><div class="fw-medium" translate="no">${esc(teamName(k))} <span class="text-secondary fw-normal">received</span></div>
          <ul class="list-unstyled mb-0">${list.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></div>`).join("")}
      </div></div></div>`).join("")}</div>
      ${s.platform === "espn" ? `<p class="text-secondary small mt-3">${icon("info-circle")} ESPN doesn’t publish which players moved in a trade, so these come from comparing rosters week to week.</p>` : ""}`
      : empty("arrows-exchange", "No trades this season");
  }

  const T = [["standings", "Standings", "list-numbers"], ...(s.status === "complete" ? [] : [["race", "Playoff race", "flag"]]), ["stats", "Stats and awards", "chart-dots"], ["whatif", "What if", "arrows-shuffle"], ["weeks", "Weeks", "calendar-week"], ["playoffs", "Playoffs", "tournament"], ["draft", "Draft", "list-details"], ["trades", "Trades", "arrows-exchange"]];
  return header(`${s.year} season`, {
    pretitle: `<a href="#/seasons">Seasons</a>`,
    lead: `${s.teams.length} teams · ${s.regularSeasonWeeks} week regular season · ${s.playoffTeams} team playoff · ${s.platform === "espn" ? "ESPN" : "Sleeper"}`,
  }) + body(tabs(T.map(([k, l, ic]) => [k, l, ic, `#/season/${s.year}/${k}`]), tab) + content);
}

function pageManagers() {
  const list = Object.values(H.managers).sort((a, b) => a.name.localeCompare(b.name));
  return header("Managers", { lead: "Everyone who has played in the league, with their career record." }) + body(`<div class="row row-cards">${list.map((m) => {
    const s = m.stats;
    const years = m.teams.map((t) => t.year).sort();
    return `<div class="col-sm-6 col-lg-4 col-xl-3"><a class="card card-link h-100" href="#/manager/${encodeURIComponent(m.id)}"><div class="card-body">
      <div class="d-flex align-items-center gap-3 mb-3">${avatar(m, "avatar-md")}<div class="min-w-0">
        <div class="h3 mb-0" translate="no">${esc(m.name)}</div><div class="small text-secondary text-truncate" translate="no">${esc(m.teams.at(-1)?.teamName)}</div></div></div>
      <dl class="mini-dl">
        <div><dt>Record</dt><dd class="num">${rec(s.w, s.l, s.t)}</dd></div>
        <div><dt>Titles</dt><dd class="num">${s.titles ? `${icon("trophy", "text-yellow")} ${s.titles}` : "0"}</dd></div>
        <div><dt>Seasons</dt><dd class="num">${years[0]}${years.length > 1 ? `–${years.at(-1)}` : ""}</dd></div>
      </dl></div></a></div>`;
  }).join("")}</div>`);
}

function pageManager(id) {
  const m = mgr(decodeURIComponent(id));
  if (!m) return notFound();
  const s = m.stats;
  const pool = allStats();
  const traits = eligible(m) ? TRAITS.filter((t) => {
    const r = rankOf(metric(t.key), s, pool);
    return r && (t.when === "top" ? r.rank === 1 : r.rank === r.of);
  }) : [];
  const mine = H.counted.filter((g) => g.final && (g.a.managerId === m.id || g.b.managerId === m.id));
  const myScore = (g) => (g.a.managerId === m.id ? g.a : g.b).score;
  const best = [...mine].sort((a, b) => myScore(b) - myScore(a)).slice(0, 5);
  const worst = [...mine].sort((a, b) => myScore(a) - myScore(b)).slice(0, 5);
  const opps = Object.values(H.managers).filter((o) => o.id !== m.id)
    .map((o) => ({ o, h: headToHead(H, m.id, o.id) })).filter((x) => x.h.games.length);
  const net = (x) => x.h.w - x.h.l;
  const seen = opps.filter((x) => x.h.games.length >= 2).length >= 2 ? opps.filter((x) => x.h.games.length >= 2) : opps;
  const nemesis = [...seen].sort((a, b) => net(a) - net(b) || b.h.games.length - a.h.games.length)[0];
  const victim = [...seen].sort((a, b) => net(b) - net(a) || b.h.games.length - a.h.games.length)[0];

  const statCard = (g) => `<div class="col-md-6 col-xl-4"><div class="card h-100"><div class="card-header"><h3 class="card-title">${icon(g.icon, "me-2 text-secondary")}${g.label}</h3></div>
    <dl class="stat-list">${inGroup(g.key).map((x) => {
      const r = eligible(m) && x.leader !== false ? rankOf(x, s, pool) : null;
      return `<div><dt title="${esc(x.help)}">${x.label}</dt><dd><span class="num fw-medium">${x.show(s)}</span>${r ? `<span class="rank ${r.rank === 1 ? "is-first" : ""}">${ord(r.rank)}</span>` : ""}</dd></div>`;
    }).join("")}</dl></div></div>`;

  const rival = (x, label, ic, why) => x ? `<div class="col-md-6"><div class="card h-100"><div class="card-body d-flex align-items-center gap-3">
    ${avatar(x.o, "avatar-md")}<div><div class="eyebrow">${icon(ic)} ${label}</div>
    <div class="h3 mb-0">${mlink(x.o.id, "text-reset")}</div><div class="text-secondary"><span class="num">${rec(x.h.w, x.h.l, x.h.t)}</span> ${why}</div></div></div></div></div>` : "";

  return header(`<span class="d-inline-flex align-items-center gap-3">${avatar(m, "avatar-lg")}<span translate="no">${esc(m.name)}</span></span>`, {
    pretitle: `<a href="#/managers">Managers</a>`,
    lead: `${plural(s.seasons, "season")} · ${rec(s.w, s.l, s.t)} regular season · ${plural(s.titles, "title")} · ${plural(s.playoffs, "playoff trip")}`,
  }) + body(`
    ${m.confirmed ? "" : `<div class="alert alert-warning">${icon("alert-triangle", "me-1")} This manager isn’t matched across ESPN and Sleeper yet. Add them to <code>data/managers.json</code> to combine their records.</div>`}
    ${eligible(m) ? "" : `<p class="text-secondary">${icon("info-circle")} Fewer than ${MIN_GAMES} games so far, so this manager isn’t ranked yet.</p>`}
    ${traits.length ? section("Reputation", `<div class="row row-cards">${traits.map((t) => `<div class="col-sm-6 col-lg-4"><div class="card h-100"><div class="card-body d-flex gap-3">
      <span class="avatar bg-primary-lt">${icon(t.icon)}</span><div><div class="fw-medium">${t.label}</div><div class="small text-secondary">${t.why}</div></div></div></div></div>`).join("")}</div>`) : ""}
    ${section("Career stats", `<div class="row row-cards">${GROUPS.map(statCard).join("")}
      <div class="col-md-6 col-xl-4"><div class="card h-100"><div class="card-header"><h3 class="card-title">${icon("chart-pie", "me-2 text-secondary")}Starting points by position</h3></div>
        <div class="card-body">${positionBar(s)}</div></div></div></div>`, eligible(m) ? `Ranks are out of ${pool.length} managers with at least ${MIN_GAMES} games.` : "")}
    ${section("Season by season", table([{ label: "Season" }, { label: "Team" }, { label: "Record", num: 1 }, { label: "Points per game", num: 1 }, { label: "All play %", num: 1 }, { label: "Luck", num: 1 }, { label: "Lineup efficiency", num: 1 }, { label: "Finish", num: 1 }],
      [...m.teams].sort((a, b) => b.year - a.year).map((t) => {
        const ss = H.teamIndex[t.teamKey].season, st = H.teamIndex[t.teamKey].team.stats;
        return [`<a href="#/season/${t.year}" class="fw-medium">${t.year}</a>`, nm(t.teamName), rec(st.w, st.l, st.t), f2(st.ppg), pct(st.apPct), signed(st.luck), share(st.eff),
          ss.champion === t.teamKey ? `<span class="badge bg-yellow-lt">${icon("trophy")} Champion</span>` : t.finalRank && ss.status === "complete" ? ord(t.finalRank) : `<span class="badge bg-primary-lt">In progress</span>`];
      }), { sticky: true }))}
    ${opps.length ? section("Rivals", `<div class="row row-cards mb-3">
        ${rival(nemesis, "Nemesis", "skull", "against them")}${rival(victim !== nemesis ? victim : null, "Favorite opponent", "mood-happy", "against them")}</div>
      ${table([{ label: "Opponent" }, { label: "Record", num: 1 }, { label: "Points for", num: 1 }, { label: "Points against", num: 1 }],
        [...opps].sort((a, b) => net(b) - net(a)).map(({ o, h }) => [who(o.id, "avatar-xs"), `<span class="fw-medium">${rec(h.w, h.l, h.t)}</span>`, f2(h.pf), f2(h.pa)]))}`) : ""}
    ${section("Best and worst games", `<div class="row row-cards">
      <div class="col-lg-6"><div class="card"><div class="card-header"><h3 class="card-title">Highest scores</h3></div>${gameList(best, m.id)}</div></div>
      <div class="col-lg-6"><div class="card"><div class="card-header"><h3 class="card-title">Lowest scores</h3></div>${gameList(worst, m.id)}</div></div></div>`)}
  `);
}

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
  const key = cols.some((c) => c.key === q.get("sort")) ? q.get("sort") : g.sort;
  const mk = metric(key);
  const dir = q.get("dir") === "asc" || q.get("dir") === "desc" ? q.get("dir") : mk.better === "low" ? "asc" : "desc";
  const items = scope === "career"
    ? Object.values(H.managers).map((m) => ({ s: m.stats, label: who(m.id), dim: !eligible(m) }))
    : H.seasons.flatMap((ss) => ss.teams.filter((t) => t.stats.games).map((t) => ({
      s: t.stats, label: `${teamCell(t.teamKey)}`, year: ss.year, live: ss.status !== "complete", m: teamMgr(t.teamKey) })));
  items.sort((a, b) => {
    const va = mk.value(a.s), vb = mk.value(b.s);
    if (va == null) return 1; if (vb == null) return -1;
    return (dir === "asc" ? 1 : -1) * (va - vb);
  });
  const href = (k, d, sc = scope) => `#/stats/${g.key}?sort=${k}&dir=${d}${sc === "season" ? "&scope=season" : ""}`;
  const scopeSwitch = `<div class="btn-group" role="group" aria-label="Scope">
    <a class="btn ${scope === "career" ? "active" : ""}" href="${href(key, dir, "career")}" ${scope === "career" ? `aria-current="true"` : ""}>Career</a>
    <a class="btn ${scope === "season" ? "active" : ""}" href="${href(key, dir, "season")}" ${scope === "season" ? `aria-current="true"` : ""}>Single season</a></div>`;
  const tbl = table([{ label: scope === "career" ? "Manager" : "Team" }, ...(scope === "season" ? [{ label: "Season", num: 1 }] : []),
    ...cols.map((c) => ({ label: c.label, num: 1, sort: c.key, help: c.help }))],
    items.map((x) => ({ cls: x.dim ? "text-secondary" : "", cells: [x.label, ...(scope === "season" ? [`${x.year}${x.live ? `<span class="visually-hidden"> in progress</span>*` : ""}`] : []), ...cols.map((c) => c.show(x.s))] })),
    { sticky: true, sortState: { key, dir, href } });
  const chart = g.key === "luck" ? `<div class="card mb-4"><div class="card-header"><div><h2 class="card-title">Who got lucky?</h2>
      <p class="card-subtitle">Actual win % against all play win % for every team season.</p></div></div><div class="card-body">${luckScatter(
        H.seasons.flatMap((ss) => ss.teams.filter((t) => t.stats.games >= 4).map((t) => ({ s: t.stats, m: teamMgr(t.teamKey), year: ss.year, live: ss.status !== "complete" }))))}</div></div>` : "";
  const glossary = `<div class="card mt-4"><div class="card-header"><h2 class="card-title">How these are calculated</h2></div>
    <dl class="glossary">${cols.map((c) => `<div><dt>${c.label}</dt><dd>${c.help}</dd></div>`).join("")}</dl></div>`;
  return head + body(nav + `<p class="text-secondary mb-3 text-pretty">${g.intro}</p>${chart}
    <div class="d-flex flex-wrap align-items-center gap-3 mb-3">${scopeSwitch}<span class="small text-secondary">Select a column name to sort.${scope === "career" ? ` Grey rows have under ${MIN_GAMES} games.` : " * Season in progress."}</span></div>
    ${tbl}${glossary}`);
}

function pageRecords() {
  const R = records(H, 5);
  const gLink = (g) => `<a href="#/game/${g.id}" class="text-secondary text-nowrap">${g.year} · Week ${g.week}</a>`;
  const team = (s) => `<div class="fw-medium" translate="no">${esc(s.teamName)}</div><div class="small text-secondary" translate="no">${esc(mgr(s.managerId).name)}</div>`;
  const sideRow = (x) => [`<span class="fw-bold">${f2(x.me.score)}</span>`, team(x.me), `<span class="small text-secondary">vs <span translate="no">${esc(x.opp.teamName)}</span> ${f2(x.opp.score)}</span>`, gLink(x.g)];
  const gRow = (g, v) => [`<span class="fw-bold">${v}</span>`, `<div translate="no">${esc(g.a.teamName)} <span class="num">${f2(g.a.score)}</span></div><div translate="no">${esc(g.b.teamName)} <span class="num">${f2(g.b.score)}</span></div>`, gLink(g)];
  const sRow = (x, v) => [`<span class="fw-bold">${v}</span>`, teamCell(x.t.teamKey), `<span class="text-secondary">${x.s.year}${x.s.status === "complete" ? "" : " (so far)"}</span>`];
  const card = (title, sub, headers, rows) => `<div class="col-lg-6">${table(headers.map((h, i) => ({ label: h, num: i === 0 })), rows, { title, sub })}</div>`;
  const streak = (x) => [`<span class="fw-bold">${x.s.n}</span>`, who(x.m.id, "avatar-xs"), `<span class="small text-secondary">${x.s.from.year} week ${x.s.from.week} to ${x.s.to.year} week ${x.s.to.week}</span>`];
  const pickRow = (p) => [`<span class="fw-bold">${f1(p.started)}</span>`, `<span class="fw-medium">${esc(p.name)}</span> ${posBadge(p.pos)}`, `<span class="small">Round ${p.round}, ${p.year}</span>`, teamCell(p.teamKey)];

  const tally = {};
  for (const w of H.weekly) {
    for (const x of w.low) (tally[x.managerId] ||= { lo: 0, hi: 0, worst: null }).lo += 1;
    for (const x of w.high) (tally[x.managerId] ||= { lo: 0, hi: 0, worst: null }).hi += 1;
  }
  const weeksPlayed = (id) => H.weekly.filter((w) => H.finalGames.some((g) => g.year === w.year && g.week === w.week && g.type === "regular" && (g.a.managerId === id || g.b.managerId === id))).length;
  const shotgunRows = Object.entries(tally).sort((a, b) => b[1].lo - a[1].lo || a[1].hi - b[1].hi)
    .map(([id, t]) => [`<span class="text-nowrap">${who(id, "avatar-xs")}</span>`, `<span class="fw-bold">${t.lo}</span>`, t.hi, f0(weeksPlayed(id))]);
  const shotgunBoard = table([{ label: "Manager" }, { label: `${icon("beer", "me-1")}Shotguns`, num: 1 }, { label: `${icon("crown", "me-1")}Top scores`, num: 1 }, { label: "Weeks played", num: 1 }], shotgunRows,
    { title: "Shotgun leaderboard", sub: `Weeks as the league’s lowest scorer (and highest), all time. ${plural(H.weekly.length, "week")} so far.` });

  return header("Record book", { lead: "The best, worst and strangest moments in league history. Regular season and title bracket games only." }) + body(`
    ${section("Shotgun of the week", shotgunBoard)}
    ${section("Single games", `<div class="row row-cards">
      ${card("Highest scores", "", ["Points", "Team", "Opponent", "Game"], R.highScores.map(sideRow))}
      ${card("Lowest scores", "", ["Points", "Team", "Opponent", "Game"], R.lowScores.map(sideRow))}
      ${card("Lucky wins", "Lowest scores that still won.", ["Points", "Team", "Opponent", "Game"], R.luckyWins.map(sideRow))}
      ${card("Unlucky losses", "Highest scores that still lost.", ["Points", "Team", "Opponent", "Game"], R.unluckyLosses.map(sideRow))}
      ${card("Biggest blowouts", "", ["Margin", "Score", "Game"], R.blowouts.map((g) => gRow(g, f2(margin(g)))))}
      ${card("Closest games", "", ["Margin", "Score", "Game"], R.nailbiters.map((g) => gRow(g, f2(margin(g)))))}
      ${card("Shootouts", "Most combined points.", ["Total", "Score", "Game"], R.shootouts.map((g) => gRow(g, f2(g.a.score + g.b.score))))}
      ${card("Best playoff games", "", ["Points", "Team", "Opponent", "Game"], R.playoffScores.map(sideRow))}
    </div>`)}
    ${section("Players and lineups", `<div class="row row-cards">
      ${card("Best player games", "Starters only.", ["Points", "Player", "Team", "Game"], R.playerGames.map((x) =>
        [`<span class="fw-bold">${f2(x.pts)}</span>`, `${esc(x.name)} ${posBadge(x.pos)}`, nm(x.side.teamName), gLink(x.g)]))}
      ${card("Left on the bench in a loss", "Best benched player in a game his team lost.", ["Points", "Player", "Team", "Lost by"], R.benchHeartbreak.map((x) =>
        [`<span class="fw-bold">${f2(x.player.pts)}</span>`, `${esc(x.player.name)} ${posBadge(x.player.pos)}`, nm(x.me.teamName),
          `<a href="#/game/${x.g.id}" class="num">${f2(x.opp.score - x.me.score)}</a>${x.player.pts > x.opp.score - x.me.score ? ` <span class="badge bg-red-lt">Would have won</span>` : ""}`]))}
      ${card("Biggest lineup mistakes", "Most points lost by starting the wrong players in one game.", ["Lost", "Team", "Worst call", "Game"], R.blunders.map((x) =>
        [`<span class="fw-bold">${f1(x.r.missed)}</span>`, team(x.me), `<span class="small">Benched ${esc(x.r.worstSwap.benched.name)} (${f1(x.r.worstSwap.benched.pts)}) for ${esc(x.r.worstSwap.started.name)} (${f1(x.r.worstSwap.started.pts)})</span>`, gLink(x.g)]))}
      ${card("Sharpest lineups in a season", "Lineup efficiency over a full season.", ["Efficiency", "Team", "Season"], R.bestEff.map((x) => sRow(x, share(x.t.stats.eff))))}
    </div>`)}
    ${section("Seasons", `<div class="row row-cards">
      ${card("Most points per game", "", ["Per game", "Team", "Season"], R.seasonPF.map((x) => sRow(x, f2(x.t.stats.ppg))))}
      ${card("Toughest schedules", "Most points allowed per game.", ["Per game", "Team", "Season"], R.seasonPA.map((x) => sRow(x, f2(x.t.stats.papg))))}
      ${card("Luckiest seasons", "Most wins above what the scores deserved.", ["Luck", "Team", "Season"], R.luckiest.map((x) => sRow(x, signed(x.t.stats.luck))))}
      ${card("Unluckiest seasons", "Most wins below what the scores deserved.", ["Luck", "Team", "Season"], R.unluckiest.map((x) => sRow(x, signed(x.t.stats.luck))))}
      ${card("Busiest on the wire", "Pickups plus trades.", ["Moves", "Team", "Season"], R.mostMoves.map((x) => sRow(x, x.t.stats.adds + x.t.stats.trades)))}
    </div>`)}
    ${section("Streaks", `<div class="row row-cards">
      ${card("Longest winning streaks", "", ["Wins", "Manager", "From"], R.winStreaks.map(streak))}
      ${card("Longest losing streaks", "", ["Losses", "Manager", "From"], R.lossStreaks.map(streak))}
    </div>`)}
    ${section("Draft", `<div class="row row-cards">
      ${card("Steals", "Round 6 or later, by points scored as a starter for the team that drafted him.", ["Points", "Player", "Pick", "Drafted by"], R.steals.map(pickRow))}
      ${card("Busts", "Rounds 1 and 2, fewest points as a starter for the team that drafted him.", ["Points", "Player", "Pick", "Drafted by"], R.busts.map(pickRow))}
    </div>`, "Completed seasons only.")}
  `);
}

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
  const col = (s, o) => {
    const won = s.score > o.score;
    const r = row.find((x) => x.teamKey === s.teamKey);
    const starters = (s.lineup || []).filter((p) => p.starter), bench = (s.lineup || []).filter((p) => !p.starter);
    const rows = (list) => list.map((p) => `<tr><td class="w-1">${posBadge(p.pos)}</td>
      <td>${esc(p.name)} <span class="small text-secondary">${esc(p.nfl)}</span></td><td class="text-end num fw-medium">${f2(p.pts)}</td></tr>`).join("");
    return `<div class="col-lg-6"><div class="card h-100">
      <div class="card-header"><div><h2 class="card-title" translate="no">${esc(s.teamName)}</h2><p class="card-subtitle">${mlink(s.managerId)}</p></div>
        <div class="card-actions text-end">${won ? `<span class="badge bg-green-lt mb-1">${icon("check")} Won</span>` : ""}<div class="h1 m-0 num">${f2(s.score)}</div></div></div>
      ${r?.hasLineup ? `<div class="card-body py-2 small text-secondary">${r.missed > 0.005
        ? `Left ${f1(r.missed)} points on the bench. Biggest miss: ${esc(r.worstSwap.benched.name)} (${f1(r.worstSwap.benched.pts)}) sat while ${esc(r.worstSwap.started.name)} (${f1(r.worstSwap.started.pts)}) started.`
        : `${icon("check")} Perfect lineup: no benched player outscored a starter at his position.`}</div>` : ""}
      ${s.lineup?.length ? `<div class="table-responsive"><table class="table table-vcenter card-table table-sm">
        <thead><tr><th colspan="3">Starters</th></tr></thead><tbody>${rows(starters)}</tbody>
        ${bench.length ? `<thead><tr><th colspan="3">Bench</th></tr></thead><tbody class="text-secondary">${rows(bench)}</tbody>` : ""}</table></div>`
        : `<div class="card-body text-secondary">No lineup data for this game.</div>`}
    </div></div>`;
  };
  return header(`${g.year} week ${g.week}${statusBadge(g)}`, {
    pretitle: `<a href="#/season/${g.year}/weeks">${g.year} weeks</a>`,
    lead: `Decided by ${f2(margin(g))} points${g.type === "playoff" ? " in the playoffs" : ""}.`,
  }) + body(`<div class="row row-cards">${col(g.a, g.b)}${col(g.b, g.a)}</div>`);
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
const ROUTE_SHAPES = { season: "/season/[year]/[tab]", manager: "/manager/[id]", stats: "/stats/[group]", game: "/game/[id]", whatif: "/whatif/[year]" };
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
    "": pageHome, seasons: pageSeasons, season: () => pageSeason(a, b, q), managers: pageManagers,
    manager: () => pageManager(a), stats: () => pageStats(a, q), whatif: () => pageWhatIf(a, q), records: pageRecords, h2h: pageH2H, game: () => pageGame(a),
  };
  app.innerHTML = (pages[page] || notFound)();
  for (const el of app.querySelectorAll("[data-w]")) el.style.width = `${el.dataset.w}%`;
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
      const sameData = DATA && etag && JSON.stringify(next.seasons) === JSON.stringify(DATA.seasons) && JSON.stringify(next.race) === JSON.stringify(DATA.race) && JSON.stringify(next.whatIf) === JSON.stringify(DATA.whatIf);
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
