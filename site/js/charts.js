// Small SVG charts. Every label passed in must already be HTML-escaped. Colours come from
// the CSS tokens in styles.css (--s1 for a single series, the heat-* steps for sequential).

const r1 = (x) => Math.round(x * 10) / 10;

// A tiny trend line for a table cell. values: numbers (nulls skipped), drawn on [min, max].
// tip: the hover text ("value|detail" like the other charts).
export function sparkline(values, { min = 0, max = 1, w = 96, h = 28, label = "", tip = "", cls = "" } = {}) {
  const pts = values.map((v, i) => [i, v]).filter(([, v]) => v != null);
  if (pts.length < 2) return `<span class="text-secondary">–</span>`;
  const X = (i) => 2 + (i / (values.length - 1)) * (w - 6);
  const Y = (v) => h - 3 - ((Math.min(max, Math.max(min, v)) - min) / (max - min || 1)) * (h - 6);
  const d = pts.map(([i, v], k) => `${k ? "L" : "M"}${r1(X(i))} ${r1(Y(v))}`).join("");
  const [li, lv] = pts.at(-1);
  return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" role="img" aria-label="${label}" ${tip ? `tabindex="0" data-tip="${tip}"` : ""}>
    <line class="spark-base" x1="2" x2="${w - 4}" y1="${r1(Y(min))}" y2="${r1(Y(min))}"/>
    <path class="spark-line" d="${d}"/><circle class="spark-dot" cx="${r1(X(li))}" cy="${r1(Y(lv))}" r="2.5"/></svg>`;
}

// One series over time with a reference line, a tick per group (season) and a hover tip per point.
// points: [{v, group, tip}]. ref: value for the reference line.
export function lineChart(points, { ref = null, label = "", refLabel = "", fmt = (v) => String(Math.round(v)) } = {}) {
  if (points.length < 2) return "";
  const W = 640, Hh = 240, m = { l: 44, r: 16, t: 12, b: 28 };
  const vals = points.map((p) => p.v).concat(ref != null ? [ref] : []);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  const pad = Math.max(10, (hi - lo) * 0.1);
  lo = Math.floor((lo - pad) / 25) * 25; hi = Math.ceil((hi + pad) / 25) * 25;
  const X = (i) => m.l + (i / (points.length - 1)) * (W - m.l - m.r);
  const Y = (v) => Hh - m.b - ((v - lo) / (hi - lo)) * (Hh - m.t - m.b);
  const step = 25 * Math.max(1, Math.ceil((hi - lo) / 25 / 5));
  hi = lo + Math.ceil((hi - lo) / step) * step;
  const grid = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, k) => lo + k * step).map((t) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${r1(Y(t))}" y2="${r1(Y(t))}"/><text class="tick" x="${m.l - 8}" y="${r1(Y(t) + 4)}" text-anchor="end">${fmt(t)}</text>`).join("");
  const groups = [];
  points.forEach((p, i) => { if (!groups.length || groups.at(-1).g !== p.group) groups.push({ g: p.group, i }); });
  const gx = groups.map((g, k) => `${k ? `<line class="grid" x1="${r1(X(g.i))}" x2="${r1(X(g.i))}" y1="${m.t}" y2="${Hh - m.b}"/>` : ""}<text class="tick" x="${r1(X(g.i) + 4)}" y="${Hh - 8}">${g.g}</text>`).join("");
  const d = points.map((p, i) => `${i ? "L" : "M"}${r1(X(i))} ${r1(Y(p.v))}`).join("");
  const hits = points.map((p, i) => {
    const x0 = i ? (X(i - 1) + X(i)) / 2 : m.l, x1 = i < points.length - 1 ? (X(i) + X(i + 1)) / 2 : W - m.r;
    return `<g class="pt" tabindex="-1" data-tip="${p.tip}"><rect class="hit" x="${r1(x0)}" y="${m.t}" width="${r1(x1 - x0)}" height="${Hh - m.t - m.b}"/><circle class="dot" cx="${r1(X(i))}" cy="${r1(Y(p.v))}" r="4"/></g>`;
  }).join("");
  const last = points.at(-1);
  return `<figure class="viz mb-0"><div class="viz-scroll"><svg viewBox="0 0 ${W} ${Hh}" class="w-100 h-auto line-chart" role="img" aria-label="${label}">
    ${grid}${gx}
    ${ref != null ? `<line class="fair" x1="${m.l}" x2="${W - m.r}" y1="${r1(Y(ref))}" y2="${r1(Y(ref))}"/><text class="region" x="${W - m.r}" y="${r1(Y(ref) - 6)}" text-anchor="end">${refLabel}</text>` : ""}
    <path class="series" d="${d}"/>${hits}
    <circle class="end-dot" cx="${r1(X(points.length - 1))}" cy="${r1(Y(last.v))}" r="5"/>
  </svg></div></figure>`;
}

// Scatter of {x, y, tip, label?, hollow?}. Axes from the data, with optional y formatter.
export function scatter(items, { xLabel = "", yLabel = "", fx = (v) => String(v), fy = (v) => String(v), label = "", trend = null } = {}) {
  const W = 640, Hh = 360, m = { l: 48, r: 16, t: 16, b: 44 };
  const xs = items.map((d) => d.x), ys = items.map((d) => d.y);
  const nice = (lo, hi, n = 5) => {
    const span = hi - lo || 1, raw = span / n, mag = 10 ** Math.floor(Math.log10(raw));
    const st = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => span / k <= n) || raw;
    const a = Math.floor(lo / st) * st, b = Math.ceil(hi / st) * st;
    const ticks = [];
    for (let t = a; t <= b + st / 2; t += st) ticks.push(Math.round(t * 1e6) / 1e6);
    return { a, b, ticks };
  };
  const nx = nice(Math.min(...xs), Math.max(...xs)), ny = nice(Math.min(...ys), Math.max(...ys));
  const X = (v) => m.l + ((v - nx.a) / (nx.b - nx.a || 1)) * (W - m.l - m.r);
  const Y = (v) => Hh - m.b - ((v - ny.a) / (ny.b - ny.a || 1)) * (Hh - m.t - m.b);
  const grid = ny.ticks.map((t) => `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${r1(Y(t))}" y2="${r1(Y(t))}"/><text class="tick" x="${m.l - 8}" y="${r1(Y(t) + 4)}" text-anchor="end">${fy(t)}</text>`).join("")
    + nx.ticks.map((t) => `<line class="grid" x1="${r1(X(t))}" x2="${r1(X(t))}" y1="${m.t}" y2="${Hh - m.b}"/><text class="tick" x="${r1(X(t))}" y="${Hh - m.b + 18}" text-anchor="middle">${fx(t)}</text>`).join("");
  const line = trend ? `<line class="fair" x1="${r1(X(nx.a))}" y1="${r1(Y(trend.b + trend.m * nx.a))}" x2="${r1(X(nx.b))}" y2="${r1(Y(trend.b + trend.m * nx.b))}"/>` : "";
  const dots = items.map((d) => `<g class="pt" tabindex="0" role="img" aria-label="${d.tip.replace(/[|\n]/g, ". ")}" data-tip="${d.tip}">
      <circle class="hit" cx="${r1(X(d.x))}" cy="${r1(Y(d.y))}" r="12"/><circle class="dot ${d.hollow ? "live" : ""}" cx="${r1(X(d.x))}" cy="${r1(Y(d.y))}" r="5"/></g>
      ${d.label ? `<text class="dlabel" x="${r1(X(d.x) + 9)}" y="${r1(Y(d.y) + 4)}">${d.label}</text>` : ""}`).join("");
  return `<figure class="viz mb-0"><div class="viz-scroll"><svg viewBox="0 0 ${W} ${Hh}" class="w-100 h-auto" role="group" aria-label="${label}">
    ${grid}${line}
    <text class="axis" x="${(m.l + W - m.r) / 2}" y="${Hh - 6}" text-anchor="middle">${xLabel}</text>
    <text class="axis" transform="translate(13 ${(m.t + Hh - m.b) / 2}) rotate(-90)" text-anchor="middle">${yLabel}</text>
    ${dots}</svg></div></figure>`;
}

// Sequential step (1..8) for a value in [0, 1], 1 = lightest.
export const heatStep = (v) => 1 + Math.max(0, Math.min(7, Math.round(v * 7)));
