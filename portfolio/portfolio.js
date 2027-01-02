(function () {
  "use strict";
  if (window.__wwdPortfolioTab) return;
  window.__wwdPortfolioTab = true;

  var BASE = "/desks-live";
  var LS_KEY = "wwd_portfolio_separate_pw_v2";
  var OLD_SS_KEY = "wwd_portfolio_pw_v1";
  var TAB_ID = "wwd-portfolio-tab-btn";
  var TZ = "Asia/Nicosia";

  var data = null;
  var activePw = "";
  var unlocking = false;
  var ageTimer = null;
  var lastGenAt = "";
  var charts = {};
  var ui = { sort: "weight", dir: -1, open: {}, keep: {}, metric: "nlv", research: "", chartStyle: "candles", candleIv: "15m" };

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function arr(v) { return Array.isArray(v) ? v : []; }
  function num(v) {
    if (v == null || v === "" || typeof v === "boolean") return null;
    var n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  function cid(s) { return String(s == null ? "x" : s).replace(/[^a-zA-Z0-9_-]/g, "_"); }

  function fmtNum(n, min, max) {
    var v = num(n);
    if (v == null) return "—";
    return v.toLocaleString("en-US", { minimumFractionDigits: min, maximumFractionDigits: max });
  }
  function fmtEur(n) {
    var v = num(n);
    if (v == null) return "—";
    var body = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (v < 0 ? "−" : "") + "€" + body;
  }
  function fmtSignedEur(n) {
    var v = num(n);
    if (v == null) return "—";
    if (Math.abs(v) < 0.005) return "€0.00";
    var body = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (v > 0 ? "+" : "−") + "€" + body;
  }
  function fmtPct(n, digits) {
    var v = num(n);
    var d = digits == null ? 2 : digits;
    if (v == null) return "—";
    if (Math.abs(v) < Math.pow(10, -d) / 2) {
      return (0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) + "%";
    }
    var body = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
    return (v > 0 ? "+" : "−") + body + "%";
  }
  function fmtPlainPct(n) {
    var v = num(n);
    if (v == null) return "—";
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "%";
  }
  function fmtPx(n) {
    var v = num(n);
    if (v == null) return "—";
    var max = Math.abs(v) >= 100 ? 2 : 4;
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: max });
  }
  function fmtQty(n) {
    var v = num(n);
    if (v == null) return "—";
    if (Math.abs(v - Math.round(v)) < 1e-6) return Math.round(v).toLocaleString("en-US");
    return v.toLocaleString("en-US", { maximumFractionDigits: 4 });
  }
  function fmtFx(n) {
    var v = num(n);
    if (v == null) return "—";
    var max = Math.abs(v) >= 50 ? 2 : 4;
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: max });
  }
  function fmtLev(n) {
    var v = num(n);
    if (v == null) return "—";
    return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + "×";
  }
  function signClass(n) {
    var v = num(n);
    if (v == null || Math.abs(v) < 1e-9) return "flat";
    return v > 0 ? "up" : "down";
  }
  function fmtRaw(v) {
    var n = num(v);
    if (n == null) return "—";
    var sign = n < 0 ? "−" : "";
    var a = Math.abs(n);
    if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + "m";
    if (a >= 1e3) return sign + (a / 1e3).toFixed(2) + "k";
    if (a >= 100) return sign + a.toFixed(1);
    if (a >= 1) return sign + a.toFixed(2);
    var s = a.toFixed(3).replace(/0+$/, "").replace(/\.$/, "");
    return sign + (s || "0");
  }

  function fmtUsdCompact(n) {
    var v = num(n);
    if (v == null) return "—";
    var sign = v < 0 ? "−" : "";
    var a = Math.abs(v);
    if (a >= 1e12) return sign + (a / 1e12).toFixed(2) + "T";
    if (a >= 1e9) return sign + (a / 1e9).toFixed(2) + "B";
    if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + "M";
    if (a >= 1e3) return sign + (a / 1e3).toFixed(1) + "k";
    return sign + a.toFixed(0);
  }

  function axisText(n, kind) {
    var v = num(n);
    if (v == null) return "";
    if (kind === "lev") return v.toFixed(2) + "×";
    var sign = v < 0 ? "−" : "";
    var a = Math.abs(v);
    if (kind === "px") {
      if (a >= 1000) return sign + (a / 1000).toFixed(1) + "k";
      return sign + a.toFixed(a >= 100 ? 0 : 2);
    }
    if (a >= 1e6) return sign + (a / 1e6).toFixed(2) + "m";
    if (a >= 1e3) return sign + (a / 1e3).toFixed(1) + "k";
    return sign + a.toFixed(0);
  }

  function fmtAge(iso) {
    if (!iso) return "Awaiting sync";
    var ts = Date.parse(iso);
    if (Number.isNaN(ts)) return "";
    var diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
    if (diffMin < 1) return "just now";
    if (diffMin < 60) return diffMin + " min ago";
    var h = Math.floor(diffMin / 60);
    var m = diffMin % 60;
    if (h < 24) return m > 0 ? (h + " h " + m + " min ago") : (h + " h ago");
    var d = Math.floor(h / 24);
    var rh = h % 24;
    return rh > 0 ? (d + " d " + rh + " h ago") : (d + " d ago");
  }

  window.__wpFmtAgeTest = function () {
    var now = Date.parse("2026-06-15T12:00:00Z");
    var real = Date.now;
    Date.now = function () { return now; };
    function at(ms) { return new Date(now - ms).toISOString(); }
    try {
      return {
        just: fmtAge(at(20 * 1000)),
        min: fmtAge(at(23 * 60 * 1000)),
        hm: fmtAge(at((19 * 60 + 1) * 60 * 1000)),
        h: fmtAge(at(4 * 60 * 60 * 1000)),
        dh: fmtAge(at(27 * 60 * 60 * 1000)),
        d: fmtAge(at(48 * 60 * 60 * 1000))
      };
    } finally {
      Date.now = real;
    }
  };

  window.__wpOpinionRelation = function (rec, rev, given) {
    return relationOf(rec, rev, given);
  };

  window.__wpOpinionHtml = function (ticker, positions) {
    var prev = data;
    data = { positions: positions || [] };
    try { return tickerPanel(ticker || {}); }
    finally { data = prev; }
  };

  function refreshAges() {
    var root = document.getElementById("wwd-portfolio-root");
    if (!root || root.hidden) return;
    var els = root.querySelectorAll("[data-age-iso]");
    for (var i = 0; i < els.length; i++) els[i].textContent = fmtAge(els[i].getAttribute("data-age-iso"));
  }

  function two(s) {
    var m = String(s || "").match(/\d{1,2}/);
    return m ? m[0].padStart(2, "0") : "00";
  }

  function nicosiaParts(iso) {
    var d = new Date(iso);
    if (Number.isNaN(d.getTime())) return null;
    var bag = {};
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, day: "numeric", month: "short", year: "numeric",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(d).forEach(function (p) { if (p.type !== "literal") bag[p.type] = p.value; });
    var b2 = {};
    new Intl.DateTimeFormat("en-US", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
    }).formatToParts(d).forEach(function (p) { if (p.type !== "literal") b2[p.type] = p.value; });
    var asUTC = Date.UTC(+b2.year, +b2.month - 1, +b2.day, +b2.hour, +b2.minute, +b2.second);
    var diffMin = Math.round((asUTC - d.getTime()) / 60000);
    var sign = diffMin >= 0 ? "+" : "-";
    var abs = Math.abs(diffMin);
    var hh = Math.floor(abs / 60);
    var mm = abs % 60;
    var abbr = hh === 3 && mm === 0 ? "EEST" : "EET";
    var utc = "UTC" + sign + String(hh) + (mm ? ":" + String(mm).padStart(2, "0") : "");
    return {
      date: (bag.day || "") + " " + (bag.month || "") + " " + (bag.year || ""),
      clock: two(bag.hour) + ":" + two(bag.minute),
      abbr: abbr,
      utc: utc
    };
  }
  function fmtNicosia(iso) {
    var p = nicosiaParts(iso);
    if (!p || !p.date.trim()) return "";
    return p.date + ", " + p.clock + " " + p.abbr + " (" + p.utc + ") Asia/Nicosia";
  }
  function fmtNicosiaDate(iso) {
    var p = nicosiaParts(iso);
    return p ? p.date : "";
  }

  function b64ToBytes(s) {
    var bin = atob(s), out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decryptEnvelope(env, pw) {
    var base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pw), "PBKDF2", false, ["deriveKey"]);
    var key = await crypto.subtle.deriveKey(
      { name: "PBKDF2", salt: b64ToBytes(env.salt), iterations: env.iter, hash: "SHA-256" },
      base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]
    );
    var pt = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: b64ToBytes(env.iv) }, key, b64ToBytes(env.ct)));
    if (env.gz) {
      var stream = new Blob([pt]).stream().pipeThrough(new DecompressionStream("gzip"));
      return JSON.parse(await new Response(stream).text());
    }
    return JSON.parse(new TextDecoder().decode(pt));
  }

  function isStandalone() { return !!document.getElementById("wwd-portfolio-standalone"); }

  function envelopeUrl() {
    if (isStandalone()) return new URL("locked/portfolio/portfolio.json", location.href).href;
    return BASE + "/locked/portfolio/portfolio.json";
  }

  async function loadAndDecrypt(pw) {
    var primary = envelopeUrl();
    var res = await fetch(primary + "?t=" + Date.now(), { cache: "no-store" });
    if (!res.ok) {
      var fallback = isStandalone()
        ? (BASE + "/locked/portfolio/portfolio.json")
        : new URL("locked/portfolio/portfolio.json", location.href).href;
      if (fallback !== primary) res = await fetch(fallback + "?t=" + Date.now(), { cache: "no-store" });
    }
    if (!res.ok) throw new Error("HTTP " + res.status);
    return decryptEnvelope(await res.json(), pw);
  }

  function isPortfolioUrl() {
    var t = (new URLSearchParams(location.search).get("tab") || "").toLowerCase();
    return t === "portfolio";
  }
  function navEl() { return document.querySelector('nav[aria-label="Dashboard tabs"]'); }

  function styleTab(btn, on) {
    btn.setAttribute("aria-selected", on ? "true" : "false");
    btn.classList.toggle("wwd-portfolio-on", on);
    var nav = navEl();
    var sibs = nav ? Array.prototype.filter.call(nav.querySelectorAll('[role="tab"]'), function (x) { return x.id !== TAB_ID; }) : [];
    var activeSib = sibs.filter(function (x) { return x.getAttribute("aria-selected") === "true"; })[0];
    var inactiveSib = sibs.filter(function (x) { return x.getAttribute("aria-selected") !== "true"; })[0];
    var src = on ? (activeSib || inactiveSib) : inactiveSib;
    if (src) btn.className = src.className + (on ? " wwd-portfolio-on" : "");
    else {
      btn.style.cssText = "border-radius:6px;border:1px solid " + (on ? "rgba(52,211,153,.6)" : "rgba(255,255,255,.1)") +
        ";padding:6px 12px;font-size:12px;font-weight:500;background:" + (on ? "rgba(52,211,153,.15)" : "transparent") +
        ";color:" + (on ? "#6ee7b7" : "#cbd5e1") + ";cursor:pointer";
    }
  }

  function hideHealth() {
    var h = document.getElementById("wwd-health-root");
    if (h) h.hidden = true;
    document.documentElement.classList.remove("wwd-health-open");
    var b = document.getElementById("wwd-health-tab-btn");
    if (b) {
      b.setAttribute("aria-selected", "false");
      b.classList.remove("wwd-health-on");
    }
  }

  function ensureTab() {
    var nav = navEl();
    var btn = document.getElementById(TAB_ID);
    if (!nav) {
      if (btn) btn.remove();
      if (isStandalone()) openPortfolio(false);
      else syncOverlayWithUrl();
      return;
    }
    if (!btn || btn.parentNode !== nav) {
      if (btn) btn.remove();
      btn = document.createElement("button");
      btn.type = "button";
      btn.id = TAB_ID;
      btn.setAttribute("role", "tab");
      btn.textContent = "Portfolio";
      btn.setAttribute("aria-label", "Portfolio");
      btn.title = "Portfolio";
      btn.addEventListener("click", function (e) {
        e.preventDefault();
        e.stopPropagation();
        openPortfolio(true);
      });
      var health = document.getElementById("wwd-health-tab-btn");
      if (health && health.parentNode === nav) nav.insertBefore(btn, health);
      else {
        var uw = Array.prototype.filter.call(nav.querySelectorAll("a"), function (a) {
          return /\/uw\/?$/.test(a.getAttribute("href") || "");
        })[0];
        if (uw) nav.insertBefore(btn, uw);
        else nav.appendChild(btn);
      }
    }
    styleTab(btn, isPortfolioUrl());
    syncOverlayWithUrl();
  }

  function overlay() {
    var stand = document.getElementById("wwd-portfolio-standalone");
    var o = document.getElementById("wwd-portfolio-root");
    if (!o) {
      o = document.createElement("div");
      o.id = "wwd-portfolio-root";
      o.setAttribute("lang", "en");
      o.hidden = true;
      if (stand) stand.appendChild(o); else document.body.appendChild(o);
    } else if (stand && o.parentNode !== stand) {
      stand.appendChild(o);
    }
    if (!o._bound) {
      o.addEventListener("click", onRootClick);
      o.addEventListener("submit", onRootSubmit);
      o.addEventListener("change", onRootChange);
      o.addEventListener("toggle", onToggle, true);
      o._bound = true;
    }
    return o;
  }

  function placeOverlay() {
    if (isStandalone()) return;
    var o = overlay();
    var nav = navEl();
    var top = 0;
    if (nav) {
      var hdr = nav.closest("header") || nav;
      top = Math.max(0, Math.round(hdr.getBoundingClientRect().bottom));
    }
    o.style.top = top + "px";
  }

  function openPortfolio(pushUrl) {
    if (pushUrl && !isPortfolioUrl()) {
      var u = new URL(location.href);
      u.searchParams.set("tab", "portfolio");
      history.pushState({ wwdPortfolio: true }, "", u.pathname + u.search + u.hash);
    }
    hideHealth();
    var o = overlay();
    var wasOpen = !o.hidden;
    placeOverlay();
    o.hidden = false;
    if (!isStandalone()) document.documentElement.classList.add("wwd-portfolio-open");
    var btn = document.getElementById(TAB_ID);
    if (btn) styleTab(btn, true);
    if (!ageTimer) {
      ageTimer = setInterval(function () {
        refreshAges();
        pollLatest(false);
      }, 60000);
    }
    if (data) {
      if (!wasOpen || !o.querySelector(".wp-kpis")) render();
      return;
    }
    if (wasOpen && (o.querySelector("#wp-unlock-form") || unlocking)) return;
    var saved = readSavedPortfolioPassword();
    if (saved) {
      unlocking = true;
      renderLock("Unlocking encrypted portfolio…");
      loadAndDecrypt(saved).then(function (d) {
        unlocking = false;
        activePw = saved;
        data = d;
        lastGenAt = d.generatedAtIso || "";
        render();
      }).catch(function () {
        unlocking = false;
        clearPortfolioPassword();
        renderLock("");
      });
    } else renderLock("");
  }

  function closePortfolio() {
    var o = document.getElementById("wwd-portfolio-root");
    if (o) o.hidden = true;
    document.documentElement.classList.remove("wwd-portfolio-open");
    var btn = document.getElementById(TAB_ID);
    if (btn) styleTab(btn, false);
  }

  function syncOverlayWithUrl() {
    if (isStandalone()) { openPortfolio(false); return; }
    if (isPortfolioUrl()) openPortfolio(false);
    else closePortfolio();
  }

  function forgetOldPortfolioPassword() {
    try { sessionStorage.removeItem(OLD_SS_KEY); } catch (e) {}
  }
  function readSavedPortfolioPassword() {
    forgetOldPortfolioPassword();
    try { return localStorage.getItem(LS_KEY) || ""; } catch (e) { return ""; }
  }
  function storePortfolioPassword(pw) {
    forgetOldPortfolioPassword();
    try { localStorage.setItem(LS_KEY, pw); } catch (e) {}
  }
  function clearPortfolioPassword() {
    forgetOldPortfolioPassword();
    try { localStorage.removeItem(LS_KEY); } catch (e) {}
  }

  function doLock() {
    stopLive();
    data = null;
    activePw = "";
    lastGenAt = "";
    unlocking = false;
    ui.open = {};
    ui.keep = {};
    charts = {};
    clearPortfolioPassword();
    renderLock("");
  }

  function renderLock(statusMsg) {
    var o = overlay();
    o.innerHTML =
      '<div class="wp-app">' +
        '<div class="wp-lock">' +
          '<div class="wp-kicker">Encrypted Private Tab</div>' +
          '<h2>Portfolio</h2>' +
          '<p class="wp-muted">Holdings, cash, and the live valuation are sealed with PBKDF2-SHA256 and AES-256-GCM. This tab requires the separate portfolio password. The main dashboard password does not unlock it. Nothing in this tab is readable until decryption succeeds.</p>' +
          '<form class="wp-form" id="wp-unlock-form">' +
            '<label class="wp-k" for="wp-pw">Password</label>' +
            '<input class="wp-input" id="wp-pw" type="password" autocomplete="current-password" placeholder="Portfolio password" required />' +
            '<button class="wp-submit" type="submit">Unlock Portfolio</button>' +
            '<div class="wp-err" id="wp-err" role="status">' + esc(statusMsg || "") + "</div>" +
          "</form>" +
        "</div>" +
      "</div>";
    var inp = document.getElementById("wp-pw");
    if (inp && !statusMsg) inp.focus();
  }

  function onRootSubmit(e) {
    var form = e.target;
    if (!form || form.id !== "wp-unlock-form") return;
    e.preventDefault();
    var inp = document.getElementById("wp-pw");
    var err = document.getElementById("wp-err");
    var pw = inp ? inp.value : "";
    if (!pw) return;
    if (err) err.textContent = "Decrypting…";
    loadAndDecrypt(pw).then(function (d) {
      activePw = pw;
      data = d;
      lastGenAt = d.generatedAtIso || "";
      storePortfolioPassword(pw);
      render();
    }).catch(function (err2) {
      var er = document.getElementById("wp-err");
      var http = err2 && err2.message && String(err2.message).indexOf("HTTP") === 0;
      if (er) er.textContent = http ? "Could not load the encrypted portfolio." : "Incorrect password — decryption failed.";
      var field = document.getElementById("wp-pw");
      if (field) { field.value = ""; field.focus(); }
    });
  }

  function pollLatest(manual) {
    var root = document.getElementById("wwd-portfolio-root");
    if (!data || !activePw || !root || root.hidden) return;
    if (!manual && document.visibilityState === "hidden") return;
    var btn = document.getElementById("wp-refresh");
    if (manual && btn) btn.textContent = "Refreshing…";
    loadAndDecrypt(activePw).then(function (fresh) {
      var newGen = (fresh && fresh.generatedAtIso) || "";
      if (newGen !== lastGenAt) {
        var prev = root.scrollTop;
        data = fresh;
        lastGenAt = newGen;
        render();
        root.scrollTop = prev;
      } else {
        refreshAges();
        if (manual && btn) {
          btn.textContent = "Up to date";
          setTimeout(function () { var b = document.getElementById("wp-refresh"); if (b) b.textContent = "Refresh"; }, 1600);
        }
      }
    }).catch(function () {
      if (manual && btn) {
        btn.textContent = "Retry";
        setTimeout(function () { var b = document.getElementById("wp-refresh"); if (b) b.textContent = "Refresh"; }, 1800);
      }
    });
  }

  function badge(kind) {
    if (kind === "live") return '<span class="wp-badge live">LIVE</span>';
    if (kind === "hl") return '<span class="wp-badge hl">HL 24/7</span>';
    if (kind === "yahoo") return '<span class="wp-badge yahoo">Yahoo</span>';
    if (kind === "snap") return '<span class="wp-badge snap">SNAPSHOT</span>';
    if (kind === "mix") return '<span class="wp-badge mix">SNAPSHOT + LIVE Δ</span>';
    if (kind === "id") return '<span class="wp-badge mix">IDENTITY</span>';
    return "";
  }
  function sourceKind(src) {
    if (src === "hyperliquid") return "hl";
    if (src === "yahoo" || src === "live") return "yahoo";
    if (src === "snapshot_fallback") return "snap";
    if (src === "identity") return "id";
    return "";
  }
  function sourceBadge(src) {
    var kind = sourceKind(src);
    return kind ? badge(kind) : "";
  }

  function explain(id, what, how, read) {
    var open = ui.keep[id] ? " open" : "";
    return '<details class="wp-exp"' + open + ' data-keep="' + esc(id) + '">' +
      '<summary>What it is · How it works · How to read &amp; use it <span class="chev" aria-hidden="true">▾</span></summary>' +
      '<div class="wp-exp-grid">' +
        '<div><span class="k">What it is</span><p>' + esc(what) + "</p></div>" +
        '<div><span class="k">How it works</span><p>' + esc(how) + "</p></div>" +
        '<div><span class="k">How to read &amp; use it</span><p>' + esc(read) + "</p></div>" +
      "</div></details>";
  }

  function recordingNote() {
    var iso = "";
    if (data) iso = data.historyStartedAtIso || (arr(data.history)[0] && data.history[0].tsIso) || "";
    var day = fmtNicosiaDate(iso) || "today";
    return "Recording started " + day + " — updates every publish cycle";
  }

  function tipWhen(p) {
    if (p.t && /T\d{2}:\d{2}/.test(String(p.t))) return fmtNicosia(p.t);
    if (p.ts) return fmtNicosia(new Date(p.ts * 1000).toISOString());
    if (p.t) {
      var nice = fmtNicosiaDate(p.t);
      return nice || String(p.t);
    }
    return "";
  }
  function axisWhen(p) {
    if (p.intra && p.ts) return fmtNicosiaDate(new Date(p.ts * 1000).toISOString()).replace(/,?\s*Asia\/Nicosia/, "") + " " + nicosiaClock(p.ts);
    if (p.ts) return fmtNicosiaDate(new Date(p.ts * 1000).toISOString());
    return fmtNicosiaDate(p.t) || String(p.t || "");
  }

  function buildPlot(id, points, tipFmt, kind, color, compact) {
    var safe = arr(points).filter(function (p) { return p && num(p.v) != null; });
    if (!safe.length) {
      return '<div class="wp-plot is-empty" id="' + esc(id) + '"><p>No points in this range yet.</p></div>';
    }
    var W = compact ? 320 : 640;
    var H = compact ? 56 : 220;
    var L = compact ? 6 : 68;
    var R = 8;
    var T = compact ? 8 : 16;
    var B = compact ? 8 : 28;
    var vals = safe.map(function (p) { return p.v; });
    var min = Math.min.apply(null, vals);
    var max = Math.max.apply(null, vals);
    if (min === max) {
      var pad = Math.abs(min) > 0 ? Math.abs(min) * 0.08 : 1;
      min -= pad;
      max += pad;
    } else {
      var span = max - min;
      min -= span * 0.12;
      max += span * 0.12;
    }
    function X(i) {
      if (safe.length === 1) return (L + W - R) / 2;
      return L + (i * (W - L - R)) / (safe.length - 1);
    }
    function Y(v) { return T + (1 - (v - min) / (max - min)) * (H - T - B); }
    var hits = safe.map(function (p, i) {
      return { x: X(i), y: Y(p.v), when: tipWhen(p), value: tipFmt(p.v) };
    });
    charts[id] = { hits: hits, w: W, h: H };
    var line = hits.map(function (h) { return h.x.toFixed(2) + "," + h.y.toFixed(2); }).join(" ");
    var baseY = (H - B).toFixed(2);
    var area = hits[0].x.toFixed(2) + "," + baseY + " " + line + " " + hits[hits.length - 1].x.toFixed(2) + "," + baseY;
    var gid = "wpgrad-" + cid(id);
    var axes = "";
    if (!compact) {
      var yLabs = "";
      for (var g = 0; g < 4; g++) {
        var val = min + (max - min) * (g / 3);
        var y = Y(val);
        yLabs += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(232,238,246,0.08)" />';
        yLabs += '<text x="' + (L - 6) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" fill="#6d7c90" font-size="10">' + esc(axisText(val, kind)) + "</text>";
      }
      var xIdx = [0, Math.floor((safe.length - 1) / 2), safe.length - 1];
      var seen = {};
      xIdx.forEach(function (i) {
        if (seen[i]) return;
        seen[i] = true;
        var anchor = i === 0 ? "start" : i === safe.length - 1 ? "end" : "middle";
        axes += '<text x="' + hits[i].x.toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + anchor + '" fill="#6d7c90" font-size="10">' + esc(axisWhen(safe[i])) + "</text>";
      });
      axes = yLabs + axes;
    }
    var single = safe.length === 1
      ? '<circle cx="' + hits[0].x.toFixed(2) + '" cy="' + hits[0].y.toFixed(2) + '" r="3.5" fill="' + color + '" />'
      : "";
    var aria = "History chart. " + hits[hits.length - 1].when + " " + hits[hits.length - 1].value;
    return '<div class="wp-plot' + (compact ? " wp-plot-compact" : "") + '" data-chart="' + esc(id) + '" tabindex="0" role="img" aria-label="' + esc(aria) + '">' +
      '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none">' +
        '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0" stop-color="' + color + '" stop-opacity="0.32"/>' +
          '<stop offset="1" stop-color="' + color + '" stop-opacity="0"/>' +
        "</linearGradient></defs>" +
        axes +
        (safe.length > 1 ? '<polygon points="' + area + '" fill="url(#' + gid + ')" />' : "") +
        (safe.length > 1 ? '<polyline points="' + line + '" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />' : "") +
        single +
        '<line class="wp-cx" y1="' + T + '" y2="' + (H - B) + '" stroke="rgba(226,232,240,0.55)" stroke-dasharray="3 3" visibility="hidden" />' +
        '<line class="wp-cy" x1="' + L + '" x2="' + (W - R) + '" stroke="rgba(226,232,240,0.35)" stroke-dasharray="3 3" visibility="hidden" />' +
        '<circle class="wp-dot" r="3.6" fill="' + color + '" stroke="#0b0f14" stroke-width="1.5" visibility="hidden" />' +
      "</svg>" +
      '<div class="wp-tip" hidden></div>' +
    "</div>";
  }

  function seriesColor(points, kind) {
    if (!points.length) return "#22d3ee";
    if (kind === "lev") return "#22d3ee";
    var last = points[points.length - 1].v;
    if (kind === "pnl") return last >= 0 ? "#34d399" : "#fb7185";
    var first = points[0].v;
    return last >= first ? "#34d399" : "#fb7185";
  }

  function histPoints(field) {
    return arr(data && data.history).map(function (e) {
      var ms = Date.parse(e.tsIso || "");
      return { ts: Number.isNaN(ms) ? null : Math.round(ms / 1000), t: e.tsIso, v: num(e[field]) };
    }).filter(function (p) { return p.v != null; });
  }

  function histPanel(id, points, tipFmt, kind) {
    var open = ui.keep["hist-" + id] ? " open" : "";
    var note = points.length < 3 ? '<p class="wp-note">' + esc(recordingNote()) + "</p>" : "";
    var color = seriesColor(points, kind);
    return '<details class="wp-hist"' + open + ' data-keep="hist-' + esc(id) + '">' +
      '<summary>Full history <span class="chev" aria-hidden="true">▾</span></summary>' +
      note + buildPlot(id + "-full", points, tipFmt, kind, color, false) +
    "</details>";
  }

  function kpiCard(spec) {
    var tone = spec.tone ? " " + spec.tone : "";
    var color = seriesColor(spec.points, spec.kind);
    return '<article class="wp-card" data-kpi="' + esc(spec.id) + '">' +
      '<div class="wp-card-top"><div class="wp-label">' + esc(spec.title) + "</div>" + badge(spec.badge) + "</div>" +
      '<div class="wp-val' + tone + '"><b data-live="kpi-val">' + spec.value + "</b></div>" +
      '<p class="wp-sub" data-live="kpi-sub">' + spec.sub + "</p>" +
      buildPlot(spec.id + "-spark", spec.points, spec.tip, spec.kind, color, true) +
      histPanel(spec.id, spec.points, spec.tip, spec.kind) +
      explain(spec.id, spec.what, spec.how, spec.read) +
    "</article>";
  }

  function kpisHtml() {
    var k = (data && data.kpis) || {};
    var nlvPts = histPoints("nlvEur");
    var dayPts = histPoints("dailyPnlEur");
    var unrealPts = histPoints("unrealizedPnlEur");
    var exPts = histPoints("excessLiqEur");
    var levPts = histPoints("grossLeverage");
    var cashPts = histPoints("totalCashEur");
    var mktDelta = (num(k.liveGrossMktValEur) || 0) - (num(k.snapshotGrossMktValEur) || 0);
    var cards = [
      {
        id: "nlv", title: "Net Liquidation Value (NLV)", badge: "live", kind: "eur", tone: "",
        value: fmtEur(k.liveNlvEur),
        sub: '<span data-live="nlv-gross">Gross market value ' + fmtEur(k.liveGrossMktValEur) + "</span>",
        points: nlvPts, tip: fmtEur,
        what: "Net liquidation value is the live estimate of account equity: securities at the latest price, plus cash, minus margin loans, all in the base currency.",
        how: "Each position is shares times the selected price, divided by the selected FX rate, where 1 EUR equals that many units of the position currency. A Hyperliquid 24/7 perp mark is used only when that market passes liquidity, freshness, and a 5% check against Yahoo after conversion into the holding currency. Otherwise the price is Yahoo, then the snapshot. Snapshot cash is converted with the same FX. Negative cash reduces the total.",
        read: "The large figure is the live estimate. The line under it is the move versus the snapshot NLV. The chart is this tab's own recorded series and starts when recording began. It is not the broker's statement history."
      },
      {
        id: "day", title: "Daily P&L (Live Est.)", badge: "live", kind: "pnl", tone: signClass(k.liveDailyPnlEur),
        value: fmtSignedEur(k.liveDailyPnlEur),
        sub: fmtPct(k.liveDailyPnlPct) + " versus NLV before today's move",
        points: dayPts, tip: fmtSignedEur,
        what: "An estimate of today's profit or loss from price moves on open positions, in the base currency.",
        how: "For each position, (selected price minus Yahoo's prior regular-session close) times shares, divided by the FX rate. The previous-day price from a perp is never the daily reference. Cash is not marked through the day. The percent divides that euro amount by NLV before today's move.",
        read: "Green is up versus Yahoo's prior regular close. If Yahoo has no session close, the day change is not invented from the perp. This is a live estimate and can differ from a broker figure that includes fees or a different session boundary."
      },
      {
        id: "unreal", title: "Unrealized P&L", badge: "live", kind: "pnl", tone: signClass(k.liveUnrealizedPnlEur),
        value: fmtSignedEur(k.liveUnrealizedPnlEur),
        sub: "Open profit or loss versus cost, marked at live prices",
        points: unrealPts, tip: fmtSignedEur,
        what: "Open profit or loss versus cost: the snapshot unrealized figure, adjusted by how market value has moved since the snapshot.",
        how: "The snapshot unrealized P&L is added to the change in gross market value since the snapshot. Snapshot market value is restated at the current FX rate, so the delta is mostly price.",
        read: "The badge says snapshot plus a live delta because cost basis is not re-fetched from the broker. Use it to see whether the book is ahead of or behind the stored open P&L."
      },
      {
        id: "excess", title: "Excess Liquidity & Drawdown Buffer", badge: "live", kind: "eur", tone: signClass(k.estExcessLiquidityEur),
        value: fmtEur(k.estExcessLiquidityEur),
        sub: "Drawdown buffer " + fmtPct(k.drawdownToMarginCallPct) + " of gross market value",
        points: exPts, tip: fmtEur,
        what: "A buffer estimate: how much net liquidation value sits above the estimated maintenance margin, and how far the book could fall before that buffer is gone.",
        how: "Estimated maintenance margin scales the snapshot maintenance margin by the change in gross market value. Excess liquidity is live NLV minus that estimate. The drawdown buffer divides the excess by gross market value.",
        read: "A smaller buffer means less room before this estimate reaches zero. It is not the broker's official excess-liquidity number. Read it next to leverage and utilization."
      },
      {
        id: "lev", title: "Gross Leverage & Maint. Margin", badge: "live", kind: "lev", tone: "",
        value: fmtLev(k.grossLeverage),
        sub: "Maint. margin est. " + fmtEur(k.estMaintMarginEur) + " · utilization " + fmtPlainPct(k.marginUtilizationPct),
        points: levPts, tip: fmtLev,
        what: "Gross market value divided by net liquidation value. Above 1× means positions are larger than net equity because part of the book is funded with borrowed cash.",
        how: "The maintenance margin here is the snapshot requirement scaled with gross market value. Utilization is that estimate divided by live NLV.",
        read: "Rising leverage or utilization means the book is using more of its equity. Utilization near 100% means the estimated buffer is almost gone."
      },
      {
        id: "cash", title: "Net Cash & Margin Debt", badge: "live", kind: "pnl", tone: signClass(k.liveTotalCashEur),
        value: fmtSignedEur(k.liveTotalCashEur),
        sub: "Margin debt " + fmtEur(k.liveMarginDebtEur) + " (positive magnitude of negative balances)",
        points: cashPts, tip: fmtSignedEur,
        what: "Snapshot cash by currency, converted at the live FX rate, including negative balances that are margin loans.",
        how: "Each balance is divided by the live units-per-EUR rate. Margin debt adds up the negative euro values and shows them as a positive amount. Net cash is the signed sum, so loans reduce it.",
        read: "Net cash can be negative while NLV is healthy, because the securities are the asset and the loan is the funding. A margin-loan badge marks a negative balance the engine classifies as a loan."
      }
    ];
    return '<section class="wp-sec"><div class="wp-sec-h"><h3>Valuation</h3></div><div class="wp-kpis">' +
      cards.map(kpiCard).join("") + "</div></section>";
  }

  function pricePoints(p) {
    return arr(p.priceHistory).map(function (b) {
      return { ts: num(b.ts), t: b.date, v: num(b.close) };
    }).filter(function (x) { return x.v != null && x.ts != null; });
  }
  function recordedPoints(p) {
    return arr(p.recordedHistory).map(function (b) {
      var ts = num(b.ts);
      if (ts == null && b.tsIso) {
        var ms = Date.parse(b.tsIso);
        if (!Number.isNaN(ms)) ts = Math.round(ms / 1000);
      }
      return { ts: ts, t: b.tsIso, v: num(b.valueEur) };
    }).filter(function (x) { return x.v != null; });
  }
  function sliceTf(pts, tf) {
    if (!pts.length || tf === "ALL" || tf === "REC") return pts.slice();
    var days = tf === "1W" ? 7 : tf === "1M" ? 31 : 93;
    var last = pts[pts.length - 1].ts || 0;
    var cut = last - days * 86400;
    return pts.filter(function (p) { return (p.ts || 0) >= cut; });
  }

  function sortedPositions() {
    var rows = arr(data && data.positions).slice();
    var key = ui.sort;
    var dir = ui.dir;
    function val(p) {
      if (key === "mkt") return num(p.liveMktValEur);
      if (key === "daypct") return num(p.dayChangePct);
      if (key === "daypnl") return num(p.dayPnlEur);
      if (key === "move") return num(p.deltaSinceSnapshotEur);
      return num(p.weightMktValPct);
    }
    rows.sort(function (a, b) {
      var av = val(a), bv = val(b);
      if (av == null && bv == null) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return av === bv ? 0 : (av > bv ? dir : -dir);
    });
    return rows;
  }

  function fxPoints(ccy) {
    return arr(data && data.history).map(function (e) {
      var fx = e && e.fx && e.fx[ccy];
      var ms = Date.parse((e && e.tsIso) || "");
      return { ts: Number.isNaN(ms) ? null : Math.round(ms / 1000), t: e && e.tsIso, v: fx ? num(fx.rate) : null };
    }).filter(function (p) { return p.v != null; });
  }

  function detailGrid(rows) {
    return '<div class="wp-src">' + rows.map(function (row) {
      return '<div><span class="k">' + esc(row[0]) + "</span><p>" + esc(row[1]) + "</p></div>";
    }).join("") + "</div>";
  }

  function sortHead(key, label) {
    var on = ui.sort === key;
    var arrow = on ? (ui.dir < 0 ? " ↓" : " ↑") : "";
    return '<button type="button" data-sort="' + key + '" class="' + (on ? "on" : "") + '" aria-sort="' + (on ? (ui.dir < 0 ? "descending" : "ascending") : "none") + '">' + esc(label) + arrow + "</button>";
  }

  function positionsHtml() {
    var rows = sortedPositions();
    var sortOptions = [
      ["weight", "Weight %"],
      ["mkt", "Market value EUR"],
      ["daypct", "1D %"],
      ["daypnl", "Daily P&L"],
      ["move", "Change since holdings date"]
    ];
    var head =
      '<div class="wp-pos-head" role="row">' +
        "<div>Ticker &amp; name</div><div>Shares</div>" +
        sortHead("daypct", "Live price · 1D") +
        sortHead("mkt", "Market value") +
        sortHead("weight", "Weight %") +
        sortHead("move", "Change since holdings date") +
        sortHead("daypnl", "Daily P&L") +
        "<div>3M</div>" +
      "</div>";
    var body = rows.map(function (p) {
      var sym = String(p.symbol || "");
      var tf = ui.open[sym] || "";
      var open = !!tf;
      var prices = pricePoints(p);
      var rec = recordedPoints(p);
      var sparkPts = sliceTf(prices, "3M");
      var sparkColor = seriesColor(sparkPts.length ? sparkPts : prices, "px");
      var w = Math.max(0, Math.min(100, num(p.weightMktValPct) || 0));
      var src = sourceBadge(p.quoteSource) || badge("snap");
      var ageIso = p.quoteAtIso || "";
      var drawer = "";
      if (open) {
        var useRec = tf === "REC";
        var useIntra = tf === "1D";
        var series = useRec ? rec : useIntra ? intradayPoints(p) : sliceTf(prices, tf === "ALL" ? "ALL" : tf);
        var tip = useRec ? fmtEur : function (v) { return fmtPx(v) + (p.currency ? " " + p.currency : ""); };
        var kind = useRec ? "eur" : "px";
        var color = seriesColor(series, useRec ? "eur" : "px");
        var note = useRec && series.length < 3 ? '<p class="wp-note">' + esc(recordingNote()) + "</p>" : "";
        var tfs = [["1D", "1D"], ["1W", "1W"], ["1M", "1M"], ["3M", "3M"], ["ALL", "All"], ["REC", "Recorded selected price"]];
        var dailyRef = p.dailyRefSource === "yahoo_regular_close"
          ? "Yahoo prior regular close (" + (p.prevCloseMethod || "session") + "). Not a perp previous-day price."
          : "Yahoo session close was unavailable, so the day change is not taken from Hyperliquid.";
        var checks = arr(p.hyperliquidAttempts).map(function (a) {
          return [(a.coin || "Market") + (a.accepted ? " used" : " not used"), a.summary || a.code || "", a.conversion || ""].filter(Boolean).join(" — ");
        }).join(" ");
        var srcRows = [
          ["Selected source", (p.quoteVenue || p.quoteSource || "—") + (p.hyperliquidPriceField ? " · " + p.hyperliquidPriceField : "")],
          ["Market", p.hyperliquidCoin || "None configured"],
          ["As of", (fmtNicosia(ageIso) || "—") + " · " + fmtAge(ageIso)],
          ["Check / fallback", p.quoteReason || "—"],
          ["Daily reference", dailyRef],
          ["Price chart", (p.priceHistorySource || "Yahoo Finance regular-session daily closes") + ". Recorded value uses the selected price."]
        ];
        if (checks) srcRows.push(["Hyperliquid checks", checks]);
        var chartNote = useRec
          ? "Recorded value uses the selected price stored by this tab."
          : useIntra
            ? (liveStreams(p) && live.candles[p.symbol] && live.candles[p.symbol].points.length
                ? "1D: Hyperliquid 5-minute candles for the last 24 hours, updated by live ticks. Times Asia/Nicosia."
                : (series.length ? "1D: Yahoo Finance 5-minute bars for the last 24 hours, refreshed with each data update. Times Asia/Nicosia." : "No intraday data yet. Pick another range."))
          : "Daily history is Yahoo Finance / regular exchange data, not the Hyperliquid mark.";
        ui.chartStyle = "candles";
        var candleMode = true;
        drawer = '<div class="wp-drawer">' +
          detailGrid(srcRows) +
          chartControlsHtml(sym, tf) +
          (candleMode ? "" : '<div class="wp-tfs" role="group" aria-label="Chart range">' +
            tfs.map(function (t) {
              return '<button type="button" data-tf="' + t[0] + '" data-sym="' + esc(sym) + '" aria-pressed="' + (!candleMode && tf === t[0] ? "true" : "false") + '">' + esc(t[1]) + "</button>";
            }).join("") +
          "</div>") +
          '<p class="wp-chartnote' + (candleMode ? " wp-candlenote" : "") + '">' + esc(candleMode ? candleNote(p, ui.candleIv) : chartNote) + "</p>" +
          (candleMode ? "" : note) +
          (candleMode
            ? '<div class="wp-lw-host" data-lw-sym="' + esc(sym) + '"></div>'
            : buildPlot("pos-" + cid(sym) + "-full", series, tip, kind, color, false)) +
          candleExplainHtml(sym) +
          explain(
            "pos-" + cid(sym),
            sym + (p.name ? " — " + p.name : "") + " is an open holding from the snapshot, revalued at the selected price.",
            "Share count stays at the snapshot. A mapped Hyperliquid perp is used only when it is listed, liquid (24h notional at least $100,000 and positive open interest), fresh (two-sided book, spread at most 1%, timestamp within 15 minutes), and within 5% of Yahoo after the configured conversion. The contract is always divided by its configured share ratio before FX. If the check fails, Yahoo is used. If Yahoo is down, the snapshot is an explicit reference and a miss keeps the snapshot price. Daily P&L uses Yahoo's prior regular close. " + (checks || p.quoteReason || ""),
            "The badge is HL 24/7, Yahoo, or Snapshot. Weight is euro market value over gross market value. Move versus snapshot uses the current FX. The 1W to All buttons filter Yahoo daily closes. Recorded selected price is this tab's own euro series. Hover for the Asia/Nicosia time and the value."
          ) +
        "</div>";
      }
      return '<div class="wp-pos-row" role="row" data-pos="' + esc(sym) + '">' +
        '<div class="wp-span"><span class="wp-cell-label">Ticker &amp; name</span><button type="button" class="wp-ticker wp-ticker-btn" data-open="1" data-sym="' + esc(sym) + '" title="Open interactive candlestick chart &amp; notes">' + esc(sym || "—") + "</button><div class=\"wp-name\">" + esc(p.name || "") + "</div></div>" +
        '<div><span class="wp-cell-label">Shares</span><div class="wp-num">' + fmtQty(p.shares) + "</div></div>" +
        '<div><span class="wp-cell-label">Live price</span><div class="wp-num"><span data-live="px" class="wp-px">' + fmtPx(p.livePrice) + "</span> " + esc(p.currency || "") + " " + src + (liveStreams(p) ? "" : ' <span class="wp-badge yahoo" title="Server-side value, refreshed with each data update">server</span>') + '<small class="wp-signed ' + signClass(p.dayChangePct) + '" data-live="daypct">' + fmtPct(p.dayChangePct) + ' 1D</small><small data-age-iso="' + esc(ageIso) + '" data-live="pxage">' + esc(fmtAge(ageIso)) + "</small></div></div>" +
        '<div><span class="wp-cell-label">Market value</span><div class="wp-num"><span data-live="mv">' + fmtEur(p.liveMktValEur) + '</span><small data-live="mvn">' + fmtQty(p.liveMktValNative) + " " + esc(p.currency || "") + "</small></div></div>" +
        '<div><span class="wp-cell-label">Weight %</span><div class="wp-num"><span data-live="w">' + fmtPlainPct(p.weightMktValPct) + '</span><small data-live="wnlv">' + fmtPlainPct(p.weightNlvPct) + " of NLV</small></div><div class=\"wp-wbar\" aria-hidden=\"true\"><span data-live=\"wbar\" style=\"width:" + w.toFixed(2) + '%"></span></div></div>' +
        '<div><span class="wp-cell-label">Change since holdings date</span><div class="wp-num wp-signed ' + signClass(p.deltaSinceSnapshotEur) + '"><span data-live="move">' + fmtSignedEur(p.deltaSinceSnapshotEur) + '</span><small data-live="movepct">' + fmtPct(p.deltaSinceSnapshotPct) + "</small></div></div>" +
        '<div><span class="wp-cell-label">Daily P&amp;L</span><div class="wp-num wp-signed ' + signClass(p.dayPnlEur) + '" data-live="daypnl">' + fmtSignedEur(p.dayPnlEur) + "</div></div>" +
        '<div class="wp-span"><span class="wp-cell-label">3M price</span><p class="wp-chartnote">Yahoo daily</p>' +
          buildPlot("pos-" + cid(sym) + "-spark", sparkPts, function (v) { return fmtPx(v) + (p.currency ? " " + p.currency : ""); }, "px", sparkColor, true) +
          '<button type="button" class="wp-btn ghost wp-openbtn" data-open="1" data-sym="' + esc(sym) + '">' + (open ? "Hide chart" : "Chart &amp; notes") + "</button>" +
        "</div>" +
        drawer +
      "</div>";
    }).join("") + totalRowHtml();
    return '<section class="wp-sec"><div class="wp-sec-h"><h3>Positions</h3><p class="wp-muted">' + rows.length + " lines · sorted by live euro weight unless you pick another column</p></div>" +
      explain(
        "sec-pos",
        "Every open holding, revalued with Hyperliquid 24/7 when the checks pass, otherwise Yahoo.",
        "Share count stays at the snapshot. The selected price must clear liquidity, a fresh two-sided book, and a 5% band versus Yahoo after conversion with the same FX used for cash. Hong Kong names divide the configured contract ratio first. Weight is euro market value as a percent of gross market value, with a second figure versus live NLV.",
        "Share counts, cash and margin come from the holdings as recorded on " + (fmtNicosia(((data && data.snapshotMeta) || {}).asOfIso || ((data && data.snapshotMeta) || {}).conversionAtIso) || "the last holdings update") + ". The badge on each row is the selected source. Open a row for the market name, the fallback reason, the Yahoo daily chart, or the recorded selected price. Hover any chart for the Asia/Nicosia time and the value."
      ) +
      '<div class="wp-sortbar"><label for="wp-sort">Sort</label><select id="wp-sort">' +
        sortOptions.map(function (o) {
          return '<option value="' + o[0] + '"' + (ui.sort === o[0] ? " selected" : "") + ">" + esc(o[1]) + "</option>";
        }).join("") +
      '</select><button type="button" class="wp-btn ghost" id="wp-sort-dir">' + (ui.dir < 0 ? "High to low" : "Low to high") + "</button></div>" +
      '<div class="wp-pos" role="table">' + head + body + "</div></section>";
  }

  function cashHtml() {
    var rows = arr(data && data.cashByCurrency);
    var body = rows.map(function (c) {
      var loan = !!c.isMarginLoan;
      var prominent = loan && Math.abs(num(c.eurValue) || 0) >= 1000;
      var cls = loan ? (prominent ? "wp-cash-row loan" : "wp-cash-row loan soft") : "wp-cash-row";
      var loanBadge = loan
        ? '<span class="wp-badge loan' + (prominent ? "" : " soft") + '">MARGIN LOAN</span>'
        : "";
      var fxBadge = sourceBadge(c.fxSource);
      var ccy = String(c.currency || "");
      var rate = ccy === "EUR" || c.fxSource === "identity"
        ? "1 EUR = 1 " + esc(ccy || "EUR")
        : "1 EUR = " + fmtFx(c.fxToEur) + " " + esc(ccy);
      var fxPts = ccy && ccy !== "EUR" ? fxPoints(ccy) : [];
      var fxColor = seriesColor(fxPts, "px");
      var fxAge = c.fxAtIso || "";
      return '<div class="' + cls + '" data-cash="' + esc(ccy) + '">' +
        '<div><span class="wp-cell-label">Currency</span><div class="wp-ccy">' + esc(ccy || "—") + "</div>" + loanBadge + "</div>" +
        '<div><span class="wp-cell-label">Native balance</span><div class="wp-num">' + fmtQty(c.amount) + " " + esc(ccy) + "</div></div>" +
        '<div><span class="wp-cell-label">FX</span><div class="wp-num"><span data-live="fxrate">' + rate + "</span> " + fxBadge + '<small data-age-iso="' + esc(fxAge) + '" data-live="fxage">' + esc(fmtAge(fxAge)) + "</small><small>" + esc(fmtNicosia(fxAge)) + "</small></div></div>" +
        '<div><span class="wp-cell-label">EUR equivalent</span><div class="wp-num wp-signed ' + signClass(c.eurValue) + '" data-live="casheur">' + fmtSignedEur(c.eurValue) + "</div></div>" +
        '<div><span class="wp-cell-label">% of NLV</span><div class="wp-num" data-live="cashpct">' + fmtPct(c.pctOfNlv) + "</div></div>" +
        (c.note ? '<div class="wp-span wp-muted">' + esc(c.note) + "</div>" : "") +
        '<div class="wp-cash-extra">' +
          (ccy && ccy !== "EUR" ? buildPlot("fx-" + cid(ccy) + "-spark", fxPts, fmtFx, "px", fxColor, true) + histPanel("fx-" + cid(ccy), fxPts, fmtFx, "px") : "") +
          explain(
            "cash-" + cid(ccy || "base"),
            (ccy || "This currency") + " cash from the snapshot, converted with the selected FX rate.",
            (c.fxReason || "The rate is units of this currency for 1 EUR.") + (c.fxCoin ? " Market: " + c.fxCoin + "." : "") + (c.fxPair ? " Yahoo pair " + c.fxPair + "." : ""),
            "Read the euro column against NLV. HL 24/7 means a perp rate passed the checks. Yahoo means the regular FX quote. Snapshot means the fallback rate. The chart records the selected rate from this tab."
          ) +
        "</div>" +
      "</div>";
    }).join("");
    return '<section class="wp-sec"><div class="wp-sec-h"><h3>Cash &amp; margin loans by currency</h3></div>' +
      explain(
        "sec-cash",
        "Cash balances captured on the snapshot, converted into the base currency with the selected FX rate.",
        "Native amounts do not change until the snapshot file is replaced. Each amount is divided by the selected rate (units of that currency for 1 EUR). EUR/USD can come from Hyperliquid when that market passes the liquidity, freshness, and 5% checks. JPY per EUR uses both Hyperliquid legs only when both pass. HKD and KRW stay on Yahoo. A margin loan is a balance whose euro value is below -1, or a negative balance in the funding currency the engine flags.",
        "Read the euro column against NLV. A red margin-loan badge is a large borrowed balance. An amber badge is a smaller negative balance. Positive cash is unencumbered buying power in that currency only. Each row names its FX source."
      ) +
      '<div class="wp-cash">' + body + "</div></section>";
  }

  function marginHtml() {
    var k = (data && data.kpis) || {};
    var summary = (data && data.summary) || {};
    var gross = Math.max(0, num(k.liveGrossMktValEur) || 0);
    var maint = Math.max(0, num(k.estMaintMarginEur) || 0);
    var excess = num(k.estExcessLiquidityEur);
    var excessPos = Math.max(0, excess || 0);
    var equity = excess != null && excess >= 0 ? maint + excessPos : Math.max(0, num(k.liveNlvEur) || 0);
    var rest = Math.max(0, gross - equity);
    var track = Math.max(gross, maint, equity + rest, 1);
    function width(v) { return Math.max(0, (v / track) * 100); }
    var maintW = width(maint);
    var excessW = width(excessPos);
    var restW = width(rest);
    var sumW = maintW + excessW + restW;
    if (sumW > 100) {
      maintW = maintW / sumW * 100;
      excessW = excessW / sumW * 100;
      restW = restW / sumW * 100;
    }
    var orders = summary.activeOrdersCount;
    return '<section class="wp-sec"><div class="wp-sec-h"><h3>Margin &amp; risk</h3></div><div class="wp-card">' +
      '<div class="wp-card-top"><div class="wp-label">Maintenance margin vs excess liquidity, against gross market value</div>' + badge("live") + "</div>" +
      '<div class="wp-stack"><div class="wp-stack-bar" role="img" aria-label="Maintenance margin, excess liquidity, and the rest of gross market value">' +
        '<span class="maint" data-stat="bar-maint" style="width:' + maintW.toFixed(2) + '%"></span>' +
        '<span class="excess" data-stat="bar-excess" style="width:' + excessW.toFixed(2) + '%"></span>' +
        '<span class="rest" data-stat="bar-rest" style="width:' + restW.toFixed(2) + '%"></span>' +
      "</div>" +
      '<div class="wp-legend"><span><i class="maint"></i><span data-stat="leg-maint">Maint. margin ' + fmtEur(k.estMaintMarginEur) + '</span></span><span><i class="excess"></i><span data-stat="leg-excess">Excess liquidity ' + fmtEur(k.estExcessLiquidityEur) + '</span></span><span><i class="rest"></i><span data-stat="leg-rest">Gross above equity ' + fmtEur(rest) + "</span></span></div></div>" +
      '<div class="wp-stats">' +
        '<div class="wp-stat"><span>Gross leverage</span><b data-stat="lev">' + fmtLev(k.grossLeverage) + "</b></div>" +
        '<div class="wp-stat"><span>Margin utilization</span><b data-stat="util">' + fmtPlainPct(k.marginUtilizationPct) + "</b></div>" +
        '<div class="wp-stat"><span>Drawdown buffer</span><b data-stat="dd" class="wp-signed ' + signClass(k.drawdownToMarginCallPct) + '">' + fmtPct(k.drawdownToMarginCallPct) + "</b></div>" +
        '<div class="wp-stat"><span>Active orders</span><b>' + (num(orders) == null ? "—" : fmtQty(orders)) + "</b></div>" +
        '<div class="wp-stat"><span>Est. maint. margin</span><b data-stat="maint">' + fmtEur(k.estMaintMarginEur) + "</b></div>" +
        '<div class="wp-stat"><span>Gross market value</span><b data-stat="gross">' + fmtEur(k.liveGrossMktValEur) + "</b></div>" +
        '<div class="wp-stat"><span>Live NLV</span><b data-stat="nlv">' + fmtEur(k.liveNlvEur) + "</b></div>" +
      "</div>" +
      explain(
        "sec-margin",
        "A risk sketch that puts the estimated maintenance requirement and the leftover equity next to the size of the book.",
        "The bar's width is gross market value (or the maintenance estimate, if that is larger). Maintenance margin is the snapshot requirement scaled by live gross value over snapshot gross value. Excess liquidity is live NLV minus that estimate. The indigo piece is gross market value that is not covered by net equity, which is the funded part of the book.",
        "Leverage above 1× and a high utilization mean the book depends on borrowed cash. The drawdown buffer is how far gross value could fall, in percent, before the estimated excess hits zero. Active orders are a snapshot count and do not update live."
      ) +
    "</div></section>";
  }

  function historyHtml() {
    var metrics = [
      ["nlv", "NLV", "nlvEur", "eur", fmtEur],
      ["gross", "Gross Market Value", "grossMktValEur", "eur", fmtEur],
      ["daily", "Daily P&L", "dailyPnlEur", "pnl", fmtSignedEur],
      ["excess", "Excess Liquidity", "excessLiqEur", "eur", fmtEur],
      ["lev", "Gross Leverage", "grossLeverage", "lev", fmtLev]
    ];
    var current = metrics.filter(function (m) { return m[0] === ui.metric; })[0] || metrics[0];
    var pts = histPoints(current[2]);
    var color = seriesColor(pts, current[3]);
    var buttons = metrics.map(function (m) {
      return '<button type="button" data-metric="' + m[0] + '" aria-pressed="' + (m[0] === current[0] ? "true" : "false") + '">' + esc(m[1]) + "</button>";
    }).join("");
    return '<section class="wp-sec"><div class="wp-sec-h"><h3>Recorded portfolio history</h3></div><div class="wp-card">' +
      '<p class="wp-note">' + esc(recordingNote()) + "</p>" +
      '<div class="wp-metrics" role="group" aria-label="History metric">' + buttons + "</div>" +
      buildPlot("book-" + current[0], pts, current[4], current[3], color, false) +
      explain(
        "sec-hist",
        "The series this tab writes for itself each time the publisher runs, at most once every few minutes.",
        "A new point is stored when the book is empty or at least four minutes have passed since the previous point. Each point keeps NLV, gross market value, cash, margin debt, daily P&L, unrealized P&L, excess liquidity, maintenance margin, leverage, the selected price and its source for each position, and the selected FX rate.",
        "One or two points are a start, not a trend. The note above names the day recording began. Switch the metric to see equity, size, the day's estimate, the buffer, or leverage. Hover for the Asia/Nicosia time and the value."
      ) +
    "</div></section>";
  }

  function sourceSummary() {
    var c = { hl: 0, yahoo: 0, snap: 0 };
    arr(data && data.positions).forEach(function (p) {
      var k = sourceKind(p.quoteSource);
      if (k === "hl") c.hl++;
      else if (k === "yahoo") c.yahoo++;
      else c.snap++;
    });
    var fxBits = [];
    var fx = (data && data.fx) || {};
    Object.keys(fx).forEach(function (ccy) {
      var row = fx[ccy] || {};
      fxBits.push(ccy + " " + (row.venue || row.source || "—"));
    });
    return "This book: " + c.hl + " on HL 24/7, " + c.yahoo + " on Yahoo, " + c.snap + " on snapshot. FX: " + (fxBits.join(", ") || "—") + ".";
  }

  function cardFresh(iso) {
    if (!iso) return "";
    return '<div class="wp-fresh"><span data-age-iso="' + esc(iso) + '">' + esc(fmtAge(iso)) + "</span>" +
      '<span class="wp-when">' + esc(fmtNicosia(iso)) + "</span></div>";
  }

  function statusBadge(status) {
    var s = String(status || "");
    if (s === "ok") return '<span class="wp-badge live">AVAILABLE</span>';
    if (s === "partial") return '<span class="wp-badge partial">PARTIAL</span>';
    if (s === "gap") return '<span class="wp-badge snap">GAP</span>';
    if (s === "unreadable") return '<span class="wp-badge loan">UNREADABLE</span>';
    if (s === "none") return '<span class="wp-badge snap">NONE</span>';
    return "";
  }

  function gapBlock(text) {
    if (!text) return "";
    return '<p class="wp-gap">' + esc(text) + "</p>";
  }

  function statGrid(stats) {
    var items = arr(stats);
    if (!items.length) return "";
    return '<div class="wp-stats">' + items.map(function (s) {
      return '<div class="wp-stat"><span>' + esc(s && s.label) + "</span><b>" + esc(s && s.value) + "</b></div>";
    }).join("") + "</div>";
  }

  function actionBadge(action) {
    var raw = String(action || "");
    var bucket = stanceOf(raw);
    var cls = "act-hold";
    if (bucket === "add") cls = "act-add";
    else if (bucket === "reduce") cls = "act-reduce";
    return '<span class="wp-badge ' + cls + '">' + esc(raw || "Unspecified") + "</span>";
  }

  function verdictBadge(verdict) {
    var raw = String(verdict || "");
    var s = raw.toLowerCase();
    var cls = "v-check";
    if (s.indexOf("disagree") >= 0) cls = "v-disagree";
    else if (s.indexOf("agree") >= 0) cls = "v-agree";
    return '<span class="wp-badge ' + cls + '">' + esc(raw || "Unspecified") + "</span>";
  }

  function codeBadge(code) {
    var c = String(code || "").toUpperCase();
    var known = {
      P: ["act-add", "Buy"],
      BUY: ["act-add", "Buy"],
      PURCHASE: ["act-add", "Buy"],
      A: ["act-add", "Award"],
      S: ["act-reduce", "Sell"],
      SELL: ["act-reduce", "Sell"],
      SALE: ["act-reduce", "Sell"],
      F: ["act-reduce", "Tax"],
      D: ["act-reduce", "Return"],
      M: ["act-hold", "Exercise"],
      C: ["act-hold", "Conversion"],
      G: ["act-hold", "Gift"]
    };
    var hit = known[c];
    var cls = hit ? hit[0] : "act-hold";
    var label = hit ? hit[1] : (c || "Other");
    return '<span class="wp-badge ' + cls + '">' + esc(label) + "</span>";
  }

  function researchCard(sym, part, title, sec, body, what, how, read) {
    sec = sec || {};
    var asOf = sec.dataAsOfIso ? '<p class="wp-muted">Data as of ' + esc(fmtNicosia(sec.dataAsOfIso) || sec.dataAsOfIso) + "</p>" : "";
    return '<article class="wp-card">' +
      '<div class="wp-card-top"><h3 class="wp-card-title">' + esc(title) + "</h3>" + statusBadge(sec.status) + "</div>" +
      cardFresh(sec.updatedAtIso) + asOf + gapBlock(sec.gapText) + body +
      explain(rid(sym, part), what, how, read) +
    "</article>";
  }

  function rid(sym, part) { return "res-" + part + "-" + cid(sym || "x"); }

  function chartBlock(id, points, label, color) {
    var pts = arr(points);
    var note = "";
    if (!pts.length) {
      return '<p class="wp-chartnote">' + esc(label) + '</p><div class="wp-plot is-empty"><p>No points yet. Later builds record this series.</p></div>';
    }
    if (pts.length < 3) note = '<p class="wp-note">Recording is still short. The line fills in on later builds.</p>';
    var colorUse = color || seriesColor(pts, "raw");
    return '<p class="wp-chartnote">' + esc(label) + "</p>" + note + buildPlot(id, pts, fmtRaw, "raw", colorUse, false);
  }

  function newsList(items) {
    var rows = arr(items);
    if (!rows.length) return "";
    return '<ul class="wp-news">' + rows.map(function (n) {
      var when = fmtNicosia(n && n.t) || "";
      var href = n && /^https?:\/\//i.test(n.url || "") ? n.url : "";
      var title = href
        ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(n.headline) + "</a>"
        : esc(n && n.headline);
      return "<li><div class=\"wp-muted\">" + esc((n && (n.source || n.feed)) || "Headline") +
        ' · <span data-age-iso="' + esc((n && n.t) || "") + '">' + esc(fmtAge(n && n.t)) + "</span>" +
        (when ? ' · <span class="wp-when">' + esc(when) + "</span>" : "") +
        '</div><div class="wp-prose">' + title + "</div></li>";
    }).join("") + "</ul>";
  }

  function timeline(items, mode, keepId) {
    var rows = arr(items).slice().reverse();
    if (!rows.length) return '<p class="wp-muted">No recorded versions yet.</p>';
    function one(h) {
      var stamp = fmtNicosia(h.observedAtIso || h.asOfIso) || "";
      var badge = mode === "review"
        ? verdictBadge(h.verdict) + (h.action ? " " + actionBadge(h.action) : "")
        : actionBadge(h.action);
      var text = mode === "review" ? (h.findings || "") : (h.reasoning || "");
      var extra = "";
      if (mode !== "review" && h.counterargument) {
        extra = "Counter: " + h.counterargument + (h.counterProbability ? " (" + h.counterProbability + ")" : "");
      }
      var body = [text, extra].filter(Boolean).join("\n");
      return "<li><div class=\"wp-tl-top\">" + badge +
        (stamp ? '<span class="wp-when">' + esc(stamp) + "</span>" : "") + "</div>" +
        (body ? '<p class="wp-prose">' + esc(body) + "</p>" : "") + "</li>";
    }
    var head = rows.slice(0, 6).map(one).join("");
    var more = "";
    if (rows.length > 6) {
      var open = ui.keep[keepId] ? " open" : "";
      more = '<details class="wp-hist"' + open + ' data-keep="' + esc(keepId) + '"><summary>Earlier versions <span class="chev" aria-hidden="true">▾</span></summary><ol class="wp-tl">' +
        rows.slice(6).map(one).join("") + "</ol></details>";
    }
    return '<ol class="wp-tl">' + head + "</ol>" + more;
  }

  function tradeList(rows) {
    var list = arr(rows);
    if (!list.length) return "";
    return '<div class="wp-insider">' + list.map(function (r) {
      var sh = num(r.shares);
      var px = num(r.price);
      var val = num(r.value);
      var meta = [r.role, r.traded ? ("traded " + r.traded) : "", r.filed ? ("filed " + r.filed) : "", r.form ? ("form " + r.form) : "", r.planned ? "10b5-1" : "", r.listing || ""].filter(Boolean).join(" · ");
      var nums = [];
      if (sh != null) nums.push(sh.toLocaleString("en-US", { maximumFractionDigits: 0 }) + " shares");
      if (px != null) nums.push("px " + fmtRaw(px));
      if (val != null) nums.push("value " + fmtUsdCompact(val));
      if (r.source) nums.push(r.source);
      return '<div class="wp-subcard"><div class="wp-tl-top">' + codeBadge(r.code) +
        '<span class="who">' + esc(r.owner || "Owner not named") + "</span></div>" +
        (meta ? '<p class="wp-kvline">' + esc(meta) + "</p>" : "") +
        (nums.length ? '<p class="wp-kvline">' + esc(nums.join(" · ")) + "</p>" : "") +
      "</div>";
    }).join("") + "</div>";
  }

  function optBlocks(rows) {
    var list = arr(rows);
    if (!list.length) return "";
    return list.map(function (r) {
      var stats = [];
      function add(label, key, digits) {
        var v = num(r[key]);
        if (v == null) return;
        stats.push({ label: label, value: v.toFixed(digits) });
      }
      add("Bull $m", "bullM", 2);
      add("Bear $m", "bearM", 2);
      add("Net $m", "netM", 2);
      add("Net premium $m", "netpremM", 2);
      add("Calls $m", "callM", 2);
      add("Puts $m", "putM", 2);
      add("Call vol", "callVol", 0);
      add("Put vol", "putVol", 0);
      add("Alerts", "alertsN", 0);
      if (r.sweeps) stats.push({ label: "Sweeps", value: String(r.sweeps) });
      if (r.expiry) stats.push({ label: "Expiry", value: String(r.expiry) });
      if (r.skew) stats.push({ label: "Skew", value: String(r.skew) });
      return '<div class="wp-subcard"><div class="wp-card-top"><b class="wp-ticker">' + esc(r.listing || "") +
        '</b><span class="wp-badge mix">' + esc(r.list || "flow") + "</span></div>" + statGrid(stats) + "</div>";
    }).join("");
  }

  function fvBlock(fv) {
    if (!fv || typeof fv !== "object") return "";
    var stats = [];
    if (fv.symbol) stats.push({ label: "Feed symbol", value: String(fv.symbol) });
    if (num(fv.marketCapUsd) != null) stats.push({ label: "Market cap", value: fmtUsdCompact(fv.marketCapUsd) });
    if (num(fv.trailingPe) != null) stats.push({ label: "Trailing P/E", value: fmtRaw(fv.trailingPe) });
    if (num(fv.forwardPe) != null) stats.push({ label: "Forward P/E", value: fmtRaw(fv.forwardPe) });
    if (num(fv.roe) != null) stats.push({ label: "ROE", value: fmtRaw(fv.roe) });
    if (!stats.length) return "";
    return '<p class="wp-chartnote">Feed valuation context</p>' + statGrid(stats);
  }

  function instBlock(inst) {
    if (!inst || typeof inst !== "object") return "";
    var stats = [];
    function push(label, value) {
      if (value == null || value === "") return;
      stats.push({ label: label, value: String(value) });
    }
    push("Report", inst.reportDate);
    push("Filed", inst.filed);
    if (num(inst.holders) != null) push("Holders", fmtRaw(inst.holders));
    if (num(inst.adding) != null) push("Adding", fmtRaw(inst.adding));
    if (num(inst.cutting) != null) push("Cutting", fmtRaw(inst.cutting));
    if (num(inst.netChangePct) != null) push("Net change %", fmtRaw(inst.netChangePct));
    if (!stats.length) return "";
    return '<h4 class="wp-h4">Institutional filings</h4>' + statGrid(stats);
  }


  function stanceOf(action) {
    var a = String(action || "").toLowerCase();
    if (!a.trim()) return "";
    function at(word) {
      var re = new RegExp("(?:^|[^a-z0-9_])" + word + "(?:$|[^a-z0-9_])");
      var m = re.exec(a);
      return m ? m.index : -1;
    }
    var hits = [
      ["reduce", "reduce"], ["trim", "reduce"], ["sell", "reduce"], ["exit", "reduce"], ["cut", "reduce"],
      ["accumulate", "add"], ["increase", "add"], ["add", "add"], ["buy", "add"],
      ["hold", "hold"], ["keep", "hold"]
    ];
    var reduce = false;
    var add = false;
    var hold = false;
    var best = 1e9;
    var which = "";
    for (var i = 0; i < hits.length; i++) {
      var pos = at(hits[i][0]);
      if (pos < 0) continue;
      if (hits[i][1] === "reduce") reduce = true;
      else if (hits[i][1] === "add") add = true;
      else hold = true;
      if (pos < best) { best = pos; which = hits[i][1]; }
    }
    var kinds = (reduce ? 1 : 0) + (add ? 1 : 0) + (hold ? 1 : 0);
    if (!kinds) return "";
    if (kinds === 1) return reduce ? "reduce" : add ? "add" : "hold";
    if (add && hold && !reduce && (at("not") >= 0 || a.indexOf("n't") >= 0)) return "hold";
    return which;
  }
  function verdictKindOf(verdict) {
    var s = String(verdict || "").toLowerCase();
    if (s.indexOf("disagree") >= 0) return "disagree";
    if (s.indexOf("needs-check") >= 0 || s.indexOf("needs check") >= 0) return "check";
    if (s.indexOf("check") >= 0) return "check";
    if (s.indexOf("agree") >= 0) return "agree";
    return "";
  }
  function ownViewStance(findings) {
    var m = /own view:\s*([^\n]{0,48})/i.exec(String(findings || ""));
    return m ? stanceOf(m[1]) : "";
  }
  function relationOf(rec, rev, given) {
    if (given && given.relation) {
      return {
        relation: String(given.relation),
        recStance: String(given.recStance || ""),
        revStance: String(given.revStance || ""),
        revVerdict: String(given.revVerdict || "")
      };
    }
    rec = rec || {};
    rev = rev || {};
    if (rec.status !== "ok" || rev.status !== "ok") {
      return { relation: "incomplete", recStance: "", revStance: "", revVerdict: "" };
    }
    var recStance = stanceOf(rec.action);
    var revStance = stanceOf(rev.action) || ownViewStance(rev.findings);
    var kind = verdictKindOf(rev.verdict);
    var stanceDiffer = !!(recStance && revStance && recStance !== revStance);
    var relation = "incomplete";
    if (kind === "disagree" || stanceDiffer) relation = "differ";
    else if (kind === "check") relation = "check";
    else if (kind === "agree" || (recStance && recStance === revStance)) relation = "aligned";
    return { relation: relation, recStance: recStance, revStance: revStance, revVerdict: kind };
  }
  function pctText(v) {
    var t = String(v == null ? "" : v).trim();
    if (!t) return "";
    var n = Number(t);
    if (isFinite(n)) {
      if (n > 0 && n <= 1) n = n * 100;
      return (Math.round(n * 10) / 10) + "%";
    }
    return t;
  }
  function prose(text) {
    return '<p class="wp-prose">' + esc(text) + "</p>";
  }
  function valuationHtml(rec) {
    var items = arr(rec.valuationItems);
    if (items.length) {
      return '<div class="wp-kv">' + items.map(function (it) {
        var label = String((it && it.label) || "");
        label = label.replace(/^./, function (c) { return c.toUpperCase(); });
        return '<div class="wp-kv-row"><span>' + esc(label) + "</span><p>" + esc((it && it.text) || "") + "</p></div>";
      }).join("") + "</div>";
    }
    return rec.valuation ? prose(rec.valuation) : "";
  }
  function calendarHtml(rec) {
    var items = arr(rec.calendarItems);
    if (items.length) {
      return '<ol class="wp-cal">' + items.map(function (it) {
        return "<li>" + (it && it.date ? '<span class="wp-cal-date">' + esc(it.date) + "</span>" : "") + "<span>" + esc((it && it.event) || "") + "</span></li>";
      }).join("") + "</ol>";
    }
    return rec.calendar30d ? prose(rec.calendar30d) : "";
  }
  function predictionHtml(pred) {
    pred = pred || {};
    if (!(pred.d5 || pred.d30 || pred.direction5d || pred.direction30d)) return "";
    function cell(label, dir, range, fallback) {
      var body = "";
      if (dir || range) {
        body = (dir ? '<b class="wp-pred-dir">' + esc(dir) + "</b>" : "") +
          (range ? '<span class="wp-pred-range">' + esc(range) + "</span>" : "");
      } else body = "<b>" + esc(fallback || "—") + "</b>";
      return '<div class="wp-pred"><span class="wp-pred-label">' + label + "</span>" + body + "</div>";
    }
    var html = '<div class="wp-preds">' +
      cell("Next 5 days", pred.direction5d, pred.range5d, pred.d5) +
      cell("Next 30 days", pred.direction30d, pred.range30d, pred.d30) + "</div>";
    var drivers = arr(pred.drivers);
    if (drivers.length) {
      html += '<p class="wp-chartnote">Key drivers</p><ul class="wp-drivers">' +
        drivers.map(function (d) { return "<li>" + esc(d) + "</li>"; }).join("") + "</ul>";
    }
    return html;
  }
  function foldBlock(id, label, inner, openDefault, extraClass) {
    if (!inner) return "";
    var open = ui.keep[id] != null ? ui.keep[id] : openDefault;
    var cls = "wp-fold" + (extraClass ? " " + extraClass : "");
    return '<details class="' + cls + '" data-keep="' + esc(id) + '"' + (open ? " open" : "") + "><summary>" +
      esc(label) + ' <span class="chev" aria-hidden="true">▾</span></summary><div class="wp-fold-body">' + inner + "</div></details>";
  }
  function heldSymbols() {
    var set = {};
    arr(data && data.positions).forEach(function (p) { if (p && p.symbol) set[p.symbol] = true; });
    return set;
  }
  function isClosedTicker(sym) {
    var held = heldSymbols();
    if (!Object.keys(held).length) return false;
    return !held[sym];
  }

  function stanceCode(action) {
    var b = stanceOf(action);
    if (b === "add") return 1;
    if (b === "hold") return 0;
    if (b === "reduce") return -1;
    return null;
  }
  function verdictCode(verdict) {
    var k = verdictKindOf(verdict);
    if (k === "agree") return 1;
    if (k === "check") return 0;
    if (k === "disagree") return -1;
    return null;
  }
  function pctNum(raw) {
    var m = /[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?/.exec(String(raw == null ? "" : raw));
    if (!m || m[0] === "" || m[0] === "+" || m[0] === "-" || m[0] === ".") return null;
    var n = Number(m[0]);
    if (!isFinite(n)) return null;
    if (n > 0 && n <= 1) n = n * 100;
    return n;
  }
  function histSeries(series, history, pick) {
    if (arr(series).length) return arr(series);
    var out = [];
    arr(history).forEach(function (h) {
      if (!h) return;
      var t = h.observedAtIso || h.asOfIso;
      var v = pick(h);
      if (!t || v == null || !isFinite(v)) return;
      out.push({ t: t, v: v });
    });
    return out;
  }
  function showSeries(status, points) {
    return status === "ok" || arr(points).length > 0;
  }
  function stanceTip(v) {
    var n = Number(v);
    if (n === 1) return "Add";
    if (n === 0) return "Hold";
    if (n === -1) return "Reduce";
    return fmtRaw(v);
  }
  function verdictTip(v) {
    var n = Number(v);
    if (n === 1) return "Agree";
    if (n === 0) return "Check";
    if (n === -1) return "Disagree";
    return fmtRaw(v);
  }
  function pctTip(v) { return pctText(v); }
  function opinionClock(sec) {
    if (!sec || sec.status !== "ok" || !sec.asOfIso) return sec;
    var copy = {};
    Object.keys(sec).forEach(function (k) { copy[k] = sec[k]; });
    copy.updatedAtIso = "";
    return copy;
  }
  function asOfLine(iso) {
    if (!iso) return "";
    return '<p class="wp-asof">As of <span data-age-iso="' + esc(iso) + '">' + esc(fmtAge(iso)) + "</span>" +
      ' <span class="wp-when">' + esc(fmtNicosia(iso)) + "</span></p>";
  }
  function scaleChart(id, points, label, tip) {
    var pts = arr(points);
    if (!pts.length) {
      return '<p class="wp-scale">' + esc(label) + '</p><div class="wp-plot is-empty wp-plot-compact"><p>No points yet</p></div>';
    }
    var note = pts.length < 3 ? '<p class="wp-note">Recording is still short. The line fills in on later builds.</p>' : "";
    return '<p class="wp-scale">' + esc(label) + "</p>" + note + buildPlot(id, pts, tip, "raw", "#22d3ee", true);
  }
  function opRow(label, valueHtml, chartHtml) {
    return '<div class="wp-op-row"><div class="wp-op-row-h"><span class="wp-op-k">' + esc(label) + "</span>" + valueHtml + "</div>" + chartHtml + "</div>";
  }

  function tickerPanel(t) {
    var sym = t.symbol || "";
    var rec = t.recommendation || {};
    var rev = t.review || {};
    var news = t.news || {};
    var flow = t.moneyFlow || {};
    var opt = t.optionsFlow || {};
    var ins = t.insider || {};
    var rat = t.ratings || {};
    var sh = t.short || {};
    var pred = rec.prediction || {};
    var rel = relationOf(rec, rev, t.opinions);
    var closed = isClosedTicker(sym);
    var recActionPts = histSeries(rec.actionSeries, rec.history, function (h) { return stanceCode(h.action); });
    var recConfPts = histSeries(rec.confidenceSeries, rec.history, function (h) { return pctNum(h.confidence); });
    var recCounterPts = histSeries(rec.counterSeries, rec.history, function (h) { return pctNum(h.counterProbability); });
    var revVerdictPts = histSeries(rev.verdictSeries, rev.history, function (h) { return verdictCode(h.verdict); });
    var revActionPts = histSeries(rev.actionSeries, rev.history, function (h) { return stanceCode(h.action); });
    var recBody = "";
    if (rec.status === "ok") recBody += asOfLine(rec.asOfIso);
    if (showSeries(rec.status, recActionPts)) {
      recBody += opRow("Action", actionBadge(rec.action), scaleChart(rid(sym, "rec-act"), recActionPts, "Action history · reduce −1, hold 0, add +1", stanceTip));
    }
    if (showSeries(rec.status, recConfPts)) {
      recBody += opRow("Confidence", '<span class="wp-conf"><b>' + esc(pctText(rec.confidence) || "—") + "</b></span>",
        scaleChart(rid(sym, "rec-conf"), recConfPts, "Confidence history, percent", pctTip));
    }
    if (showSeries(rec.status, recCounterPts)) {
      recBody += opRow("Counter probability", '<span class="wp-conf"><b>' + esc(pctText(rec.counterProbability) || "—") + "</b></span>",
        scaleChart(rid(sym, "rec-ctr"), recCounterPts, "Counter-probability history, percent", pctTip));
    }
    if (rec.status === "ok") {
      var findings = "";
      if (rec.reasoning) findings += '<p class="wp-chartnote">Thesis</p>' + prose(rec.reasoning);
      if (rec.counterargument) findings += '<div class="wp-counter"><p class="wp-chartnote">Strongest counterargument</p>' + prose(rec.counterargument) + "</div>";
      var vh = valuationHtml(rec);
      if (vh) findings += '<p class="wp-chartnote">Valuation</p>' + vh;
      var ch = calendarHtml(rec);
      if (ch) findings += '<p class="wp-chartnote">Flow and supply calendar, next 30 days</p>' + ch;
      if (rec.flowRisk1to5d) findings += '<p class="wp-chartnote">1–5 day flow risk</p>' + prose(rec.flowRisk1to5d);
      if (rec.fundamentals12m) findings += '<p class="wp-chartnote">12-month fundamentals</p>' + prose(rec.fundamentals12m);
      var ph = predictionHtml(pred);
      if (ph) findings += '<p class="wp-chartnote">Prediction · ±1σ statistical ranges, not price targets</p>' + ph;
      if (rec.notes) findings += '<p class="wp-chartnote">Notes</p>' + prose(rec.notes);
      recBody += foldBlock(rid(sym, "rec-findings"), "Findings", findings, false, "wp-fold-one");
    }
    recBody += fvBlock(rec.feedValuation);
    if (rec.status === "ok" || arr(rec.history).length) {
      recBody += foldBlock(rid(sym, "rec-versions"), "Earlier written versions", timeline(rec.history, "rec", rid(sym, "rec-hist")), false);
    }

    var revBody = "";
    if (rev.status === "ok") revBody += asOfLine(rev.asOfIso);
    if (showSeries(rev.status, revVerdictPts)) {
      revBody += opRow("Verdict", verdictBadge(rev.verdict), scaleChart(rid(sym, "rev-ver"), revVerdictPts, "Verdict history · disagree −1, check 0, agree +1", verdictTip));
    }
    if (showSeries(rev.status, revActionPts)) {
      revBody += opRow("Action", rev.action ? actionBadge(rev.action) : '<span class="wp-conf">—</span>',
        scaleChart(rid(sym, "rev-act"), revActionPts, "Action history · reduce −1, hold 0, add +1", stanceTip));
    }
    if (rev.status === "ok") {
      revBody += foldBlock(rid(sym, "rev-findings"), "Findings", rev.findings ? '<div class="wp-findings">' + prose(rev.findings) + "</div>" : "", false, "wp-fold-one");
    }
    if (rev.status === "ok" || arr(rev.history).length) {
      revBody += foldBlock(rid(sym, "rev-versions"), "Earlier written versions", timeline(rev.history, "review", rid(sym, "rev-hist")), false);
    }
    if (rec.status !== "ok" && !rec.gapText) {
      recBody = '<p class="wp-gap">' + (rec.status === "unreadable" ? "recommendation file unreadable" : "No Chieff of trading recommendation yet") + "</p>" + recBody;
    }
    if (rev.status !== "ok" && !rev.gapText) {
      revBody = '<p class="wp-gap">' + (rev.status === "unreadable" ? "review file unreadable" : "No Grok Build review yet") + "</p>" + revBody;
    }

    var banner = "";
    if (rel.relation === "differ") {
      banner = '<div class="wp-disagree" role="note"><b>Opinions differ</b><span>Chieff of trading ' + actionBadge(rec.action) +
        "</span><span>Grok Build " + verdictBadge(rev.verdict) +
        (rev.action ? " " + actionBadge(rev.action) : "") +
        '</span><span class="wp-disagree-note">They do not agree. Read both columns.</span></div>';
    } else if (rel.relation === "check") {
      banner = '<div class="wp-disagree check" role="note"><b>Needs a check</b><span>Grok Build wants a closer look. The actions still agree.</span></div>';
    } else if (rel.relation === "aligned") {
      banner = '<div class="wp-agree" role="note"><b>Aligned</b><span>They agree.</span></div>';
    }
    var duoClass = "wp-duo";
    if (rel.relation === "differ") duoClass += " is-differ";
    else if (rel.relation === "check") duoClass += " is-check";
    var duo = explain(rid(sym, "pair"),
      "Two written opinions side by side. On the left, Chieff of trading recommends hold, add, trim, or reduce. On the right, Grok Build reviews that view: agree, check, or disagree, and states its own action.",
      "Chieff of trading writes the recommendation. It is generally updated on weekdays before the US market opens and after it closes, and again when major news breaks. Grok Build writes an independent review on weekdays around 16:30 and 23:30 Cyprus time. The time on an available card is when that opinion was written. The charts add a point when the wording changes. An action chart runs from reduce, through hold, to add. A verdict chart runs from disagree, through check, to agree. Confidence and the counterargument's chance are percents.",
      "A rose banner means the two opinions disagree. An amber banner means Grok Build wants a closer look while the actions still agree. A green banner means they agree. Read both columns. Neither card places an order. An empty column means that opinion has not been written for this position yet.") +
      banner +
      '<div class="' + duoClass + '" role="group" aria-label="Chieff of trading and Grok Build">' +
      '<div data-opinion="chieff">' + researchCard(sym, "rec", "Chieff of trading", opinionClock(rec), recBody,
        "Chieff of trading's recommendation for this position: hold, add, trim, or reduce, with the case for it and the strongest case against it.",
        "Chieff of trading writes this recommendation. It is generally updated on weekdays before the US market opens and after it closes, and again when major news breaks. The time shown is when this recommendation was written.",
        "The action badge is the stance. Confidence is how sure the writer is. Counter probability is the stated chance that the counterargument is right. Open Findings for the thesis, the counterargument, valuation, the coming calendar, short-term flow risk, and notes. The five-day and 30-day lines are ranges around a typical move, not price targets. An empty card means no recommendation has been written yet.") + "</div>" +
      '<div data-opinion="grok">' + researchCard(sym, "rev", "Grok Build", opinionClock(rev), revBody,
        "Grok Build's independent review of this position. The verdict is agree, check, or disagree, and the review also states its own action.",
        "Grok Build writes this review on weekdays around 16:30 and 23:30 Cyprus time. The time shown is when this review was written.",
        "Agree supports the recommendation beside it. Check means something is still unresolved. Disagree means this review would act differently. The action badge is this review's own stance: hold, add, or reduce. Open Findings for the full note. An empty card means no review has been written yet.") + "</div>" +
      "</div>";

    var flowBody = statGrid(flow.stats) + chartBlock(rid(sym, "mf"), flow.history, "Money-flow score", "#22d3ee");
    var optBody = statGrid(opt.stats) + optBlocks(opt.rows) +
      chartBlock(rid(sym, "prem"), opt.history, "Net premium, $m", "#34d399");
    if (arr(opt.gexHistory).length) optBody += chartBlock(rid(sym, "gex"), opt.gexHistory, "Net gamma, USD per 1%", "#818cf8");
    var net = num(ins.netUsd);
    var insBody = "";
    if (net != null) {
      insBody += '<p class="wp-sub">Net signed value <b class="wp-signed ' + signClass(net) + '">' + esc(fmtUsdCompact(net)) + "</b>" +
        (ins.netBasis ? " · " + esc(ins.netBasis) : "") + "</p>";
    }
    insBody += tradeList(ins.filings);
    if (arr(ins.panelRows).length) insBody += '<h4 class="wp-h4">Desk panel</h4>' + tradeList(ins.panelRows);
    if (arr(ins.congress).length) {
      insBody += '<h4 class="wp-h4">Congressional disclosures</h4><div class="wp-insider">' + arr(ins.congress).map(function (c) {
        var line = [c.who, c.type, c.amounts, c.date, c.chamber, c.listing].filter(Boolean).join(" · ");
        return '<div class="wp-subcard"><p class="wp-prose">' + esc(line) + "</p></div>";
      }).join("") + "</div>";
    }
    insBody += instBlock(ins.institutional);
    var ratBody = "";
    if (arr(rat.analyst).length) {
      ratBody += arr(rat.analyst).map(function (a) {
        var line1 = [a.firm, a.analyst].filter(Boolean).join(" · ");
        var line2 = [a.action, a.recommendation, a.target ? ("target " + a.target) : "", a.prior ? ("prior " + a.prior) : "", a.listing].filter(Boolean).join(" · ");
        return '<div class="wp-subcard"><div class="wp-muted">' + esc(fmtNicosia(a.t) || a.t || "") + " · " + esc(a.source || "") +
          '</div><p class="wp-prose">' + esc(line1) + "</p><p class=\"wp-kvline\">" + esc(line2) + "</p></div>";
      }).join("");
    }
    if (arr(rat.credit).length) {
      ratBody += '<h4 class="wp-h4">Credit</h4>' + arr(rat.credit).map(function (c) {
        var href = /^https?:\/\//i.test(c.url || "") ? c.url : "";
        var head = href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + esc(c.headline || c.issuer || "Credit action") + "</a>" : esc(c.headline || "");
        var meta = [c.agency, c.action, c.issuer, c.to ? ("to " + c.to) : "", c.outlook].filter(Boolean).join(" · ");
        return '<div class="wp-subcard"><div class="wp-muted">' + esc(fmtNicosia(c.t) || c.t || "") + '</div><p class="wp-prose">' + head + '</p><p class="wp-kvline">' + esc(meta) + "</p></div>";
      }).join("");
    }
    var shortBody = statGrid(sh.stats) + chartBlock(rid(sym, "short"), sh.chart, sh.chartLabel || "Short volume ratio", "#fbbf24");
    var map = t.mappingNote ? '<p class="wp-map">' + esc(t.mappingNote) + "</p>" : "";
    if (t.proxyBadge) map += ' <span class="wp-badge proxy" title="US flow, insider, short and ratings feeds cover the US ADS, used here as a proxy for the Hong Kong line">' + esc(t.proxyBadge) + "</span>";
    if (t.flowGapBadge) map += ' <span class="wp-badge gapb">' + esc(t.flowGapBadge) + "</span>";
    if (closed) map += ' <span class="wp-badge closed">Closed position</span>';
    return (closed ? '<p class="wp-closed-note">Closed position. It is no longer in the holdings, so it is not in the positions table, the totals, or the live price subscriptions. The research below is kept for reference.</p>' : "") +
      '<div class="wp-panelhead"><h3>' + esc(t.displayName || t.symbol || "Position") + "</h3>" +
      '<p class="wp-muted">Book symbol ' + esc(t.symbol || "—") + " · Feed symbol " + esc(t.feedSymbol || "—") + "</p>" + map + "</div>" +
      '<div class="wp-research-grid">' +
        '<div class="wp-span2">' + duo + "</div>" +
        '<div class="wp-span2">' + researchCard(sym, "news", "News", news, newsList(news.items),
          "Recent headlines tagged to this position or naming it in the headline.",
          "Items are taken from the desk headline feeds, matched by ticker tag and by distinctive words in the headline, then de-duplicated. The newest twelve are kept.",
          "Newest first. A link is shown only for an ordinary web address. A gap means those feeds had no match at build time. Headlines are third-party text.") + "</div>" +
        researchCard(sym, "flow", "Money flow", flow, flowBody,
          "A composite of listed options, sweeps, dark-pool prints, insider activity, and a perp mark for the feed symbol.",
          "Scores and channel figures come from the desk money-flow panel. The chart is this tab's own record of the score, at most one new point every few minutes when the value changes.",
          "The score is the panel's own scale. A positive lean means more aggressive buying on that scale. Missing channels are a coverage gap, not a zero. One point is a start, not a trend.") +
        researchCard(sym, "opt", "Options flow", opt, optBody,
          "Listed options premium, alert skew, and dealer gamma for the feed symbol.",
          "Premium rows come from the options-flow breakdown and the flow tape. Gamma, flip, and walls come from the latest gamma file. The gamma chart uses that file's snapshot history. The premium chart is this tab's own record.",
          "Net premium above zero means more bullish premium in that row. The flip is the spot where dealer hedging can change sign. A note on the panel names any second listing that was included.") +
        researchCard(sym, "ins", "Insider transactions", ins, insBody,
          "Reported buys and sales by people who file as insiders, plus congressional disclosures when the feed has them for this symbol.",
          "Rows are matched from the filings file and the desk insider panel. Net is purchases minus sales in the rows the feed returned. Institutional counts, when present, are aggregates only.",
          "Buy and sell badges follow the filing code. A 10b5-1 mark is a pre-planned sale. One print is not a trend. No rows means the filings feed did not list this symbol.") +
        researchCard(sym, "rat", "Analyst ratings", rat, ratBody,
          "Broker rating changes and credit-rating headlines that name the issuer.",
          "Analyst rows are filtered from the ratings store and the ratings watch. Credit lines are included only when the issuer or the headline matches this position.",
          "The target is the new price target when the feed has one. An empty list means those files had no line for this symbol. Credit can be missing even when an equity rating is present.") +
        '<div class="wp-span2">' + researchCard(sym, "short", "Short interest and short volume", sh, shortBody,
          "Short interest and the share of volume that was reported short.",
          "The daily ratio comes from the short-volume file when this symbol is in it. Interest, days to cover, and borrow fee come from the short panel. The chart prefers the daily ratio series.",
          "A higher ratio means a larger share of reported volume was short. Days to cover is interest divided by typical volume. A gap means that file does not cover this listing. Figures are shown as the feed reports them.") + "</div>" +
      "</div>";
  }

  function feedIndex(pack) {
    var open = ui.keep["res-feeds"] ? " open" : "";
    var rows = arr(pack && pack.feeds).map(function (f) {
      var ok = !!(f && f.ok);
      return "<li><span class=\"wp-badge " + (ok ? "live" : "snap") + "\">" + (ok ? "READ" : "MISSING") + "</span> " +
        esc((f && (f.label || f.path)) || "Feed") +
        ' <span class="wp-when">' + esc(fmtNicosia(f && f.updatedAtIso) || "time unavailable") + "</span></li>";
    }).join("");
    return '<details class="wp-exp"' + open + ' data-keep="res-feeds"><summary>Sources for this build <span class="chev" aria-hidden="true">▾</span></summary><ul class="wp-feedlist">' +
      rows + "</ul></details>";
  }

  function researchHtml() {
    var pack = data && data.tickerPanels;
    if (!pack || !arr(pack.tickers).length) {
      return '<section class="wp-sec wp-research"><div class="wp-sec-h"><h3>Per-ticker research</h3></div>' +
        '<div class="wp-card"><p class="wp-gap">Research panels were not included in this payload.</p>' +
        explain("res-missing",
          "A private research block for each book position.",
          "It is built beside the valuation and sealed in the same encrypted payload.",
          "When the block is missing, the valuation above is unchanged. The next successful build fills this section.") +
        "</div></section>";
    }
    var tickers = arr(pack.tickers);
    var current = null;
    for (var i = 0; i < tickers.length; i++) {
      if (tickers[i] && tickers[i].symbol === ui.research) current = tickers[i];
    }
    if (!current) current = tickers[0];
    ui.research = (current && current.symbol) || "";
    var tabs = tickers.map(function (t) {
      var on = t === current;
      return '<button type="button" class="wp-tab" role="tab" id="' + esc(rid(t.symbol, "tab")) + '" aria-selected="' + (on ? "true" : "false") + '" data-research="' + esc(t.symbol || "") + '">' +
        esc(t.displayName || t.symbol || "Position") +
        (t.symbol ? "<small>" + esc(t.symbol) + (isClosedTicker(t.symbol) ? " · closed" : "") + "</small>" : "") +
      "</button>";
    }).join("");
    var built = pack.generatedAtIso ? cardFresh(pack.generatedAtIso) : "";
    return '<section class="wp-sec wp-research" id="wp-research"><div class="wp-sec-h"><h3>Per-ticker research</h3></div>' +
      '<p class="wp-muted">Headlines, flow, filings, and two written opinions for each position. A gap means that feed had no row for the listing.</p>' +
      built +
      '<div class="wp-tabs" role="tablist" aria-label="Research positions">' + tabs + "</div>" +
      '<div class="wp-card wp-research-wrap" role="tabpanel">' + tickerPanel(current) + "</div>" +
      feedIndex(pack) +
    "</section>";
  }

  function render() {
    if (!data) { renderLock(""); return; }
    charts = {};
    var o = overlay();
    var prev = o.scrollTop;
    var acct = data.account || {};
    var meta = data.snapshotMeta || {};
    var gen = data.generatedAtIso || "";
    var snap = meta.asOfIso || meta.conversionAtIso || "";
    var idBits = [acct.broker, acct.id, acct.baseCurrency ? ("Base " + acct.baseCurrency) : ""].filter(Boolean).join(" · ");
    o.innerHTML =
      '<div class="wp-app">' +
        '<header class="wp-head"><div class="wp-top"><div>' +
          '<div class="wp-kicker">Private Portfolio</div>' +
          "<h2>" + esc(acct.label || "Portfolio") + "</h2>" +
          '<p class="wp-muted">' + esc(idBits) + "</p>" +
          '<div class="wp-fresh"><span class="wp-dot"></span><span>Market data updated <span data-age-iso="' + esc(gen) + '">' + esc(fmtAge(gen)) + "</span></span>" +
            '<span class="wp-when">' + esc(fmtNicosia(gen)) + "</span></div>" +
          '<div class="wp-fresh wp-livewrap" id="wp-livepill" data-state="off"><span class="wp-livepulse"></span><b class="wp-livelabel">LIVE</b><span class="wp-livetext" id="wp-livetext">connecting…</span></div>' +
        "</div>" +
        '<div class="wp-actions">' +
          '<button type="button" class="wp-btn ghost" id="wp-refresh">Refresh</button>' +
          '<button type="button" class="wp-btn" id="wp-lock">Lock</button>' +
        "</div></div>" +
        "</header>" +
        '<div class="wp-body">' + kpisHtml() + positionsHtml() + cashHtml() + marginHtml() + historyHtml() + researchHtml() + "</div>" +
        '<p class="wp-foot">Valuation by portfolio_engine (C++20).' + (data.tickerPanels ? " Research panels by ticker_panels (C++20)." : "") + ' Hyperliquid calls are public read-only info. Figures appear only after this browser decrypts the payload.</p>' +
      "</div>";
    bindPlots(o);
    mountInteractiveCharts(o);
    refreshAges();
    o.scrollTop = prev;
    if (data) {
      startLive();
      paintLive();
      arr(data.positions).forEach(function (pp) { if (ui.open[pp.symbol] === "1D" && ui.chartStyle !== "candles") fetchCandles(pp); if (ui.open[pp.symbol] && ui.chartStyle === "candles") fetchOhlc(pp, ui.candleIv); });
    }
  }


  function buildPreloadedForPos(p) {
    var set = candleSetOf(p);
    if (!set || !set.intervals) return undefined;
    var out = {};
    Object.keys(set.intervals).forEach(function (k) {
      var iv = set.intervals[k];
      if (iv && Array.isArray(iv.bars) && iv.bars.length) {
        out[k] = { bars: iv.bars, source: set.source === 'hyperliquid' ? ('Hyperliquid ' + (set.coin || p.hyperliquidCoin || p.symbol)) : 'Yahoo Finance (cached)' };
      }
    });
    return Object.keys(out).length ? out : undefined;
  }

  function mountInteractiveCharts(root) {
    if (!data || !Array.isArray(data.positions)) return;
    window.__wwdPortfolioCandles = window.__wwdPortfolioCandles || {};
    data.positions.forEach(function (p) {
      var pre = buildPreloadedForPos(p);
      if (pre) window.__wwdPortfolioCandles[String(p.symbol).toUpperCase()] = pre;
    });
    var hosts = root.querySelectorAll('.wp-lw-host[data-lw-sym]');
    for (var i = 0; i < hosts.length; i++) {
      var host = hosts[i];
      var sym = host.getAttribute('data-lw-sym');
      var pos = data.positions.filter(function (x) { return String(x.symbol) === sym; })[0];
      if (!pos) continue;
      var pre = buildPreloadedForPos(pos);
      var hl = (pos.quoteSource === 'hyperliquid' && pos.hyperliquidCoin) ? pos.hyperliquidCoin : undefined;
      if (typeof window.__wwdMountEmbeddedChart === 'function') {
        window.__wwdMountEmbeddedChart(host, {
          ticker: pos.symbol,
          name: pos.name || '',
          hlCoin: hl,
          preloadedCandles: pre,
          height: 360,
        });
      } else {
        host.innerHTML = candlePlotHtml(pos, ui.candleIv);
      }
    }
  }
  function bindPlots(root) {
    var nodes = root.querySelectorAll(".wp-plot[data-chart]");
    for (var i = 0; i < nodes.length; i++) bindPlot(nodes[i]);
  }

  function bindPlot(plot) {
    var spec = charts[plot.getAttribute("data-chart")];
    if (!spec || !spec.hits.length) return;
    var svg = plot.querySelector("svg");
    var tip = plot.querySelector(".wp-tip");
    var cx = plot.querySelector(".wp-cx");
    var cy = plot.querySelector(".wp-cy");
    var dot = plot.querySelector(".wp-dot");
    function hide() {
      if (tip) tip.hidden = true;
      if (cx) cx.setAttribute("visibility", "hidden");
      if (cy) cy.setAttribute("visibility", "hidden");
      if (dot) dot.setAttribute("visibility", "hidden");
    }
    function show(ev) {
      if (!svg) return;
      var rect = svg.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var vb = svg.viewBox.baseVal;
      var x = ((ev.clientX - rect.left) / rect.width) * vb.width;
      var best = spec.hits[0];
      var bestD = Infinity;
      for (var i = 0; i < spec.hits.length; i++) {
        var d = Math.abs(spec.hits[i].x - x);
        if (d < bestD) { best = spec.hits[i]; bestD = d; }
      }
      if (cx) {
        cx.setAttribute("x1", best.x.toFixed(2));
        cx.setAttribute("x2", best.x.toFixed(2));
        cx.setAttribute("visibility", "visible");
      }
      if (cy) {
        cy.setAttribute("y1", best.y.toFixed(2));
        cy.setAttribute("y2", best.y.toFixed(2));
        cy.setAttribute("visibility", "visible");
      }
      if (dot) {
        dot.setAttribute("cx", best.x.toFixed(2));
        dot.setAttribute("cy", best.y.toFixed(2));
        dot.setAttribute("visibility", "visible");
      }
      if (tip && spec.candles && best.bar) {
        var cb = best.bar;
        var cc = spec.ccy ? " " + spec.ccy : "";
        var chg = cb.o > 0 ? (cb.c - cb.o) / cb.o * 100 : null;
        tip.innerHTML = esc(fmtNicosia(new Date(cb.t * 1000).toISOString())) + " · " + esc(ivLabel(ui.candleIv)) +
          "<br>O <b>" + esc(fmtPx(cb.o) + cc) + "</b> · H <b>" + esc(fmtPx(cb.h) + cc) + "</b>" +
          "<br>L <b>" + esc(fmtPx(cb.l) + cc) + "</b> · C <b>" + esc(fmtPx(cb.c) + cc) + "</b>" +
          (chg == null ? "" : '<br><span class="' + signClass(chg) + '">' + esc(fmtPct(chg)) + " open to close</span>") +
          (cb.v > 0 ? "<br>Vol " + esc(fmtVol(cb.v)) : "");
      } else if (tip) {
        tip.innerHTML = esc(best.when) + "<br><b>" + esc(best.value) + "</b>";
      }
      if (tip) {
        tip.hidden = false;
        var host = plot.getBoundingClientRect();
        var left = ev.clientX - host.left + 12;
        var top = ev.clientY - host.top + 14;
        tip.style.left = "0px";
        tip.style.top = "0px";
        var tw = tip.offsetWidth;
        var th = tip.offsetHeight;
        if (left + tw > host.width - 4) left = ev.clientX - host.left - tw - 12;
        if (top + th > host.height - 4) top = ev.clientY - host.top - th - 12;
        if (left < 4) left = 4;
        if (top < 4) top = 4;
        tip.style.left = left + "px";
        tip.style.top = top + "px";
      }
    }
    plot.addEventListener("pointermove", function (ev) {
      if (ev.pointerType === "mouse" || ev.pointerType === "pen") show(ev);
    });
    plot.addEventListener("pointerdown", function (ev) { show(ev); });
    plot.addEventListener("pointerleave", hide);
  }

  function onToggle(e) {
    var d = e.target;
    if (!d || !d.getAttribute) return;
    var id = d.getAttribute("data-keep");
    if (id) ui.keep[id] = !!d.open;
  }

  function onRootChange(e) {
    var t = e.target;
    if (!t || t.id !== "wp-sort") return;
    ui.sort = t.value || "weight";
    ui.dir = -1;
    render();
  }

  function onRootClick(e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.closest("#wp-refresh")) { pollLatest(true); return; }
    var researchTab = t.closest("[data-research]");
    if (researchTab) {
      ui.research = researchTab.getAttribute("data-research") || "";
      render();
      return;
    }
    if (t.closest("#wp-lock")) { doLock(); return; }
    if (t.closest("#wp-sort-dir")) { ui.dir = -ui.dir; render(); return; }
    var sort = t.closest("[data-sort]");
    if (sort) {
      var key = sort.getAttribute("data-sort");
      if (ui.sort === key) ui.dir = -ui.dir;
      else { ui.sort = key; ui.dir = -1; }
      render();
      return;
    }
    // GB-148b (1 Jan 2027): Line mode removed; charts are candles only.
    var civ = t.closest("[data-civ]");
    if (civ) {
      var want = civ.getAttribute("data-civ");
      if (CANDLE_IVS.some(function (x) { return x[0] === want; })) ui.candleIv = want;
      ui.chartStyle = "candles";
      saveChartPrefs();
      render();
      return;
    }
    var tf = t.closest("[data-tf]");
    if (tf) {
      ui.open[tf.getAttribute("data-sym")] = tf.getAttribute("data-tf");
      ui.chartStyle = "candles";
      saveChartPrefs();
      render();
      return;
    }
    var open = t.closest("[data-open]");
    if (open) {
      var sym = open.getAttribute("data-sym");
      if (ui.open[sym]) delete ui.open[sym];
      else {
        var pos0 = arr(data && data.positions).filter(function (x) { return String(x.symbol) === sym; })[0];
        ui.open[sym] = (pos0 && hasIntraday(pos0)) ? "1D" : "3M";
      }
      render();
      return;
    }
    var metric = t.closest("[data-metric]");
    if (metric) {
      ui.metric = metric.getAttribute("data-metric") || "nlv";
      render();
    }
  }

  window.addEventListener("popstate", syncOverlayWithUrl);
  window.addEventListener("resize", placeOverlay);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") {
      refreshAges();
      pollLatest(false);
    }
  });
  document.addEventListener("click", function (e) {
    var t = e.target && e.target.closest ? e.target.closest('nav[aria-label="Dashboard tabs"] [role="tab"], nav[aria-label="Dashboard tabs"] a') : null;
    if (!t || t.id === TAB_ID) return;
    if (isPortfolioUrl()) {
      var u = new URL(location.href);
      u.searchParams.delete("tab");
      history.replaceState(null, "", u.pathname + u.search + u.hash);
    }
    closePortfolio();
  }, true);

  var mo = new MutationObserver(function (muts) {
    var root = document.getElementById("wwd-portfolio-root");
    for (var i = 0; i < muts.length; i++) {
      if (root && (muts[i].target === root || (root.contains && root.contains(muts[i].target)))) continue;
      ensureTab();
      return;
    }
  });
  forgetOldPortfolioPassword();
  mo.observe(document.documentElement, { childList: true, subtree: true });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", ensureTab);
  else ensureTab();

  // ---------------------------------------------------------------------
  // Browser-side live prices from Hyperliquid's public market data.
  // Only public market subscriptions are sent (coin names from the decrypted
  // payload). No holdings, account data or password ever leave the browser.
  // ---------------------------------------------------------------------
  var live = {
    ws: null, wsOpen: false, want: false, coins: [], px: {}, tickAt: {}, lastMsgAt: 0,
    retry: 0, retryTimer: null, pollTimer: null, ageTimer: null, renderTimer: null,
    mode: "off", base: null, view: null, candles: {}, candlePending: {}, lastShown: {}, ohlc: {}, ohlcPending: {}, candleRedraw: {}, lastTickSeen: 0
  };
  var LIVE_GUARD = 0.05;
  var HL_WS = "wss://api.hyperliquid.xyz/ws";
  var HL_INFO = "https://api.hyperliquid.xyz/info";

  function liveStreams(p) {
    return !!p && p.quoteSource === "hyperliquid" && !!p.hyperliquidCoin;
  }
  function ratioOf(p) {
    var list = arr(p && p.hyperliquidAttempts);
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].coin === p.hyperliquidCoin) {
        var m = /ratio\s+([0-9]+(?:\.[0-9]+)?)/i.exec(String(list[i].conversion || ""));
        if (m && Number(m[1]) > 0) return Number(m[1]);
      }
    }
    return 1;
  }
  function fxCoinsOf(row) {
    var c = String((row && row.coin) || "");
    if (!c) return [];
    return c.split("*").map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function liveCoinList(d) {
    var set = [];
    function add(c) { if (c && set.indexOf(c) < 0) set.push(c); }
    arr(d && d.positions).forEach(function (p) { if (liveStreams(p)) add(p.hyperliquidCoin); });
    var fx = (d && d.fx) || {};
    Object.keys(fx).forEach(function (k) { if (fx[k] && fx[k].source === "hyperliquid") fxCoinsOf(fx[k]).forEach(add); });
    return set;
  }
  function snapshotBase(d) {
    var b = { pos: {}, fx: {} };
    arr(d && d.positions).forEach(function (p) {
      var lp = num(p.livePrice);
      var dev = num(p.referenceDeviationPct);
      var ref = lp;
      if (lp != null && dev != null && p.referenceSource === "yahoo" && (1 + dev / 100) > 0) ref = lp / (1 + dev / 100);
      b.pos[p.symbol] = { price: lp, ref: ref, fx: num(p.fxToEur), ratio: ratioOf(p) };
    });
    var fx = (d && d.fx) || {};
    Object.keys(fx).forEach(function (k) { b.fx[k] = num(fx[k] && fx[k].rate); });
    return b;
  }
  function within(v, ref) {
    if (!(v > 0)) return false;
    if (!(ref > 0)) return true;
    return Math.abs(v - ref) / ref <= LIVE_GUARD;
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function computeLive() {
    if (!data || !live.base) return null;
    var d = clone(data);
    var b = live.base;
    var fx = d.fx || {};
    var tickIso = live.lastMsgAt ? new Date(live.lastMsgAt).toISOString() : "";
    // FX
    Object.keys(fx).forEach(function (k) {
      var row = fx[k];
      if (!row || row.source !== "hyperliquid") return;
      var coins = fxCoinsOf(row);
      if (!coins.length) return;
      var prod = 1;
      for (var i = 0; i < coins.length; i++) {
        var v = live.px[coins[i]];
        if (!(v > 0)) return;
        prod *= v;
      }
      if (!within(prod, b.fx[k])) { row.liveRejected = true; return; }
      row.rate = prod;
      row.liveTick = true;
      row.atIso = tickIso || row.atIso;
    });
    function rateOf(ccy) {
      if (ccy === "EUR") return 1;
      return fx[ccy] ? num(fx[ccy].rate) : null;
    }
    var usdPerEur = rateOf("USD");
    var positions = arr(d.positions);
    positions.forEach(function (p) {
      var bp = b.pos[p.symbol] || {};
      if (liveStreams(p)) {
        var c = live.px[p.hyperliquidCoin];
        if (c > 0) {
          var native = c / (bp.ratio || 1);
          if (p.currency === "HKD") {
            var hkd = rateOf("HKD");
            native = (usdPerEur > 0 && hkd > 0) ? native * (hkd / usdPerEur) : 0;
          } else if (p.currency !== "USD" && p.currency !== "EUR") {
            native = 0;
          } else if (p.currency === "EUR" && usdPerEur > 0) {
            native = native / usdPerEur;
          }
          if (native > 0 && within(native, bp.ref)) {
            p.livePrice = native;
            p.liveTick = true;
            if (tickIso) p.quoteAtIso = tickIso;
          } else if (native > 0) {
            p.liveRejected = true;
          }
        }
      }
      var r = rateOf(p.currency);
      if (!(r > 0)) r = num(p.fxToEur);
      p.fxToEur = r;
      var shares = num(p.shares) || 0;
      if (r > 0) {
        p.liveMktValNative = shares * p.livePrice;
        p.liveMktValEur = p.liveMktValNative / r;
        p.snapshotMktValEur = (shares * p.snapshotPrice) / r;
        p.dayChangeNative = p.livePrice - p.prevClose;
        p.dayChangePct = p.prevClose > 0 ? p.dayChangeNative / p.prevClose * 100 : 0;
        p.dayPnlEur = (shares * p.dayChangeNative) / r;
      }
      p.deltaSinceSnapshotEur = p.liveMktValEur - p.snapshotMktValEur;
      p.deltaSinceSnapshotPct = p.snapshotMktValEur ? p.deltaSinceSnapshotEur / p.snapshotMktValEur * 100 : 0;
    });
    var liveGross = 0, snapGross = 0, dayPnl = 0;
    positions.forEach(function (p) {
      liveGross += num(p.liveMktValEur) || 0;
      snapGross += num(p.snapshotMktValEur) || 0;
      dayPnl += num(p.dayPnlEur) || 0;
    });
    var totalCash = 0, marginDebt = 0;
    arr(d.cashByCurrency).forEach(function (c) {
      var r = rateOf(c.currency);
      if (c.currency === "EUR" || !c.currency) r = 1;
      if (r > 0) { c.fxToEur = r; c.eurValue = (num(c.amount) || 0) / r; }
      if (fx[c.currency] && fx[c.currency].liveTick) { c.liveTick = true; c.fxAtIso = fx[c.currency].atIso; }
      totalCash += num(c.eurValue) || 0;
      if (c.eurValue < 0) marginDebt += -c.eurValue;
    });
    var k = d.kpis || {};
    var liveNlv = liveGross + totalCash;
    var snapNlv = num(k.snapshotNlvEur) || 0;
    var snapMaint = num(k.snapshotMaintMarginEur) || 0;
    var estMaint = snapGross !== 0 ? snapMaint * (liveGross / snapGross) : snapMaint;
    k.liveGrossMktValEur = liveGross;
    k.snapshotGrossMktValEur = snapGross;
    k.liveTotalCashEur = totalCash;
    k.liveMarginDebtEur = marginDebt;
    k.liveNlvEur = liveNlv;
    k.deltaSinceSnapshotEur = liveNlv - snapNlv;
    k.deltaSinceSnapshotPct = snapNlv ? (liveNlv - snapNlv) / snapNlv * 100 : 0;
    k.liveDailyPnlEur = dayPnl;
    k.liveDailyPnlPct = (liveNlv - dayPnl) ? dayPnl / (liveNlv - dayPnl) * 100 : 0;
    k.estMaintMarginEur = estMaint;
    k.estExcessLiquidityEur = liveNlv - estMaint;
    k.grossLeverage = liveNlv ? liveGross / liveNlv : 0;
    k.marginUtilizationPct = liveNlv ? estMaint / liveNlv * 100 : 0;
    k.drawdownToMarginCallPct = liveGross ? (liveNlv - estMaint) / liveGross * 100 : 0;
    var unrealSnap = num(d.summary && d.summary.unrealizedPnlEurSnapshot) || 0;
    k.liveUnrealizedPnlEur = unrealSnap + (liveGross - snapGross);
    positions.forEach(function (p) {
      p.weightMktValPct = liveGross ? p.liveMktValEur / liveGross * 100 : 0;
      p.weightNlvPct = liveNlv ? p.liveMktValEur / liveNlv * 100 : 0;
    });
    d.kpis = k;
    return d;
  }

  function totalRowHtml() {
    var d = live.view || data;
    if (!d) return "";
    var k = d.kpis || {};
    var gross = num(k.liveGrossMktValEur) || 0;
    var unreal = num(k.liveUnrealizedPnlEur);
    var cost = gross - (unreal || 0);
    var gainPct = unreal != null && cost > 0 ? unreal / cost * 100 : null;
    var n = arr(d.positions).length;
    return '<div class="wp-pos-total" role="row" data-pos-total="1">' +
      '<div class="wp-span"><span class="wp-cell-label">Total</span><div class="wp-ticker">Total</div><div class="wp-name">All ' + n + ' positions</div></div>' +
      '<div><span class="wp-cell-label">Unrealized P&amp;L</span><div class="wp-num wp-signed ' + signClass(unreal) + '" data-total="unreal">' + fmtSignedEur(unreal) + "</div></div>" +
      '<div><span class="wp-cell-label">Gain / loss</span><div class="wp-num wp-signed ' + signClass(gainPct) + '" data-total="gainpct">' + (gainPct == null ? "—" : fmtPct(gainPct)) + "</div></div>" +
      '<div><span class="wp-cell-label">Market value</span><div class="wp-num" data-total="mv">' + fmtEur(gross) + "</div></div>" +
      '<div><span class="wp-cell-label">Weight %</span><div class="wp-num">100.00%<small><span data-total="wnlv">' + fmtPlainPct(gross && num(k.liveNlvEur) ? gross / k.liveNlvEur * 100 : null) + "</span> of NLV</small></div></div>" +
      '<div><span class="wp-cell-label">Leverage</span><div class="wp-num" data-total="lev">' + fmtLev(k.grossLeverage) + "<small>gross MV / NLV</small></div></div>" +
      '<div><span class="wp-cell-label">Daily P&amp;L</span><div class="wp-num wp-signed ' + signClass(k.liveDailyPnlEur) + '" data-total="daypnl">' + fmtSignedEur(k.liveDailyPnlEur) + "</div></div>" +
      '<div class="wp-span wp-total-note">Updates with every live price tick.</div>' +
    "</div>";
  }

  function setText(el, text, flashKey, value) {
    if (!el) return;
    if (el.textContent !== text) {
      el.textContent = text;
      if (flashKey && live.lastShown[flashKey] != null && value != null) {
        var prev = live.lastShown[flashKey];
        if (value !== prev) {
          el.classList.remove("wp-flash-up", "wp-flash-down");
          void el.offsetWidth;
          el.classList.add(value > prev ? "wp-flash-up" : "wp-flash-down");
        }
      }
    }
    if (flashKey && value != null) live.lastShown[flashKey] = value;
  }
  function setSigned(el, v) {
    if (!el) return;
    el.classList.remove("pos", "neg");
    var c = signClass(v);
    if (c) el.classList.add(c);
  }
  function q(root, sel) { return root.querySelector(sel); }

  function paintLive() {
    var root = document.getElementById("wwd-portfolio-root");
    if (!root || !data) return;
    var d = computeLive();
    if (!d) return;
    live.view = d;
    var k = d.kpis || {};
    function kpi(id, val, text, sub) {
      var card = q(root, '[data-kpi="' + id + '"]');
      if (!card) return;
      var b = q(card, '[data-live="kpi-val"]');
      setText(b, text, "kpi-" + id, val);
      if (b && b.parentNode && (id === "day" || id === "unreal" || id === "cash" || id === "excess")) setSigned(b.parentNode, val);
      if (sub != null) { var s = q(card, '[data-live="kpi-sub"]'); if (s) s.innerHTML = sub; }
    }
    kpi("nlv", k.liveNlvEur, fmtEur(k.liveNlvEur), '<span data-live="nlv-gross">Gross market value ' + fmtEur(k.liveGrossMktValEur) + "</span>");
    kpi("day", k.liveDailyPnlEur, fmtSignedEur(k.liveDailyPnlEur), fmtPct(k.liveDailyPnlPct) + " versus NLV before today's move");
    kpi("unreal", k.liveUnrealizedPnlEur, fmtSignedEur(k.liveUnrealizedPnlEur), null);
    kpi("excess", k.estExcessLiquidityEur, fmtEur(k.estExcessLiquidityEur), "Drawdown buffer " + fmtPct(k.drawdownToMarginCallPct) + " of gross market value");
    kpi("lev", k.grossLeverage, fmtLev(k.grossLeverage), "Maint. margin est. " + fmtEur(k.estMaintMarginEur) + " · utilization " + fmtPlainPct(k.marginUtilizationPct));
    kpi("cash", k.liveTotalCashEur, fmtSignedEur(k.liveTotalCashEur), "Margin debt " + fmtEur(k.liveMarginDebtEur) + " (positive magnitude of negative balances)");

    arr(d.positions).forEach(function (p) {
      var row = q(root, '.wp-pos-row[data-pos="' + String(p.symbol).replace(/"/g, "") + '"]');
      if (!row) return;
      var px = q(row, '[data-live="px"]');
      setText(px, fmtPx(p.livePrice), "px-" + p.symbol, num(p.livePrice));
      var dp = q(row, '[data-live="daypct"]');
      if (dp) { dp.textContent = fmtPct(p.dayChangePct) + " 1D"; setSigned(dp, p.dayChangePct); }
      if (p.liveTick) {
        var age = q(row, '[data-live="pxage"]');
        if (age) { age.removeAttribute("data-age-iso"); age.textContent = "live tick"; age.setAttribute("data-live-tick", "1"); }
      }
      setText(q(row, '[data-live="mv"]'), fmtEur(p.liveMktValEur), "mv-" + p.symbol, num(p.liveMktValEur));
      var mvn = q(row, '[data-live="mvn"]');
      if (mvn) mvn.textContent = fmtQty(p.liveMktValNative) + " " + (p.currency || "");
      var w = q(row, '[data-live="w"]');
      if (w) w.textContent = fmtPlainPct(p.weightMktValPct);
      var wn = q(row, '[data-live="wnlv"]');
      if (wn) wn.textContent = fmtPlainPct(p.weightNlvPct) + " of NLV";
      var wb = q(row, '[data-live="wbar"]');
      if (wb) wb.style.width = Math.max(0, Math.min(100, num(p.weightMktValPct) || 0)).toFixed(2) + "%";
      var mv = q(row, '[data-live="move"]');
      if (mv) { mv.textContent = fmtSignedEur(p.deltaSinceSnapshotEur); setSigned(mv.parentNode, p.deltaSinceSnapshotEur); }
      var mp = q(row, '[data-live="movepct"]');
      if (mp) mp.textContent = fmtPct(p.deltaSinceSnapshotPct);
      var dpl = q(row, '[data-live="daypnl"]');
      if (dpl) { dpl.textContent = fmtSignedEur(p.dayPnlEur); setSigned(dpl, p.dayPnlEur); }
      appendTickToCandles(p);
      onLiveTickForCandles(p);
    });

    var tot = q(root, "[data-pos-total]");
    if (tot) {
      var gross = num(k.liveGrossMktValEur) || 0;
      var unreal = num(k.liveUnrealizedPnlEur);
      var cost = gross - (unreal || 0);
      var gainPct = unreal != null && cost > 0 ? unreal / cost * 100 : null;
      var tu = q(tot, '[data-total="unreal"]'); if (tu) { setText(tu, fmtSignedEur(unreal), "t-unreal", unreal); setSigned(tu, unreal); }
      var tg = q(tot, '[data-total="gainpct"]'); if (tg) { tg.textContent = gainPct == null ? "—" : fmtPct(gainPct); setSigned(tg, gainPct); }
      setText(q(tot, '[data-total="mv"]'), fmtEur(gross), "t-mv", gross);
      var tw = q(tot, '[data-total="wnlv"]'); if (tw) tw.textContent = fmtPlainPct(num(k.liveNlvEur) ? gross / k.liveNlvEur * 100 : null);
      setText(q(tot, '[data-total="lev"]'), fmtLev(k.grossLeverage), "t-lev", num(k.grossLeverage));
      var td = q(tot, '[data-total="daypnl"]'); if (td) { setText(td, fmtSignedEur(k.liveDailyPnlEur), "t-day", num(k.liveDailyPnlEur)); setSigned(td, k.liveDailyPnlEur); }
    }

    arr(d.cashByCurrency).forEach(function (c) {
      var row = q(root, '.wp-cash-row[data-cash="' + String(c.currency || "") + '"]');
      if (!row) return;
      var fr = q(row, '[data-live="fxrate"]');
      if (fr && c.currency !== "EUR" && c.fxSource !== "identity") fr.textContent = "1 EUR = " + fmtFx(c.fxToEur) + " " + c.currency;
      if (c.liveTick) { var fa = q(row, '[data-live="fxage"]'); if (fa) { fa.removeAttribute("data-age-iso"); fa.textContent = "live tick"; } }
      var ce = q(row, '[data-live="casheur"]'); if (ce) { setText(ce, fmtSignedEur(c.eurValue), "cash-" + c.currency, num(c.eurValue)); setSigned(ce, c.eurValue); }
      var cp = q(row, '[data-live="cashpct"]'); if (cp) cp.textContent = fmtPct(c.pctOfNlv = num(k.liveNlvEur) ? c.eurValue / k.liveNlvEur * 100 : null);
    });

    function stat(key, text) { var el = q(root, '[data-stat="' + key + '"]'); if (el) el.textContent = text; }
    stat("lev", fmtLev(k.grossLeverage));
    stat("util", fmtPlainPct(k.marginUtilizationPct));
    var dd = q(root, '[data-stat="dd"]'); if (dd) { dd.textContent = fmtPct(k.drawdownToMarginCallPct); setSigned(dd, k.drawdownToMarginCallPct); }
    stat("maint", fmtEur(k.estMaintMarginEur));
    stat("gross", fmtEur(k.liveGrossMktValEur));
    stat("nlv", fmtEur(k.liveNlvEur));
    stat("leg-maint", "Maint. margin " + fmtEur(k.estMaintMarginEur));
    stat("leg-excess", "Excess liquidity " + fmtEur(k.estExcessLiquidityEur));
    var gross = num(k.liveGrossMktValEur) || 0, equity = num(k.liveNlvEur) || 0;
    var rest = Math.max(0, gross - equity);
    stat("leg-rest", "Gross above equity " + fmtEur(rest));
    var width = Math.max(gross, num(k.estMaintMarginEur) || 0) || 1;
    var mW = Math.max(0, (num(k.estMaintMarginEur) || 0) / width * 100);
    var eW = Math.max(0, (num(k.estExcessLiquidityEur) || 0) / width * 100);
    var rW = Math.max(0, rest / width * 100);
    var sumW = mW + eW + rW;
    if (sumW > 100) { mW = mW / sumW * 100; eW = eW / sumW * 100; rW = rW / sumW * 100; }
    var bm = q(root, '[data-stat="bar-maint"]'); if (bm) bm.style.width = mW.toFixed(2) + "%";
    var be = q(root, '[data-stat="bar-excess"]'); if (be) be.style.width = eW.toFixed(2) + "%";
    var br = q(root, '[data-stat="bar-rest"]'); if (br) br.style.width = rW.toFixed(2) + "%";
    updateLivePill();
  }

  function schedulePaint() {
    if (live.renderTimer) return;
    live.renderTimer = setTimeout(function () { live.renderTimer = null; paintLive(); }, 250);
  }

  function updateLivePill() {
    var pill = document.getElementById("wp-livepill");
    var txt = document.getElementById("wp-livetext");
    if (!pill || !txt) return;
    if (!live.coins.length) {
      pill.setAttribute("data-state", "off");
      txt.textContent = "no streamed markets";
      return;
    }
    if (!live.lastMsgAt) {
      pill.setAttribute("data-state", "wait");
      txt.textContent = live.mode === "poll" ? "polling…" : "connecting…";
      return;
    }
    var age = Math.max(0, Math.round((Date.now() - live.lastMsgAt) / 1000));
    var stale = age > 30;
    pill.setAttribute("data-state", stale ? "stale" : "on");
    txt.textContent = (live.mode === "poll" ? "polling · " : "") + "last tick " + age + " s ago" + (stale ? " · stale" : "");
  }

  function onMids(map) {
    if (!map || typeof map !== "object") return;
    var got = false;
    live.coins.forEach(function (c) {
      var v = num(map[c]);
      if (v != null && v > 0) { live.px[c] = v; live.tickAt[c] = Date.now(); got = true; }
    });
    if (got) { live.lastMsgAt = Date.now(); schedulePaint(); }
  }
  function onCtx(coin, ctx) {
    if (!coin || !ctx || live.coins.indexOf(coin) < 0) return;
    var v = num(ctx.markPx);
    if (v == null || !(v > 0)) v = num(ctx.midPx);
    if (v == null || !(v > 0)) return;
    live.px[coin] = v;
    live.tickAt[coin] = Date.now();
    live.lastMsgAt = Date.now();
    schedulePaint();
  }
  function handleMsg(raw) {
    var m;
    try { m = JSON.parse(raw); } catch (e) { return; }
    if (!m || !m.channel) return;
    if (m.channel === "activeAssetCtx" && m.data) onCtx(m.data.coin, m.data.ctx);
    else if (m.channel === "allMids" && m.data) onMids(m.data.mids || m.data);
  }
  function dexOf(coin) {
    var i = String(coin).indexOf(":");
    return i > 0 ? coin.slice(0, i) : "";
  }
  function startPolling() {
    if (live.pollTimer) return;
    live.mode = "poll";
    var poll = function () {
      if (!live.want) return;
      var dexes = [];
      live.coins.forEach(function (c) { var d = dexOf(c); if (dexes.indexOf(d) < 0) dexes.push(d); });
      dexes.forEach(function (d) {
        var body = d ? { type: "allMids", dex: d } : { type: "allMids" };
        fetch(HL_INFO, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" })
          .then(function (r) { return r.ok ? r.json() : null; })
          .then(function (j) { if (j) onMids(j.mids || j); })
          .catch(function () {});
      });
      updateLivePill();
    };
    poll();
    live.pollTimer = setInterval(poll, 3000);
  }
  function stopPolling() {
    if (live.pollTimer) { clearInterval(live.pollTimer); live.pollTimer = null; }
  }
  function connectWs() {
    if (!live.want || typeof WebSocket === "undefined") { if (live.want) startPolling(); return; }
    var ws;
    try { ws = new WebSocket(HL_WS); } catch (e) { startPolling(); return; }
    live.ws = ws;
    var opened = false;
    var openTimeout = setTimeout(function () { if (!opened) { try { ws.close(); } catch (e) {} } }, 8000);
    ws.onopen = function () {
      opened = true;
      clearTimeout(openTimeout);
      live.wsOpen = true;
      live.retry = 0;
      stopPolling();
      live.mode = "ws";
      live.coins.forEach(function (c) {
        ws.send(JSON.stringify({ method: "subscribe", subscription: { type: "activeAssetCtx", coin: c } }));
      });
    };
    ws.onmessage = function (ev) { handleMsg(typeof ev.data === "string" ? ev.data : ""); };
    ws.onerror = function () {};
    ws.onclose = function () {
      clearTimeout(openTimeout);
      if (live.ws === ws) { live.ws = null; live.wsOpen = false; }
      if (!live.want) return;
      startPolling();
      live.retry = Math.min(live.retry + 1, 6);
      if (live.retryTimer) clearTimeout(live.retryTimer);
      live.retryTimer = setTimeout(connectWs, Math.min(30000, 2000 * Math.pow(2, live.retry - 1)));
    };
  }
  function startLive() {
    if (!data) return;
    live.base = snapshotBase(data);
    live.coins = liveCoinList(data);
    live.view = null;
    if (live.want) { paintLive(); return; }
    live.want = true;
    if (!live.ageTimer) live.ageTimer = setInterval(updateLivePill, 1000);
    if (live.coins.length) connectWs();
    if (!live.candleTimer) live.candleTimer = setInterval(refreshOpenCandles, 60000);
    updateLivePill();
  }
  function stopLive() {
    live.want = false;
    if (live.retryTimer) { clearTimeout(live.retryTimer); live.retryTimer = null; }
    stopPolling();
    if (live.ageTimer) { clearInterval(live.ageTimer); live.ageTimer = null; }
    if (live.candleTimer) { clearInterval(live.candleTimer); live.candleTimer = null; }
    if (live.ws) { var w = live.ws; live.ws = null; try { w.close(); } catch (e) {} }
    live.px = {};
    live.lastMsgAt = 0;
    live.view = null;
    live.base = null;
    live.mode = "off";
    live.candles = {};
    live.ohlc = {};
  }

  // ---------------------------------------------------------------------
  // GB-142: candlestick view for the per-stock charts.
  // Hyperliquid-priced positions load candles straight from the public
  // Hyperliquid info API in this browser and update the last candle from the
  // live WebSocket ticks. Other positions use the bars prefetched by
  // candle_bars (C++20) into the encrypted payload, refreshed each publish.
  // ---------------------------------------------------------------------
  var CANDLE_IVS = [["1m", "1 min", 60], ["5m", "5 min", 300], ["10m", "10 min", 600], ["15m", "15 min", 900], ["1h", "1 hour", 3600], ["4h", "4 hours", 14400]];
  var LS_STYLE = "wp-chart-style";
  var LS_CIV = "wp-candle-interval";
  (function loadChartPrefs() {
    try {
      // GB-148b: ignore and clear a saved "line" preference so everyone lands on candles.
      ui.chartStyle = "candles";
      if (localStorage.getItem(LS_STYLE) === "line") localStorage.removeItem(LS_STYLE);
      var iv = localStorage.getItem(LS_CIV);
      if (iv && CANDLE_IVS.some(function (x) { return x[0] === iv; })) ui.candleIv = iv;
    } catch (e) { /* storage unavailable: defaults stay */ }
  })();
  function saveChartPrefs() {
    try { ui.chartStyle = "candles"; localStorage.setItem(LS_CIV, ui.candleIv); } catch (e) {}
  }
  function ivSec(iv) {
    for (var i = 0; i < CANDLE_IVS.length; i++) if (CANDLE_IVS[i][0] === iv) return CANDLE_IVS[i][2];
    return 300;
  }
  function ivLabel(iv) {
    for (var i = 0; i < CANDLE_IVS.length; i++) if (CANDLE_IVS[i][0] === iv) return CANDLE_IVS[i][1];
    return iv;
  }
  function candleSetOf(p) {
    var sets = data && data.candleSets;
    return sets && p ? sets[p.symbol] || null : null;
  }
  function saneBar(b) {
    if (!b) return false;
    var vals = [b.o, b.h, b.l, b.c];
    for (var i = 0; i < 4; i++) if (!(vals[i] > 0) || !isFinite(vals[i])) return false;
    return b.h >= Math.max(b.o, b.c) - 1e-9 && b.l <= Math.min(b.o, b.c) + 1e-9 && b.l <= b.h;
  }
  // Same guards as the server: valid OHLC, no future bars, sorted unique, and a
  // close more than 25% away from the previous accepted close is a bad print.
  function guardBars(list) {
    var now = Math.round(Date.now() / 1000);
    var rows = list.filter(function (b) { return b && b.t > 0 && b.t <= now + 120 && saneBar(b); });
    rows.sort(function (a, b) { return a.t - b.t; });
    var out = [];
    rows.forEach(function (b) {
      if (out.length && out[out.length - 1].t === b.t) { out[out.length - 1] = b; return; }
      if (out.length && Math.abs(b.c - out[out.length - 1].c) / out[out.length - 1].c > 0.25) return;
      out.push(b);
    });
    return out;
  }
  function bucketOf(t, sec) { return t - (((t % sec) + sec) % sec); }
  function aggregateBars(src, sec) {
    var out = [];
    src.forEach(function (k) {
      var b = bucketOf(k.t, sec);
      var last = out[out.length - 1];
      if (!last || last.t !== b) out.push({ t: b, o: k.o, h: k.h, l: k.l, c: k.c, v: k.v || 0 });
      else { last.h = Math.max(last.h, k.h); last.l = Math.min(last.l, k.l); last.c = k.c; last.v += k.v || 0; }
    });
    return out;
  }
  function serverBars(p, iv) {
    var set = candleSetOf(p);
    var row = set && set.intervals ? set.intervals[iv] : null;
    if (!row) return [];
    return arr(row.bars).map(function (b) {
      return Array.isArray(b) ? { t: num(b[0]), o: num(b[1]), h: num(b[2]), l: num(b[3]), c: num(b[4]), v: num(b[5]) || 0 } : null;
    }).filter(function (b) { return b && b.t != null; });
  }
  function candleSeries(p, iv) {
    var liveRow = live.ohlc[p.symbol] && live.ohlc[p.symbol][iv];
    if (liveStreams(p) && liveRow && liveRow.bars.length) return { bars: liveRow.bars, live: true, at: liveRow.at };
    return { bars: serverBars(p, iv), live: false, at: 0 };
  }
  function fetchOhlc(p, iv) {
    if (!liveStreams(p)) return;
    var key = p.symbol + "|" + iv;
    if (live.ohlcPending[key]) return;
    var have = live.ohlc[p.symbol] && live.ohlc[p.symbol][iv];
    if (have && Date.now() - have.at < 60000) return;
    live.ohlcPending[key] = true;
    var end = Date.now();
    var src = iv === "10m" ? "5m" : iv;
    var back = { "1m": 2, "5m": 5, "15m": 7, "1h": 30, "4h": 90 }[src] || 5;
    var body = { type: "candleSnapshot", req: { coin: p.hyperliquidCoin, interval: src, startTime: end - back * 86400 * 1000, endTime: end } };
    fetch(HL_INFO, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rows) {
        live.ohlcPending[key] = false;
        if (!Array.isArray(rows)) return;
        var bars = rows.map(function (c) {
          var o = convertContract(p, num(c.o)), h = convertContract(p, num(c.h)), l = convertContract(p, num(c.l)), cl = convertContract(p, num(c.c));
          return { t: Math.round(num(c.t) / 1000), o: o, h: h, l: l, c: cl, v: num(c.v) || 0 };
        });
        bars = guardBars(bars);
        if (iv === "10m") bars = aggregateBars(bars, 600);
        if (!bars.length) return;
        if (!live.ohlc[p.symbol]) live.ohlc[p.symbol] = {};
        live.ohlc[p.symbol][iv] = { at: Date.now(), bars: bars };
        if (ui.chartStyle === "candles" && ui.open[p.symbol] && ui.candleIv === iv) redrawCandles(p.symbol);
      })
      .catch(function () { live.ohlcPending[key] = false; });
  }
  // Apply a guarded live tick to the last candle of every loaded interval.
  function applyTickToOhlc(p) {
    if (!liveStreams(p) || !p.liveTick || !(p.livePrice > 0)) return false;
    var set = live.ohlc[p.symbol];
    if (!set) return false;
    var now = Math.round(Date.now() / 1000);
    var px = p.livePrice;
    var changed = false;
    Object.keys(set).forEach(function (iv) {
      var bars = set[iv].bars;
      if (!bars.length) return;
      var sec = ivSec(iv);
      var b = bucketOf(now, sec);
      var last = bars[bars.length - 1];
      if (b === last.t) {
        if (last.c !== px) { last.c = px; last.h = Math.max(last.h, px); last.l = Math.min(last.l, px); changed = true; }
      } else if (b > last.t) {
        bars.push({ t: b, o: px, h: px, l: px, c: px, v: 0 });
        changed = true;
      }
    });
    return changed;
  }
  function onLiveTickForCandles(p) {
    if (ui.chartStyle !== "candles" || !ui.open[p.symbol]) return;
    if (applyTickToOhlc(p)) scheduleCandleRedraw(p.symbol);
  }
  function refreshOpenCandles() {
    if (!data || ui.chartStyle !== "candles") return;
    arr(data.positions).forEach(function (p) { if (ui.open[p.symbol]) fetchOhlc(p, ui.candleIv); });
  }
  function scheduleCandleRedraw(sym) {
    if (live.candleRedraw[sym]) return;
    live.candleRedraw[sym] = setTimeout(function () { live.candleRedraw[sym] = null; redrawCandles(sym); }, 1000);
  }
  function redrawCandles(sym) {
    var root = document.getElementById("wwd-portfolio-root");
    if (!root || root.hidden || !data) return;
    var host = root.querySelector('.wp-candlehost[data-candle-sym="' + String(sym).replace(/"/g, "") + '"]');
    if (!host) return;
    var p = arr(data.positions).filter(function (x) { return String(x.symbol) === String(sym); })[0];
    if (!p) return;
    var old = host.querySelector(".wp-plot[data-chart]");
    if (old) delete charts[old.getAttribute("data-chart")];
    host.innerHTML = candlePlotHtml(p, ui.candleIv);
    var drawer = host.closest(".wp-drawer");
    var noteEl = drawer && drawer.querySelector(".wp-candlenote");
    if (noteEl) noteEl.textContent = candleNote(p, ui.candleIv);
    var plot = host.querySelector(".wp-plot[data-chart]");
    if (plot) bindPlot(plot);
    host.setAttribute("data-candle-updates", String((num(host.getAttribute("data-candle-updates")) || 0) + 1));
  }

  function nicosiaDayKey(ts) {
    try { return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ts * 1000)); } catch (e) { return ""; }
  }
  function nicosiaShortDate(ts) {
    try { return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "numeric", month: "short" }).format(new Date(ts * 1000)); } catch (e) { return ""; }
  }
  function candleAxisLabel(ts, sec, spanSec) {
    if (sec >= 14400 || spanSec > 3 * 86400) return nicosiaShortDate(ts) + (sec >= 86400 ? "" : " " + nicosiaClock(ts));
    if (spanSec > 86400) return nicosiaShortDate(ts) + " " + nicosiaClock(ts);
    return nicosiaClock(ts);
  }
  function fmtVol(v) {
    if (!(v > 0)) return "0";
    if (v >= 1e6) return (v / 1e6).toFixed(2) + "M";
    if (v >= 1e3) return (v / 1e3).toFixed(1) + "K";
    return fmtNum(v, 0, 2);
  }

  function candlePlotHtml(p, iv) {
    var sym = String(p.symbol || "");
    var id = "pos-" + cid(sym) + "-candles";
    var sec = ivSec(iv);
    var series = candleSeries(p, iv);
    var all = series.bars;
    var narrow = false;
    try { narrow = window.innerWidth < 560; } catch (e) {}
    var maxN = narrow ? 48 : 90;
    var bars = all.slice(-maxN);
    if (!bars.length) {
      return '<div class="wp-plot is-empty" id="' + esc(id) + '"><p>No ' + esc(ivLabel(iv)) + ' candles available for this chart yet.</p></div>';
    }
    var W = narrow ? 390 : 680;
    var H = narrow ? 250 : 280;
    var L = narrow ? 46 : 62;
    var R = 8;
    var T = 14;
    var B = 30;
    // Lay out slots; a time break (overnight, weekend, lunch, missing bars) gets a narrow gap slot.
    var slots = [];
    var gapSlots = 0;
    bars.forEach(function (b, i) {
      if (i > 0 && b.t - bars[i - 1].t > sec) { slots.push({ gap: true, from: bars[i - 1].t, to: b.t }); gapSlots++; }
      slots.push({ bar: b });
    });
    var unit = (W - L - R) / Math.max(1, slots.length + gapSlots * 0.0);
    var gapW = Math.min(unit, Math.max(4, unit * 0.6));
    var totalUnits = slots.length - gapSlots + gapSlots * (gapW / unit);
    unit = (W - L - R) / Math.max(1, totalUnits);
    var x = L;
    slots.forEach(function (s) {
      if (s.gap) { s.x0 = x; s.w = gapW * 1; x += gapW; }
      else { s.x0 = x; s.w = unit; s.cx = x + unit / 2; x += unit; }
    });
    var hi = -Infinity, lo = Infinity;
    bars.forEach(function (b) { hi = Math.max(hi, b.h); lo = Math.min(lo, b.l); });
    if (!(hi > lo)) { var pad0 = Math.abs(hi) * 0.01 || 1; hi += pad0; lo -= pad0; }
    var span = hi - lo;
    hi += span * 0.08; lo -= span * 0.08;
    function Y(v) { return T + (1 - (v - lo) / (hi - lo)) * (H - T - B); }
    var body = "";
    var yLabs = "";
    for (var g = 0; g < 4; g++) {
      var val = lo + (hi - lo) * (g / 3);
      var y = Y(val);
      yLabs += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" stroke="rgba(232,238,246,0.08)" />';
      yLabs += '<text x="' + (L - 5) + '" y="' + (y + 3).toFixed(1) + '" text-anchor="end" fill="#6d7c90" font-size="' + (narrow ? 10 : 10) + '">' + esc(axisText(val, "px")) + "</text>";
    }
    var hits = [];
    var gapMarks = 0;
    slots.forEach(function (s) {
      if (s.gap) {
        gapMarks++;
        var gx = (s.x0 + s.w / 2).toFixed(1);
        body += '<line x1="' + gx + '" x2="' + gx + '" y1="' + (H - B - 9) + '" y2="' + (H - B) + '" stroke="rgba(148,163,184,0.8)" stroke-width="1.5" />';
        return;
      }
      var b = s.bar;
      var up = b.c >= b.o;
      var col = up ? "#34d399" : "#fb7185";
      var bw = Math.max(1.2, s.w * 0.68);
      var yo = Y(b.o), yc = Y(b.c);
      var top = Math.min(yo, yc), bh = Math.max(1, Math.abs(yc - yo));
      body += '<line x1="' + s.cx.toFixed(2) + '" x2="' + s.cx.toFixed(2) + '" y1="' + Y(b.h).toFixed(2) + '" y2="' + Y(b.l).toFixed(2) + '" stroke="' + col + '" stroke-width="1" />';
      body += '<rect class="wp-candle ' + (up ? "up" : "down") + '" x="' + (s.cx - bw / 2).toFixed(2) + '" y="' + top.toFixed(2) + '" width="' + bw.toFixed(2) + '" height="' + bh.toFixed(2) + '" fill="' + (up ? col : col) + '" stroke="' + col + '" stroke-width="0.6" />';
      hits.push({ x: s.cx, y: yc, bar: b });
    });
    // Time axis: up to 4 labels, always Asia/Nicosia.
    var spanSec = bars[bars.length - 1].t - bars[0].t;
    var nLab = narrow ? 3 : 4;
    var labels = "";
    var used = {};
    for (var k = 0; k < nLab; k++) {
      var idx = Math.round(k * (hits.length - 1) / Math.max(1, nLab - 1));
      if (used[idx] || !hits[idx]) continue;
      used[idx] = true;
      var anchor = k === 0 ? "start" : k === nLab - 1 ? "end" : "middle";
      labels += '<text x="' + hits[idx].x.toFixed(1) + '" y="' + (H - 9) + '" text-anchor="' + anchor + '" fill="#6d7c90" font-size="10">' + esc(candleAxisLabel(hits[idx].bar.t, sec, spanSec)) + "</text>";
    }
    charts[id] = { hits: hits, w: W, h: H, candles: true, sec: sec, ccy: p.currency || "" };
    var lastB = bars[bars.length - 1];
    var aria = "Candlestick chart, " + ivLabel(iv) + " candles. Last candle " + fmtNicosia(new Date(lastB.t * 1000).toISOString());
    return '<div class="wp-plot wp-candleplot" data-chart="' + esc(id) + '" data-candle-iv="' + esc(iv) + '" data-candle-count="' + bars.length + '" data-candle-gaps="' + gapMarks + '" data-candle-live="' + (series.live ? "1" : "0") + '" tabindex="0" role="img" aria-label="' + esc(aria) + '">' +
      '<svg viewBox="0 0 ' + W + " " + H + '" preserveAspectRatio="none">' +
        yLabs + body + labels +
        '<line class="wp-cx" y1="' + T + '" y2="' + (H - B) + '" stroke="rgba(226,232,240,0.55)" stroke-dasharray="3 3" visibility="hidden" />' +
        '<line class="wp-cy" x1="' + L + '" x2="' + (W - R) + '" stroke="rgba(226,232,240,0.35)" stroke-dasharray="3 3" visibility="hidden" />' +
      "</svg>" +
      '<div class="wp-tip wp-ohlctip" hidden></div>' +
    "</div>";
  }

  function candleNote(p, iv) {
    var set = candleSetOf(p);
    var series = candleSeries(p, iv);
    var row = set && set.intervals ? set.intervals[iv] : null;
    var bits = [];
    if (liveStreams(p)) {
      if (series.live) bits.push(ivLabel(iv) + " candles from Hyperliquid" + (iv === "10m" ? " 5-minute candles, aggregated to 10 minutes in this browser" : "") + ", loaded in this browser and updated by live ticks.");
      else if (row && row.builtFrom) bits.push(ivLabel(iv) + " candles: " + row.builtFrom + ", prefetched at the last data update. Live browser candles load when available.");
      else bits.push("Loading " + ivLabel(iv) + " candles from Hyperliquid…");
    } else {
      bits.push(ivLabel(iv) + " candles: " + ((row && row.builtFrom) || "Yahoo Finance") + ". Delayed: served from the last data update" + (set && set.fetchedAtIso ? " (" + fmtNicosia(set.fetchedAtIso) + ")" : "") + ", not live.");
      if (row && row.stale) bits.push("The latest download failed, so the previous bars are shown.");
    }
    var shown = series.bars;
    var sec = ivSec(iv);
    var gaps = 0;
    for (var i = 1; i < shown.length; i++) if (shown[i].t - shown[i - 1].t > sec) gaps++;
    if (gaps) bits.push(gaps + (gaps === 1 ? " time break" : " time breaks") + " in the stored series (market closed, lunch break or missing bars) are marked with a tick at the bottom, not filled.");
    if (shown.length) bits.push("Last candle starts " + fmtNicosia(new Date(shown[shown.length - 1].t * 1000).toISOString()) + ".");
    bits.push("Times Asia/Nicosia.");
    return bits.join(" ");
  }

  function chartControlsHtml(sym, tf) {
    // GB-148b: candles only; the Line/Candles toggle is gone.
    ui.chartStyle = "candles";
    var style = "candles";
    var html = '<div class="wp-chartctl">';
    if (style === "candles") {
      html += '<div class="wp-tfs wp-civs" role="group" aria-label="Candle interval">' +
        CANDLE_IVS.map(function (x) {
          return '<button type="button" data-civ="' + x[0] + '" data-sym="' + esc(sym) + '" aria-pressed="' + (ui.candleIv === x[0] ? "true" : "false") + '">' + esc(x[1]) + "</button>";
        }).join("") + "</div>";
    }
    return html + "</div>";
  }

  function candleExplainHtml(sym) {
    return explain(
      "candles-" + cid(sym),
      "Candlesticks show four prices for each time interval: open (first trade), high, low and close (last trade). The thick body runs from open to close; the thin wick runs from low to high. Green means the close was at or above the open, red means it closed lower.",
      "Line shows the existing ranges (1D intraday line, 1W to All daily closes, Recorded selected price). Candles switches to OHLC candles at the chosen interval: 1 min, 5 min, 10 min, 15 min, 1 hour or 4 hours. 10-minute candles are built from 5-minute bars: open of the first, highest high, lowest low, close of the last. Hyperliquid-priced positions load candles in this browser and the last candle follows live ticks. Positions priced from Yahoo use bars prefetched by candle_bars (C++20) at each data update, so they are delayed. Your last style and interval are remembered on this device.",
      "A long body means a strong move within the interval; long wicks mean the price moved far and came back. Compare candle size with recent candles to judge volatility. Dashed breaks mark periods without bars, such as overnight, weekends or a lunch break; they are not filled. Hover or tap a candle to see its time (Asia/Nicosia) and open, high, low, close and volume. Shorter intervals show detail and noise; longer intervals show the broader trend."
    );
  }

  // ---- 1D intraday chart ----
  function nicosiaClock(ts) {
    try {
      return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }).format(new Date(ts * 1000));
    } catch (e) { return ""; }
  }
  function serverIntraday(p) {
    return arr(p && p.intradayHistory).map(function (b) {
      return { ts: num(b.ts), t: b.t, v: num(b.close), intra: true };
    }).filter(function (x) { return x.v != null && x.ts != null; });
  }
  function convertContract(p, c) {
    var bp = (live.base && live.base.pos[p.symbol]) || { ratio: ratioOf(p) };
    var native = c / (bp.ratio || 1);
    if (p.currency === "HKD") {
      var d = live.view || data;
      var fx = (d && d.fx) || {};
      var usd = fx.USD ? num(fx.USD.rate) : null;
      var hkd = fx.HKD ? num(fx.HKD.rate) : null;
      if (!(usd > 0 && hkd > 0)) return null;
      native = native * (hkd / usd);
    }
    return native > 0 ? native : null;
  }
  function intradayPoints(p) {
    var c = live.candles[p.symbol];
    if (liveStreams(p) && c && c.points && c.points.length) return c.points;
    return serverIntraday(p);
  }
  function hasIntraday(p) {
    return intradayPoints(p).length >= 2;
  }
  function fetchCandles(p) {
    if (!liveStreams(p) || live.candlePending[p.symbol]) return;
    var have = live.candles[p.symbol];
    if (have && Date.now() - have.at < 60000) return;
    live.candlePending[p.symbol] = true;
    var end = Date.now();
    var body = { type: "candleSnapshot", req: { coin: p.hyperliquidCoin, interval: "5m", startTime: end - 24 * 3600 * 1000, endTime: end } };
    fetch(HL_INFO, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rows) {
        live.candlePending[p.symbol] = false;
        if (!Array.isArray(rows)) return;
        var pts = rows.map(function (c) {
          var v = convertContract(p, num(c.c));
          var ts = Math.round(num(c.t) / 1000);
          return v != null && ts > 0 ? { ts: ts, t: new Date(ts * 1000).toISOString(), v: v, intra: true } : null;
        }).filter(Boolean);
        if (pts.length) {
          live.candles[p.symbol] = { at: Date.now(), points: pts };
          if (ui.open[p.symbol] === "1D") refreshChartOnly(p.symbol);
        }
      })
      .catch(function () { live.candlePending[p.symbol] = false; });
  }
  function appendTickToCandles(p) {
    if (!liveStreams(p) || !p.liveTick) return;
    var c = live.candles[p.symbol];
    if (!c || !c.points.length) return;
    var now = Math.round(Date.now() / 1000);
    var last = c.points[c.points.length - 1];
    if (now - last.ts >= 300) c.points.push({ ts: now, t: new Date(now * 1000).toISOString(), v: p.livePrice, intra: true });
    else last.v = p.livePrice;
    var cut = now - 24 * 3600;
    while (c.points.length && c.points[0].ts < cut) c.points.shift();
  }
  function refreshChartOnly(sym) {
    // Re-render keeps open state; skip if the user is typing a password (not possible when unlocked).
    var root = document.getElementById("wwd-portfolio-root");
    if (!root || root.hidden || !data) return;
    var prev = root.scrollTop;
    render();
    root.scrollTop = prev;
  }

})();
