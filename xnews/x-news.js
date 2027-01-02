/* X News Feed Dashboard Tab + Breaking Strip (C++20 backend).
   Reads AES-256-GCM encrypted /desks-live/locked/trade/x_news.json (dashboard password)
   and /desks-live/locked/portfolio/x_portfolio_news.json (separate portfolio password). */
(function () {
  "use strict";
  if (window.__wwdXNewsTab) return;
  window.__wwdXNewsTab = true;

  var BASE = "/desks-live";
  var TRADE_URL = BASE + "/locked/trade/x_news.json";
  var PORT_URL = BASE + "/locked/portfolio/x_portfolio_news.json";
  var TAB_ID = "wwd-xnews-tab-btn";
  var ROOT_ID = "wwd-xnews-root";
  var STRIP_ID = "wwd-xnews-breaking-strip";
  var PORT_PW_KEY = "wwd_portfolio_separate_pw_v2";

  var S = {
    open: false,
    data: null,
    err: null,
    portData: null,
    portErr: null,
    section: "all", // all | breaking | micro | macro | orders | portfolio
    ticker: "ALL",
    sev: "all",     // all | 1 | 2 | exact2 | exact3
    category: "",
    topic: "",
    held: "",
    coverage: "",
    author: "",
    q: "",
    explain: {},
    limit: 60
  };

  var EXPLAINS = {
    overview: {
      title: "X (Twitter) Live News Feed",
      what: "Real-time market-moving posts from X covering held desk tickers, open orders, private portfolio holdings (separately encrypted), and micro/macro catalysts.",
      how: "A C++20 daemon polls 5 lean batched X API v2 recent-search queries using incremental since_id cursors (5 min cadence during market hours, 15 min overnight) across 17 curated financial wires & official accounts plus catalyst keyword queries.",
      read: "Red 'BREAKING (X-FIRST)' tags mark posts detected on X that have not yet appeared in Unusual Whales or IBKR news. Severity 1 (score >= 75) marks critical shocks, outages, access cutoffs, or major macro events. Last successful fetch is the latest polling cycle in which at least one X API query returned HTTP 200; rewriting this dashboard does not make the feed fresher. A red Feed down banner means every query in the latest cycle failed, and the stream only shows previously fetched posts. The banner clears after a successful cycle."
    },
    breaking: {
      title: "Breaking (X-First) Detection",
      what: "Flags high-signal X posts that are not yet present in the UW or IBKR news feeds.",
      how: "Each fresh X post (<12h) is cross-checked against the last 18h of UW and IBKR headlines by ticker and keyword overlap. Unmatched high-signal posts are flagged Breaking.",
      read: "Use the Breaking tab to spot fast-moving catalysts (like partner disputes, access cutoffs, or sudden tape bombs) minutes to hours before traditional wires."
    },
    sections: {
      title: "Micro, Macro, Orders & Portfolio Sections",
      what: "Filters the X stream by catalyst type or exposure.",
      how: "Micro covers company events (earnings, M&A, lockups, guidance, downgrades, contracts, outages, partner disputes). Macro covers Fed/rates, CPI/jobs, tariffs/export controls, oil/OPEC, geopolitics, China/HK, and Treasuries. Orders filters to tickers with open resting/protect orders. Portfolio decrypts private portfolio-matched items using the separate Portfolio password.",
      read: "Click a top stat tile to filter and scroll to Live Stream; click the active tile again to clear the filter. Top tiles stay in sync with the section chips and severity dropdown. In each post, click severity, section, ticker, category, desk-held, portfolio, or coverage tags to filter by that value; click again or use Clear all to remove filters. The Private Portfolio tile opens the existing unlock form if locked. Private portfolio membership is never stored in public or trade JSON."
    },
    history: {
      title: "Per-Ticker Activity & Severity History (24h)",
      what: "Hourly time-series graphs for overall X activity and every matched ticker.",
      how: "Bars show hourly post count (red tint = breaking posts in that hour); the cyan line tracks peak severity score (0-100) per hour over the last 24 hours.",
      read: "Spikes in both bar height and severity line indicate an active developing catalyst. Click any ticker card to filter the feed to that ticker."
    },
    usage: {
      title: "X API Usage & Cost Guardrails",
      what: "Tracks daily X API v2 calls, remaining 15-minute rate limit, and polling cadence.",
      how: "Uses 5 batched OR queries per cycle with since_id incremental fetches (5 min active / 15 min overnight, ~960 calls/day vs 43,200/day rate limit).",
      read: "Failed and successful cycles are recorded separately. When X returns an error such as HTTP 402 (credits depleted), polling continues at the same cadence and previously fetched posts remain visible until a successful cycle restores the feed. High-severity (Sev-1) items on held desk tickers or open orders automatically feed the News-Council Stage-0 escalation pipeline."
    }
  };

  function decodeEntities(s) { return String(s == null ? "" : s).replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'); }
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function fmtAge(iso) {
    if (!iso) return "—";
    var t = Date.parse(iso);
    if (!Number.isFinite(t)) return "—";
    var sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (sec < 60) return sec + " s ago";
    var min = Math.floor(sec / 60);
    if (min < 60) return min + " min ago";
    var hr = Math.floor(min / 60);
    var rmin = min % 60;
    if (hr < 24) return rmin ? (hr + " h " + rmin + " min ago") : (hr + " h ago");
    var d = Math.floor(hr / 24);
    var rhr = hr % 24;
    return rhr ? (d + " d " + rhr + " h ago") : (d + " d ago");
  }

  function b64(s) {
    var bin = atob(s);
    var u = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  }

  async function decryptEnv(env, pw) {
    if (!pw) throw new Error("Locked");
    var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    var key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64(env.salt), iterations: env.iter || 310000, hash: "SHA-256" },
      base,
      { name: "AES-GCM", length: 256 },
      false,
      ["decrypt"]
    );
    var pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64(env.iv) }, key, b64(env.ct));
    var buf = pt;
    if (env.gz) {
      var ds = new DecompressionStream("gzip");
      buf = await new Response(new Blob([pt]).stream().pipeThrough(ds)).arrayBuffer();
    }
    return JSON.parse(new TextDecoder().decode(buf));
  }

  async function loadTrade() {
    try {
      var pw = "";
      try { pw = localStorage.getItem("wwd-uw-pw") || ""; } catch (e) {}
      var res = await fetch(TRADE_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      var obj = await res.json();
      if (obj && obj.alg && obj.ct) obj = await decryptEnv(obj, pw);
      S.data = obj;
      S.err = null;
    } catch (e) {
      S.err = String(e && e.message || e);
    }
    updateTabBadge();
    renderAll();
  }

  async function loadPortfolio(pwOverride) {
    var pw = pwOverride || "";
    if (!pw) {
      try { pw = localStorage.getItem(PORT_PW_KEY) || ""; } catch (e) {}
    }
    if (!pw) {
      S.portData = null;
      S.portErr = "locked";
      renderAll();
      return;
    }
    try {
      var res = await fetch(PORT_URL + "?t=" + Date.now(), { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      var obj = await res.json();
      if (obj && obj.alg && obj.ct) obj = await decryptEnv(obj, pw);
      S.portData = obj;
      S.portErr = null;
      if (pwOverride) {
        try { localStorage.setItem(PORT_PW_KEY, pwOverride); } catch (e) {}
      }
    } catch (e) {
      S.portData = null;
      S.portErr = "Wrong portfolio password or locked";
    }
    renderAll();
  }

  function qbtn(key, label) {
    return '<button type="button" class="xn-qbtn" data-xn-q="' + esc(key) + '" title="Explain">' + esc(label || "?") + "</button>";
  }

  function explainTile(key) {
    if (!S.explain[key] || !EXPLAINS[key]) return "";
    var ex = EXPLAINS[key];
    return '<div class="xn-explain"><div><b>' + esc(ex.title) + "</b></div>" +
      "<div><b>What:</b> " + esc(ex.what) + "</div>" +
      "<div><b>How:</b> " + esc(ex.how) + "</div>" +
      "<div><b>Read &amp; Use:</b> " + esc(ex.read) + "</div></div>";
  }

  function renderSparkSvg(series) {
    if (!Array.isArray(series) || !series.length) {
      return '<svg class="xn-svg" viewBox="0 0 220 48"><text x="4" y="28" fill="#64748b" font-size="10">No 24h data</text></svg>';
    }
    var w = 220, h = 48, pad = 3;
    var maxN = 1;
    for (var i = 0; i < series.length; i++) if ((series[i].n || 0) > maxN) maxN = series[i].n;
    var bw = (w - pad * 2) / series.length;
    var bars = "";
    var pts = [];
    for (var j = 0; j < series.length; j++) {
      var b = series[j];
      var x = pad + j * bw;
      var bh = b.n ? Math.max(3, Math.round(((b.n / maxN) * (h - 10)))) : 1;
      var fill = b.brk ? "#f87171" : (b.n ? "#38bdf8" : "rgba(148,163,184,0.18)");
      bars += '<rect x="' + x.toFixed(1) + '" y="' + (h - bh - 2) + '" width="' + Math.max(2, bw - 1.5).toFixed(1) + '" height="' + bh + '" rx="1" fill="' + fill + '" opacity="' + (b.n ? "0.78" : "0.4") + '"/>';
      var sy = h - 4 - Math.round(((b.max || 0) / 100) * (h - 10));
      pts.push((x + bw / 2).toFixed(1) + "," + sy);
    }
    var line = '<polyline fill="none" stroke="#fbbf24" stroke-width="1.4" points="' + pts.join(" ") + '"/>';
    return '<svg class="xn-svg" viewBox="0 0 220 48" preserveAspectRatio="none">' + bars + line + "</svg>";
  }

  function fmtExactTime(iso) {
    var t = Date.parse(iso || "");
    if (!Number.isFinite(t)) return "an unknown time";
    var parts = {};
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Nicosia", day: "numeric", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", hour12: false, timeZoneName: "short"
    }).formatToParts(new Date(t)).forEach(function (p) { parts[p.type] = p.value; });
    return parts.day + " " + parts.month + " " + parts.year + ", " + parts.hour + ":" + parts.minute + " " + parts.timeZoneName;
  }

  function feedHealthBanner(d) {
    var errors = Number(d.consecutive_error_cycles || 0);
    if (errors >= 1) {
      var err = String(d.last_error || "X API requests failing");
      if (err === "X API 402 credits depleted" || err === "X API 402 payment required") err = "X API credits depleted";
      var since = d.error_since || d.last_success_at;
      return '<div class="xn-down" role="alert"><div><b>Feed down: ' + esc(err) + " since " + esc(fmtExactTime(since)) + "</b></div>" +
        '<div class="xn-down-detail">' + esc(d.last_error || "X API requests failing") + " &middot; " + errors +
        (errors === 1 ? " failed cycle" : " consecutive failed cycles") +
        ". Showing previously fetched posts; no new X posts are being retrieved.</div></div>";
    }
    var checked = Date.parse(d.generated_at || "");
    if (Number.isFinite(checked) && Date.now() - checked > 35 * 60 * 1000) {
      return '<div class="xn-down" role="alert"><b>Feed down: no fetcher update since ' + esc(fmtExactTime(d.generated_at)) + "</b></div>";
    }
    if (d.last_error) {
      return '<div class="xn-partial" role="status"><b>Partial fetch error: ' + esc(d.last_error) + "</b> &middot; Some X queries failed in the latest cycle.</div>";
    }
    return "";
  }

  function tileActive(key) {
    if (key === "sev1") return S.sev === "1";
    return S.section === key;
  }

  function kpiTile(key, label, cls, value, extra) {
    var on = tileActive(key);
    return '<div class="xn-kpi xn-kpi-action' + (on ? " on" : "") + '" role="button" tabindex="0" data-xn-kpi="' + key +
      '" aria-pressed="' + (on ? "true" : "false") + '" title="' + (on ? "Click to clear this filter" : "Show these posts in Live Stream") + '">' +
      '<div class="xn-kpi-lbl">' + label + '</div><div class="xn-kpi-val ' + cls + '">' + esc(value) + "</div></div>";
  }

  function postSeverity(it) {
    return it.severity === 1 ? "1" : (it.severity === 2 ? "exact2" : "exact3");
  }

  function filterActive(type, value) {
    if (type === "section") return S.section === value;
    if (type === "sev") return S.sev === value;
    if (type === "ticker") return S.ticker === value;
    if (type === "history") return false;
    return S[type] === value;
  }

  function postChip(type, value, cls, label, title) {
    var on = filterActive(type, String(value));
    return '<button type="button" class="xn-tag xn-filter-tag ' + cls + (on ? " on" : "") +
      '" data-xn-filter="' + esc(type) + '" data-xn-value="' + esc(value) + '" aria-pressed="' + (on ? "true" : "false") +
      '" title="' + esc(title || "Filter Live Stream") + '">' + label + "</button>";
  }

  function resetFilters() {
    S.section = "all";
    S.ticker = "ALL";
    S.sev = "all";
    S.q = "";
    S.category = "";
    S.topic = "";
    S.held = "";
    S.coverage = "";
    S.author = "";
    S.limit = 60;
  }

  function scrollToStream() {
    var locked = S.section === "portfolio" && !S.portData;
    var el = document.getElementById(locked ? "xn-portfolio-unlock" : "xn-live-stream");
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    if (locked) {
      var inp = document.getElementById("xn-port-pw");
      if (inp) inp.focus({ preventScroll: true });
    }
  }

  function activeFilterBar() {
    var names = { breaking: "Breaking X-First", micro: "Micro Catalysts", macro: "Macro Movers", orders: "Open Order Tickers", portfolio: "Private Portfolio" };
    var sevNames = { "1": "Severity 1", "2": "Severity 1 & 2", exact2: "Severity 2", exact3: "Severity 3" };
    var chips = [];
    function add(type, label) {
      chips.push('<button type="button" class="xn-chip on" data-xn-clear="' + type + '" title="Remove filter">' + esc(label) + " &times;</button>");
    }
    if (S.section !== "all") add("section", names[S.section] || S.section);
    if (S.sev !== "all") add("sev", sevNames[S.sev] || S.sev);
    if (S.ticker !== "ALL") add("ticker", "$" + S.ticker);
    if (S.category) add("category", S.category.replace(/_/g, " "));
    if (S.topic) add("topic", "Topic: " + S.topic.replace(/_/g, " "));
    if (S.held) add("held", "Desk held");
    if (S.coverage) add("coverage", S.coverage === "yes" ? "Also in UW/IBKR" : "Not yet in UW/IBKR");
    if (S.author) add("author", "@" + S.author);
    if (S.q.trim()) add("q", 'Search: "' + S.q.trim() + '"');
    if (!chips.length) return "";
    return '<div class="xn-active-filters"><span class="xn-muted">Filters:</span>' + chips.join("") +
      '<button type="button" class="xn-link-btn" data-xn-clear="all">Clear all</button></div>';
  }

  function activeItems() {
    if (S.section === "portfolio") {
      return (S.portData && Array.isArray(S.portData.items)) ? S.portData.items : [];
    }
    return (S.data && Array.isArray(S.data.items)) ? S.data.items : [];
  }

  function filteredItems() {
    var list = activeItems();
    var q = (S.q || "").trim().toLowerCase();
    return list.filter(function (it) {
      if (S.section === "breaking" && !it.breaking) return false;
      if (S.section === "micro" && !it.is_micro) return false;
      if (S.section === "macro" && !it.is_macro) return false;
      if (S.section === "orders" && !it.is_order) return false;
      if (S.ticker !== "ALL") {
        var tks = Array.isArray(it.tickers) ? it.tickers : [];
        if (tks.indexOf(S.ticker) < 0) return false;
      }
      if (S.sev === "1" && it.severity !== 1) return false;
      if (S.sev === "2" && it.severity > 2) return false;
      if (S.sev === "exact2" && postSeverity(it) !== "exact2") return false;
      if (S.sev === "exact3" && postSeverity(it) !== "exact3") return false;
      if (S.category && (it.category || "general") !== S.category) return false;
      if (S.topic && (it.macro_topics || []).indexOf(S.topic) < 0) return false;
      if (S.held && !it.is_held) return false;
      if (S.coverage && Boolean(it.in_uw_ibkr) !== (S.coverage === "yes")) return false;
      if (S.author && it.author !== S.author) return false;
      if (q) {
        var blob = ((it.text || "") + " " + (it.author || "") + " " + (it.tickers || []).join(" ") + " " + (it.category || "")).toLowerCase();
        if (blob.indexOf(q) < 0) return false;
      }
      return true;
    });
  }

  function renderPanel() {
    var root = document.getElementById(ROOT_ID);
    if (!root || !S.open) return;

    if (!S.data) {
      root.innerHTML = '<div class="xn-card"><div class="xn-title">X (Twitter) News Feed</div><div class="xn-muted">' +
        (S.err ? ("Unable to load X news: " + esc(S.err) + " (unlock the dashboard first)") : "Loading X news feed...") + "</div></div>";
      return;
    }

    var d = S.data;
    var c = d.counts || {};
    var u = d.usage || {};
    var hist = (S.section === "portfolio" && S.portData && S.portData.history) ? S.portData.history : (d.history || {});

    // Ticker counts across current section base
    var baseList = activeItems();
    var tkStats = {};
    baseList.forEach(function (it) {
      (it.tickers || []).forEach(function (tk) {
        if (!tkStats[tk]) tkStats[tk] = { n: 0, brk: 0, max: 0, held: false, order: false };
        tkStats[tk].n++;
        if (it.breaking) tkStats[tk].brk++;
        if ((it.score || 0) > tkStats[tk].max) tkStats[tk].max = it.score || 0;
        if (it.is_held) tkStats[tk].held = true;
        if (it.is_order) tkStats[tk].order = true;
      });
    });
    var sortedTks = Object.keys(tkStats).sort(function (a, b) {
      return (tkStats[b].brk - tkStats[a].brk) || (tkStats[b].n - tkStats[a].n) || a.localeCompare(b);
    });

    var rows = filteredItems();
    var shown = rows.slice(0, S.limit);

    var html = "";
    // Header & KPIs
    html += '<div class="xn-card">';
    html += '<div class="xn-head"><div class="xn-title">X (Twitter) Live News Feed ' + qbtn("overview") + '</div>' +
      '<div class="xn-muted"><span title="' + esc(d.last_success_at ? fmtExactTime(d.last_success_at) : "No successful fetch recorded") + '">Last successful fetch: ' +
      (d.last_success_at ? '<span data-xn-age="' + esc(d.last_success_at) + '">' + esc(fmtAge(d.last_success_at)) + "</span>" : "unknown") +
      "</span> &middot; " +
      (u.calls_today || 0) + " X API calls today (" + (u.rate_limit_remaining != null ? u.rate_limit_remaining : "—") + "/" + (u.rate_limit_limit || 450) + " rem) " +
      qbtn("usage", "API ?") + "</div></div>";
    html += '<div id="xn-feed-health">' + feedHealthBanner(d) + "</div>";
    html += explainTile("overview") + explainTile("usage");

    html += '<div class="xn-kpis">' +
      kpiTile("breaking", "Breaking (X-First) " + qbtn("breaking"), "red", c.breaking || 0) +
      kpiTile("sev1", "Severity-1 Critical", "amber", c.sev1 || 0) +
      kpiTile("micro", "Micro Catalysts", "sky", c.micro || 0) +
      kpiTile("macro", "Macro Movers", "", c.macro || 0) +
      kpiTile("orders", "Open Order Tickers", "amber", c.orders || 0) +
      kpiTile("portfolio", "Private Portfolio", "emerald", S.portData ? (S.portData.count || 0) : "Locked") +
      "</div>";
    html += explainTile("breaking");

    // Sections
    var secs = [
      ["all", "All (" + (c.total || 0) + ")", ""],
      ["breaking", "Breaking X-First (" + (c.breaking || 0) + ")", "brk"],
      ["micro", "Micro (" + (c.micro || 0) + ")", ""],
      ["macro", "Macro (" + (c.macro || 0) + ")", ""],
      ["orders", "Orders (" + (c.orders || 0) + ")", ""],
      ["portfolio", "Portfolio (Encrypted)", "port"]
    ];
    html += '<div class="xn-sections">';
    secs.forEach(function (sc) {
      html += '<button type="button" class="xn-sec-btn ' + sc[2] + (S.section === sc[0] ? " on" : "") + '" data-xn-sec="' + sc[0] + '">' + esc(sc[1]) + "</button>";
    });
    html += qbtn("sections", "Sections ?") + "</div>" + explainTile("sections");

    // Controls
    html += '<div class="xn-controls">' +
      '<input class="xn-input" id="xn-search-inp" type="search" placeholder="Filter by keyword, @handle, ticker..." value="' + esc(S.q) + '"/>' +
      '<select class="xn-select" id="xn-sev-sel">' +
      '<option value="all"' + (S.sev === "all" ? " selected" : "") + ">All severities</option>" +
      '<option value="1"' + (S.sev === "1" ? " selected" : "") + ">Severity 1 (Critical >=75)</option>" +
      '<option value="2"' + (S.sev === "2" ? " selected" : "") + ">Severity 1 &amp; 2 (Material >=50)</option>" +
      '<option value="exact2"' + (S.sev === "exact2" ? " selected" : "") + ">Severity 2 only</option>" +
      '<option value="exact3"' + (S.sev === "exact3" ? " selected" : "") + ">Severity 3 only</option>" +
      "</select>" +
      '<span class="xn-muted">' + rows.length + " matching posts</span>" +
      "</div>";

    // Ticker filter chips
    html += '<div class="xn-chips">';
    html += '<button type="button" class="xn-chip' + (S.ticker === "ALL" ? " on" : "") + '" data-xn-tk="ALL">All Tickers (' + baseList.length + ")</button>";
    sortedTks.forEach(function (tk) {
      var st = tkStats[tk];
      html += '<button type="button" class="xn-chip' + (S.ticker === tk ? " on" : "") + '" data-xn-tk="' + esc(tk) + '">' +
        (st.brk ? '<span class="xn-dot" title="Has breaking posts"></span>' : "") +
        esc(tk) + " (" + st.n + ")" + "</button>";
    });
    html += "</div>";
    html += "</div>";

    // Portfolio lock gate if Portfolio section selected and not unlocked
    if (S.section === "portfolio" && !S.portData) {
      html += '<div class="xn-card" id="xn-portfolio-unlock"><div class="xn-unlock-box">' +
        '<div><b>Private Portfolio X Feed (Separately Encrypted)</b><div class="xn-muted">Enter your Portfolio password to decrypt portfolio-matched X posts.</div></div>' +
        '<input class="xn-input" id="xn-port-pw" type="password" placeholder="Portfolio password"/>' +
        '<button type="button" class="xn-link-btn" id="xn-port-unlock-btn">Unlock Portfolio X Feed</button>' +
        (S.portErr && S.portErr !== "locked" ? '<span style="color:#f87171;font-size:12px">' + esc(S.portErr) + "</span>" : "") +
        "</div></div>";
    } else {
      // Feed items
      html += '<div class="xn-card" id="xn-live-stream"><div class="xn-head"><div class="xn-title">Live Stream (' + rows.length + ')</div>' +
        '<div class="xn-muted">Curated wires: ' + esc((d.curated_accounts || []).slice(0, 10).join(" ")) + " + more</div></div>";
      html += activeFilterBar();
      html += '<div class="xn-list">';
      if (!shown.length) {
        html += '<div class="xn-muted" style="padding:12px 0">No posts match the current filters.</div>';
      } else {
        shown.forEach(function (it) {
          var cls = "xn-item" + (it.breaking ? " brk" : "") + (it.severity === 1 ? " sev1" : "");
          var sevVal = postSeverity(it);
          var sevTag = postChip("sev", sevVal, it.severity === 1 ? "sev1" : (it.severity === 2 ? "sev2" : "sev3"),
            "SEV-" + (it.severity === 1 ? 1 : (it.severity === 2 ? 2 : 3)) + " (" + esc(it.score) + ")", "Filter by this severity");
          html += '<div class="' + cls + '">';
          html += '<div class="xn-item-top"><div class="xn-badges">' +
            '<a class="xn-author" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">@' + esc(it.author) + "</a>" +
            (it.breaking ? postChip("section", "breaking", "brk", "BREAKING &middot; X-FIRST", "Show breaking X-first posts") : "") +
            sevTag +
            (it.is_micro ? postChip("section", "micro", "micro", "MICRO", "Show micro catalysts") : "") +
            (it.is_macro ? postChip("section", "macro", "macro", "MACRO", "Show macro movers") : "") +
            (it.is_order ? postChip("section", "orders", "order", "OPEN ORDER", "Show posts about open order tickers") : "") +
            (it.is_held ? postChip("held", "yes", "held", "DESK HELD", "Show posts about desk holdings") : "") +
            (Array.isArray(it.portfolio_tickers) && it.portfolio_tickers.length ? postChip("section", "portfolio", "port", "PORTFOLIO", "Show private portfolio posts") : "") +
            "</div>" +
            '<span class="xn-muted" data-xn-age="' + esc(it.created_at) + '">' + esc(fmtAge(it.created_at)) + "</span></div>";
          html += '<div class="xn-text">' + esc(decodeEntities(it.text)) + "</div>";
          var m = it.metrics || {};
          html += '<div class="xn-item-foot"><div class="xn-badges">';
          (it.tickers || []).forEach(function (tk) {
            html += postChip("ticker", tk, "tk", "$" + esc(tk), "Filter by $" + tk);
          });
          if (it.category && it.category !== "general") {
            html += postChip("category", it.category, "category", esc(it.category.replace(/_/g, " ")), "Filter by category");
          }
          html += '</div><div class="xn-muted">' +
            (m.likes || 0) + " likes &middot; " + (m.retweets || 0) + " RTs &middot; " +
            postChip("coverage", it.in_uw_ibkr ? "yes" : "no", "coverage", it.in_uw_ibkr ? "Also in UW/IBKR" : "Not yet in UW/IBKR", "Filter by UW/IBKR coverage") +
            ' &middot; <a href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer" style="color:#7dd3fc">Open on X &rarr;</a>' +
            "</div></div></div>";
        });
      }
      html += "</div></div>";
    }

    // Per-ticker 24h History Graphs
    html += '<div class="xn-card"><div class="xn-head"><div class="xn-title">Per-Ticker 24h Activity &amp; Severity History ' + qbtn("history") + '</div>' +
      '<div class="xn-muted">Bars = hourly post volume (red = breaking) &middot; Gold line = peak severity score (0-100)</div></div>';
    html += explainTile("history");
    html += '<div class="xn-hist-grid">';
    if (hist._ALL) {
      html += '<div class="xn-hist-card' + (S.ticker === "ALL" ? " on" : "") + '" data-xn-tk="ALL">' +
        '<div class="xn-hist-head"><span>ALL X FEED</span><span class="xn-muted">' + (c.total || 0) + " posts</span></div>" +
        renderSparkSvg(hist._ALL) + "</div>";
    }
    var histTks = sortedTks.slice(0, 18);
    histTks.forEach(function (tk) {
      if (!hist[tk]) return;
      var st = tkStats[tk];
      html += '<div class="xn-hist-card' + (S.ticker === tk ? " on" : "") + '" data-xn-tk="' + esc(tk) + '">' +
        '<div class="xn-hist-head"><span>' + esc(tk) + (st.brk ? ' <span class="xn-dot"></span>' : "") + '</span><span class="xn-muted">' + st.n + " &middot; max " + st.max + "</span></div>" +
        renderSparkSvg(hist[tk]) + "</div>";
    });
    html += "</div></div>";

    root.innerHTML = html;

    // Bind events
    var sinp = document.getElementById("xn-search-inp");
    if (sinp) sinp.addEventListener("input", function (e) { S.q = e.target.value; renderPanel(); });
    var ssel = document.getElementById("xn-sev-sel");
    if (ssel) ssel.addEventListener("change", function (e) { S.sev = e.target.value; renderPanel(); });
    var pinp = document.getElementById("xn-port-pw");
    if (pinp) pinp.addEventListener("keydown", function (e) {
      if (e.key === "Enter" && pinp.value.trim()) loadPortfolio(pinp.value.trim());
    });
    var ubtn = document.getElementById("xn-port-unlock-btn");
    if (ubtn) ubtn.addEventListener("click", function () {
      var inp = document.getElementById("xn-port-pw");
      if (inp && inp.value) loadPortfolio(inp.value.trim());
    });
  }

  var lastStripKey = "";
  function renderNewsFeedStrip(force) {
    var hs = document.querySelectorAll("h2, h3");
    var grid = null;
    for (var i = 0; i < hs.length; i++) {
      if ((hs[i].textContent || "").trim() === "UW News Feed") {
        grid = hs[i].closest("div.grid") || hs[i].closest("section");
        break;
      }
    }
    if (!grid || !grid.parentNode) return;
    var strip = document.getElementById(STRIP_ID);
    var curKey = (S.data && S.data.generated_at ? S.data.generated_at : "none") + ":" + (S.data && S.data.counts ? S.data.counts.breaking : 0);
    if (strip && !force && lastStripKey === curKey) return;
    if (!strip) {
      strip = document.createElement("section");
      strip.id = STRIP_ID;
      strip.className = "xn-strip";
      grid.parentNode.insertBefore(strip, grid);
    }
    if (!S.data || !Array.isArray(S.data.items)) {
      strip.innerHTML = '<div class="xn-head" style="margin:0"><span class="xn-title" style="font-size:14px">Breaking on X (X-First)</span><span class="xn-muted">Loading...</span></div>';
      return;
    }
    var brk = S.data.items.filter(function (it) { return it.breaking; }).sort(function (a, b) {
      return (b.score - a.score) || String(b.created_at).localeCompare(String(a.created_at));
    }).slice(0, 5);

    var h = '<div class="xn-head" style="margin-bottom:6px"><div class="xn-title" style="font-size:14px">Breaking on X (Not Yet in UW/IBKR) <span class="xn-tag brk">' +
      (S.data.counts ? S.data.counts.breaking : brk.length) +
      (Number(S.data.consecutive_error_cycles || 0) >= 1 ? ' &middot; FEED DOWN</span></div>' : ' LIVE</span></div>') +
      '<button type="button" class="xn-link-btn" id="xn-open-full-btn">Open Full X News Feed &rarr;</button></div>';
    brk.forEach(function (it) {
      h += '<div class="xn-strip-row"><div style="flex:1;min-width:0">' +
        '<a class="xn-author" href="' + esc(it.url) + '" target="_blank" rel="noopener noreferrer">@' + esc(it.author) + "</a> " +
        '<span style="color:#e2e8f0">' + esc(decodeEntities(it.text || "").replace(/\s+/g, " ").slice(0, 150)) + "</span>" +
        '</div><div style="white-space:nowrap" class="xn-muted">' +
        ((it.tickers && it.tickers.length) ? '<span class="xn-tag tk">' + esc(it.tickers.slice(0, 3).join(", ")) + "</span> " : "") +
        '<span data-xn-age="' + esc(it.created_at) + '">' + esc(fmtAge(it.created_at)) + "</span></div></div>";
    });
    lastStripKey = curKey;
    strip.innerHTML = h;
    var ob = document.getElementById("xn-open-full-btn");
    if (ob) ob.addEventListener("click", function () { openXNews(true); });
  }

  function renderAll() {
    renderPanel();
    renderNewsFeedStrip();
  }

  function navEl() { return document.querySelector('nav[aria-label="Dashboard tabs"]'); }

  function updateTabBadge() {
    var btn = document.getElementById(TAB_ID);
    if (!btn) return;
    var brk = (S.data && S.data.counts && S.data.counts.breaking) ? S.data.counts.breaking : 0;
    btn.innerHTML = "X News" + (brk ? ' <span style="margin-left:4px;padding:0 5px;border-radius:999px;background:rgba(239,68,68,.28);color:#fca5a5;font-size:10px">' + brk + "</span>" : "");
  }

  function styleTab(btn, on) {
    btn.setAttribute("aria-selected", on ? "true" : "false");
    var nav = navEl();
    var sibs = nav ? Array.prototype.filter.call(nav.querySelectorAll('[role="tab"]'), function (x) { return x.id !== TAB_ID; }) : [];
    var activeSib = sibs.filter(function (x) { return x.getAttribute("aria-selected") === "true"; })[0];
    var inactiveSib = sibs.filter(function (x) { return x.getAttribute("aria-selected") !== "true"; })[0];
    var src = on ? (activeSib || inactiveSib) : inactiveSib;
    if (src) btn.className = src.className;
    if (on) {
      btn.style.borderColor = "rgba(56, 189, 248, 0.7)";
      btn.style.color = "#7dd3fc";
      btn.style.background = "rgba(56, 189, 248, 0.16)";
    } else {
      btn.style.borderColor = "";
      btn.style.color = "";
      btn.style.background = "";
    }
  }

  function hideOtherOverlays() {
    ["wwd-portfolio-root", "wwd-health-root"].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.hidden = true;
    });
    document.documentElement.classList.remove("wwd-portfolio-open", "wwd-health-open");
  }

  function openXNews(pushUrl) {
    hideOtherOverlays();
    S.open = true;
    document.documentElement.classList.add("wwd-xnews-open");
    var root = document.getElementById(ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = ROOT_ID;
      var main = document.querySelector("main");
      if (main && main.parentNode) main.parentNode.insertBefore(root, main.nextSibling);
      else document.body.appendChild(root);
    }
    root.hidden = false;
    var btn = document.getElementById(TAB_ID);
    if (btn) styleTab(btn, true);
    // A new history entry so Back returns to the previous tab. replaceState
    // used to overwrite that entry, and this script never heard popstate.
    // Callers that are already following the URL pass pushUrl false: writing
    // history from popstate or wwd-location loops.
    if (pushUrl && !isXNewsUrl() && history && history.pushState) {
      var u = new URL(location.href);
      u.searchParams.set("tab", "xnews");
      history.pushState({ wwdXNews: true }, "", u.pathname + u.search + u.hash);
    }
    if (!S.data) loadTrade();
    loadPortfolio();
    renderPanel();
  }

  function closeXNews() {
    var root = document.getElementById(ROOT_ID);
    var shown = S.open || document.documentElement.classList.contains("wwd-xnews-open") || (root && !root.hidden);
    if (!shown) return;
    S.open = false;
    document.documentElement.classList.remove("wwd-xnews-open");
    if (root) root.hidden = true;
    var btn = document.getElementById(TAB_ID);
    if (btn) styleTab(btn, false);
  }

  function isXNewsUrl() {
    return (new URLSearchParams(location.search).get("tab") || "").toLowerCase() === "xnews";
  }

  function xnewsPanelOpen() {
    var root = document.getElementById(ROOT_ID);
    return !!(S.open && document.documentElement.classList.contains("wwd-xnews-open") && root && !root.hidden);
  }

  // URL wins. Does not push or replace history.
  var xnewsSyncing = false;
  function syncXNewsWithUrl() {
    if (xnewsSyncing) return;
    xnewsSyncing = true;
    try {
      if (isXNewsUrl()) {
        if (!xnewsPanelOpen()) openXNews(false);
      } else {
        closeXNews();
      }
    } finally {
      xnewsSyncing = false;
    }
  }

  function syncXNewsFromHistory() {
    syncXNewsWithUrl();
    requestAnimationFrame(syncXNewsWithUrl);
  }

  function ensureMounted() {
    var nav = navEl();
    if (nav) {
      var btn = document.getElementById(TAB_ID);
      if (!btn || btn.parentNode !== nav) {
        if (btn) btn.remove();
        btn = document.createElement("button");
        btn.type = "button";
        btn.id = TAB_ID;
        btn.setAttribute("role", "tab");
        btn.addEventListener("click", function () { openXNews(true); });
        nav.appendChild(btn);
        updateTabBadge();
        styleTab(btn, S.open);
      }
      if (!nav.__xnBound) {
        nav.__xnBound = true;
        nav.addEventListener("click", function (ev) {
          var t = ev.target && ev.target.closest ? ev.target.closest('[role="tab"]') : null;
          if (t && t.id !== TAB_ID) closeXNews();
        });
      }
    }
    renderNewsFeedStrip();
    // Hydration can drop the root and the html class. Back/Forward only
    // restores the query string, so the panel has to follow the URL here too.
    syncXNewsWithUrl();
  }

  // Delegated click handler inside X News root
  document.addEventListener("click", function (ev) {
    var root = document.getElementById(ROOT_ID);
    if (!root || !root.contains(ev.target)) return;
    if (!ev.target || !ev.target.closest) return;
    var q = ev.target.closest("[data-xn-q]");
    if (q) {
      var k = q.getAttribute("data-xn-q");
      S.explain[k] = !S.explain[k];
      renderPanel();
      return;
    }
    var kpi = ev.target.closest("[data-xn-kpi]");
    if (kpi) {
      var key = kpi.getAttribute("data-xn-kpi");
      var wasActive = tileActive(key);
      resetFilters();
      if (!wasActive) {
        if (key === "sev1") S.sev = "1";
        else S.section = key;
        if (S.section === "portfolio" && !S.portData) {
          renderPanel();
          scrollToStream();
          loadPortfolio();
        }
      }
      renderPanel();
      scrollToStream();
      return;
    }
    var clear = ev.target.closest("[data-xn-clear]");
    if (clear) {
      var which = clear.getAttribute("data-xn-clear");
      if (which === "all") resetFilters();
      else if (which === "section") S.section = "all";
      else if (which === "sev") S.sev = "all";
      else if (which === "ticker") S.ticker = "ALL";
      else if (["category","topic","held","coverage","author","q"].indexOf(which) >= 0) S[which] = "";
      S.limit = 60;
      renderPanel();
      return;
    }
    var pf = ev.target.closest("[data-xn-filter]");
    if (pf) {
      var type = pf.getAttribute("data-xn-filter");
      var value = pf.getAttribute("data-xn-value");
      var active = filterActive(type, value);
      S.limit = 60;
      if (type === "section") {
        S.section = active ? "all" : value;
        S.ticker = "ALL";
        if (S.section === "portfolio" && !S.portData) loadPortfolio();
      } else if (type === "ticker") S.ticker = active ? "ALL" : value;
      else if (type === "sev") S.sev = active ? "all" : value;
      else if (["category","topic","held","coverage","author"].indexOf(type) >= 0) S[type] = active ? "" : value;
      renderPanel();
      scrollToStream();
      return;
    }
    var sec = ev.target.closest("[data-xn-sec]");
    if (sec) {
      var nextSection = sec.getAttribute("data-xn-sec");
      if (nextSection === "all") resetFilters();
      S.section = nextSection;
      S.ticker = "ALL";
      S.limit = 60;
      if (S.section === "portfolio" && !S.portData) loadPortfolio();
      renderPanel();
      return;
    }
    var tk = ev.target.closest("[data-xn-tk]");
    if (tk) {
      var v = tk.getAttribute("data-xn-tk");
      S.ticker = (S.ticker === v && v !== "ALL") ? "ALL" : v;
      renderPanel();
      return;
    }
  });

  document.addEventListener("keydown", function (ev) {
    if (ev.key !== "Enter" && ev.key !== " ") return;
    var target = ev.target;
    if (!target || !target.matches) return;
    if (target.matches('#wwd-xnews-root [data-xn-kpi]')) {
      ev.preventDefault();
      target.click();
    }
  });

  // Periodic age refresh (30s) & data refresh (2m)
  setInterval(function () {
    var nodes = document.querySelectorAll("[data-xn-age]");
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = fmtAge(nodes[i].getAttribute("data-xn-age"));
    }
    var healthEl = document.getElementById("xn-feed-health");
    if (healthEl && S.data) {
      var healthHtml = feedHealthBanner(S.data);
      if (healthEl.innerHTML !== healthHtml && healthEl.getAttribute("data-html") !== healthHtml) {
        healthEl.innerHTML = healthHtml;
        healthEl.setAttribute("data-html", healthHtml);
      }
    }
  }, 30000);
  setInterval(function () { loadTrade(); if (S.portData) loadPortfolio(); }, 120000);

  window.addEventListener("popstate", syncXNewsFromHistory);
  window.addEventListener("wwd-location", syncXNewsFromHistory);

  var moTimer = null;
  var mo = new MutationObserver(function () {
    if (moTimer) return;
    moTimer = setTimeout(function () { moTimer = null; ensureMounted(); }, 180);
  });
  mo.observe(document.documentElement, { childList: true, subtree: true });

  loadTrade();
  ensureMounted();
})();
