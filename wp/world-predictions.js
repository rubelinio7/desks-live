/* Everything-to-Predictions v2 (Phase 1, live on desks-live since 28 Dec 2026). DISPLAY ONLY.
   Mounts a "Predictions" subview inside the top-nav Prediction tab and a compact 5-row breaking strip
   in the News Feed tab. Data: locked/trade/world_predictions.json (AES-GCM encrypted by the supervisor
   cycle; decrypts like the other dashboard datasets). My View stays in localStorage
   "wwd-wp-myview-v1" and is keyed by the unchanged v1 scenario ids. */
(function () {
  "use strict";
  if (window.__wwdWorldPredictionsV2) return;
  window.__wwdWorldPredictionsV2 = true;

  var BASE = "/desks-live";
  var DATA = BASE + "/locked/trade/world_predictions.json";
  var LS_VIEW = "wwd-wp-myview-v1";
  var LS_SUB = "wwd-wpv2-subview";
  var DOMAINS = [
    ["all", "All"], ["credit_risk", "Credit Risk"], ["geopolitics", "Geopolitics"], ["trade_tech", "Trade & Tech"],
    ["macro_rates", "Macro & Rates"], ["energy", "Energy"], ["metals_fx", "Metals / FX"], ["crypto", "Crypto"],
    ["equity_direction", "Equity direction"], ["single_name", "Single name"], ["positioning", "Positioning"]
  ];
  var DOMAIN_LABEL = {};
  DOMAINS.forEach(function (d) { DOMAIN_LABEL[d[0]] = d[1]; });
  var HORIZONS = ["all", "H1", "H5", "H20", "W1", "M1", "Q", "Y", "DATED"];
  var STATUSES = ["open", "candidate", "all"];

  var S = {
    data: null, err: null, loadedAt: 0, sub: "predictions",
    f: { domain: "all", horizon: "all", edge: "any", status: "open", theme: "all", source: "all", q: "" },
    sort: { key: "default", dir: -1 }, explain: {}, modal: null, treeRoot: null, heatV1: false, limit: 60
  };
  try { var sv = localStorage.getItem(LS_SUB); if (sv === "direction" || sv === "predictions") S.sub = sv; } catch (e) {}

  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]; }); }
  function pct(p) { return p == null ? "\u2014" : (Math.round(p * 1000) / 10).toFixed(1) + "%"; }
  function pp(x) { if (x == null) return "\u2014"; var v = Math.round(x * 10) / 10; return (v > 0 ? "+" : "") + v.toFixed(1) + " pp"; }
  function clsPp(x) { return x == null ? "" : x > 0 ? "up" : x < 0 ? "dn" : ""; }
  function num(x, d) { if (x == null || isNaN(x)) return "\u2014"; return Number(x).toFixed(d == null ? 2 : d); }
  function ageLabel(isoOrMs, nowMs) {
    if (isoOrMs == null) return "\u2014";
    var t;
    if (typeof isoOrMs === "number") t = isoOrMs < 1e12 ? isoOrMs * 1000 : isoOrMs;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(String(isoOrMs))) t = new Date(isoOrMs + "T21:00:00Z").getTime();
    else t = new Date(isoOrMs).getTime();
    if (isNaN(t)) return "\u2014";
    var m = Math.max(0, Math.floor(((nowMs || Date.now()) - t) / 60000));
    if (m < 1) return "just now";
    if (m < 60) return m + " min ago";
    var h = Math.floor(m / 60), mm = m % 60;
    if (h < 24) return mm > 0 ? h + " h " + mm + " min ago" : h + " h ago";
    var d = Math.floor(h / 24), rh = h % 24;
    return rh > 0 ? d + " d " + rh + " h ago" : d + " d ago";
  }
  function cyTime(ms) { return new Date(ms).toLocaleString("en-GB", { timeZone: "Asia/Nicosia", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false }); }
  function cyDate(iso) { if (!iso) return "\u2014"; var t = new Date(String(iso).length === 10 ? iso + "T12:00:00Z" : iso); return isNaN(t) ? String(iso) : t.toLocaleDateString("en-GB", { timeZone: "Asia/Nicosia", day: "numeric", month: "short", year: "numeric" }); }

  function loadViews() { try { return JSON.parse(localStorage.getItem(LS_VIEW) || "{}") || {}; } catch (e) { return {}; } }
  function saveViews(v) { try { localStorage.setItem(LS_VIEW, JSON.stringify(v)); } catch (e) {} }
  function myView(r) {
    var v = loadViews();
    var ids = [r.id].concat(r.legacy_ids || []);
    for (var i = 0; i < ids.length; i++) if (v[ids[i]] && typeof v[ids[i]].p === "number") return v[ids[i]];
    return null;
  }

  function b64(s) { var bin = atob(s); var u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  async function decrypt(env) {
    var pw = null; try { pw = localStorage.getItem("wwd-uw-pw"); } catch (e) {}
    if (!pw) throw new Error("Locked");
    var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    var key = await crypto.subtle.deriveKey({ name: "PBKDF2", salt: b64(env.salt), iterations: env.iter || 310000, hash: "SHA-256" }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(env.iv) }, key, b64(env.ct));
    var buf = pt;
    if (env.gz) { var ds = new DecompressionStream("gzip"); buf = await new Response(new Blob([pt]).stream().pipeThrough(ds)).arrayBuffer(); }
    return JSON.parse(new TextDecoder().decode(buf));
  }
  async function load() {
    try {
      var res = await fetch(DATA + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      var o = await res.json();
      if (o && o.alg && o.ct) o = await decrypt(o);
      S.data = o; S.err = null; S.loadedAt = Date.now();
    } catch (e) { S.err = String(e && e.message || e); }
    renderAll();
  }

  function rows() { var d = S.data; if (!d) return []; return (d.scenarios || []).concat(d.predictions || []); }
  function byId(id) { var rs = rows(); for (var i = 0; i < rs.length; i++) if (rs[i].id === id) return rs[i]; return null; }
  function P(r, k) { var s = r.probabilities && r.probabilities[k]; return s && s.p != null ? s.p : null; }
  function slotReason(r, k) { var s = r.probabilities && r.probabilities[k]; return (s && s.null_reason) || ""; }
  function res(r) { return r.resolution || {}; }
  function themesOf(r) {
    var out = [];
    (r.impacts || []).forEach(function (im) { (im.themes || im.wallets || []).forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); }); });
    ((r.action || {}).themes || []).forEach(function (t) { if (out.indexOf(t) < 0) out.push(t); });
    return out;
  }
  function quoteTime(r) { return (r.freshness && r.freshness.quote_updated) || (r.market && r.market.updated) || r.updated || null; }

  // ---------------- charts ----------------
  function chart(r, w, h, big) {
    var pts = (r.history || []).filter(function (p) { return p && p[1] != null; });
    var cls = big ? "wpv2-bigchart" : "wpv2-spark";
    if (pts.length < 2) {
      return '<svg class="' + cls + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none"><text x="4" y="' + (h / 2 + 3) + '" fill="#8b93a3" font-size="' + (big ? 12 : 9) + '">History builds with each refresh</text></svg>';
    }
    var prob = (r.history_kind || "probability") === "probability";
    var t0 = pts[0][0], t1 = pts[pts.length - 1][0];
    (r.news_markers || []).forEach(function (m) { if (m && m.t != null && m.t > t1 && m.t - t1 < 14 * 86400) t1 = m.t; });
    if (t1 <= t0) t1 = t0 + 1;
    var pad = big ? 46 : 2, padR = big ? 10 : 2, padT = big ? 10 : 3, padB = big ? 22 : 3;
    var ys = pts.map(function (p) { return p[1]; });
    var ymin = Math.min.apply(null, ys), ymax = Math.max.apply(null, ys);
    if (prob && big) { ymin = 0; ymax = 1; }
    else { var span = Math.max(prob ? 0.04 : 1e-6, ymax - ymin); ymin -= span * 0.12; ymax += span * 0.12; if (prob) { ymin = Math.max(0, ymin); ymax = Math.min(1, ymax); } }
    if (ymax - ymin < 1e-9) ymax = ymin + 1;
    var X = function (t) { return pad + (t - t0) / (t1 - t0) * (w - pad - padR); };
    var Y = function (v) { return padT + (1 - (v - ymin) / (ymax - ymin)) * (h - padT - padB); };
    var d = pts.map(function (p, i) { return (i ? "L" : "M") + X(p[0]).toFixed(1) + " " + Y(p[1]).toFixed(1); }).join(" ");
    var color = r.domain === "credit_risk" ? "#fb923c" : prob ? "#f5b942" : "#38bdf8";
    var out = '<svg class="' + cls + '" viewBox="0 0 ' + w + ' ' + h + '" ' + (big ? 'style="width:100%;height:auto"' : 'preserveAspectRatio="none"') + ' role="img" aria-label="History: ' + esc(r.title) + '">';
    if (big) {
      for (var g = 0; g <= 4; g++) {
        var v = ymin + (ymax - ymin) * g / 4, y = Y(v).toFixed(1);
        var lab = prob ? Math.round(v * 100) + "%" : (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(2));
        out += '<line x1="' + pad + '" x2="' + (w - padR) + '" y1="' + y + '" y2="' + y + '" stroke="rgba(255,255,255,.07)"/><text x="' + (pad - 5) + '" y="' + (Number(y) + 3) + '" text-anchor="end" fill="#8b93a3" font-size="10">' + lab + '</text>';
      }
      for (var i = 0; i <= 4; i++) { var t = t0 + (t1 - t0) * i / 4; out += '<text x="' + X(t).toFixed(1) + '" y="' + (h - 6) + '" text-anchor="middle" fill="#8b93a3" font-size="10">' + esc(cyTime(t * 1000)) + '</text>'; }
    }
    out += '<path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="' + (big ? 2 : 1.5) + '"/>';
    var nm = 0;
    (r.news_markers || []).forEach(function (m) {
      if (m.t == null || m.t < t0 || m.t > t1) return;
      nm++;
      var x = X(m.t).toFixed(1);
      out += '<line class="wpv2-marker" x1="' + x + '" x2="' + x + '" y1="' + padT + '" y2="' + (h - padB) + '" stroke="' + ((m.sev || 0) >= 2 ? "rgba(251,113,133,.8)" : "rgba(125,211,252,.6)") + '" stroke-width="1" stroke-dasharray="2 2"><title>' + esc(cyTime(m.t * 1000)) + " \u00b7 " + esc(m.headline) + '</title></line>';
      if (big) out += '<circle cx="' + x + '" cy="' + (padT + 3) + '" r="3" fill="' + ((m.sev || 0) >= 2 ? "#fb7185" : "#7dd3fc") + '"><title>' + esc(m.headline) + '</title></circle>';
    });
    var last = pts[pts.length - 1];
    out += '<circle cx="' + X(last[0]).toFixed(1) + '" cy="' + Y(last[1]).toFixed(1) + '" r="' + (big ? 3.5 : 2.2) + '" fill="' + color + '"/>';
    out += "</svg>";
    return out;
  }

  // ---------------- explanation tiles ----------------
  var EX = {
    panel: { title: "Predictions (Everything-to-Predictions v2)", what: "One list of falsifiable claims from prediction markets, the direction model, insider clusters, credit-risk series and dated calendar events.",
      how: "The generator reads free venue prices, prediction.json, cached dashboard files and free FRED credit series. It writes a probability only when a venue, the direction model, a counted base rate or a cached AI forecast produced one. AI forecasts are refreshed by the Grok CLI; some cached cores may still show an older model name in the AI column until Grok refreshes them.",
      read: "Five numbers: Market, Model, AI, My View and Blend. An em dash means that slot has no basis; no probability is invented.",
      use: "Compare the columns before a catalyst. The action chip is a review label. Display only. Nothing here places an order." },
    filters: { title: "Filters", what: "Domain, horizon, edge, status, theme, source and text filters.", how: "Filters combine with AND. The Credit Risk chip shows only the credit-risk domain.", read: "The counter shows 'n of total'.", use: "Start with Credit Risk or a theme to focus on one book." },
    table: { title: "Prediction table", what: "One row per prediction.", how: "Default sort: open first, then largest absolute Blend-minus-Market edge, then grade. Click a column header to sort.", read: "Edge = Blend minus Market in percentage points. Grade A-F is data quality, not confidence. Every row has a sparkline and a ? explanation.", use: "Click a row to open the drilldown with resolution rule, evidence, history and causal links." },
    blend: { title: "Blend", what: "The server's combined probability.", how: "Weighted log-odds average. AI is capped at 15% until 30 event resolutions exist. The direction model gets weight 0 where its own file says edge: false. A lone base rate enters only with n >= 200.", read: "If Blend equals the base rate, the model had no weight.", use: "Until the leaderboard shows Blend beating the market, prefer Market for events and the base rate for index direction." },
    credit: { title: "Credit Risk domain", what: "Falsifiable claims about credit spreads, financial stress, bank lending standards, the yield curve, recession, bank failure and credit downgrades.",
      how: "Free FRED series: HY OAS (BAMLH0A0HYM2), IG OAS (BAMLC0A0CM), CCC & lower OAS (BAMLH0A3HYC), STLFSI4, NFCI, T10Y2Y, T10Y3M, SLOOS (DRTSCILM), plus Baa spread (BAA10Y). Base rates are counted from non-overlapping historical windows and withheld when fewer than 30 windows exist. Recession, bank-failure and downgrade odds come from Polymarket.",
      read: "Percentile = share of the series history at or below today. CCC OAS near its highs while IG is calm means distress is concentrated in the weakest borrowers. Widening spreads = risk-off.",
      use: "Watch CCC leading HY wider, STLFSI4 crossing 0 and rising recession odds together. Causal links point to equity, tech, semis and crypto risk-off. Display only." },
    heat: { title: "Sector & theme heat-map (uncertainty weighted)", what: "Net impact of open predictions on each sector / theme, plus a Credit Risk row.", how: "Weight = p x (1 - p) x relevance x magnitude, signed by the impact direction. Near-certain markets carry little uncertainty and no longer dominate.", read: "Bar length = gross weight; colour = sign (green supportive, red negative).", use: "Use as a map of where unresolved uncertainty sits. Toggle 'v1 weight' to compare with the old p-weighted view." },
    tree: { title: "Causal tree", what: "Parent -> child links between predictions.", how: "Edges come from causal/edges.json: geo event-study priors and hand-drawn credit cascade edges. Propagation is OFF in Phase 1.", read: "Dashed edges have confidence < 0.35 and are labelled 'not in the blend'.", use: "See which downstream predictions a shock could touch. Display only." },
    calendar: { title: "Catalyst calendar (next 30 days)", what: "Dated catalysts, resolutions and supply events.", how: "Built only from dates already written down: core catalysts, market deadlines, SPCX lock-up / index calendar, macro dates.", read: "Each item links to its prediction.", use: "Plan reviews around dated events." },
    leader: { title: "Calibration & Brier leaderboard", what: "Brier scores for Market, Model, AI, My View and Blend.", how: "The first logged probability is scored, not the last.", read: "0 is perfect, 0.25 is a coin flip, lower is better. UNTESTED = fewer than 60 scored rows.", use: "Do not change sizing from a single resolved bet." },
    levels: { title: "Credit levels", what: "Latest values of the credit and financial-stress series.", how: "Downloaded from FRED fredgraph.csv (free, no key) and cached.", read: "Percentile is within each series' own history (ICE OAS series: about 3 years).", use: "Compare today's level with its median and the 20-observation change." },
    strip: { title: "Breaking predictions", what: "Five open predictions with fresh headline markers or large moves.", how: "Ranked by recent markers and absolute 1-hour / 1-day market moves.", read: "Shows Blend (or Market) next to the claim.", use: "Click a row to open it in the Prediction tab." }
  };
  function tile(key, ex, title) {
    ex = ex || EX[key];
    if (!ex) return "";
    return '<div class="wpv2-tile" data-explain-tile="' + esc(title || ex.title || key) + '"><b>' + esc(title || ex.title || key) + '</b>' +
      '<div><span>What it is:</span> ' + esc(ex.what) + '</div><div><span>How it works:</span> ' + esc(ex.how) + '</div>' +
      '<div><span>How to read it:</span> ' + esc(ex.read) + '</div><div><span>How to use it:</span> ' + esc(ex.use) + '</div></div>';
  }
  function qbtn(key, label) {
    return '<button type="button" class="wpv2-q" data-explain="' + esc(key) + '" aria-expanded="' + (S.explain[key] ? "true" : "false") + '" title="Explain">' + (label || "?") + '</button>';
  }
  function rowExplain(r) {
    var m = r.market || {};
    var ai = (r.probabilities && r.probabilities.ai) || {};
    var w = ((r.probabilities && r.probabilities.blend) || {}).weights || {};
    var reasons = ["market", "model", "ai", "base_rate"].filter(function (k) { return P(r, k) == null; }).map(function (k) { return k + ": " + (slotReason(r, k) || "no data"); }).join("; ");
    return {
      what: (r.claim && r.claim.text) || r.title,
      how: "Market is " + (m.source ? m.source + " \u2014 " + (m.label || "") : "none") + ". Model: " + pct(P(r, "model")) + ". AI: " + (ai.p != null ? (ai.model || "cached") + " " + pct(ai.p) : "not run") +
        ". Base rate: " + pct(P(r, "base_rate")) + (((r.probabilities || {}).base_rate || {}).n ? " (n=" + r.probabilities.base_rate.n + ")" : "") +
        ". Blend weights: " + (Object.keys(w).map(function (k) { return k + " " + w[k]; }).join(", ") || "none") + ".",
      read: "Edge is Blend minus Market. \u2014 means that slot has no basis" + (reasons ? " (" + reasons + ")" : "") + ". Grade " + ((r.quality || {}).grade || "") + ": " + ((r.quality || {}).grade_why || ""),
      use: "Confirm: " + (r.confirm || "\u2014") + " Kill: " + (r.kill || "\u2014") + " Action on screen: " + ((r.action || {}).code || "WATCH") + ". Display only."
    };
  }

  // ---------------- filters & sorting ----------------
  function filtered() {
    var f = S.f;
    return rows().filter(function (r) {
      if (f.domain !== "all" && r.domain !== f.domain) return false;
      if (f.horizon !== "all" && res(r).horizon_bucket !== f.horizon) return false;
      if (f.status !== "all" && r.status !== f.status) return false;
      if (f.source !== "all" && r.source_class !== f.source && r.converter !== f.source) return false;
      if (f.theme !== "all" && themesOf(r).indexOf(f.theme) < 0) return false;
      var e = (r.edges_pp || {}).blend_minus_market;
      if (f.edge === "5" && !(e != null && Math.abs(e) >= 5)) return false;
      if (f.edge === "10" && !(e != null && Math.abs(e) >= 10)) return false;
      if (f.edge === "mb") { var mo = P(r, "model"), b = P(r, "base_rate"); if (!(mo != null && b != null && Math.abs(mo - b) >= 0.02)) return false; }
      if (f.q) {
        var hay = (r.title + " " + ((r.claim || {}).text || "") + " " + r.id + " " + (r.ticker || "")).toLowerCase();
        if (hay.indexOf(f.q.toLowerCase()) < 0) return false;
      }
      return true;
    });
  }
  function sortRows(list) {
    var k = S.sort.key, dir = S.sort.dir;
    var gradeRank = { A: 0, B: 1, C: 2, D: 3, F: 4 };
    function val(r) {
      if (k === "market") return P(r, "market");
      if (k === "model") return P(r, "model");
      if (k === "ai") return P(r, "ai");
      if (k === "base") return P(r, "base_rate");
      if (k === "blend") return P(r, "blend");
      if (k === "edge") { var e = (r.edges_pp || {}).blend_minus_market; return e == null ? null : Math.abs(e); }
      if (k === "grade") return gradeRank[(r.quality || {}).grade];
      if (k === "title") return r.title;
      return null;
    }
    return list.slice().sort(function (a, b) {
      if (k === "default") {
        var ao = a.status === "open" ? 0 : 1, bo = b.status === "open" ? 0 : 1;
        if (ao !== bo) return ao - bo;
        var ap = a.pin ? 0 : 1, bp = b.pin ? 0 : 1;
        if (ap !== bp) return ap - bp;
        var ae = (a.edges_pp || {}).blend_minus_market, be = (b.edges_pp || {}).blend_minus_market;
        ae = ae == null ? -1 : Math.abs(ae); be = be == null ? -1 : Math.abs(be);
        if (ae !== be) return be - ae;
        return (gradeRank[(a.quality || {}).grade] || 0) - (gradeRank[(b.quality || {}).grade] || 0);
      }
      var va = val(a), vb = val(b);
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      if (typeof va === "string") return dir * va.localeCompare(vb);
      return dir * (vb - va) * -1;
    });
  }

  // ---------------- render pieces ----------------
  function overview() {
    var rs = rows(), now = Date.now();
    var open = rs.filter(function (r) { return r.status === "open"; }).length;
    var cand = rs.filter(function (r) { return r.status === "candidate"; }).length;
    var moved = rs.filter(function (r) { return r.market && Math.abs(r.market.d1_pp || 0) >= 3; }).length;
    var aid = rs.filter(function (r) { return r.kind === "core" && r.edge_ai_pp != null && Math.abs(r.edge_ai_pp) >= 5; }).length;
    var credit = rs.filter(function (r) { return r.domain === "credit_risk" && r.status === "open"; }).length;
    var resolved = ((S.data || {}).calibration || {}).resolved || 0;
    var tiles = [
      ["Open", open, "Predictions with a deadline and status open."],
      ["Candidates", cand, "Rows without a contract, evidence-only rows, calendar events and off-topic discoveries."],
      ["Moved 24 h", moved, "Markets whose price moved at least 3 pp in 24 h."],
      ["AI disagreements", aid, "Core scenarios where AI differs from Market by at least 5 pp."],
      ["Credit Risk open", credit, "Open credit-risk predictions."],
      ["Resolved", resolved, "Resolved event predictions scored so far."],
      ["Age", ageLabel(S.data.generated_at, now), "Age of this payload."]
    ];
    return '<div class="wpv2-overview">' + tiles.map(function (t, i) {
      return '<div class="wpv2-stat' + (t[0] === "Credit Risk open" ? " credit" : "") + '"><div class="k">' + esc(t[0]) + ' <span class="wpv2-q sm" title="' + esc(t[2]) + '">?</span></div><div class="v">' + esc(t[1]) + '</div></div>';
    }).join("") + '</div><div class="wpv2-note">Display only. Nothing here places an order.</div>';
  }

  function creditLevels() {
    var c = (S.data || {}).credit_risk || {};
    var lv = c.levels || {};
    var order = [["BAMLH0A0HYM2", "HY OAS"], ["BAMLC0A0CM", "IG OAS"], ["BAMLH0A3HYC", "CCC & lower OAS"], ["CCC_HY_RATIO", "CCC / HY ratio"],
      ["BAA10Y", "Baa - 10Y"], ["STLFSI4", "St. Louis Fed stress"], ["NFCI", "Chicago Fed NFCI"], ["T10Y2Y", "10Y-2Y curve"], ["T10Y3M", "10Y-3M curve"], ["DRTSCILM", "SLOOS net tightening"]];
    var hist = c.history || {};
    var hkey = { BAMLH0A0HYM2: "hy", BAMLC0A0CM: "ig", BAMLH0A3HYC: "ccc", CCC_HY_RATIO: "ccc_hy", BAA10Y: "baa", STLFSI4: "stlfsi", NFCI: "nfci", T10Y2Y: "t10y2y", T10Y3M: "t10y3m", DRTSCILM: "sloos" };
    var cards = order.filter(function (o) { return lv[o[0]]; }).map(function (o) {
      var s = lv[o[0]];
      var spark = chart({ history: hist[hkey[o[0]]] || [], history_kind: "series", domain: "credit_risk", title: o[1] }, 150, 34, false);
      var pc = s.pct;
      return '<div class="wpv2-level" data-level="' + o[0] + '"><div class="k">' + esc(o[1]) + '</div><div class="v">' + num(s.current, Math.abs(s.current) < 1 ? 3 : 2) + '</div>' +
        '<div class="m">pct ' + (pc == null ? "\u2014" : Math.round(pc)) + ' \u00b7 median ' + num(s.median, 2) + ' \u00b7 \u039420 obs ' + (s.chg_20 == null ? "\u2014" : (s.chg_20 > 0 ? "+" : "") + num(s.chg_20, 2)) + '</div>' +
        '<div class="m">as of ' + esc(s.asof) + ' (' + esc(ageLabel(s.asof)) + ')</div>' + spark + '</div>';
    }).join("");
    var heads = (c.headlines || []).slice(0, 6).map(function (h) { return '<li><span class="t">' + esc(ageLabel(h.t)) + '</span> ' + esc(h.headline) + ' <span class="src">' + esc(h.source || "") + '</span></li>'; }).join("");
    var ra = c.rating_actions || {};
    return '<section class="wpv2-credit" data-credit-levels="1"><div class="wpv2-h"><h3>Credit Risk \u2014 live levels</h3>' + qbtn("levels") + qbtn("credit", "Credit Risk ?") +
      '<span class="wpv2-muted">Macro stress: ' + esc(c.macro_stress_status || "\u2014") + ' \u00b7 credit pillar ' + (c.p1_credit_active ? "ACTIVE" : "not triggered") +
      ' \u00b7 rating actions: ' + (ra.downgrade || 0) + ' downgrades / ' + (ra.upgrade || 0) + ' upgrades</span></div>' +
      (S.explain.levels ? tile("levels") : "") + (S.explain.credit ? tile("credit") : "") +
      '<div class="wpv2-levels">' + cards + '</div>' +
      (heads ? '<details class="wpv2-heads"><summary>Credit / default / downgrade headlines (' + (c.headlines || []).length + ')</summary><ul>' + heads + '</ul></details>' : "") + '</section>';
  }

  function filters(total, shown) {
    var f = S.f;
    var chips = DOMAINS.map(function (d) {
      var n = d[0] === "all" ? rows().length : rows().filter(function (r) { return r.domain === d[0]; }).length;
      return '<button type="button" class="wpv2-chip' + (f.domain === d[0] ? " on" : "") + (d[0] === "credit_risk" ? " credit" : "") + '" data-domain="' + d[0] + '">' + esc(d[1]) + ' <span>' + n + '</span></button>';
    }).join("");
    function sel(name, opts, cur) {
      return '<select data-filter="' + name + '">' + opts.map(function (o) { var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(v) + '"' + (String(cur) === String(v) ? " selected" : "") + '>' + esc(l) + '</option>'; }).join("") + '</select>';
    }
    var themes = {};
    rows().forEach(function (r) { themesOf(r).forEach(function (t) { themes[t] = 1; }); });
    var sources = {};
    rows().forEach(function (r) { sources[r.source_class] = 1; });
    return '<div class="wpv2-filters"><div class="wpv2-chips" data-domain-chips="1">' + chips + '</div>' +
      '<div class="wpv2-frow">' +
      '<label>Horizon ' + sel("horizon", HORIZONS, f.horizon) + '</label>' +
      '<label>Edge ' + sel("edge", [["any", "Any"], ["5", "|Blend - Market| >= 5 pp"], ["10", "|Blend - Market| >= 10 pp"], ["mb", "Model disagrees with base rate"]], f.edge) + '</label>' +
      '<label>Status ' + sel("status", [["open", "Open"], ["candidate", "Candidate"], ["all", "All"]], f.status) + '</label>' +
      '<label>Theme ' + sel("theme", ["all"].concat(Object.keys(themes).sort()), f.theme) + '</label>' +
      '<label>Source ' + sel("source", ["all"].concat(Object.keys(sources).sort()), f.source) + '</label>' +
      '<label>Search <input type="search" data-filter="q" value="' + esc(f.q) + '" placeholder="title, claim, ticker"/></label>' +
      qbtn("filters") + '<span class="wpv2-count">' + shown + ' of ' + total + '</span></div>' +
      (S.explain.filters ? tile("filters") : "") + '</div>';
  }

  function mvCell(r) {
    var mv = myView(r);
    return '<input class="wpv2-mv" type="number" min="0" max="100" step="1" data-mv="' + esc(r.id) + '" value="' + (mv ? esc(mv.p) : "") + '" placeholder="\u2014" aria-label="My View percent"/>';
  }

  function table() {
    var all = rows();
    var list = sortRows(filtered());
    var shown = list.slice(0, S.limit);
    function th(k, label) { return '<th data-sort="' + k + '" class="' + (S.sort.key === k ? "sorted" : "") + '">' + label + '</th>'; }
    var body = shown.map(function (r) {
      var e = (r.edges_pp || {}).blend_minus_market;
      var ai = (r.probabilities && r.probabilities.ai) || {};
      var legacy = ai.legacy_cached ? ' <span class="wpv2-legacy" title="Older cached AI forecast, kept and marked until Grok refreshes it.">cached older model</span>' : "";
      var md = r.model_detail || {};
      var untested = md.scoreboard_untested ? ' <span class="wpv2-muted">UNTESTED</span>' : "";
      var ek = "row-" + r.id;
      var base = P(r, "base_rate");
      return '<tr class="wpv2-row' + (r.domain === "credit_risk" ? " credit" : "") + '" data-id="' + esc(r.id) + '" data-domain="' + esc(r.domain) + '">' +
        '<td class="t"><div class="ti">' + esc(r.title) + ' ' + qbtn(ek) + '</div><div class="cl">' + esc((r.claim || {}).text || "") + '</div>' +
        (r.relevance_note ? '<div class="wpv2-muted">' + esc(r.relevance_note) + '</div>' : "") + '</td>' +
        '<td><span class="wpv2-dom ' + esc(r.domain) + '">' + esc(DOMAIN_LABEL[r.domain] || r.domain) + '</span></td>' +
        '<td class="hz">' + esc(res(r).horizon_bucket || "\u2014") + '<div class="wpv2-muted">' + esc(cyDate(res(r).deadline)) + '</div></td>' +
        '<td class="n">' + pct(P(r, "market")) + '</td>' +
        '<td class="n">' + pct(P(r, "model")) + untested + '</td>' +
        '<td class="n">' + pct(ai.p) + legacy + '</td>' +
        '<td class="n" title="' + esc(((r.probabilities || {}).base_rate || {}).label || slotReason(r, "base_rate")) + '">' + pct(base) + '</td>' +
        '<td class="n mv">' + mvCell(r) + '</td>' +
        '<td class="n b">' + pct(P(r, "blend")) + '</td>' +
        '<td class="n ' + clsPp(e) + '">' + pp(e) + '</td>' +
        '<td><span class="wpv2-grade g' + esc((r.quality || {}).grade) + '" title="' + esc((r.quality || {}).grade_why || "") + '">' + esc((r.quality || {}).grade || "") + '</span></td>' +
        '<td class="sp">' + chart(r, 120, 28, false) + '</td>' +
        '<td class="age">' + esc(ageLabel(quoteTime(r))) + '</td>' +
        '<td><span class="wpv2-status ' + esc(r.status) + '">' + esc(r.status) + '</span></td></tr>' +
        (S.explain[ek] ? '<tr class="wpv2-exrow"><td colspan="14">' + tile(ek, rowExplain(r), r.title) + '</td></tr>' : "");
    }).join("");
    return '<section class="wpv2-tablewrap"><div class="wpv2-h"><h3>Predictions</h3>' + qbtn("table") + qbtn("blend", "Blend ?") + '</div>' +
      (S.explain.table ? tile("table") : "") + (S.explain.blend ? tile("blend") : "") +
      '<div class="wpv2-scroll"><table class="wpv2-table"><thead><tr>' + th("title", "Title") + '<th>Domain</th><th>Horizon</th>' + th("market", "Market") + th("model", "Model") + th("ai", "AI") + th("base", "Base rate") +
      '<th>My View</th>' + th("blend", "Blend") + th("edge", "Edge") + th("grade", "Grade") + '<th>History</th><th>Age</th><th>Status</th></tr></thead><tbody>' +
      (body || '<tr><td colspan="14" class="wpv2-muted">No predictions match these filters.</td></tr>') + '</tbody></table></div>' +
      (list.length > shown.length ? '<button type="button" class="wpv2-more" data-more="1">Show more (' + (list.length - shown.length) + ' hidden)</button>' : "") + '</section>';
  }

  function heatmap() {
    var hs = (S.data.heatmap || []);
    var max = Math.max.apply(null, hs.map(function (h) { return Math.abs(S.heatV1 && h.v1_gross != null ? h.v1_gross : h.gross) || 0; }).concat([0.001]));
    return '<details class="wpv2-panel" open><summary>Sector & theme heat-map ' + qbtn("heat") + '</summary>' + (S.explain.heat ? tile("heat") : "") +
      '<div class="wpv2-muted">' + esc(S.data.heatmap_method || "") + ' <button type="button" class="wpv2-chip" data-heatv1="1">' + (S.heatV1 ? "Show v2 weight" : "v1 weight") + '</button></div>' +
      '<div class="wpv2-heat">' + hs.map(function (h) {
        var net = S.heatV1 && h.v1_net != null ? h.v1_net : h.net;
        var gross = S.heatV1 && h.v1_gross != null ? h.v1_gross : h.gross;
        var w = Math.min(100, Math.abs(gross) / max * 100);
        return '<div class="wpv2-hrow' + (h.sector === "Credit Risk" ? " credit" : "") + '" data-heat="' + esc(h.sector) + '"><div class="nm">' + esc(h.sector) + '</div>' +
          '<div class="bar"><i class="' + (net >= 0 ? "pos" : "neg") + '" style="width:' + w.toFixed(1) + '%"></i></div><div class="val ' + (net >= 0 ? "up" : "dn") + '">' + num(net, 2) + '</div>' +
          '<div class="drv">' + (h.drivers || []).slice(0, 3).map(function (d) { return '<a href="#" data-open="' + esc(d.id) + '">' + esc(d.title) + ' (' + num(d.pct, 1) + '%)</a>'; }).join(" \u00b7 ") + '</div></div>';
      }).join("") + '</div></details>';
  }

  function treeNode(id, depth, seen) {
    var r = byId(id);
    if (!r || depth > 3 || seen[id]) return "";
    seen[id] = 1;
    var kids = ((r.links || {}).children || []);
    return '<li><a href="#" data-open="' + esc(id) + '">' + esc(r.title) + '</a> <span class="wpv2-muted">' + pct(P(r, "blend") != null ? P(r, "blend") : P(r, "market")) + '</span>' +
      (kids.length ? '<ul>' + kids.map(function (c) {
        var cid = c.dst, cr = byId(cid);
        var weak = (c.confidence || 0) < 0.35;
        return '<li class="' + (weak ? "weak" : "") + '"><span class="edge">sign ' + (c.sign > 0 ? "+" : "") + c.sign + ' \u00b7 strength ' + c.strength + ' \u00b7 conf ' + c.confidence + (weak ? " \u00b7 not in the blend" : "") + '</span> ' +
          (cr ? treeNode(cid, depth + 1, seen) .replace(/^<li>/, "").replace(/<\/li>$/, "") : esc(cid)) + '</li>';
      }).join("") + '</ul>' : "") + '</li>';
  }
  function tree() {
    var roots = S.treeRoot ? [S.treeRoot] : ["us-cuba", "china-retaliation", "mideast-hormuz", "credit:ccc-oas:widen-100bp:20s", "credit:hy-oas:widen-50bp:20s", "credit:mkt:us-recession-2027"];
    return '<details class="wpv2-panel"' + (S.treeRoot ? " open" : "") + '><summary>Causal tree ' + qbtn("tree") + '</summary>' + (S.explain.tree ? tile("tree") : "") +
      '<div class="wpv2-muted">Propagation is OFF in Phase 1. ' + (S.treeRoot ? '<button type="button" class="wpv2-chip" data-treereset="1">Reset roots</button>' : "") + '</div>' +
      '<ul class="wpv2-tree">' + roots.map(function (id) { return treeNode(id, 0, {}); }).join("") + '</ul></details>';
  }

  function calendar() {
    var c = S.data.calendar || {};
    var byDate = {};
    (c.items || []).forEach(function (it) { (byDate[it.date] = byDate[it.date] || []).push(it); });
    var days = Object.keys(byDate).sort();
    return '<details class="wpv2-panel"><summary>Catalyst calendar, next 30 days (' + esc(cyDate(c.window_start)) + ' \u2013 ' + esc(cyDate(c.window_end)) + ') ' + qbtn("calendar") + '</summary>' +
      (S.explain.calendar ? tile("calendar") : "") + '<div class="wpv2-cal">' + days.map(function (d) {
        return '<div class="day"><div class="dt">' + esc(cyDate(d)) + '</div>' + byDate[d].map(function (it) {
          return '<div class="it ' + esc(it.kind) + '"><a href="#" data-open="' + esc(it.id) + '">' + esc(it.text) + '</a></div>';
        }).join("") + '</div>';
      }).join("") + '</div>' + ((c.later || []).length ? '<div class="wpv2-muted">Later: ' + c.later.map(function (x) { return (x.date ? esc(cyDate(x.date)) + " " : "") + '<a href="#" data-open="' + esc(x.id) + '">' + esc(x.text) + '</a>'; }).join(" \u00b7 ") + '</div>' : "") + '</details>';
  }

  function leaderboard() {
    var lb = S.data.leaderboard || {};
    var ev = lb.event_book || {};
    function b(x) { return x == null ? '<span class="wpv2-muted">not scored</span>' : num(x, 4); }
    var live = (lb.direction_book_live || []).map(function (x) {
      return '<tr><td>Direction book, live horizon ' + esc(x.horizon) + (x.untested ? ' <span class="wpv2-muted">UNTESTED</span>' : "") + ' (n=' + esc(x.n) + ')</td><td>\u2014</td><td>' + b(x.model_brier) + '</td><td>\u2014</td><td class="wpv2-muted">browser only</td><td>\u2014</td><td>base ' + b(x.base_brier) + ' \u00b7 always-up ' + b(x.always_brier) + '</td></tr>';
    }).join("");
    var bins = (lb.reliability_bins || []).map(function (c) {
      return '<div class="wpv2-rel"><b>SPY h' + esc(c.horizon) + ' reliability</b>' + (c.bins || []).map(function (x) {
        return '<div class="bin"><span>p ' + num(x.p_mean * 100, 1) + '%</span><i style="width:' + Math.round(x.y_freq * 100) + '%"></i><span>up ' + num(x.y_freq * 100, 1) + '% (n=' + x.n + ')</span></div>';
      }).join("") + '</div>';
    }).join("");
    return '<details class="wpv2-panel"><summary>Calibration & Brier leaderboard ' + qbtn("leader") + '</summary>' + (S.explain.leader ? tile("leader") : "") +
      '<div class="wpv2-scroll"><table class="wpv2-table small"><thead><tr><th>Book</th><th>Market</th><th>Model</th><th>AI</th><th>My View</th><th>Blend</th><th>Reference</th></tr></thead><tbody>' +
      '<tr><td>Event book (' + esc(ev.status || "") + ')</td><td>' + b(ev.market) + '</td><td>' + b(ev.model) + '</td><td>' + b(ev.ai) + '</td><td class="wpv2-muted">browser only</td><td>' + b(ev.blend) + '</td><td></td></tr>' +
      live + '</tbody></table></div><div class="wpv2-rels">' + bins + '</div><div class="wpv2-muted">' + esc(lb.note || "") + '</div></details>';
  }

  function renderSubview() {
    if (!S.data) return '<div class="wpv2-muted">' + (S.err ? "Predictions did not load: " + esc(S.err) : "Loading predictions\u2026") + '</div>';
    var showCredit = S.f.domain === "credit_risk";
    return '<div class="wpv2-h top"><h2>Predictions</h2>' + qbtn("panel") + '</div>' + (S.explain.panel ? tile("panel") : "") +
      overview() + filters(rows().length, filtered().length) + (showCredit ? creditLevels() : "") + table() +
      heatmap() + tree() + calendar() + leaderboard();
  }

  // ---------------- modal ----------------
  function modalHtml(r) {
    var pr = r.probabilities || {};
    var mv = myView(r);
    var boxes = [["Market", P(r, "market"), slotReason(r, "market")], ["Model", P(r, "model"), slotReason(r, "model")],
      ["AI", P(r, "ai"), slotReason(r, "ai")], ["Base rate", P(r, "base_rate"), slotReason(r, "base_rate") || ((pr.base_rate || {}).label || "")],
      ["My View", mv ? mv.p / 100 : null, "browser only"], ["Blend", P(r, "blend"), (pr.blend || {}).null_reason || (pr.blend || {}).note || ""]];
    var ai = pr.ai || {};
    var rr = res(r);
    var links = r.links || {};
    function linkList(arr, key) {
      if (!arr || !arr.length) return '<div class="wpv2-muted">none</div>';
      return '<ul>' + arr.map(function (l) { var id = l[key]; var o = byId(id); return '<li><a href="#" data-open="' + esc(id) + '">' + esc(o ? o.title : id) + '</a> <span class="wpv2-muted">sign ' + (l.sign > 0 ? "+" : "") + l.sign + ' \u00b7 strength ' + l.strength + ' \u00b7 conf ' + l.confidence + ((l.confidence || 0) < 0.35 ? " \u00b7 not in the blend" : "") + '</span><div class="ev">' + esc(l.evidence || "") + '</div></li>'; }).join("") + '</ul>';
    }
    var evid = (r.evidence && r.evidence.length ? r.evidence : (r.news_markers || []).map(function (m) { return { t: m.t, text: m.headline, source: m.source, kind: "headline" }; }));
    var ek = "modal-" + r.id;
    return '<div class="wpv2-modal" role="dialog" aria-modal="true" data-modal="' + esc(r.id) + '"><div class="wpv2-mbox">' +
      '<div class="wpv2-mhead"><div><span class="wpv2-dom ' + esc(r.domain) + '">' + esc(DOMAIN_LABEL[r.domain] || r.domain) + '</span> <span class="wpv2-status ' + esc(r.status) + '">' + esc(r.status) + '</span> <span class="wpv2-grade g' + esc((r.quality || {}).grade) + '">' + esc((r.quality || {}).grade) + '</span>' +
      (ai.legacy_cached ? ' <span class="wpv2-legacy">AI: cached older model, kept until Grok refreshes it</span>' : "") +
      '<h3>' + esc(r.title) + '</h3></div><div><button type="button" class="wpv2-q" data-explain="' + esc(ek) + '">?</button> <button type="button" class="wpv2-close" data-close="1">Close</button></div></div>' +
      (S.explain[ek] ? tile(ek, rowExplain(r), r.title) : "") +
      '<section><h4>Claim</h4><p>' + esc((r.claim || {}).text || "") + '</p>' + ((r.claim || {}).proxy_note ? '<p class="wpv2-muted">' + esc(r.claim.proxy_note) + '</p>' : "") +
      '<h4>Resolution rule</h4><p data-rule="1">' + esc(rr.rule || "\u2014") + '</p><p class="wpv2-muted">Oracle: ' + esc(rr.oracle || "\u2014") + (rr.oracle_ref && rr.oracle_ref.url ? ' \u00b7 <a href="' + esc(rr.oracle_ref.url) + '" target="_blank" rel="noopener">source</a>' : "") +
      ' \u00b7 Deadline: ' + esc(cyDate(rr.deadline)) + ' \u00b7 Horizon: ' + esc(rr.horizon_bucket || "\u2014") + (rr.horizon_label ? " (" + esc(rr.horizon_label) + ")" : "") + '</p></section>' +
      '<section class="wpv2-boxes">' + boxes.map(function (b) { return '<div class="pb" data-slot="' + esc(b[0]) + '"><div class="k">' + esc(b[0]) + '</div><div class="v">' + pct(b[1]) + '</div><div class="m">' + esc(b[1] == null ? b[2] : (b[0] === "AI" && ai.model ? ai.model : b[2] || "")) + '</div></div>'; }).join("") + '</section>' +
      '<section class="wpv2-mvrow"><label>My View (%) <input class="wpv2-mv" type="number" min="0" max="100" data-mv="' + esc(r.id) + '" value="' + (mv ? esc(mv.p) : "") + '"/></label>' +
      (mv && P(r, "market") != null ? ' <span>My View minus Market: <b class="' + clsPp(mv.p - P(r, "market") * 100) + '">' + pp(mv.p - P(r, "market") * 100) + '</b></span>' : "") + '</section>' +
      (r.levels && r.levels.length ? '<section><h4>Levels</h4><div class="wpv2-lvls">' + r.levels.map(function (l) { return '<span class="lv"><b>' + esc(l.label) + '</b> ' + esc(l.value) + (l.pct != null ? ' <span class="wpv2-muted">pct ' + Math.round(l.pct) + '</span>' : "") + (l.note ? ' <span class="wpv2-muted">' + esc(l.note) + '</span>' : "") + '</span>'; }).join("") + '</div></section>' : "") +
      (r.tiers && r.tiers.names ? '<section><h4>Tiers</h4><div class="wpv2-tiers">' + (r.tiers.ai || []).map(function (t) { return '<span>' + esc(t.name) + ' ' + pct(t.p) + '</span>'; }).join(" \u00b7 ") + '</div><p class="wpv2-muted">' + esc(r.tiers.note || "") + '</p></section>' : "") +
      '<section><h4>History \u2014 ' + esc(r.history_label || "probability") + (r.history_unit && r.history_unit !== "probability" ? " (" + esc(r.history_unit) + ")" : "") + '</h4>' + chart(r, 760, 240, true) +
      '<div class="wpv2-muted">Dashed lines = headline / evidence markers' + ((r.news_markers || []).length ? " (" + r.news_markers.length + ")" : "") + '.</div></section>' +
      '<section><h4>Evidence timeline</h4>' + (evid.length ? '<ul class="wpv2-evid">' + evid.slice().reverse().map(function (e) { return '<li><span class="t">' + esc(e.t ? (typeof e.t === "number" ? cyTime(e.t * 1000) : cyTime(new Date(e.t).getTime())) : "") + '</span> <span class="kd">' + esc(e.kind || "") + '</span> ' + esc(e.text || e.headline || "") + ' <span class="src">' + esc(e.source || "") + '</span>' + (e.applied ? "" : ' <span class="wpv2-muted">(not applied to the probability)</span>') + '</li>'; }).join("") + '</ul>' : '<div class="wpv2-muted">No evidence recorded yet.</div>') + '</section>' +
      '<section class="wpv2-links"><div><h4>Causal parents</h4>' + linkList(links.parents, "src") + '</div><div><h4>Causal children</h4>' + linkList(links.children, "dst") + '</div></section>' +
      '<section><h4>Portfolio impacts</h4>' + ((r.impacts || []).length ? '<table class="wpv2-table small"><thead><tr><th>Sector</th><th>Themes</th><th>Dir</th><th>Magnitude</th><th>Lag</th><th>Tickers</th></tr></thead><tbody>' + r.impacts.map(function (im) { return '<tr><td>' + esc(im.sector) + '</td><td>' + esc((im.themes || im.wallets || []).join(", ")) + '</td><td>' + (im.dir > 0 ? "+" : "") + esc(im.dir) + '</td><td>' + esc(im.magnitude || "") + '</td><td>' + esc(im.lag || "") + '</td><td>' + esc((im.tickers || []).join(", ")) + '</td></tr>'; }).join("") + '</tbody></table>' : '<div class="wpv2-muted">No impact mapping.</div>') + '</section>' +
      '<section class="wpv2-ck"><div><h4>Confirm</h4><p>' + esc(r.confirm || "\u2014") + '</p></div><div><h4>Kill</h4><p>' + esc(r.kill || "\u2014") + '</p></div></section>' +
      '<section class="wpv2-muted">Action on screen: ' + esc((r.action || {}).code || "WATCH") + ' \u00b7 Display only, no orders. Updated ' + esc(ageLabel(quoteTime(r))) + '.</section>' +
      '</div></div>';
  }
  function openModal(id) {
    var r = byId(id); if (!r) return;
    S.modal = id;
    var host = document.getElementById("wwd-wpv2-modal-host");
    if (!host) { host = document.createElement("div"); host.id = "wwd-wpv2-modal-host"; document.body.appendChild(host); }
    host.innerHTML = modalHtml(r);
  }
  function closeModal() { S.modal = null; var host = document.getElementById("wwd-wpv2-modal-host"); if (host) host.innerHTML = ""; }

  // ---------------- breaking strip ----------------
  function stripRows() {
    var rs = rows().filter(function (r) { return r.status === "open"; });
    function score(r) {
      var s = 0;
      var mk = r.news_markers || [];
      if (mk.length) { var last = Math.max.apply(null, mk.map(function (m) { return m.t || 0; })); if (Date.now() / 1000 - last < 36 * 3600) s += 3; }
      if (r.market) s += Math.abs(r.market.d1h_pp || 0) + Math.abs(r.market.d1_pp || 0) / 2;
      if (r.kind === "core") s += 2;
      if (r.domain === "credit_risk") s += 1.5;
      return s;
    }
    var sorted = rs.slice().sort(function (a, b) { return score(b) - score(a); });
    var out = [], creditTaken = false;
    sorted.forEach(function (r) { if (out.length < 5) { out.push(r); if (r.domain === "credit_risk") creditTaken = true; } });
    if (!creditTaken) {
      var c = sorted.filter(function (r) { return r.domain === "credit_risk"; })[0];
      if (c) out[out.length - 1] = c;
    }
    return out;
  }
  function renderStrip() {
    if (!S.data) return '<div class="wpv2-muted">' + (S.err ? "Predictions strip did not load: " + esc(S.err) : "Loading\u2026") + '</div>';
    var list = stripRows();
    return '<div class="wpv2-h"><h3>Breaking predictions</h3>' + qbtn("strip") + '<a class="wpv2-link" href="' + BASE + '/?tab=prediction&sub=predictions">Open Predictions \u2192</a></div>' +
      (S.explain.strip ? tile("strip") : "") +
      '<ol class="wpv2-strip">' + list.map(function (r) {
        var p = P(r, "blend") != null ? P(r, "blend") : P(r, "market") != null ? P(r, "market") : P(r, "base_rate");
        var mk = (r.news_markers || []).slice(-1)[0];
        return '<li data-strip-id="' + esc(r.id) + '"><a href="#" data-open="' + esc(r.id) + '"><span class="wpv2-dom ' + esc(r.domain) + '">' + esc(DOMAIN_LABEL[r.domain] || r.domain) + '</span> <b>' + esc(r.title) + '</b></a>' +
          '<span class="p">' + pct(p) + '</span><span class="sp">' + chart(r, 90, 22, false) + '</span>' +
          '<span class="mk wpv2-muted">' + (mk ? esc(mk.headline) : esc(ageLabel(quoteTime(r)))) + '</span></li>';
      }).join("") + '</ol>';
  }

  // ---------------- mounting ----------------
  function findNewsGrid() {
    var hs = document.querySelectorAll("h2");
    for (var i = 0; i < hs.length; i++) if ((hs[i].textContent || "").trim() === "UW News Feed") return hs[i].closest("div.grid") || hs[i].closest("section");
    return null;
  }
  function isPredictionTab() { return /[?&]tab=prediction/.test(location.search); }
  function predictionHost() {
    // Only <main>. Falling back to document.body hid the global tab bar
    // (and every other body child) on the Predictions subview.
    return document.querySelector("main");
  }
  function isGlobalChrome(node) {
    if (!node || node.nodeType !== 1) return false;
    if (node.id === "wwd-global-nav" || node.id === "wwd-wpv2-subnav" || node.id === "wwd-wpv2-root") return true;
    if (node.getAttribute && node.getAttribute("data-wwd-global-nav")) return true;
    if (node.querySelector && node.querySelector("#wwd-global-nav, [data-wwd-global-nav]")) return true;
    return false;
  }
  function ensureMounted() {
    // News feed strip
    var grid = findNewsGrid();
    if (grid && !document.getElementById("wwd-wpv2-strip")) {
      var s = document.createElement("div");
      s.id = "wwd-wpv2-strip"; s.className = "wpv2-root wpv2-stripwrap";
      grid.parentNode.insertBefore(s, grid);
      s.innerHTML = renderStrip();
    }
    // Prediction tab subview
    if (isPredictionTab()) {
      var host = predictionHost();
      if (!host) return;
      var bar = document.getElementById("wwd-wpv2-subnav");
      if (!bar) {
        bar = document.createElement("div");
        bar.id = "wwd-wpv2-subnav"; bar.className = "wpv2-root wpv2-subnav";
        var header = host.querySelector(":scope > header");
        if (header && header.nextSibling) host.insertBefore(bar, header.nextSibling);
        else if (header) host.appendChild(bar);
        else host.insertBefore(bar, host.firstChild);
      }
      var root = document.getElementById("wwd-wpv2-root");
      if (!root) {
        root = document.createElement("div");
        root.id = "wwd-wpv2-root"; root.className = "wpv2-root";
        bar.parentNode.insertBefore(root, bar.nextSibling);
      }
      renderSubnav();
      applySub();
    } else {
      // The predictions subview sets inline display:none on <main>'s children.
      // A tab click only pushStates, so undo that takeover or the old panel
      // stays on screen after the highlighted tab has changed.
      releasePredictionHost();
    }
  }
  function releasePredictionHost() {
    var host = predictionHost();
    if (host) {
      Array.prototype.forEach.call(host.children, function (c) {
        if (!c.getAttribute || c.getAttribute("data-wpv2-hidden") !== "1") return;
        c.style.display = "";
        c.removeAttribute("data-wpv2-hidden");
      });
    }
    var bar = document.getElementById("wwd-wpv2-subnav");
    if (bar) bar.style.display = "none";
    var root = document.getElementById("wwd-wpv2-root");
    if (root) root.style.display = "none";
  }
  function renderSubnav() {
    var bar = document.getElementById("wwd-wpv2-subnav");
    if (!bar) return;
    bar.style.display = "";
    bar.innerHTML = '<div class="seg" role="tablist"><button type="button" role="tab" data-sub="direction" class="' + (S.sub === "direction" ? "on" : "") + '">Direction model</button>' +
      '<button type="button" role="tab" data-sub="predictions" class="' + (S.sub === "predictions" ? "on" : "") + '">Predictions</button></div>' +
      '<span class="wpv2-muted">Everything-to-Predictions v2</span>';
  }
  function directionNodes() {
    var host = predictionHost();
    if (!host) return [];
    return Array.prototype.filter.call(host.children, function (c) { return !isGlobalChrome(c); });
  }
  function applySub() {
    var root = document.getElementById("wwd-wpv2-root");
    if (!root) return;
    var hide = S.sub === "predictions";
    directionNodes().forEach(function (n) { n.style.display = hide ? "none" : ""; n.setAttribute("data-wpv2-hidden", hide ? "1" : "0"); });
    root.style.display = hide ? "" : "none";
    if (hide) root.innerHTML = renderSubview();
  }
  function renderAll() {
    var strip = document.getElementById("wwd-wpv2-strip");
    if (strip) strip.innerHTML = renderStrip();
    if (isPredictionTab()) { renderSubnav(); applySub(); }
    if (S.modal) openModal(S.modal);
  }

  document.addEventListener("click", function (ev) {
    var t = ev.target.closest ? ev.target.closest("button, a, tr, th, summary") : null;
    if (!t) return;
    var inOurs = t.closest(".wpv2-root, #wwd-wpv2-modal-host");
    if (!inOurs) return;
    if (t.hasAttribute("data-sub")) { S.sub = t.getAttribute("data-sub"); try { localStorage.setItem(LS_SUB, S.sub); } catch (e) {} renderSubnav(); applySub(); return; }
    if (t.hasAttribute("data-domain") && t.tagName === "BUTTON") { S.f.domain = t.getAttribute("data-domain"); S.limit = 60; applySub(); return; }
    if (t.hasAttribute("data-explain")) { ev.preventDefault(); ev.stopPropagation(); var k = t.getAttribute("data-explain"); S.explain[k] = !S.explain[k]; if (S.modal && k.indexOf("modal-") === 0) openModal(S.modal); else renderAll(); return; }
    if (t.hasAttribute("data-open")) { ev.preventDefault(); openModal(t.getAttribute("data-open")); return; }
    if (t.hasAttribute("data-close")) { closeModal(); return; }
    if (t.hasAttribute("data-more")) { S.limit += 60; applySub(); return; }
    if (t.hasAttribute("data-heatv1")) { S.heatV1 = !S.heatV1; applySub(); return; }
    if (t.hasAttribute("data-treereset")) { S.treeRoot = null; applySub(); return; }
    if (t.tagName === "TH" && t.hasAttribute("data-sort")) { var k2 = t.getAttribute("data-sort"); if (S.sort.key === k2) S.sort.dir *= -1; else { S.sort.key = k2; S.sort.dir = -1; } applySub(); return; }
    var row = t.closest("tr.wpv2-row");
    if (row && !ev.target.closest("input, button, a")) { openModal(row.getAttribute("data-id")); }
  });
  document.addEventListener("click", function (ev) { if (ev.target.classList && ev.target.classList.contains("wpv2-modal")) closeModal(); });
  document.addEventListener("keydown", function (ev) { if (ev.key === "Escape" && S.modal) closeModal(); });
  document.addEventListener("change", function (ev) {
    var t = ev.target;
    if (!t.closest || !t.closest(".wpv2-root, #wwd-wpv2-modal-host")) return;
    if (t.hasAttribute("data-filter")) { S.f[t.getAttribute("data-filter")] = t.value; S.limit = 60; applySub(); return; }
    if (t.hasAttribute("data-mv")) {
      var id = t.getAttribute("data-mv"), v = loadViews();
      var val = t.value === "" ? null : Number(t.value);
      if (val == null || isNaN(val)) delete v[id]; else v[id] = { p: Math.max(0, Math.min(100, val)), note: (v[id] && v[id].note) || "", at: new Date().toISOString() };
      saveViews(v);
      if (S.modal) openModal(S.modal); else applySub();
    }
  });
  document.addEventListener("input", function (ev) {
    var t = ev.target;
    if (t.hasAttribute && t.getAttribute("data-filter") === "q" && t.closest(".wpv2-root")) {
      S.f.q = t.value;
      clearTimeout(S._qt);
      S._qt = setTimeout(function () { applySub(); var i = document.querySelector('#wwd-wpv2-root input[data-filter="q"]'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }, 250);
    }
  });

  var pending = false;
  var mo = new MutationObserver(function () { if (pending) return; pending = true; setTimeout(function () { pending = false; ensureMounted(); }, 150); });
  function start() {
    var m = /[?&]sub=(predictions|direction)/.exec(location.search);
    var op = /[?&]open=([^&]+)/.exec(location.search);
    if (m) S.sub = m[1];
    ensureMounted();
    // pushState (tab clicks) does not emit popstate. The nav wrapper fires wwd-location.
    // Re-run after paint so a React tab commit in the same click is included.
    function syncFromUrl() {
      ensureMounted();
      requestAnimationFrame(function () { ensureMounted(); });
    }
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("wwd-location", syncFromUrl);
    mo.observe(document.body, { childList: true, subtree: true });
    load().then(function () { if (op) openModal(decodeURIComponent(op[1])); });
    setInterval(load, 5 * 60 * 1000);
    // The dashboard unlock writes the password to localStorage after this script's first load;
    // retry while the payload is still locked so the panel fills in right after unlocking (no reload needed).
    setInterval(function () {
      if (S.data || S.err !== "Locked") return;
      var pw = null; try { pw = localStorage.getItem("wwd-uw-pw"); } catch (e) {}
      if (pw) load();
    }, 1000);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
